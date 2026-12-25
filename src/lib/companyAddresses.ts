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

const allCache = new Map<string, { at: number; map: Promise<Map<string, string[]>> }>();

/** Every company's addresses at once (name in small letters -> addresses), for the company lists. Kept for two minutes. */
export function allCompanyAddresses(companyId?: string | null): Promise<Map<string, string[]>> {
  const ck = companyId || '';
  const hit = allCache.get(ck);
  if (hit && Date.now() - hit.at < 120000) return hit.map;
  const map = (async () => {
    const out = new Map<string, string[]>();
    const found = await Promise.all(SOURCES.map(async (s) => {
      try {
        let q = supabase.from(s.table).select('*').order('created_at', { ascending: false }).limit(3000);
        if (companyId) q = q.eq('company_id', companyId);
        const { data } = await q;
        return (data || []) as Record<string, unknown>[];
      } catch { return []; }
    }));
    found.forEach((rows, i) => {
      for (const r of rows) {
        const k = str(r[SOURCES[i].name[0]]).toLowerCase();
        if (!k) continue;
        let l = out.get(k) || [];
        for (const f of SOURCES[i].addr) l = addAddress(l, r[f]);
        out.set(k, l);
      }
    });
    return out;
  })();
  allCache.set(ck, { at: Date.now(), map });
  return map;
}

/** After a document is saved with an address, it is offered at once (not a minute later). */
export const forgetCompanyAddresses = () => { cache.clear(); allCache.clear(); };

/** The address after merging `from` into `to`: `from` itself, or a shorter writing of it, becomes `to`; anything else
 *  (another office, a city on its own, words both addresses share) stays as it is. */
export function mergedAddress(value: unknown, from: string, to: string): string {
  const v = str(value);
  const k = key(v);
  if (!k || !looksLikeAddress(v) || k === key(to)) return v;
  const same = k === key(from) || (key(from).includes(k) && !key(to).includes(k));
  return same ? str(to) : v;
}

/** Two writings of the same office become one: `from` is replaced by `to` on the company card and every document.
 *  Returns how many records were changed and how many the database refused. Runs with the signed-in person's rights (RLS). */
export async function mergeCompanyAddress(name: string, from: string, to: string, companyId?: string | null): Promise<{ changed: number; failed: number }> {
  const n = str(name);
  let changed = 0;
  let failed = 0;
  if (!n || !key(from) || !key(to) || key(from) === key(to)) return { changed, failed };
  const like = n.replace(/[\\%_]/g, (c) => `\\${c}`);
  for (const s of SOURCES) {
    // every column is read: not every table has all the address columns, and naming a missing one fails the whole read
    let q = supabase.from(s.table).select('*').ilike(s.name[0], like).limit(1000);
    if (companyId) q = q.eq('company_id', companyId);
    const { data, error } = await q;
    if (error || !data) { failed++; continue; }
    for (const r of data as Record<string, unknown>[]) {
      const patch: Record<string, unknown> = {};
      for (const f of s.addr) {
        const next = mergedAddress(r[f], from, to);
        if (next !== str(r[f])) patch[f] = next;
      }
      if (!Object.keys(patch).length) continue;
      const { data: done, error: upErr } = await supabase.from(s.table).update(patch).eq('id', r.id).select('id');
      if (upErr || !done?.length) failed++; else changed++;
    }
  }
  forgetCompanyAddresses();
  return { changed, failed };
}

/** Removes one office address for a company from every document where it was typed.
 *  Returns how many rows were cleared. Runs with the signed-in person's rights (RLS). */
export async function removeCompanyAddress(name: string, address: string, companyId?: string | null): Promise<number> {
  const n = str(name);
  const a = str(address);
  if (!n || !a) return 0;
  const like = n.replace(/[\\%_]/g, (c) => `\\${c}`);
  const aKey = key(a);
  let cleared = 0;
  for (const s of SOURCES) {
    const cols = ['id', ...s.addr].join(', ');
    let q = supabase.from(s.table).select(cols).ilike(s.name[0], like).limit(1000);
    if (companyId) q = q.eq('company_id', companyId);
    const { data, error } = await q;
    if (error || !data) continue;
    for (const r of data as Record<string, unknown>[]) {
      const patch: Record<string, unknown> = {};
      for (const f of s.addr) {
        const v = str(r[f]);
        if (v && (key(v) === aKey || key(v).includes(aKey) || aKey.includes(key(v)))) patch[f] = null;
      }
      if (Object.keys(patch).length) {
        const { error: upErr } = await supabase.from(s.table).update(patch).eq('id', r.id);
        if (!upErr) cleared++;
      }
    }
  }
  forgetCompanyAddresses();
  return cleared;
}
