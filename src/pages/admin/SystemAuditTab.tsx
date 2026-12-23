import { Fragment, useEffect, useMemo, useState } from 'react';
import { Activity, ChevronDown, ChevronRight, LogIn, RefreshCcw, Repeat, Search, ShieldCheck, Trash2, UserCog, FilePlus2, FilePen, Bot, Eye, Ban } from 'lucide-react';
import { supabase } from '@/lib/supabase';

/**
 * System & Security Audit: sign-ins, company switches, user / role / access changes and add-change-delete of the main
 * business records, and every action taken from the Argus BI app in ChatGPT / Claude (category 'ai'). Rows are written by the database itself (trigger erp_audit_row, migration 20261213000000), so they
 * cannot be edited or removed from the app.
 */

interface AuditEvent {
  id: number;
  created_at: string;
  company_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  category: string;
  action: string;
  entity: string | null;
  record_id: string | null;
  record_label: string | null;
  summary: string | null;
  changes: Record<string, unknown> | null;
}

const ENTITY: Record<string, string> = {
  company_users: 'User', companies: 'Company', user_module_permissions: 'Menu access',
  cnc_customers: 'Customer', cnc_suppliers: 'Supplier', cnc_enquiries: 'Enquiry', cnc_quotations: 'Quotation',
  cnc_sales_orders: 'Sales order', cnc_deliveries: 'Delivery challan', cnc_invoices: 'Invoice', cnc_inwards: 'Inward',
  cnc_purchase_orders: 'Purchase order', cnc_goods_receipts: 'Goods receipt', cnc_parts: 'Part', cnc_job_cards: 'Job card',
  cnc_work_orders: 'Work order', cnc_machines: 'Machine', cnc_processes: 'Process', cnc_warehouses: 'Warehouse',
  cnc_bank_transactions: 'Bank entry', journal_entries: 'Journal entry', chart_of_accounts: 'Account',
  financial_years: 'Financial year', company_email_accounts: 'Mail account',
};

const ACTION: Record<string, { label: string; tone: string; Icon: typeof Activity }> = {
  login: { label: 'Sign-in', tone: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', Icon: LogIn },
  company_switch: { label: 'Company switch', tone: 'bg-sky-500/15 text-sky-300 border-sky-500/30', Icon: Repeat },
  user_added: { label: 'User added', tone: 'bg-violet-500/15 text-violet-300 border-violet-500/30', Icon: UserCog },
  user_removed: { label: 'User removed', tone: 'bg-rose-500/15 text-rose-300 border-rose-500/30', Icon: UserCog },
  role_change: { label: 'Role change', tone: 'bg-amber-500/15 text-amber-300 border-amber-500/30', Icon: ShieldCheck },
  status_change: { label: 'Status change', tone: 'bg-amber-500/15 text-amber-300 border-amber-500/30', Icon: ShieldCheck },
  user_updated: { label: 'User changed', tone: 'bg-violet-500/15 text-violet-300 border-violet-500/30', Icon: UserCog },
  access_change: { label: 'Access change', tone: 'bg-amber-500/15 text-amber-300 border-amber-500/30', Icon: ShieldCheck },
  insert: { label: 'Added', tone: 'bg-teal-500/15 text-teal-300 border-teal-500/30', Icon: FilePlus2 },
  update: { label: 'Changed', tone: 'bg-blue-500/15 text-blue-300 border-blue-500/30', Icon: FilePen },
  delete: { label: 'Deleted', tone: 'bg-rose-500/15 text-rose-300 border-rose-500/30', Icon: Trash2 },
  ai_view: { label: 'Viewed', tone: 'bg-slate-500/15 text-slate-300 border-slate-500/30', Icon: Eye },
  ai_function: { label: 'Ran function', tone: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30', Icon: Bot },
  ai_denied: { label: 'Not allowed', tone: 'bg-orange-500/15 text-orange-300 border-orange-500/30', Icon: Ban },
};

const GROUPS = [
  { id: 'all', label: 'All events' },
  { id: 'auth', label: 'Sign-ins & switches' },
  { id: 'admin', label: 'Users & access' },
  { id: 'record', label: 'Records' },
  { id: 'ai', label: 'AI app (ChatGPT)' },
  { id: 'delete', label: 'Deletions' },
] as const;

const show = (v: unknown) => {
  if (v == null || v === '') return '—';
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 120);
  return String(v).slice(0, 120);
};

export function SystemAuditTab({ companyId }: { companyId?: string }) {
  const [rows, setRows] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState('');
  const [group, setGroup] = useState<(typeof GROUPS)[number]['id']>('all');
  const [q, setQ] = useState('');
  const [days, setDays] = useState(30);
  const [open, setOpen] = useState<number | null>(null);

  const load = async () => {
    setLoading(true);
    setError('');
    const since = new Date(Date.now() - days * 86400000).toISOString();
    let query = supabase.from('erp_audit_events').select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(1000);
    if (companyId) query = query.eq('company_id', companyId);
    const { data, error: err } = await query;
    if (err) {
      const gone = /erp_audit_events|does not exist|schema cache/i.test(err.message);
      setMissing(gone);
      if (!gone) setError(err.message);
      setRows([]);
    } else {
      setMissing(false);
      setRows((data ?? []) as AuditEvent[]);
    }
    setLoading(false);
  };

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [companyId, days]);

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => {
      if (group === 'delete' ? !['delete', 'user_removed'].includes(r.action) : group !== 'all' && r.category !== group) return false;
      if (!words.length) return true;
      const hay = `${r.summary} ${r.actor_name} ${r.actor_email} ${r.record_label} ${ENTITY[r.entity ?? ''] ?? r.entity}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [rows, group, q]);

  const counts = useMemo(() => ({
    logins: rows.filter((r) => r.action === 'login').length,
    admin: rows.filter((r) => r.category === 'admin').length,
    records: rows.filter((r) => r.category === 'record').length,
    ai: rows.filter((r) => r.category === 'ai').length,
    deletes: rows.filter((r) => r.action === 'delete' || r.action === 'user_removed').length,
  }), [rows]);

  if (missing) {
    return (
      <div className="mt-2 bg-slate-900 border border-amber-500/40 rounded-xl p-5 text-center">
        <Activity size={32} className="mx-auto mb-3 text-amber-400" />
        <h3 className="text-base font-bold text-white mb-1">System audit is not switched on yet</h3>
        <p className="text-sm text-slate-400 max-w-lg mx-auto">
          Run <code className="text-amber-300">supabase/migrations/20261213000000_erp_audit_events.sql</code> in the Supabase SQL Editor.
          From then on sign-ins, company switches, user and access changes, and every add / change / delete of the main records are recorded here.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-2 space-y-2">
      {/* one bar: the four totals, search, event filter, period and Refresh */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl px-2 py-1.5 flex flex-wrap items-center gap-1.5">
        {[
          { label: 'Sign-ins', value: counts.logins, tone: 'text-emerald-300' },
          { label: 'User & access changes', value: counts.admin, tone: 'text-amber-300' },
          { label: 'Record changes', value: counts.records, tone: 'text-blue-300' },
          { label: 'AI app actions', value: counts.ai, tone: 'text-fuchsia-300' },
          { label: 'Deletions', value: counts.deletes, tone: 'text-rose-300' },
        ].map((c) => (
          <div key={c.label} className="flex items-center gap-1.5 bg-slate-950/60 border border-slate-800 rounded-md px-2 py-0.5" title={`${c.label} in the period`}>
            <span className={`text-sm font-black tabular-nums ${c.tone}`}>{c.value}</span>
            <span className="text-[11px] text-slate-400">{c.label}</span>
          </div>
        ))}
        <div className="relative flex-1 min-w-[180px]">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search person, record or event…"
            className="w-full pl-8 pr-2 py-1 text-xs rounded-lg bg-white text-slate-800 border border-slate-300 focus:outline-none focus:ring-2 focus:ring-orange-500/40" />
        </div>
        <div className="flex flex-wrap gap-1">
          {GROUPS.map((g) => (
            <button key={g.id} type="button" onClick={() => setGroup(g.id)}
              className={`px-2 py-1 rounded-md text-[11px] font-semibold border ${group === g.id ? 'bg-orange-600 border-orange-500 text-white' : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'}`}>
              {g.label}
            </button>
          ))}
        </div>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))}
          className="px-1.5 py-1 rounded-md text-[11px] bg-slate-800 border border-slate-700 text-slate-200">
          {[1, 7, 30, 90, 365].map((d) => <option key={d} value={d}>{d === 1 ? 'Today' : `Last ${d} days`}</option>)}
        </select>
        <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700">
          <RefreshCcw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {error && <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm text-rose-300">{error}</div>}

      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-400">Loading events…</div>
        ) : shown.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">No events{q || group !== 'all' ? ' match the filter' : ` in the last ${days} days`}.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs no-stripe">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-800">
                  <th className="px-2.5 py-1.5 w-8" />
                  <th className="px-2.5 py-1.5">When</th>
                  <th className="px-2.5 py-1.5">Who</th>
                  <th className="px-2.5 py-1.5">Event</th>
                  <th className="px-2.5 py-1.5">What</th>
                  <th className="px-2.5 py-1.5">Details</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const a = ACTION[r.action] ?? ACTION.update;
                  const isAi = r.category === 'ai';
                  const fields = r.changes ? Object.entries(r.changes).filter(([, v]) => v != null) : [];
                  const isOpen = open === r.id;
                  return (
                    <Fragment key={r.id}>
                      <tr className="border-b border-slate-800/70 hover:bg-slate-800/40 text-slate-200">
                        <td className="px-2.5 py-1">
                          {fields.length > 0 && (
                            <button type="button" onClick={() => setOpen(isOpen ? null : r.id)} className="text-slate-400 hover:text-white" aria-label="Show changes">
                              {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            </button>
                          )}
                        </td>
                        <td className="px-2.5 py-1 whitespace-nowrap text-xs text-slate-300">
                          {new Date(r.created_at).toLocaleString([], { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </td>
                        <td className="px-2.5 py-1">
                          <div className="font-semibold text-white">{r.actor_name || r.actor_email || 'System'}</div>
                          {r.actor_name && r.actor_email && <div className="text-[11px] text-slate-400">{r.actor_email}</div>}
                        </td>
                        <td className="px-2.5 py-1 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${a.tone}`}>
                            <a.Icon size={12} /> {a.label}
                          </span>
                          {isAi && <span className="ml-1 inline-flex items-center gap-0.5 text-[10px] font-bold text-fuchsia-300"><Bot size={11} /> AI</span>}
                        </td>
                        <td className="px-2.5 py-1">
                          <div className="text-white">{r.summary}</div>
                          {r.entity && <div className="text-[11px] text-slate-400">{ENTITY[r.entity] ?? r.entity}</div>}
                        </td>
                        <td className="px-2.5 py-1 text-xs text-slate-400">
                          {isAi ? (fields.length ? 'Request' : '—') : fields.length ? `${fields.length} field${fields.length > 1 ? 's' : ''} changed` : '—'}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-slate-950/60">
                          <td />
                          <td colSpan={5} className="px-4 py-2">
                            <div className="grid gap-1 text-xs">
                              {fields.map(([k, raw]) => {
                                if (isAi) {
                                  return (
                                    <div key={k} className="flex flex-wrap gap-2">
                                      <span className="font-semibold text-slate-300 min-w-[140px]">{k.replace(/_/g, ' ')}</span>
                                      <span className="text-slate-200 break-all">{typeof raw === 'object' ? JSON.stringify(raw).slice(0, 1500) : String(raw)}</span>
                                    </div>
                                  );
                                }
                                const v = raw as { from?: unknown; to?: unknown } | null;
                                return (
                                  <div key={k} className="flex flex-wrap gap-2">
                                    <span className="font-semibold text-slate-300 min-w-[140px]">{k.replace(/_/g, ' ')}</span>
                                    <span className="text-rose-300 line-through">{show(v?.from)}</span>
                                    <span className="text-slate-500">→</span>
                                    <span className="text-emerald-300">{show(v?.to)}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
