// Invoice Number Formats > Renumber Invoices: gives old sales invoices the right number in one go.
// The sales invoices are listed oldest first (invoice date, then the time it was made). Each ticked row gets a new
// number in the chosen format (e.g. S/##/26/27): filled in date order so the latest ends at a given number (e.g. 63),
// or from a given number upward, and every box can still be typed. Apply first moves the ticked invoices to temporary
// numbers and then to the new ones, so two invoices can swap numbers without a clash. The ledger entry of each invoice
// follows its new number by itself (it is re-posted on change); retail orders and purchase history that note the
// number are updated too.

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ListOrdered, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { isSalesInvoiceType } from '@/lib/invoiceTypes';

interface Inv { id: string; invoice_no: string; invoice_type: string | null; invoice_date: string | null; created_at: string; customer_name: string | null; amount: number; cancelled: boolean }

const fmtNo = (prefix: string, n: number, padding: number, suffix: string) => `${prefix}${String(n).padStart(Math.max(1, padding), '0')}${suffix}`;
const money = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function RenumberInvoicesModal({ open, onClose, onDone, prefix, suffix, padding, formatLabel }: {
  open: boolean; onClose: () => void; onDone: () => void;
  prefix: string; suffix: string; padding: number; formatLabel: string;
}) {
  const [rows, setRows] = useState<Inv[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [from, setFrom] = useState('');
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [newNo, setNewNo] = useState<Record<string, string>>({});
  const [endAt, setEndAt] = useState('63');
  const [startAt, setStartAt] = useState('1');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  useEffect(() => {
    if (!open) return;
    let off = false;
    setLoading(true); setErr(''); setDone('');
    (async () => {
      const r = await supabase.from('cnc_invoices').select('id, invoice_no, invoice_type, invoice_date, created_at, customer_name, amount, cancelled').limit(10000);
      if (off) return;
      if (r.error) { setErr(r.error.message); setLoading(false); return; }
      const list = ((r.data ?? []) as unknown as Inv[])
        .filter((x) => isSalesInvoiceType(x.invoice_type))
        .map((x) => ({ ...x, invoice_no: String(x.invoice_no ?? ''), amount: Number(x.amount) || 0 }))
        .sort((a, b) => (String(a.invoice_date || a.created_at).slice(0, 10)).localeCompare(String(b.invoice_date || b.created_at).slice(0, 10)) || a.created_at.localeCompare(b.created_at));
      setRows(list);
      setTicked(new Set(list.filter((x) => !x.cancelled).map((x) => x.id)));
      setNewNo({});
      setLoading(false);
    })();
    return () => { off = true; };
  }, [open]);

  const shown = useMemo(() => rows.filter((r) => !from || String(r.invoice_date || r.created_at).slice(0, 10) >= from), [rows, from]);
  const picked = shown.filter((r) => ticked.has(r.id));

  /** Numbers the ticked rows in date order: the last one ends at `end`, or the first one starts at `start`. */
  const fill = (mode: 'end' | 'start') => {
    const n = Number(mode === 'end' ? endAt : startAt);
    if (!Number.isFinite(n) || n < 1) { alert('Enter a number of 1 or more.'); return; }
    const first = mode === 'end' ? n - picked.length + 1 : n;
    if (first < 1) { alert(`${picked.length} invoices cannot end at ${n}: the first would be ${first}. Untick some, or start from a number instead.`); return; }
    const next: Record<string, string> = { ...newNo };
    picked.forEach((r, i) => { next[r.id] = fmtNo(prefix, first + i, padding, suffix); });
    setNewNo(next);
  };

  // what will change, and any clash with an invoice that keeps its number or between the new numbers
  const changes = useMemo(() => picked
    .map((r) => ({ r, to: (newNo[r.id] || '').trim() }))
    .filter((c) => c.to && c.to.toUpperCase() !== c.r.invoice_no.toUpperCase()), [picked, newNo]);
  const clashes = useMemo(() => {
    const moving = new Set(changes.map((c) => c.r.id));
    const staying = new Map(rows.concat().filter((r) => !moving.has(r.id) && r.invoice_no).map((r) => [r.invoice_no.toUpperCase(), r.invoice_no]));
    const seen = new Map<string, number>();
    changes.forEach((c) => seen.set(c.to.toUpperCase(), (seen.get(c.to.toUpperCase()) ?? 0) + 1));
    const bad = new Set<string>();
    changes.forEach((c) => {
      const k = c.to.toUpperCase();
      if (staying.has(k) || (seen.get(k) ?? 0) > 1) bad.add(c.r.id);
    });
    return bad;
  }, [changes, rows]);

  const apply = async () => {
    if (!changes.length) { alert('Nothing to change: fill in the new numbers first.'); return; }
    if (clashes.size) { alert('Some new numbers are used twice or already belong to another invoice (shown in red). Fix them first.'); return; }
    if (!confirm(`Change the number of ${changes.length} invoice(s)? The PDFs printed from now on and the ledger will show the new numbers.`)) return;
    setBusy(true); setErr('');
    const stamp = Date.now().toString(36).toUpperCase();
    const tmp = (id: string) => `RENUM-${stamp}-${id.slice(0, 8)}`;
    const failed: string[] = [];
    // 1) every invoice that changes goes to a temporary number, so none blocks another's new number
    for (const c of changes) {
      const r = await supabase.from('cnc_invoices').update({ invoice_no: tmp(c.r.id) }).eq('id', c.r.id);
      if (r.error) failed.push(`${c.r.invoice_no}: ${r.error.message}`);
    }
    if (failed.length) {
      // put back the ones that did move, so nothing is left half done
      for (const c of changes) await supabase.from('cnc_invoices').update({ invoice_no: c.r.invoice_no }).eq('id', c.r.id).eq('invoice_no', tmp(c.r.id));
      setBusy(false); setErr(`Nothing was changed: ${failed.join('; ')}`); return;
    }
    // 2) the new numbers
    for (const c of changes) {
      const r = await supabase.from('cnc_invoices').update({ invoice_no: c.to }).eq('id', c.r.id);
      if (r.error) failed.push(`${c.r.invoice_no} → ${c.to}: ${r.error.message} (it is now ${tmp(c.r.id)}; edit it by hand)`);
    }
    // 3) other records that note the number (two steps as well, so swapped numbers stay right)
    for (const table of ['retail_store_orders', 'cnc_purchase_history']) {
      try {
        for (const c of changes) await supabase.from(table as never).update({ invoice_no: tmp(c.r.id) } as never).eq('invoice_no', c.r.invoice_no);
        for (const c of changes) await supabase.from(table as never).update({ invoice_no: c.to } as never).eq('invoice_no', tmp(c.r.id));
      } catch { /* table missing or not allowed: the invoices themselves are what matter */ }
    }
    setBusy(false);
    if (failed.length) { setErr(failed.join('\n')); return; }
    setDone(`${changes.length} invoice(s) renumbered.`);
    onDone();
    // show the saved numbers
    setRows((rs) => rs.map((r) => { const c = changes.find((x) => x.r.id === r.id); return c ? { ...r, invoice_no: c.to } : r; }));
    setNewNo({});
  };

  if (!open) return null;
  const cell = 'px-2 py-1 border-b border-slate-100';
  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-900/50 p-3" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between rounded-t-2xl bg-gradient-to-r from-orange-600 to-amber-500 px-4 py-2.5 text-white">
          <div className="flex items-center gap-2">
            <ListOrdered size={18} />
            <div>
              <p className="text-sm font-black">Renumber Sales Invoices</p>
              <p className="text-[11px] text-orange-50">Format <b>{formatLabel}</b>: oldest first, by invoice date and time</p>
            </div>
          </div>
          <button type="button" disabled={busy} onClick={onClose} className="rounded p-1 hover:bg-white/20"><X size={18} /></button>
        </div>

        <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 bg-orange-50/60 px-4 py-2.5 text-xs">
          <label><span className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500">Invoices from date</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 rounded-md border border-slate-300 px-2" /></label>
          <div className="flex items-end gap-1">
            <label><span className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500">Latest ends at</span>
              <input type="number" min="1" value={endAt} onChange={(e) => setEndAt(e.target.value)} className="h-8 w-20 rounded-md border border-slate-300 px-2" /></label>
            <button type="button" onClick={() => fill('end')} className="h-8 rounded-md bg-orange-600 px-3 font-bold text-white hover:bg-orange-700">Fill</button>
          </div>
          <div className="flex items-end gap-1">
            <label><span className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500">Or start from</span>
              <input type="number" min="1" value={startAt} onChange={(e) => setStartAt(e.target.value)} className="h-8 w-20 rounded-md border border-slate-300 px-2" /></label>
            <button type="button" onClick={() => fill('start')} className="h-8 rounded-md border border-orange-400 bg-white px-3 font-bold text-orange-700 hover:bg-orange-50">Fill</button>
          </div>
          <p className="flex-1 text-[11px] text-slate-600">Tick the invoices to renumber, press <b>Fill</b>, check the <b>New number</b> column (you can type any of them), then <b>Apply</b>.</p>
        </div>

        {err && <div className="mx-4 mt-2 whitespace-pre-wrap rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
        {done && <div className="mx-4 mt-2 rounded border border-emerald-200 bg-emerald-50 p-2 text-xs font-semibold text-emerald-700">✓ {done} New invoices now continue after the highest number in this format.</div>}

        <div className="flex-1 overflow-auto px-4 py-2">
          {loading ? <p className="py-8 text-center text-xs text-slate-400">Loading invoices…</p> : (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-white"><tr className="text-[10px] uppercase tracking-wider text-slate-500">
                <th className={`${cell} w-8 text-left`}>
                  <input type="checkbox" checked={shown.length > 0 && shown.every((r) => ticked.has(r.id))}
                    onChange={(e) => setTicked((t) => { const n = new Set(t); shown.forEach((r) => (e.target.checked ? n.add(r.id) : n.delete(r.id))); return n; })} />
                </th>
                <th className={`${cell} text-left`}>#</th><th className={`${cell} text-left`}>Date</th><th className={`${cell} text-left`}>Made at</th>
                <th className={`${cell} text-left`}>Company</th><th className={`${cell} text-right`}>Amount</th>
                <th className={`${cell} text-left`}>Now</th><th className={`${cell} text-left`}>New number</th>
              </tr></thead>
              <tbody>
                {shown.map((r, i) => {
                  const on = ticked.has(r.id);
                  const bad = clashes.has(r.id);
                  return (
                    <tr key={r.id} className={`${on ? '' : 'opacity-50'} ${r.cancelled ? 'line-through decoration-slate-400' : ''}`}>
                      <td className={cell}><input type="checkbox" checked={on} onChange={() => setTicked((t) => { const n = new Set(t); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} /></td>
                      <td className={`${cell} text-slate-400`}>{i + 1}</td>
                      <td className={`${cell} whitespace-nowrap`}>{String(r.invoice_date || '').slice(0, 10) || '—'}</td>
                      <td className={`${cell} whitespace-nowrap text-slate-500`}>{new Date(r.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                      <td className={`${cell} max-w-[220px] truncate`} title={r.customer_name || ''}>{r.customer_name || '—'}{r.cancelled ? ' (cancelled)' : ''}</td>
                      <td className={`${cell} text-right`}>{money(r.amount)}</td>
                      <td className={`${cell} whitespace-nowrap font-mono font-semibold text-slate-700`}>{r.invoice_no || '—'}</td>
                      <td className={cell}>
                        <input disabled={!on} value={newNo[r.id] ?? ''} placeholder={on ? 'keep as it is' : ''}
                          onChange={(e) => setNewNo((m) => ({ ...m, [r.id]: e.target.value }))}
                          className={`h-7 w-40 rounded border px-2 font-mono ${bad ? 'border-rose-500 bg-rose-50 text-rose-700' : 'border-slate-300'} disabled:bg-slate-50`} />
                      </td>
                    </tr>
                  );
                })}
                {!shown.length && <tr><td colSpan={8} className="py-6 text-center text-slate-400">No sales invoices{from ? ' from this date' : ''}.</td></tr>}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 rounded-b-2xl border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
          <span className="text-slate-600"><b>{changes.length}</b> will change{clashes.size ? <span className="ml-2 font-bold text-rose-600">{clashes.size} clash</span> : null}</span>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={onClose} className="h-8 rounded-md border border-slate-300 bg-white px-3 font-bold text-slate-700">Close</button>
            <button type="button" disabled={busy || !changes.length || clashes.size > 0} onClick={() => void apply()} className="h-8 rounded-md bg-orange-600 px-4 font-bold text-white hover:bg-orange-700 disabled:opacity-50">{busy ? 'Renumbering…' : 'Apply'}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
