// WhatsApp: the company's numbers (QR linking), chats, bulk send, templates, auto-replies,
// groups and contacts. Runs on the self-hosted OpenWA gateway through our server (src/lib/whatsapp.ts).

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, MessageCircle, Plus, QrCode, RefreshCw, Send, Trash2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { getWaLine, setWaLine, waApi, waPhone, type WaNumber, type WaTemplate } from '@/lib/whatsapp';
import { WaChats } from './WaChats';
import { WaAutoReplies, WaContacts, WaGroups } from './WaManage';

type Tab = 'chats' | 'bulk' | 'templates' | 'auto' | 'groups' | 'contacts' | 'numbers';
const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  ready: { label: 'Connected', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  qr_ready: { label: 'Scan the QR code', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  initializing: { label: 'Starting…', cls: 'bg-slate-50 text-slate-600 border-slate-200' },
  authenticating: { label: 'Linking…', cls: 'bg-slate-50 text-slate-600 border-slate-200' },
  created: { label: 'Not linked', cls: 'bg-slate-50 text-slate-600 border-slate-200' },
  disconnected: { label: 'Disconnected', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  action_required: { label: 'Needs attention', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  failed: { label: 'Failed', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
};
const statusOf = (s?: string) => STATUS_LABEL[s || 'created'] || STATUS_LABEL.created;
const lineLabel = (n: WaNumber) => (n.line ? n.line.replace(/-/g, ' ') : 'Main number');

export function WhatsAppPage() {
  const { company, canDo } = useAuth();
  const companyId = company?.id ?? null;
  const can = { send: canDo('whatsapp', 'create'), templates: canDo('whatsapp', 'edit'), admin: canDo('whatsapp', 'approve') };
  const [tab, setTab] = useState<Tab>('chats');
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [numbers, setNumbers] = useState<WaNumber[]>([]);
  const [line, setLine] = useState(getWaLine());
  const [err, setErr] = useState('');
  const [openChat, setOpenChat] = useState('');

  const loadNumbers = useCallback(async () => {
    try {
      const j = await waApi<{ configured: boolean; numbers: WaNumber[] }>(companyId, 'numbers');
      setConfigured(j.configured); setNumbers(j.numbers); setErr('');
      // the chosen number was removed: fall back to the first one
      if (j.numbers.length && !j.numbers.some((n) => n.line === getWaLine())) { setWaLine(j.numbers[0].line); setLine(j.numbers[0].line); }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setConfigured(false); }
  }, [companyId]);
  useEffect(() => { void loadNumbers(); }, [loadNumbers]);

  const current = numbers.find((n) => n.line === line) || null;
  const ready = current?.status === 'ready';
  useEffect(() => { if (configured && !numbers.some((n) => n.status === 'ready') && can.admin) setTab('numbers'); }, [configured, numbers, can.admin]);
  const pick = (l: string) => { setWaLine(l); setLine(l); };
  const toChat = (chatId: string) => { setOpenChat(chatId); setTab('chats'); };

  const st = statusOf(current?.status);
  return (
    <div className="p-3 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center"><MessageCircle size={20} className="text-emerald-600" /></div>
        <div className="flex-1 min-w-0">
          <h1 className="text-lg font-bold text-slate-800">WhatsApp</h1>
          <p className="text-xs text-slate-500">Chat with customers, send documents and broadcast from the company's WhatsApp numbers.</p>
        </div>
        {numbers.length > 1 && (
          <select value={line} onChange={(e) => pick(e.target.value)} className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700" aria-label="WhatsApp number">
            {numbers.map((n) => <option key={n.line} value={n.line}>{lineLabel(n)}{n.phone ? ` · ${waPhone(n.phone)}` : ''}</option>)}
          </select>
        )}
        {current && <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${st.cls}`}>{st.label}{ready && current.phone ? ` · ${waPhone(current.phone)}` : ''}</span>}
        <button onClick={() => void loadNumbers()} className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 flex items-center gap-1"><RefreshCw size={13} />Refresh</button>
      </div>

      {err && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{err}</div>}
      {configured === false && !err && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          WhatsApp is not set up on the server yet. Your administrator needs to run the WhatsApp service and add its address and key to the server settings.
        </div>
      )}

      {configured && (
        <>
          <div className="flex gap-1 overflow-x-auto">
            {([['chats', 'Chats'], ['bulk', 'Bulk send'], ['templates', 'Templates'], ['auto', 'Auto-replies'], ['groups', 'Groups'], ['contacts', 'Contacts'], ['numbers', `Numbers (${numbers.length})`]] as [Tab, string][]).map(([k, label]) => (
              <button key={k} onClick={() => setTab(k)} className={`h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap ${tab === k ? 'bg-slate-800 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}>{label}</button>
            ))}
          </div>
          {tab === 'numbers' && <NumbersTab companyId={companyId} numbers={numbers} current={line} canAdmin={can.admin} onPick={pick} onChange={loadNumbers} />}
          {tab !== 'numbers' && !ready && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">
              {current ? `${lineLabel(current)} is not connected.` : 'No WhatsApp number is linked.'}{' '}
              {can.admin ? <button onClick={() => setTab('numbers')} className="font-semibold text-emerald-700 underline">Link the number</button> : 'Ask your Company Admin to link the company number.'}
            </div>
          )}
          {ready && (
            <div key={line}>
              {tab === 'chats' && <WaChats companyId={companyId} can={{ send: can.send, admin: can.admin }} openChatId={openChat} onOpened={() => setOpenChat('')} />}
              {tab === 'bulk' && (can.admin ? <BulkTab companyId={companyId} /> : <NoAccess what="send in bulk" />)}
              {tab === 'templates' && <TemplatesTab companyId={companyId} canEdit={can.templates} />}
              {tab === 'auto' && <WaAutoReplies companyId={companyId} canEdit={can.templates} />}
              {tab === 'groups' && <WaGroups companyId={companyId} canAdmin={can.admin} onOpenChat={toChat} />}
              {tab === 'contacts' && <WaContacts companyId={companyId} canAdmin={can.admin} canSend={can.send} onOpenChat={toChat} />}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const NoAccess = ({ what }: { what: string }) => <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">You do not have permission to {what}. Ask your Company Admin.</div>;

// ---------------------------------------------------------------- the company's numbers
function NumbersTab({ companyId, numbers, current, canAdmin, onPick, onChange }: { companyId: string | null; numbers: WaNumber[]; current: string; canAdmin: boolean; onPick: (line: string) => void; onChange: () => Promise<void> }) {
  const [adding, setAdding] = useState('');
  const [linking, setLinking] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const hasMain = numbers.some((n) => n.line === '');

  const add = () => {
    const slug = adding.trim().toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 7);
    if (!slug) { setErr('Give the number a short name, e.g. "sales" or "service".'); return; }
    if (numbers.some((n) => n.line === slug)) { setErr('A number with that name already exists.'); return; }
    setAdding(''); setErr(''); setLinking(slug);
  };
  const unlink = async (n: WaNumber) => {
    if (!confirm(`Unlink ${lineLabel(n)} from Argus? Chats stay on the phone.`)) return;
    try { await waApi(companyId, 'logout', { method: 'POST', line: n.line }); await onChange(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  const remove = async (n: WaNumber) => {
    if (!confirm(`Remove ${lineLabel(n)} from Argus completely? Its templates and auto-replies are removed too.`)) return;
    try { await waApi(companyId, 'remove-number', { method: 'POST', line: n.line }); await onChange(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <div className="space-y-3 max-w-3xl">
      <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
        {!numbers.length && <div className="p-4 text-sm text-slate-500">No number yet.{canAdmin ? ' Link the company number below.' : ' Ask your Company Admin to link the company number.'}</div>}
        {numbers.map((n) => {
          const st = statusOf(n.status);
          return (
            <div key={n.line} className="flex flex-wrap items-center gap-2 p-3">
              <input type="radio" checked={current === n.line} onChange={() => onPick(n.line)} title="Use this number" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-slate-800 capitalize">{lineLabel(n)}</div>
                <div className="text-[11px] text-slate-500">{n.phone ? `${waPhone(n.phone)}${n.name ? ` · ${n.name}` : ''}` : 'Not linked yet'}{n.error && n.status !== 'ready' ? ` · ${n.error}` : ''}</div>
              </div>
              <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${st.cls}`}>{st.label}</span>
              {canAdmin && n.status !== 'ready' && <button onClick={() => setLinking(n.line)} className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1"><QrCode size={13} />Link</button>}
              {canAdmin && n.status === 'ready' && <button onClick={() => void unlink(n)} className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700">Unlink</button>}
              {canAdmin && <button onClick={() => void remove(n)} className="p-1.5 text-rose-500" title="Remove"><Trash2 size={14} /></button>}
            </div>
          );
        })}
      </div>

      {canAdmin && linking === null && (
        <div className="rounded-xl border border-slate-200 bg-white p-3 flex flex-wrap items-center gap-2">
          {!hasMain
            ? <button onClick={() => setLinking('')} className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-semibold flex items-center gap-2"><QrCode size={15} />Link the main company number</button>
            : <>
                <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder='Another number: a short name, e.g. "service" (7 letters max)' className="h-9 flex-1 min-w-[220px] rounded-lg border border-slate-200 px-2 text-sm" />
                <button onClick={add} className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-semibold flex items-center gap-1"><Plus size={15} />Add number</button>
              </>}
        </div>
      )}
      {linking !== null && <LinkNumber companyId={companyId} line={linking} onDone={async () => { setLinking(null); onPick(linking); await onChange(); }} onCancel={async () => { setLinking(null); await onChange(); }} />}
      {err && <p className="text-xs text-rose-600">{err}</p>}
    </div>
  );
}

function LinkNumber({ companyId, line, onDone, onCancel }: { companyId: string | null; line: string; onDone: () => void; onCancel: () => void }) {
  const [qr, setQr] = useState('');
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    let timer = 0;
    // fetch the QR every 3 s until the phone is linked (runs alongside starting the number)
    const tick = async () => {
      try {
        const j = await waApi<{ status: string; qrCode: string }>(companyId, 'qr', { line });
        if (!live) return;
        setStatus(j.status); if (j.qrCode) { setQr(j.qrCode); setErr(''); }
        if (j.status === 'ready') { window.clearInterval(timer); onDone(); }
      } catch (e) {
        // "no number yet" is normal for the first second while it is being created
        if (live && !/No WhatsApp number is linked/i.test(e instanceof Error ? e.message : '')) setErr(e instanceof Error ? e.message : String(e));
      }
    };
    (async () => {
      try {
        const j = await waApi<{ session: { status: string } }>(companyId, 'connect', { method: 'POST', line });
        if (!live) return;
        setStatus(j.session.status);
        if (j.session.status === 'ready') { onDone(); return; }
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : String(e)); }
      if (!live) return;
      void tick();
      timer = window.setInterval(() => void tick(), 3000);
    })();
    return () => { live = false; window.clearInterval(timer); };
  }, [companyId, line]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="rounded-xl border border-emerald-200 bg-white p-4 space-y-3">
      <div className="text-sm font-bold text-slate-800">Link {line ? `"${line.replace(/-/g, ' ')}"` : 'the main company number'}</div>
      <ol className="text-xs text-slate-600 list-decimal pl-4 space-y-1">
        <li>On that phone, open <b>WhatsApp → ⋮ (or Settings) → Linked devices → Link a device</b>.</li>
        <li>Point the phone at the QR code below. It connects in a few seconds.</li>
      </ol>
      <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-2 py-1.5">Use a business number. Sending too many messages to people who have not saved your number can get the number blocked by WhatsApp.</p>
      <div className="flex flex-col items-center gap-2 py-2">
        {qr ? <img src={qr} alt="WhatsApp QR code" className="w-64 h-64 rounded-lg border border-slate-200" /> : <div className="w-64 h-64 rounded-lg border border-dashed border-slate-300 flex items-center justify-center text-xs text-slate-400"><Loader2 size={16} className="animate-spin mr-1" />Preparing the QR code…</div>}
        <div className="text-xs text-slate-500">{statusOf(status).label} · the code refreshes by itself</div>
        <button onClick={onCancel} className="text-xs text-slate-500 underline">Cancel</button>
      </div>
      {err && <p className="text-xs text-rose-600">{err}</p>}
      {status === 'ready' && <p className="text-xs text-emerald-700 flex items-center gap-1"><CheckCircle2 size={13} />Connected.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- bulk send
interface Recipient { name: string; phone: string }
function BulkTab({ companyId }: { companyId: string | null }) {
  const [templates, setTemplates] = useState<WaTemplate[]>([]);
  const [text, setText] = useState('Hello {{name}},\n\n');
  const [pasted, setPasted] = useState('');
  const [customers, setCustomers] = useState<Recipient[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [cq, setCq] = useState('');
  const [delay, setDelay] = useState(8);
  const [run, setRun] = useState<{ batches: string[]; total: number; skipped: string[] } | null>(null);
  const [progress, setProgress] = useState<{ sent: number; failed: number; pending: number; done: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    void waApi<{ templates: WaTemplate[] }>(companyId, 'templates').then((j) => setTemplates(j.templates)).catch(() => {});
    void supabase.from('cnc_customers').select('id,name,contact,phone').order('name').limit(2000).then(({ data }) => {
      setCustomers(((data || []) as { name: string; contact: string | null; phone: string | null }[])
        .filter((c) => String(c.phone || '').replace(/\D/g, '').length >= 10)
        .map((c) => ({ name: c.contact || c.name, phone: String(c.phone) })));
    });
  }, [companyId]);

  const pastedList: Recipient[] = useMemo(() => pasted.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = l.match(/^(.*?)[,\t;]\s*([+\d][\d\s-]{8,})$/);
    return m ? { name: m[1].trim(), phone: m[2] } : { name: '', phone: l };
  }), [pasted]);
  const recipients = useMemo(() => [...pastedList, ...customers.filter((c) => picked.has(c.phone))], [pastedList, customers, picked]);
  const cShown = customers.filter((c) => !cq.trim() || `${c.name} ${c.phone}`.toLowerCase().includes(cq.trim().toLowerCase())).slice(0, 300);

  // progress of the running broadcast
  useEffect(() => {
    if (!run) return;
    let live = true;
    let t = 0;
    const tick = async () => {
      try {
        const all = await Promise.all(run.batches.map((id) => waApi<{ status: string; progress: { sent: number; failed: number; pending: number } }>(companyId, 'batch', { query: { id } })));
        if (!live) return;
        const p = all.reduce((a, b) => ({ sent: a.sent + b.progress.sent, failed: a.failed + b.progress.failed, pending: a.pending + b.progress.pending }), { sent: 0, failed: 0, pending: 0 });
        const done = all.every((b) => /completed|failed|cancelled|partial/i.test(b.status));
        setProgress({ ...p, done });
        if (done) window.clearInterval(t);
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : String(e)); }
    };
    void tick();
    t = window.setInterval(() => void tick(), 5000);
    return () => { live = false; window.clearInterval(t); };
  }, [run, companyId]);

  const start = async () => {
    if (!recipients.length) { setErr('Add at least one person.'); return; }
    if (!text.trim()) { setErr('Type the message.'); return; }
    if (!confirm(`Send this message to ${recipients.length} people? It goes out slowly (about ${delay} s apart) to protect the number.`)) return;
    setBusy(true); setErr(''); setProgress(null);
    try { setRun(await waApi(companyId, 'bulk', { method: 'POST', body: { recipients, text, delayMs: delay * 1000 } })); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
        <div className="text-sm font-bold text-slate-800">1. Who gets it</div>
        <label className="block text-xs text-slate-600">Paste numbers, one per line (<i>name, number</i> or just the number)
          <textarea value={pasted} onChange={(e) => setPasted(e.target.value)} rows={4} placeholder={'Ravi, 98765 43210\n9123456789'} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
        </label>
        <div className="text-xs text-slate-600">or pick customers from the company library ({customers.length} with a mobile number)</div>
        <div className="flex gap-1">
          <input value={cq} onChange={(e) => setCq(e.target.value)} placeholder="Search customers" className="flex-1 h-8 rounded-lg border border-slate-200 px-2 text-xs" />
          <button onClick={() => setPicked(new Set(cShown.map((c) => c.phone)))} className="h-8 px-2 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600">Pick shown</button>
          <button onClick={() => setPicked(new Set())} className="h-8 px-2 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600">Clear</button>
        </div>
        <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-100 divide-y divide-slate-50">
          {cShown.map((c) => (
            <label key={c.phone + c.name} className="flex items-center gap-2 px-2 py-1 text-xs">
              <input type="checkbox" checked={picked.has(c.phone)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(c.phone); else n.delete(c.phone); return n; })} />
              <span className="flex-1 truncate">{c.name}</span><span className="text-slate-400">{c.phone}</span>
            </label>
          ))}
          {!cShown.length && <div className="p-3 text-center text-[11px] text-slate-400">No customers with a mobile number.</div>}
        </div>
        <div className="text-xs font-semibold text-slate-700">{recipients.length} people selected</div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
        <div className="text-sm font-bold text-slate-800">2. The message</div>
        {templates.length > 0 && (
          <select onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); if (t) setText(t.body); }} defaultValue="" className="w-full h-8 rounded-lg border border-slate-200 px-2 text-xs">
            <option value="" disabled>Use a saved template…</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
        <p className="text-[11px] text-slate-500"><b>{'{{name}}'}</b> becomes each person's name ("Sir/Madam" when there is none).</p>
        <label className="flex items-center gap-2 text-xs text-slate-600">Gap between messages
          <select value={delay} onChange={(e) => setDelay(Number(e.target.value))} className="h-8 rounded-lg border border-slate-200 px-2 text-xs">{[5, 8, 15, 30, 60].map((s) => <option key={s} value={s}>{s} seconds</option>)}</select>
        </label>
        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-2 py-1.5">Send only to people who know your business. Many messages to strangers can get the number blocked by WhatsApp.</p>
        <button disabled={busy || (!!run && !progress?.done)} onClick={() => void start()} className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-semibold flex items-center gap-2 disabled:opacity-60">{busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}Send to {recipients.length}</button>
        {run && (
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
            {progress ? <>Sent <b>{progress.sent}</b> of {run.total}{progress.failed ? <> · <span className="text-rose-600">{progress.failed} failed</span></> : null}{progress.done ? ' · finished' : ' · sending…'}</> : 'Starting…'}
            {run.skipped.length > 0 && <div className="mt-1 text-amber-700">Skipped (not a valid number): {run.skipped.join(', ')}</div>}
          </div>
        )}
        {err && <p className="text-xs text-rose-600">{err}</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- templates
function TemplatesTab({ companyId, canEdit }: { companyId: string | null; canEdit: boolean }) {
  const [list, setList] = useState<WaTemplate[]>([]);
  const [edit, setEdit] = useState<WaTemplate | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try { const j = await waApi<{ templates: WaTemplate[] }>(companyId, 'templates'); setList(j.templates); setErr(''); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }, [companyId]);
  useEffect(() => { void load(); }, [load]);
  const save = async () => {
    if (!edit) return;
    try { await waApi(companyId, 'templates', { method: edit.id ? 'PUT' : 'POST', body: { id: edit.id, name: edit.name, body: edit.body } }); setEdit(null); await load(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  const remove = async (t: WaTemplate) => {
    if (!confirm(`Delete the template "${t.name}"?`)) return;
    try { await waApi(companyId, 'templates', { method: 'DELETE', body: { id: t.id } }); await load(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 max-w-3xl">
      <div className="flex items-center gap-2">
        <div className="text-sm font-bold text-slate-800 flex-1">Message templates</div>
        {canEdit && <button onClick={() => setEdit({ id: '', name: '', body: 'Hello {{name}},\n\n' })} className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1"><Plus size={13} />New template</button>}
      </div>
      {edit && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-2 space-y-2">
          <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Template name (e.g. Payment reminder)" className="w-full h-8 rounded-lg border border-slate-200 px-2 text-xs" />
          <textarea value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} rows={6} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
          <div className="text-[11px] text-slate-500">Use <b>{'{{name}}'}</b> for the person's name.</div>
          <div className="flex gap-2"><button onClick={() => void save()} className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold">Save</button><button onClick={() => setEdit(null)} className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600">Cancel</button></div>
        </div>
      )}
      {!list.length && !edit && <div className="p-4 text-center text-xs text-slate-400">No templates yet.</div>}
      <div className="divide-y divide-slate-100">
        {list.map((t) => (
          <div key={t.id} className="py-2 flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-800">{t.name}</div>
              <div className="text-xs text-slate-600 whitespace-pre-wrap line-clamp-3">{t.body}</div>
            </div>
            {canEdit && <button onClick={() => setEdit(t)} className="text-xs font-semibold text-emerald-700">Edit</button>}
            {canEdit && <button onClick={() => void remove(t)} className="p-1 text-rose-500" aria-label="Delete"><Trash2 size={14} /></button>}
          </div>
        ))}
      </div>
      {err && <p className="text-xs text-rose-600">{err}</p>}
    </div>
  );
}
