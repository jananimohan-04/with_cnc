// The mailbox of a connected mail ID, inside the Email Integration page: read what came in, see what was sent, write and reply.
// Everything is read live from the mail provider; no received mail is stored in Business Intelligence.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, ChevronLeft, ChevronRight, Download, Forward, Inbox, Loader2, Mail, Paperclip, PenSquare, RefreshCw, Reply, ReplyAll, Search, Send, X } from 'lucide-react';
import { mailIntegrationApi, type EmailAccount, type MailFolder, type MailPerson, type MailRow, type OpenMail } from '@/lib/mailIntegrationService';

const PAGE = 30;
const MAX_ATTACH = 3000000;   // all files of one mail together (the server takes at most 4.5 MB per request, and files grow by a third on the way)
const REFRESH_MS = 180000;

const canRead = (a: EmailAccount) => a.can_use !== false && a.can_read !== false && a.type !== 'sending';
const canSend = (a: EmailAccount) => a.can_use !== false && a.can_send !== false && a.type !== 'receiving';
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const who = (p?: MailPerson) => (p ? p.name || p.address : '');
const full = (p: MailPerson) => (p.name ? `${p.name} <${p.address}>` : p.address);
const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
function when(iso: string | null, long = false) {
  if (!iso) return '';
  const d = new Date(iso), now = new Date();
  if (long) return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const }) });
}

// ------------------------------------------------------------------ showing a mail safely
/** The mail's own page without anything that acts by itself. It is shown in a closed frame (no scripts, no access to the app). */
function frameOf(html: string, pictures: boolean) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,meta,base,link,iframe,frame,object,embed,form,title').forEach((x) => { if (x.tagName === 'FORM') x.replaceWith(...Array.from(x.childNodes)); else x.remove(); });
  const styles = Array.from(doc.head.querySelectorAll('style')).map((x) => x.outerHTML).join('');
  const rule = `default-src 'none'; style-src 'unsafe-inline'; img-src data:${pictures ? ' https: http:' : ''}; font-src data:`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${rule}"><meta name="referrer" content="no-referrer"><base target="_blank">`
    + `<style>body{margin:14px;font:14px/1.55 "Segoe UI",Roboto,Arial,sans-serif;color:#1e293b;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>${styles}</head>${doc.body.outerHTML}</html>`;
}
const hasRemotePictures = (html: string) => /(?:src|background)\s*=\s*["']?\s*(?:https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\//i.test(html);
/** The mail as plain text, for the quoted part of an answer. */
function plainOf(m: OpenMail) {
  if (m.text.trim()) return m.text.trim();
  const doc = new DOMParser().parseFromString(m.html.replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '$&\n'), 'text/html');
  doc.querySelectorAll('script,style').forEach((x) => x.remove());
  return (doc.body.textContent || '').replace(/[ \t ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

interface Draft { to: string; cc: string; subject: string; body: string; files: { name: string; type: string; size: number; data: string }[]; in_reply_to?: string; references?: string[] }
const emptyDraft: Draft = { to: '', cc: '', subject: '', body: '', files: [] };
const toBase64 = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('The file could not be read.')); r.readAsDataURL(b); });

export function MailboxPanel({ accounts, selectedId, onSelect }: { accounts: EmailAccount[]; selectedId: string; onSelect: (id: string) => void }) {
  const usable = useMemo(() => accounts.filter((a) => canRead(a) || canSend(a)), [accounts]);
  const acc = usable.find((a) => a.id === selectedId) ?? usable.find(canRead) ?? usable[0];
  const accId = acc?.id ?? '', readable = !!acc && canRead(acc), sendable = !!acc && canSend(acc);

  const [folder, setFolder] = useState<MailFolder>('inbox');
  const [page, setPage] = useState(0);
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [list, setList] = useState<{ mails: MailRow[]; total: number; more: boolean; rules?: string[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [openUid, setOpenUid] = useState<number | null>(null);
  const [mail, setMail] = useState<OpenMail | null>(null);
  const [mailError, setMailError] = useState('');
  const [pictures, setPictures] = useState(false);
  const [busyPart, setBusyPart] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [note, setNote] = useState('');
  const listRun = useRef(0), mailRun = useRef(0);

  const load = useCallback(async (quiet = false) => {
    const run = ++listRun.current;
    if (!readable) { setList(null); setLoading(false); return; }
    if (!quiet) { setLoading(true); setListError(''); }
    try {
      const r = await mailIntegrationApi.listMail({ account_id: accId, folder, page, q });
      if (run === listRun.current) { setList(r); setListError(''); }
    } catch (e) { if (run === listRun.current && !quiet) { setList(null); setListError(errText(e)); } }
    if (run === listRun.current) setLoading(false);
  }, [accId, readable, folder, page, q]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {                                        // new mail shows up by itself while the page is open
    if (folder !== 'inbox' || page || q) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load(true); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [load, folder, page, q]);

  const closeMail = () => { mailRun.current += 1; setOpenUid(null); setMail(null); setMailError(''); };
  /** Another mailbox or folder: start from its newest mails. */
  const go = (id: string, f: MailFolder) => {
    if (id === accId && f === folder) return;
    if (id !== accId) onSelect(id);
    setFolder(f); setPage(0); setTyped(''); setQ(''); setList(null); closeMail();
  };
  const lastAcc = useRef(accId);
  useEffect(() => {                                        // chosen in the table above
    if (lastAcc.current === accId) return;
    lastAcc.current = accId;
    setFolder('inbox'); setPage(0); setTyped(''); setQ(''); setList(null); closeMail();
  }, [accId]);
  useEffect(() => {                                        // search a moment after the typing stops
    const t = setTimeout(() => { if (typed.trim() !== q) { setPage(0); setQ(typed.trim()); } }, 500);
    return () => clearTimeout(t);
  }, [typed, q]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 6000); return () => clearTimeout(t); }, [note]);

  const open = async (uid: number) => {
    const run = ++mailRun.current;
    setOpenUid(uid); setMail(null); setMailError(''); setPictures(false);
    try {
      const r = await mailIntegrationApi.openMail({ account_id: accId, folder, uid });
      if (run !== mailRun.current) return;
      setMail(r.mail);
      setList((l) => l && { ...l, mails: l.mails.map((m) => (m.uid === uid ? { ...m, read: true } : m)) });
    } catch (e) { if (run === mailRun.current) setMailError(errText(e)); }
  };
  const download = async (part: string, name: string) => {
    if (openUid == null) return;
    setBusyPart(part); setMailError('');
    try {
      const blob = await mailIntegrationApi.getAttachment({ account_id: accId, folder, uid: openUid, part });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) { setMailError(errText(e)); }
    setBusyPart('');
  };

  // ---------------------------------------------------------------- writing
  const startDraft = (d: Draft) => { setSendError(''); setDraft(d); };
  const answer = (m: OpenMail, all: boolean) => {
    const own = acc?.email.toLowerCase();
    const first = folder === 'sent' ? m.to : m.reply_to.length ? m.reply_to : m.from;
    const rest = all ? [...(folder === 'sent' ? [] : m.to), ...m.cc].filter((p) => p.address.toLowerCase() !== own && !first.some((f) => f.address.toLowerCase() === p.address.toLowerCase())) : [];
    startDraft({
      to: first.map((p) => p.address).join(', '), cc: rest.map((p) => p.address).join(', '), files: [],
      subject: /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`,
      body: `\n\nOn ${when(m.at, true)}, ${who(m.from[0])} wrote:\n${plainOf(m).split('\n').map((l) => `> ${l}`).join('\n')}`.slice(0, 40000),
      in_reply_to: m.message_id || undefined, references: m.message_id ? [...m.references, m.message_id] : m.references,
    });
  };
  const forward = async (m: OpenMail) => {
    startDraft({
      ...emptyDraft, subject: /^fwd?:/i.test(m.subject) ? m.subject : `Fwd: ${m.subject}`,
      body: `\n\n---------- Forwarded mail ----------\nFrom: ${m.from.map(full).join(', ')}\nDate: ${when(m.at, true)}\nSubject: ${m.subject}\nTo: ${m.to.map(full).join(', ')}\n\n${plainOf(m)}`.slice(0, 40000),
    });
    if (!m.attachments.length) return;
    if (m.attachments.length > 10 || m.attachments.reduce((s, a) => s + a.size, 0) > MAX_ATTACH) { setSendError('The attachments are too large to forward from here, so they are not included.'); return; }
    setSending(true);
    try {
      const files: Draft['files'] = [];
      for (const a of m.attachments) {
        const b = await mailIntegrationApi.getAttachment({ account_id: accId, folder, uid: m.uid, part: a.part });
        files.push({ name: a.name, type: a.type, size: b.size, data: await toBase64(b) });
      }
      setDraft((d) => d && { ...d, files: [...files, ...d.files] });
    } catch (e) { setSendError(`The attachments could not be added: ${errText(e)}`); }
    setSending(false);
  };
  const addFiles = async (picked: File[]) => {
    if (!picked.length || !draft) return;
    if ([...draft.files, ...picked].reduce((s, f) => s + f.size, 0) > MAX_ATTACH) { setSendError('The files of one mail can be at most 3 MB together.'); return; }
    if (draft.files.length + picked.length > 10) { setSendError('At most 10 files per mail.'); return; }
    setSendError('');
    try {
      const files = await Promise.all(picked.map(async (f) => ({ name: f.name, type: f.type, size: f.size, data: await toBase64(f) })));
      setDraft((d) => d && { ...d, files: [...d.files, ...files] });
    } catch (e) { setSendError(errText(e)); }
  };
  const send = async () => {
    if (!draft || !acc) return;
    setSending(true); setSendError('');
    try {
      await mailIntegrationApi.sendEmail({
        account_id: acc.id, to: draft.to, cc: draft.cc, subject: draft.subject, body: draft.body, in_reply_to: draft.in_reply_to, references: draft.references,
        attachments: draft.files.map(({ name, type, data }) => ({ name, type, data })),
      });
      setDraft(null);
      setNote(`Sent to ${draft.to}`);
      if (folder === 'sent') void load(true);
    } catch (e) { setSendError(errText(e)); }
    setSending(false);
  };
  const closeDraft = () => { if (!draft?.body.trim() || window.confirm('Close this mail without sending it? What you wrote will be lost.')) setDraft(null); };

  const frame = useMemo(() => (mail?.html ? frameOf(mail.html, pictures) : ''), [mail, pictures]);
  const blocked = useMemo(() => !!mail?.html && !pictures && hasRemotePictures(mail.html), [mail, pictures]);

  if (!acc) return null;
  const tool = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
  const field = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none';

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs" data-testid="mailbox">
      {/* bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-1.5">
        {usable.length > 1 ? (
          <select value={acc.id} onChange={(e) => go(e.target.value, 'inbox')} aria-label="Mail ID" className="max-w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800">
            {usable.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
          </select>
        ) : <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-bold text-slate-900"><Mail className="h-4 w-4 shrink-0 text-blue-600" /><span className="truncate">{acc.email}</span></span>}
        {readable && (
          <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
            {([['inbox', 'Inbox', Inbox], ['sent', 'Sent', Send]] as const).map(([id, label, Icon]) => (
              <button key={id} type="button" onClick={() => go(accId, id)} className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold ${folder === id ? 'bg-blue-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}>
                <Icon className="h-3.5 w-3.5" />{label}
              </button>
            ))}
          </div>
        )}
        {readable && (
          <div className="relative min-w-[10rem] flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search this mailbox" className={`${field} !pl-8`} />
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          {readable && <button type="button" onClick={() => void load()} disabled={loading} className={tool} title="Check for new mail"><RefreshCw className={`h-3.5 w-3.5 text-blue-600 ${loading ? 'animate-spin' : ''}`} /><span className="hidden sm:inline">Check mail</span></button>}
          {sendable && <button type="button" onClick={() => startDraft(emptyDraft)} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-500"><PenSquare className="h-3.5 w-3.5" />New mail</button>}
        </div>
      </div>
      {note && <div className="flex items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800"><CheckCircle2 className="h-4 w-4 shrink-0" /><span className="min-w-0 break-words">{note}</span></div>}

      {!readable ? (
        <p className="p-8 text-center text-xs text-slate-500">This mail ID is connected for sending only. Edit it and choose "Send &amp; Receive" to see its mails here.</p>
      ) : (
        <div className="flex h-[70vh] min-h-[420px] md:h-[calc(100vh-300px)]">
          {/* the mails */}
          <div className={`${openUid != null ? 'hidden md:flex' : 'flex'} w-full flex-col border-slate-200 md:w-[320px] md:shrink-0 md:border-r lg:w-[380px]`}>
            {!!list?.rules?.length && (
              <p className="border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500" title={list.rules.join(', ')}>
                You see only mails of {list.rules.length > 3 ? `${list.rules.slice(0, 3).join(', ')} +${list.rules.length - 3}` : list.rules.join(', ')}.
              </p>
            )}
            <div className="flex-1 overflow-y-auto">
              {listError ? (
                <div className="m-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"><AlertCircle className="mr-1 inline h-4 w-4" />{listError}</div>
              ) : !list ? (
                <div className="flex items-center justify-center gap-2 p-10 text-xs text-slate-500"><Loader2 className="h-4 w-4 animate-spin text-blue-600" />Opening the mailbox…</div>
              ) : !list.mails.length ? (
                <p className="p-10 text-center text-xs text-slate-500">{q ? `No mail matches "${q}".` : list.rules?.length ? 'No mails of your companies here yet.' : folder === 'sent' ? 'No sent mails.' : 'The inbox is empty.'}</p>
              ) : list.mails.map((m) => {
                const bold = !m.read && folder === 'inbox';
                return (
                  <button key={m.uid} type="button" onClick={() => void open(m.uid)}
                    className={`block w-full border-b border-slate-100 px-3 py-2.5 text-left ${openUid === m.uid ? 'bg-blue-50' : bold ? 'bg-white hover:bg-slate-50' : 'bg-slate-50/60 hover:bg-slate-100/70'}`}>
                    <span className="flex items-center gap-2">
                      {bold && <span className="h-2 w-2 shrink-0 rounded-full bg-blue-600" title="Not read yet" />}
                      <span className={`min-w-0 flex-1 truncate text-xs ${bold ? 'font-bold text-slate-900' : 'font-medium text-slate-700'}`}>{folder === 'sent' ? `To: ${m.to.map(who).join(', ') || '-'}` : who(m.from[0]) || '(unknown sender)'}</span>
                      {m.attachments > 0 && <Paperclip className="h-3 w-3 shrink-0 text-slate-400" />}
                      <span className="shrink-0 text-[11px] text-slate-500">{when(m.at)}</span>
                    </span>
                    <span className={`mt-0.5 block truncate text-xs ${bold ? 'font-semibold text-slate-800' : 'text-slate-500'}`}>{m.subject || '(no subject)'}</span>
                  </button>
                );
              })}
            </div>
            {list && list.total > PAGE && (
              <div className="flex items-center justify-between border-t border-slate-200 px-3 py-1.5 text-[11px] text-slate-500">
                <span>{page * PAGE + 1}–{Math.min((page + 1) * PAGE, list.total)} of {list.total.toLocaleString('en-IN')}</span>
                <span className="flex gap-1">
                  <button type="button" aria-label="Newer mails" disabled={!page || loading} onClick={() => setPage((p) => p - 1)} className="rounded p-1 hover:bg-slate-100 disabled:opacity-30"><ChevronLeft className="h-4 w-4" /></button>
                  <button type="button" aria-label="Older mails" disabled={!list.more || loading} onClick={() => setPage((p) => p + 1)} className="rounded p-1 hover:bg-slate-100 disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button>
                </span>
              </div>
            )}
          </div>

          {/* the open mail */}
          <div className={`${openUid != null ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
            {openUid == null ? (
              <div className="m-auto p-8 text-center text-xs text-slate-500"><Mail className="mx-auto mb-2 h-8 w-8 text-slate-300" />Choose a mail to read it</div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 px-3 py-2">
                  <button type="button" onClick={closeMail} className={`${tool} md:!hidden`}><ArrowLeft className="h-3.5 w-3.5" />Back</button>
                  {mail && sendable && <>
                    <button type="button" onClick={() => answer(mail, false)} className={tool}><Reply className="h-3.5 w-3.5" />Reply</button>
                    {folder === 'inbox' && mail.to.length + mail.cc.length > 1 && <button type="button" onClick={() => answer(mail, true)} className={tool}><ReplyAll className="h-3.5 w-3.5" />Reply all</button>}
                    <button type="button" onClick={() => void forward(mail)} className={tool}><Forward className="h-3.5 w-3.5" />Forward</button>
                  </>}
                </div>
                {mailError && <div className="m-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">{mailError}</div>}
                {!mail && !mailError && <div className="m-auto flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-4 w-4 animate-spin text-blue-600" />Opening…</div>}
                {mail && <>
                  <div className="max-h-[45%] shrink-0 overflow-y-auto border-b border-slate-100 px-4 py-3 text-xs text-slate-600">
                    <h3 className="break-words text-sm font-bold text-slate-900">{mail.subject || '(no subject)'}</h3>
                    <p className="mt-1 break-words"><b className="text-slate-800">{mail.from.map(full).join(', ')}</b> <span className="whitespace-nowrap text-slate-500">{when(mail.at, true)}</span></p>
                    <p className="break-words">To: {mail.to.map(full).join(', ') || '-'}{mail.cc.length > 0 && ` · Cc: ${mail.cc.map(full).join(', ')}`}</p>
                    {mail.attachments.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {mail.attachments.map((a) => (
                          <button key={a.part} type="button" disabled={!!busyPart} onClick={() => void download(a.part, a.name)} title={`Download ${a.name}`} className={`${tool} max-w-full !py-1`}>
                            {busyPart === a.part ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <Download className="h-3.5 w-3.5 shrink-0 text-blue-600" />}<span className="min-w-0 truncate">{a.name}</span><span className="shrink-0 font-normal text-slate-500">{size(a.size)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {blocked && <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-[11px] text-amber-900">Pictures from the internet are hidden, because they can tell the sender that you opened the mail.<button type="button" onClick={() => setPictures(true)} className="font-bold underline">Show pictures</button></div>}
                  {mail.html
                    ? <iframe title="Mail" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={frame} className="min-h-0 w-full flex-1 border-0 bg-white" />
                    : <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 font-sans text-[13px] leading-relaxed text-slate-800">{mail.text || '(no text)'}</pre>}
                  {mail.cut && <p className="border-t border-slate-100 px-4 py-1.5 text-[11px] text-slate-500">This mail is very long, so only its first part is shown. Open it in your mail app to read all of it.</p>}
                </>}
              </>
            )}
          </div>
        </div>
      )}

      {/* writing a mail */}
      {draft && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4">
          <div role="dialog" aria-label="New mail" className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl">
            <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
              <PenSquare className="h-4 w-4 shrink-0 text-blue-600" />
              <span className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900">New mail <span className="text-xs font-normal text-slate-500">from {acc.email}</span></span>
              <button type="button" onClick={closeDraft} disabled={sending} aria-label="Close" className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-4">
              {([['to', 'To', 'name@company.com (several: separate with commas)'], ['cc', 'Cc', 'optional'], ['subject', 'Subject', '']] as const).map(([k, label, hint]) => (
                <label key={k} className="flex items-center gap-2"><span className="w-14 shrink-0 text-xs font-semibold text-slate-500">{label}</span>
                  <input value={draft[k]} placeholder={hint} autoFocus={k === 'to' && !draft.to} onChange={(e) => { const v = e.target.value; setDraft((d) => d && { ...d, [k]: v }); }} className={field} /></label>
              ))}
              <textarea value={draft.body} aria-label="Message" onChange={(e) => { const v = e.target.value; setDraft((d) => d && { ...d, body: v }); }} placeholder="Write your message"
                ref={(el) => { if (el && draft.in_reply_to && !el.dataset.ready) { el.dataset.ready = '1'; el.focus(); el.setSelectionRange(0, 0); } }}
                className={`${field} min-h-[14rem] leading-relaxed sm:min-h-[18rem]`} />
              {draft.files.length > 0 && <div className="flex flex-wrap gap-1.5">{draft.files.map((f, i) => (
                <span key={`${f.name}-${i}`} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700"><Paperclip className="h-3 w-3 shrink-0" /><span className="min-w-0 truncate">{f.name}</span><span className="shrink-0 text-slate-500">{size(f.size)}</span>
                  <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setDraft((d) => d && { ...d, files: d.files.filter((_, n) => n !== i) })} className="shrink-0 text-slate-400 hover:text-red-600"><X className="h-3 w-3" /></button></span>
              ))}</div>}
              {sendError && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{sendError}</p>}
            </div>
            <div className="flex items-center gap-2 border-t border-slate-200 px-4 py-3">
              <button type="button" onClick={() => void send()} disabled={sending || !draft.to.trim() || !draft.subject.trim() || !draft.body.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-50">
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Send
              </button>
              <label className={`${tool} cursor-pointer !py-2`}><Paperclip className="h-3.5 w-3.5" />Attach files<input type="file" multiple className="hidden" onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} /></label>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
