// Send one WhatsApp message or one e-mail to many people at once: ticked CRM leads, or ticked companies.
//  - WhatsApp: the WhatsApp module's Broadcast (company number, sent a few seconds apart, live progress).
//  - E-mail: one e-mail to each person (they never see each other's address), from the mail ID chosen here,
//    the same sender as "Send to Client". {{name}} becomes each person's name in both.

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Mail, MessageCircle, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { API_BASE } from '@/retail/api';
import { sendWhatsAppFile, waApi, waChatId, type WaTemplate } from '@/lib/whatsapp';
import { blobBase64, linkLines, SHARE_INLINE_BYTES, type ShareFile } from '@/lib/shareMedia';

export interface BulkPerson {
  /** the lead id or the company name: handed back in onDone */
  key: string;
  name: string;
  phone?: string;
  emails?: string[];
}
export type BulkChannel = 'whatsapp' | 'email';

const digits = (p?: string) => String(p || '').replace(/\D/g, '');
const hasPhone = (p: BulkPerson) => digits(p.phone).length >= 10;
const mails = (p: BulkPerson) => [...new Set((p.emails || []).map(e => e.trim()).filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))].slice(0, 20);
const fill = (text: string, name: string) => text.replace(/\{\{\s*name\s*\}\}/gi, name.trim() || 'Sir/Madam');

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token || '';
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export function BulkSendModal({ channel, people, companyId, senderName, canWhatsApp = true, files = [], onClose, onDone }: {
  channel: BulkChannel;
  /** Library images / videos to send with the message (WhatsApp: as photos / videos; e-mail: attached). Big ones go as links. */
  files?: ShareFile[];
  people: BulkPerson[];
  companyId: string | null | undefined;
  /** the company's name, for the e-mail sender and the default text */
  senderName: string;
  /** may start a WhatsApp broadcast (WhatsApp module, approve) */
  canWhatsApp?: boolean;
  onClose: () => void;
  /** after sending: who it went to (e.g. to note it on each lead's timeline) */
  onDone?: (sentTo: BulkPerson[], channel: BulkChannel, text: string) => void | Promise<void>;
}) {
  const wa = channel === 'whatsapp';
  const ready = useMemo(() => people.filter(p => (wa ? hasPhone(p) : mails(p).length > 0)), [people, wa]);
  const missing = useMemo(() => people.filter(p => !(wa ? hasPhone(p) : mails(p).length > 0)), [people, wa]);

  const [text, setText] = useState(() => `Hello {{name}},\n\n\n\nRegards,\n${senderName}`);
  const [subject, setSubject] = useState(() => `A message from ${senderName}`);
  const [delay, setDelay] = useState(8);
  const [templates, setTemplates] = useState<WaTemplate[]>([]);
  const [senders, setSenders] = useState<{ id: string; email: string }[] | null>(null);
  const [fromId, setFromId] = useState('');
  const [ownMail, setOwnMail] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // WhatsApp: the broadcast batches and their progress; e-mail: how many went / failed
  const [run, setRun] = useState<{ batches: string[]; total: number; skipped: string[] } | null>(null);
  const [progress, setProgress] = useState<{ sent: number; failed: number; pending: number; done: boolean } | null>(null);
  const [mailDone, setMailDone] = useState<{ sent: number; failed: { name: string; why: string }[]; total: number; finished: boolean } | null>(null);

  // WhatsApp templates / the mail IDs this person may send from
  useEffect(() => {
    let gone = false;
    if (wa) {
      waApi<{ templates: WaTemplate[] }>(companyId, 'templates').then(j => { if (!gone) setTemplates(j.templates || []); }).catch(() => {});
    } else {
      void (async () => {
        try {
          const r = await fetch(`${API_BASE}/api/adviser-mail/status`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ company_id: companyId }) });
          const j = await r.json().catch(() => ({}));
          if (gone) return;
          const boxes: { id: string; email: string }[] = Array.isArray(j.mailboxes) ? j.mailboxes : [];
          setSenders(boxes); setFromId(boxes[0]?.id || ''); setOwnMail(j.mail?.smtp_user || '');
        } catch { if (!gone) setSenders([]); }
      })();
    }
    return () => { gone = true; };
  }, [wa, companyId]);

  // progress of the WhatsApp broadcast
  useEffect(() => {
    if (!run) return;
    let live = true;
    let t = 0;
    const tick = async () => {
      try {
        const all = await Promise.all(run.batches.map(id => waApi<{ status: string; progress: { sent: number; failed: number; pending: number } }>(companyId, 'batch', { query: { id } })));
        if (!live) return;
        const p = all.reduce((a, b) => ({ sent: a.sent + b.progress.sent, failed: a.failed + b.progress.failed, pending: a.pending + b.progress.pending }), { sent: 0, failed: 0, pending: 0 });
        const done = all.every(b => /completed|failed|cancelled|partial/i.test(b.status));
        setProgress({ ...p, done });
        if (done) window.clearInterval(t);
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : String(e)); }
    };
    void tick();
    t = window.setInterval(() => void tick(), 5000);
    return () => { live = false; window.clearInterval(t); };
  }, [run, companyId]);

  // with files the broadcast API (text only) cannot be used: each person gets the photos / videos one after another
  const sendWhatsAppFiles = async () => {
    if (!confirm(`Send ${files.length} file${files.length === 1 ? '' : 's'} by WhatsApp to ${ready.length} ${ready.length === 1 ? 'person' : 'people'}? Keep this window open until it finishes (about ${delay} s between people).`)) return;
    setBusy(true); setErr('');
    const inline = files.filter(f => f.blob);
    const failed: { name: string; why: string }[] = [];
    const sentTo: BulkPerson[] = [];
    setMailDone({ sent: 0, failed: [], total: ready.length, finished: false });
    for (let i = 0; i < ready.length; i++) {
      const p = ready[i];
      try {
        const chatId = waChatId(p.phone || '');
        const msg = (fill(text, p.name).trim() + linkLines(files)).trim();
        const captionFits = msg.length <= 1000;
        if (msg && (!inline.length || !captionFits)) await waApi(companyId, 'send', { method: 'POST', body: { to: chatId, text: msg } });
        for (let j = 0; j < inline.length; j++) {
          const f = inline[j];
          await sendWhatsAppFile(companyId, chatId, new File([f.blob!], f.name, { type: f.mime }), j === 0 && captionFits ? msg : '');
        }
        sentTo.push(p);
      } catch (e) { failed.push({ name: p.name, why: e instanceof Error ? e.message : String(e) }); }
      setMailDone({ sent: sentTo.length, failed: [...failed], total: ready.length, finished: false });
      if (i < ready.length - 1) await new Promise(res => setTimeout(res, delay * 1000 * (0.8 + Math.random() * 0.4)));
    }
    setMailDone({ sent: sentTo.length, failed, total: ready.length, finished: true });
    if (sentTo.length) await onDone?.(sentTo, 'whatsapp', text);
    setBusy(false);
  };

  const sendWhatsApp = async () => {
    if (files.length) { await sendWhatsAppFiles(); return; }
    if (!text.trim()) { setErr('Type the message.'); return; }
    if (!confirm(`Send this WhatsApp message to ${ready.length} ${ready.length === 1 ? 'person' : 'people'}? It goes out slowly (about ${delay} s apart) to protect the number.`)) return;
    setBusy(true); setErr('');
    try {
      const res = await waApi<{ batches: string[]; total: number; skipped: string[] }>(companyId, 'bulk', {
        method: 'POST', body: { recipients: ready.map(p => ({ name: p.name, phone: p.phone })), text, delayMs: delay * 1000 },
      });
      setRun(res);
      await onDone?.(ready, 'whatsapp', text);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const sendEmail = async () => {
    if (!subject.trim() || !text.trim()) { setErr('Type the subject and the message.'); return; }
    if (senders && !senders.length && !ownMail) { setErr('No e-mail is connected for you yet. Add your mail ID on the Email Integration page first.'); return; }
    if (!confirm(`Send this e-mail to ${ready.length} ${ready.length === 1 ? 'company / lead' : 'companies / leads'}? Each one gets its own e-mail.`)) return;
    setBusy(true); setErr('');
    const failed: { name: string; why: string }[] = [];
    const sentTo: BulkPerson[] = [];
    setMailDone({ sent: 0, failed: [], total: ready.length, finished: false });
    const headers = await authHeaders();
    // files attached while they fit (about 3 MB together, the server's request limit); the rest go as links
    const attach: { filename: string; base64: string; contentType: string }[] = [];
    const linked: ShareFile[] = [];
    let used = 0;
    for (const f of files) {
      if (f.blob && used + f.blob.size <= SHARE_INLINE_BYTES) { attach.push({ filename: f.name, base64: await blobBase64(f.blob), contentType: f.mime }); used += f.blob.size; }
      else linked.push(f);
    }
    const links = linkLines(linked, true);
    for (const p of ready) {
      try {
        const r = await fetch(`${API_BASE}/api/quote/send-email`, {
          method: 'POST', headers,
          body: JSON.stringify({
            orgName: senderName, companyName: senderName, to: mails(p), cc: [], subject: fill(subject, p.name), message: fill(text, p.name) + links,
            noAttachment: true, files: attach, company_id: companyId, account_id: fromId || undefined,
          }),
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.ok) sentTo.push(p);
        else {
          failed.push({ name: p.name, why: j.error || `error ${r.status}` });
          // no mail connected / too many this hour: the rest would fail the same way
          if (j.needConnect || r.status === 429) {
            for (const rest of ready.slice(ready.indexOf(p) + 1)) failed.push({ name: rest.name, why: 'not sent (stopped)' });
            setMailDone({ sent: sentTo.length, failed: [...failed], total: ready.length, finished: true });
            break;
          }
        }
      } catch (e) { failed.push({ name: p.name, why: e instanceof Error ? e.message : String(e) }); }
      setMailDone({ sent: sentTo.length, failed: [...failed], total: ready.length, finished: false });
    }
    setMailDone({ sent: sentTo.length, failed, total: ready.length, finished: true });
    if (sentTo.length) await onDone?.(sentTo, 'email', text);
    setBusy(false);
  };

  const started = Boolean(run || mailDone);
  const Icon = wa ? MessageCircle : Mail;

  return createPortal(
    <div className="fixed inset-0 z-[96] flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={() => !busy && onClose()}>
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
          <span className={`grid size-8 place-items-center rounded-lg text-white ${wa ? 'bg-emerald-600' : 'bg-blue-600'}`}><Icon size={16} /></span>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-slate-900">{wa ? 'Send WhatsApp' : 'Send e-mail'} to {ready.length} {ready.length === 1 ? 'recipient' : 'recipients'}</h3>
            <p className="text-xs text-slate-500">{wa ? 'From the company WhatsApp number, one after another.' : 'Each one gets their own e-mail; they do not see each other.'} {'{{name}}'} becomes each name.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close"><X size={18} /></button>
        </div>

        <div className="space-y-3 overflow-y-auto px-4 py-3">
          {files.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">
              <b>{files.length} file{files.length === 1 ? '' : 's'}</b> go with it: {files.map(f => f.name).join(', ')}
              {files.some(f => !f.blob) && <div className="mt-0.5 text-amber-700">Too big to send as a file ({files.filter(f => !f.blob).map(f => f.name).join(', ')}): a download link (7 days) is added to the message instead.</div>}
            </div>
          )}
          <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
            {ready.map(p => (
              <span key={p.key} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700" title={wa ? p.phone : mails(p).join(', ')}>{p.name}</span>
            ))}
          </div>
          {missing.length > 0 && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
              Left out, no {wa ? 'mobile number' : 'e-mail'} saved ({missing.length}): {missing.slice(0, 12).map(p => p.name).join(', ')}{missing.length > 12 ? ` and ${missing.length - 12} more` : ''}
            </p>
          )}

          {wa && !canWhatsApp && <p className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">Your account may not send WhatsApp broadcasts (WhatsApp menu, Approve permission). Ask your administrator.</p>}

          {!wa && (
            <>
              <label className="block text-xs font-semibold text-slate-600">From (your mail ID)
                {senders === null ? <p className="mt-1 text-xs font-normal text-slate-400">Checking your mail IDs…</p>
                  : senders.length ? (
                    <select value={fromId} onChange={e => setFromId(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-2 text-sm font-normal">
                      {senders.map(m => <option key={m.id} value={m.id}>{m.email}</option>)}
                    </select>
                  ) : ownMail ? <p className="mt-1 text-sm font-normal text-slate-700">{ownMail}</p>
                    : <p className="mt-1 text-xs font-normal text-rose-600">No e-mail connected for you yet: add your mail ID on the Email Integration page.</p>}
              </label>
              <label className="block text-xs font-semibold text-slate-600">Subject
                <input value={subject} onChange={e => setSubject(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-2 text-sm font-normal" />
              </label>
            </>
          )}

          {wa && templates.length > 0 && (
            <select onChange={e => { const t = templates.find(x => x.id === e.target.value); if (t) setText(t.body); }} defaultValue="" className="h-9 w-full rounded-lg border border-slate-200 px-2 text-sm">
              <option value="" disabled>Use a saved template…</option>
              {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          <label className="block text-xs font-semibold text-slate-600">Message
            <textarea value={text} onChange={e => setText(e.target.value)} rows={8} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm font-normal" />
          </label>
          {wa && (
            <>
              <label className="flex items-center gap-2 text-xs text-slate-600">Gap between messages
                <select value={delay} onChange={e => setDelay(Number(e.target.value))} className="h-8 rounded-lg border border-slate-200 px-2 text-xs">{[5, 8, 15, 30, 60].map(s => <option key={s} value={s}>{s} seconds</option>)}</select>
              </label>
              <p className="rounded-lg border border-amber-100 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-700">Send only to people who know your business. Many messages to strangers can get the number blocked by WhatsApp.</p>
            </>
          )}
          {!wa && <p className="text-[11px] text-slate-500">At most 60 e-mails an hour from one person, to keep your mail ID from being marked as spam.</p>}

          {run && (
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
              {progress ? <>Sent <b>{progress.sent}</b> of {run.total}{progress.failed ? <> · <span className="text-rose-600">{progress.failed} failed</span></> : null}{progress.done ? ' · finished' : ' · sending…'}</> : 'Starting…'}
              {run.skipped.length > 0 && <div className="mt-1 text-amber-700">Skipped (not a valid number): {run.skipped.join(', ')}</div>}
            </div>
          )}
          {mailDone && (
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
              Sent <b>{mailDone.sent}</b> of {mailDone.total}{mailDone.failed.length ? <> · <span className="text-rose-600">{mailDone.failed.length} not sent</span></> : null}{mailDone.finished ? ' · finished' : ' · sending…'}
              {mailDone.failed.slice(0, 8).map(f => <div key={f.name} className="mt-0.5 text-rose-600">{f.name}: {f.why}</div>)}
            </div>
          )}
          {err && <p className="text-xs font-semibold text-rose-600">{err}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
          <button type="button" onClick={onClose} disabled={busy} className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">{started ? 'Close' : 'Cancel'}</button>
          {!started && (
            <button type="button" disabled={busy || !ready.length || (wa && !canWhatsApp)} onClick={() => void (wa ? sendWhatsApp() : sendEmail())}
              className={`inline-flex h-9 items-center gap-2 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-50 ${wa ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-blue-600 hover:bg-blue-700'}`}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Icon size={15} />} Send to {ready.length}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
