import { supabase } from './supabase';
import type { QuoteClient } from './quotationDocument';

// A quotation's client can reach the PDF without its address / GSTIN (a pipeline card, an older saved quotation).
// The company master (Add Company) holds them, so the gaps are filled from it by company name. Only empty fields are filled.

const str = (v: unknown) => (v == null ? '' : String(v).trim());
const nameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export async function fillClientDetails(clients: QuoteClient[], companyId: string | null | undefined): Promise<QuoteClient[]> {
  const missing = clients.filter(c => c.name && (!c.address || !c.gstin || !c.phone || !c.email));
  if (!missing.length) return clients;
  try {
    let q = supabase.from('cnc_customers').select('*');
    if (companyId) q = q.eq('company_id', companyId);
    const { data, error } = await q;
    if (error || !data) return clients;
    const byName = new Map<string, Record<string, unknown>>();
    for (const r of data as Record<string, unknown>[]) { const k = nameKey(str(r.name)); if (k && !byName.has(k)) byName.set(k, r); }
    return clients.map(c => {
      const r = byName.get(nameKey(c.name));
      if (!r) return c;
      const address = str(r.address) || [r.city, r.state, r.pincode].map(str).filter(Boolean).join(', ');
      return {
        ...c,
        address: c.address || address,
        gstin: c.gstin || str(r.gstin) || str(r.gst) || str(r.gst_number),
        phone: c.phone || str(r.phone) || str(r.mobile),
        email: c.email || str(r.email),
      };
    });
  } catch { return clients; }
}

/** True when filling changed anything (so a caller can avoid a pointless state update). */
export const clientsDiffer = (a: QuoteClient[], b: QuoteClient[]) =>
  a.length !== b.length || a.some((c, i) => c.address !== b[i].address || c.gstin !== b[i].gstin || c.phone !== b[i].phone || c.email !== b[i].email);

// ------------------------------------------------------------------------------------------------ contacts of one company

/** A company name without case, punctuation or "Pvt Ltd" style endings, so "Citadel Complete Solutions Pvt. Ltd." finds "CITADEL COMPLETE SOLUTIONS". */
export const looseName = (s: string) => {
  const words = s.toLowerCase().replace(/m\/s\.?/g, ' ').split(/[^a-z0-9]+/).filter(Boolean);
  return words.filter(w => !['private', 'pvt', 'limited', 'ltd', 'llp', 'co', 'company', 'inc', 'the', 'ms'].includes(w)).join('');
};

export interface PartyContact { email: string; person: string }

/**
 * Every e-mail and phone saved for a company in Add Company (customers first, then suppliers), by company name.
 * Several contacts are stored "a | b" in contact_person / phone / email; each e-mail keeps its contact person's name.
 */
export async function partyContacts(name: string, companyId: string | null | undefined): Promise<{ emails: PartyContact[]; phones: string[] }> {
  const key = looseName(name || '');
  if (!key) return { emails: [], phones: [] };
  return (await partyContactsMany([name], companyId)).get(key) ?? { emails: [], phones: [] };
}

/**
 * The same for many companies at once (bulk WhatsApp / e-mail): the three lists are read once.
 * The result is keyed by looseName(company name).
 */
export async function partyContactsMany(names: string[], companyId: string | null | undefined): Promise<Map<string, { emails: PartyContact[]; phones: string[] }>> {
  const out = new Map<string, { emails: PartyContact[]; phones: string[] }>();
  const seenMail = new Map<string, Set<string>>();
  for (const n of names) { const k = looseName(n || ''); if (k && !out.has(k)) { out.set(k, { emails: [], phones: [] }); seenMail.set(k, new Set()); } }
  if (!out.size) return out;
  // Add Company keeps contacts on the customer / supplier, but a company entered as a lead keeps them on its enquiry
  const sources = [
    { table: 'cnc_customers', cols: '*', name: (r: Record<string, unknown>) => str(r.name) },
    { table: 'cnc_suppliers', cols: '*', name: (r: Record<string, unknown>) => str(r.name) },
    { table: 'cnc_enquiries', cols: 'customer, contact_person, phone, email', name: (r: Record<string, unknown>) => str(r.customer) },
  ] as const;
  for (const src of sources) {
    try {
      let q = supabase.from(src.table).select(src.cols);
      if (companyId) q = q.eq('company_id', companyId);
      const { data, error } = await q;
      if (error || !data) continue;
      for (const r of data as unknown as Record<string, unknown>[]) {
        const key = looseName(src.name(r));
        const hit = out.get(key);
        if (!hit) continue;
        const seen = seenMail.get(key)!;
        const persons = (str(r.contact_person) || str(r.contact)).split('|').map(s => s.trim());
        str(r.email).split('|').forEach((cell, i) => {
          for (const em of cell.split(/[,;\s]+/).map(s => s.trim()).filter(e => e.includes('@'))) {
            const k = em.toLowerCase();
            if (!seen.has(k)) { seen.add(k); hit.emails.push({ email: em, person: persons[i] || '' }); }
          }
        });
        for (const p of [r.phone, r.mobile].map(str).filter(Boolean).join('|').split(/[|,/;]+/).map(s => s.trim()).filter(Boolean)) {
          if (!hit.phones.includes(p)) hit.phones.push(p);
        }
      }
    } catch { /* that table is not there or not readable: go on with the other */ }
  }
  return out;
}
