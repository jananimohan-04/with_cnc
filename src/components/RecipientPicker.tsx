// Pick who gets a message: companies (Add Company / All Companies) and / or CRM leads, many at once, then
// WhatsApp or e-mail. Used by the Library to share images and videos. The people come back ready for BulkSendModal.

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Building2, Loader2, Mail, MessageCircle, Search, Users, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { looseName, partyContactsMany } from '@/lib/quoteClients';
import type { BulkChannel, BulkPerson } from '@/components/BulkSendModal';

type Tab = 'companies' | 'leads';
interface LeadRow { id: string; full_name: string | null; organization: string | null; phone: string | null; email: string | null }

/** A lead's key in the result: "lead:<id>", so the caller can tell leads from companies. */
export const LEAD_KEY = 'lead:';

export function RecipientPicker({ companyId, onClose, onPick }: {
  companyId: string | null | undefined;
  onClose: () => void;
  onPick: (people: BulkPerson[], channel: BulkChannel) => void;
}) {
  const [tab, setTab] = useState<Tab>('companies');
  const [companies, setCompanies] = useState<string[] | null>(null);
  const [leads, setLeads] = useState<LeadRow[] | null>(null);
  const [q, setQ] = useState('');
  const [pickedCo, setPickedCo] = useState<Set<string>>(new Set());
  const [pickedLead, setPickedLead] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let gone = false;
    void (async () => {
      // company names: customers (Add Company) and the companies entered as leads (All Companies)
      const names = new Map<string, string>();
      for (const [table, col] of [['cnc_customers', 'name'], ['cnc_enquiries', 'customer']] as const) {
        try {
          let qq = supabase.from(table).select(col).limit(5000);
          if (companyId) qq = qq.eq('company_id', companyId);
          const { data } = await qq;
          for (const r of (data || []) as unknown as Record<string, unknown>[]) {
            const n = String(r[col] ?? '').trim();
            const k = looseName(n);
            if (k && !names.has(k)) names.set(k, n);
          }
        } catch { /* not readable: go on */ }
      }
      if (!gone) setCompanies([...names.values()].sort((a, b) => a.localeCompare(b)));
    })();
    void (async () => {
      try {
        let qq = supabase.from('crm_leads').select('id, full_name, organization, phone, email').is('deleted_at', null).order('created_at', { ascending: false }).limit(5000);
        if (companyId) qq = qq.eq('company_id', companyId);
        const { data } = await qq;
        if (!gone) setLeads((data || []) as LeadRow[]);
      } catch { if (!gone) setLeads([]); }
    })();
    return () => { gone = true; };
  }, [companyId]);

  const needle = q.trim().toLowerCase();
  const shownCo = useMemo(() => (companies || []).filter(n => !needle || n.toLowerCase().includes(needle)), [companies, needle]);
  const shownLeads = useMemo(() => (leads || []).filter(l => !needle
    || [l.full_name, l.organization, l.phone, l.email].some(v => String(v || '').toLowerCase().includes(needle))), [leads, needle]);

  const total = pickedCo.size + pickedLead.size;
  const allShown = tab === 'companies' ? shownCo.length > 0 && shownCo.every(n => pickedCo.has(n)) : shownLeads.length > 0 && shownLeads.every(l => pickedLead.has(l.id));
  const toggleAll = () => {
    if (tab === 'companies') setPickedCo(s => { const n = new Set(s); shownCo.forEach(c => (allShown ? n.delete(c) : n.add(c))); return n; });
    else setPickedLead(s => { const n = new Set(s); shownLeads.forEach(l => (allShown ? n.delete(l.id) : n.add(l.id))); return n; });
  };
  const flip = (set: Set<string>, v: string) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); return n; };

  const go = async (channel: BulkChannel) => {
    setBusy(true); setErr('');
    try {
      const people: BulkPerson[] = [];
      if (pickedCo.size) {
        const found = await partyContactsMany([...pickedCo], companyId);
        for (const name of pickedCo) {
          const c = found.get(looseName(name));
          const phones = (c?.phones ?? []).filter(p => p.replace(/\D/g, '').length >= 10);
          people.push({ key: name, name, phone: phones[0], emails: c?.emails.map(e => e.email) ?? [] });
        }
      }
      for (const l of leads || []) {
        if (!pickedLead.has(l.id)) continue;
        people.push({ key: LEAD_KEY + l.id, name: l.full_name || l.organization || 'Lead', phone: l.phone ?? undefined, emails: l.email ? [l.email] : [] });
      }
      onPick(people, channel);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const loading = tab === 'companies' ? companies === null : leads === null;
  const tabBtn = (t: Tab, label: string, n: number, Icon: typeof Users) => (
    <button type="button" onClick={() => setTab(t)}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ${tab === t ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
      <Icon size={15} />{label}{n > 0 && <span className={`rounded-full px-1.5 text-[11px] ${tab === t ? 'bg-white/20' : 'bg-slate-200'}`}>{n}</span>}
    </button>
  );

  return createPortal(
    <div className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={() => !busy && onClose()}>
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
          <h3 className="flex-1 text-base font-bold text-slate-900">Share with…</h3>
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="space-y-2 border-b border-slate-100 px-4 py-2">
          <div className="flex gap-1">
            {tabBtn('companies', 'Companies', pickedCo.size, Building2)}
            {tabBtn('leads', 'CRM leads', pickedLead.size, Users)}
          </div>
          <div className="flex items-center gap-2">
            <label className="relative flex-1">
              <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder={tab === 'companies' ? 'Search companies' : 'Search leads (name, phone, e-mail)'}
                className="h-9 w-full rounded-lg border border-slate-200 pl-8 pr-2 text-sm" />
            </label>
            <button type="button" onClick={toggleAll} className="h-9 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              {allShown ? 'Clear shown' : 'Select all shown'}
            </button>
          </div>
        </div>
        <div className="min-h-[200px] flex-1 overflow-y-auto px-2 py-1">
          {loading ? <p className="flex items-center gap-2 p-4 text-sm text-slate-500"><Loader2 size={15} className="animate-spin" />Loading…</p>
            : tab === 'companies' ? (
              shownCo.length ? shownCo.map(n => (
                <label key={n} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                  <input type="checkbox" checked={pickedCo.has(n)} onChange={() => setPickedCo(s => flip(s, n))} />
                  <span className="truncate font-medium text-slate-800">{n}</span>
                </label>
              )) : <p className="p-4 text-sm text-slate-500">No companies found.</p>
            ) : (
              shownLeads.length ? shownLeads.map(l => (
                <label key={l.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                  <input type="checkbox" checked={pickedLead.has(l.id)} onChange={() => setPickedLead(s => flip(s, l.id))} />
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium text-slate-800">{l.full_name || l.organization || 'Lead'}</span>
                    {l.organization && l.full_name && <span className="text-slate-500"> · {l.organization}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-slate-400">{l.phone || l.email || ''}</span>
                </label>
              )) : <p className="p-4 text-sm text-slate-500">No leads found.</p>
            )}
        </div>
        {err && <p className="px-4 pb-1 text-xs font-semibold text-rose-600">{err}</p>}
        <div className="flex items-center gap-2 border-t border-slate-200 px-4 py-3">
          <span className="flex-1 text-sm text-slate-600"><b>{total}</b> selected</span>
          <button type="button" disabled={busy || !total} onClick={() => void go('whatsapp')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <MessageCircle size={15} />}WhatsApp
          </button>
          <button type="button" disabled={busy || !total} onClick={() => void go('email')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />}E-mail
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
