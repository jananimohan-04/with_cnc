import { supabase } from './supabase';

// One customer can have more than one office (head office, works, a second unit). Each address is found where it was
// typed: the company card, enquiries, quotations, sales orders, challans and invoices. They are gathered here, each once,
// so a document can be sent to the office it is for.

const str = (v: unknown) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** A city on its own ("Coimbatore") is not an address. */
export const looksLikeAddress = (s: string) => s.length >= 12 && (/\d/.test(s) || s.includes(','));

/** Where each table keeps the company name and its address. */
const SOURCES: { table: string; name: string[]; addr: string[] }[] = [
  { table: 'cnc_customers', name: ['name'], addr: ['address', 'billing_address', 'city'] },
  { table: 'cnc_enquiries', name: ['customer'], addr: ['customer_address', 'address', 'city'] },
  { table: 'cnc_quotations', name: ['customer'], addr: ['customer_address', 'billing_address', 'address', 'city'] },
  { table: 'cnc_sales_orders', name: ['customer'], addr: ['customer_address', 'billing_address', 'address'] },
  { table: 'cnc_deliveries', name: ['customer_name'], addr: ['billing_address', 'party_address'] },
  { table: 'cnc_invoices', name: ['customer_name'], addr: ['billing_address', 'customer_address'] },
];

/** Adds an address unless it is already there; the same address with a little more (a pincode) replaces the shorter one. */
export function addAddress(list: string[], raw: unknown): string[] {
  const a = str(raw);
  if (!a || !looksLikeAddress(a)) return list;
  const k = key(a);
  if (!k) return list;
  const at = list.findIndex((x) => { const xk = key(x); return xk === k || xk.includes(k) || k.includes(xk); });
  if (at < 0) return [...list, a];
  if (key(list[at]).length >= k.length) return list;
  const next = [...list]; next[at] = a; return next;
}

const cache = new Map<string, { at: number; list: Promise<string[]> }>();

/** Every address known for a company, the company card's first. Kept for a minute. */
export function companyAddresses(name: string, companyId?: string | null): Promise<string[]> {
  const n = str(name);
  if (!n) return Promise.resolve([]);
  const ck = `${companyId || ''}|${n.toLowerCase()}`;
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < 60000) return hit.list;
  const like = n.replace(/[\\%_]/g, (c) => `\\${c}`);
  const list = (async () => {
    const found = await Promise.all(SOURCES.map(async (s) => {
      try {
        let q = supabase.from(s.table).select('*').ilike(s.name[0], like).limit(60);
        if (companyId) q = q.eq('company_id', companyId);
        const { data } = await q;
        return (data || []) as Record<string, unknown>[];
      } catch { return []; }
    }));
    let out: string[] = [];
    found.forEach((rows, i) => {
      for (const r of rows) for (const f of SOURCES[i].addr) out = addAddress(out, r[f]);
      if (SOURCES[i].table === 'cnc_customers') {
        for (const r of rows) out = addAddress(out, [r.city, r.state, r.pincode].map(str).filter(Boolean).join(', '));
      }
    });
    return out;
  })();
  cache.set(ck, { at: Date.now(), list });
  return list;
}

/** After a document is saved with an address, it is offered at once (not a minute later). */
export const forgetCompanyAddresses = () => cache.clear();
