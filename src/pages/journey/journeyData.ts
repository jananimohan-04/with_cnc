// Customer Journey: everything that happened with one customer company, from the first enquiry to the last payment,
// and every conversation on the way (mail, WhatsApp, calls, BI Chat, retail, Leads CRM).
// Every source is read on its own and quietly skipped when it is not set up or not allowed for this user.

import { supabase } from '@/lib/supabase';
import { mailIntegrationApi as mailIntegrationService } from '@/lib/mailIntegrationService';
import { waApi, type WaChat, type WaMessage } from '@/lib/whatsapp';

export type JourneyChannel = 'sales' | 'production' | 'purchase' | 'finance' | 'mail' | 'whatsapp' | 'call' | 'chat' | 'retail' | 'crm';
export type JourneyStep = 'enquiry' | 'quotation' | 'order' | 'inward' | 'production' | 'dc' | 'invoice' | 'payment';

export interface JourneyEvent {
  id: string;
  at: string;                 // ISO date-time
  dateOnly?: boolean;         // the source keeps a date without a time
  channel: JourneyChannel;
  step?: JourneyStep;
  title: string;
  detail?: string;
  ref?: string;
  amount?: number;
  qty?: number | string;
  status?: string;
  who?: string;
  direction?: 'in' | 'out';
  minutes?: number;           // machine minutes recorded (process steps)
}

export interface JourneyCustomer { name: string; key: string; count: number }

export const STEPS: { key: JourneyStep; label: string }[] = [
  { key: 'enquiry', label: 'Enquiry' }, { key: 'quotation', label: 'Quotation' }, { key: 'order', label: 'Sales Order' },
  { key: 'inward', label: 'Inward' }, { key: 'production', label: 'Production' }, { key: 'dc', label: 'Delivery' },
  { key: 'invoice', label: 'Invoice' }, { key: 'payment', label: 'Payment' },
];

// ---- names ---------------------------------------------------------------------------------------------------------
const SUFFIX = /\b(private|pvt|limited|ltd|llp|inc|co|company|corp|corporation|the|m\/s|ms|and|&)\b/g;
export const nameKey = (s: unknown) => String(s ?? '').toLowerCase().replace(SUFFIX, ' ').replace(/[^a-z0-9]+/g, '');
export const sameName = (a: string, b: string) => {
  if (!a || !b) return false;
  if (a === b) return true;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  return s.length >= 5 && l.includes(s);
};
export const phoneKey = (s: unknown) => { const d = String(s ?? '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
export const iso = (v: unknown) => { const d = new Date(String(v ?? '')); return Number.isNaN(d.getTime()) ? '' : d.toISOString(); };
/** A date-only field, with the time taken from created_at when it is the same day. */
export function when(dateField: unknown, createdAt: unknown): { at: string; dateOnly: boolean } {
  const d = String(dateField ?? '').trim();
  const c = iso(createdAt);
  if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
    if (c && c.slice(0, 10) === d) return { at: c, dateOnly: false };
    return { at: new Date(`${d}T00:00:00`).toISOString(), dateOnly: true };
  }
  const full = iso(d);
  if (full) return { at: full, dateOnly: false };
  return { at: c, dateOnly: false };
}
export const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const custOf = (r: any) => r?.customer_name ?? r?.customer ?? r?.party_name ?? r?.customer_company ?? '';

/** Mails that came from these addresses, read live from the mailboxes this person may read (nothing is stored). */
async function receivedFrom(addresses: string[]): Promise<any[]> {
  if (!addresses.length) return [];
  const { accounts } = await mailIntegrationService.getAccounts().catch(() => ({ accounts: [] }));
  const boxes = accounts.filter((a) => a.can_use !== false && a.can_read !== false && a.type !== 'sending').slice(0, 3);
  const found = await Promise.all(boxes.flatMap((a) => addresses.slice(0, 2).map((q) => mailIntegrationService.listMail({ account_id: a.id, folder: 'inbox', page: 0, q })
    .then((r) => r.mails.filter((m) => m.from.some((p) => addresses.includes(p.address.toLowerCase())))
      .map((m) => ({ id: `in-${a.id}-${m.uid}`, subject: m.subject, from_address: m.from[0]?.address, from_name: m.from[0]?.name, received_at: m.at, snippet: '' })))
    .catch(() => []))));
  return found.flat();
}

export async function rows(table: string, order = 'created_at', limit = 5000): Promise<any[]> {
  try {
    const { data, error } = await supabase.from(table).select('*').order(order, { ascending: false }).limit(limit);
    if (error) return [];
    return data ?? [];
  } catch { return []; }
}

// ---- the customer list -----------------------------------------------------------------------------------------------
export async function listJourneyCustomers(): Promise<JourneyCustomer[]> {
  const [cust, enq, quo, ord, dcs, inv] = await Promise.all([
    rows('cnc_customers'), rows('cnc_enquiries'), rows('cnc_quotations'), rows('cnc_sales_orders'), rows('cnc_deliveries'), rows('cnc_invoices'),
  ]);
  const map = new Map<string, JourneyCustomer>();
  const add = (name: unknown, weight: number) => {
    const n = String(name ?? '').trim();
    const k = nameKey(n);
    if (!k) return;
    const cur = map.get(k);
    if (cur) cur.count += weight;
    else map.set(k, { name: n, key: k, count: weight });
  };
  cust.forEach((c) => add(c.name, 0));
  [...enq, ...quo, ...ord, ...dcs, ...inv].forEach((r) => add(custOf(r), 1));
  return Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// ---- one customer's journey --------------------------------------------------------------------------------------------
export interface JourneyResult {
  events: JourneyEvent[];
  phones: string[];
  emails: string[];
  /** Sources that could not be read (not set up / not allowed), shown as a note. */
  skipped: string[];
}

export async function loadJourney(customerName: string, companyId: string | null): Promise<JourneyResult> {
  const key = nameKey(customerName);
  const isMe = (r: any) => sameName(nameKey(custOf(r)), key);
  const events: JourneyEvent[] = [];
  const skipped: string[] = [];

  const [cust, enq, quo, ord, inw, wos, dcs, inv, bank, retail, digital, crmLeads] = await Promise.all([
    rows('cnc_customers'), rows('cnc_enquiries'), rows('cnc_quotations'), rows('cnc_sales_orders'), rows('cnc_inwards'),
    rows('cnc_work_orders'), rows('cnc_deliveries'), rows('cnc_invoices'), rows('cnc_bank_transactions', 'txn_date'),
    rows('retail_store_orders', 'ordered_at'), rows('digital_store_orders'), rows('crm_leads'),
  ]);

  // contact details: phones and e-mails written on the customer and on its documents
  const phones = new Set<string>();
  const emails = new Set<string>();
  const addContact = (r: any) => {
    for (const p of [r.phone, r.mobile, r.contact, r.shipping_phone, r.driver_contact]) { const k = phoneKey(p); if (k) phones.add(k); }
    for (const e of [r.email]) { const m = String(e ?? '').trim().toLowerCase(); if (/@/.test(m)) emails.add(m); }
  };
  cust.filter((c) => sameName(nameKey(c.name), key)).forEach(addContact);
  [...enq, ...quo, ...ord].filter(isMe).forEach(addContact);

  // ---- the sales flow
  enq.filter(isMe).forEach((r) => {
    const w = when(r.received_date, r.created_at);
    events.push({ id: `enq-${r.id}`, ...w, channel: 'sales', step: 'enquiry', title: `Enquiry ${r.enquiry_no || r.lead_no || ''}`.trim(),
      detail: [r.part_name, r.description, r.source && `via ${r.source}`, r.contact_person && `contact ${r.contact_person}`].filter(Boolean).join(' · '),
      ref: r.enquiry_no || r.lead_no, qty: r.quantity, amount: num(r.estimated_value) || undefined, status: r.status });
  });
  quo.filter(isMe).forEach((r) => {
    const w = when(r.date, r.created_at);
    events.push({ id: `quo-${r.id}`, ...w, channel: 'sales', step: 'quotation', title: `Quotation ${r.quote_no || ''}`.trim(),
      detail: [r.part_name, r.unit_price && `₹${num(r.unit_price).toLocaleString('en-IN')} each`, r.valid_till && `valid till ${r.valid_till}`, r.salesperson && `by ${r.salesperson}`].filter(Boolean).join(' · '),
      ref: r.quote_no, qty: r.quantity, amount: num(r.total_value) || undefined, status: r.status });
  });
  ord.filter(isMe).forEach((r) => {
    const w = when(r.order_date, r.created_at);
    events.push({ id: `so-${r.id}`, ...w, channel: 'sales', step: 'order', title: `Sales Order ${r.order_no || ''}`.trim(),
      detail: [r.part_name, r.customer_po_no && `PO ${r.customer_po_no}`, r.delivery_date && `delivery by ${r.delivery_date}`].filter(Boolean).join(' · '),
      ref: r.order_no, qty: r.quantity, amount: num(r.total_value || r.value) || undefined, status: r.status });
  });
  inw.filter(isMe).forEach((r) => {
    const w = when(r.inward_date, r.created_at);
    events.push({ id: `inw-${r.id}`, ...w, channel: 'production', step: 'inward', title: `Inward ${r.inward_no || ''}`.trim(),
      detail: [r.part_name, r.category, r.party_dc_no && `party DC ${r.party_dc_no}`].filter(Boolean).join(' · '),
      ref: r.inward_no, qty: r.quantity, amount: num(r.total_amount) || undefined, status: r.status });
  });
  wos.filter(isMe).forEach((r) => {
    const w = when(r.start_date, r.created_at);
    events.push({ id: `wo-${r.id}`, ...w, channel: 'production', step: 'production', title: `Production ${r.wo_no || ''}`.trim(),
      detail: [r.part_name, `${num(r.completed)} of ${num(r.quantity)} finished`, num(r.rejected) ? `${num(r.rejected)} rejected` : '', r.due_date && `due ${r.due_date}`].filter(Boolean).join(' · '),
      ref: r.wo_no, qty: r.quantity, status: r.status });
  });
  // a multi-product challan is one row per product: one event per DC number
  const dcGroups = new Map<string, any[]>();
  dcs.filter(isMe).forEach((r) => { const k = String(r.delivery_no || r.id); dcGroups.set(k, [...(dcGroups.get(k) ?? []), r]); });
  dcGroups.forEach((list, no) => {
    const r = list[0];
    const w = when(r.delivery_date, r.created_at);
    events.push({ id: `dc-${r.id}`, ...w, channel: 'production', step: 'dc', title: `Delivery Challan ${no}`,
      detail: [list.map((x) => `${x.part_name || 'item'} × ${x.dispatch_qty ?? x.quantity ?? ''}`).join(', '), r.transport && `by ${r.transport}`].filter(Boolean).join(' · '),
      ref: no, qty: list.reduce((n, x) => n + num(x.dispatch_qty ?? x.quantity), 0), status: Array.from(new Set(list.map((x) => x.status).filter(Boolean))).join(' / ') });
  });
  const myInvoices = inv.filter(isMe);
  myInvoices.forEach((r) => {
    const w = when(r.invoice_date, r.created_at);
    const type = r.invoice_type || 'Sales Invoice';
    events.push({ id: `inv-${r.id}`, ...w, channel: 'finance', step: type === 'Sales Invoice' || type === 'Estimated' ? 'invoice' : undefined,
      title: `${type} ${r.invoice_no || ''}`.trim(), detail: [r.part_name, r.dc_no && `DC ${r.dc_no}`, r.cancelled && 'Cancelled'].filter(Boolean).join(' · '),
      ref: r.invoice_no, qty: r.quantity, amount: num(r.amount) || undefined, status: r.cancelled ? 'Cancelled' : r.status });
  });
  const invIds = new Set(myInvoices.map((r) => String(r.id)));
  bank.filter((b) => (b.direction === 'IN' || /receipt/i.test(b.kind)) && (sameName(nameKey(b.party_name), key) || invIds.has(String(b.invoice_id))))
    .forEach((b) => {
      const w = when(b.txn_date, b.created_at);
      events.push({ id: `pay-${b.id}`, ...w, channel: 'finance', step: 'payment', title: `Payment received ${b.txn_no || ''}`.trim(),
        detail: [b.mode, b.reference_no && `ref ${b.reference_no}`, b.description].filter(Boolean).join(' · '), ref: b.txn_no, amount: num(b.amount), status: b.status, direction: 'in' });
    });

  // ---- retail
  retail.filter((r) => sameName(nameKey(r.customer_company || r.customer), key) || (phoneKey(r.mobile) && phones.has(phoneKey(r.mobile)))).forEach((r) => {
    events.push({ id: `rt-${r.id}`, at: iso(r.ordered_at) || iso(r.created_at), channel: 'retail', title: `Retail order ${r.order_no || ''}`.trim(),
      detail: [Array.isArray(r.items) ? r.items.map((i: any) => i?.name || i?.product || i?.title).filter(Boolean).slice(0, 4).join(', ') : '', r.city, r.placed_by && `placed by ${r.placed_by}`].filter(Boolean).join(' · '),
      ref: r.order_no, amount: num(r.total) || undefined, status: r.status });
  });
  digital.filter((r) => sameName(nameKey(r.customer_name), key) || (phoneKey(r.phone) && phones.has(phoneKey(r.phone)))).forEach((r) => {
    events.push({ id: `ds-${r.id}`, at: iso(r.created_at), channel: 'retail', title: `Digital Store order ${r.order_no || ''}`.trim(),
      detail: [r.item_name, r.qty && `${r.qty} ${r.unit || ''}`.trim()].filter(Boolean).join(' · '), ref: r.order_no, amount: num(r.total) || undefined, status: r.status });
  });

  // ---- Leads CRM
  const myLeads = crmLeads.filter((l) => sameName(nameKey(l.organization), key) || sameName(nameKey(l.full_name), key) || (phoneKey(l.phone) && phones.has(phoneKey(l.phone))));
  myLeads.forEach((l) => {
    if (phoneKey(l.phone)) phones.add(phoneKey(l.phone));
    if (l.email) emails.add(String(l.email).toLowerCase());
    events.push({ id: `lead-${l.id}`, at: iso(l.created_at), channel: 'crm', title: `Lead ${l.full_name}${l.organization ? ` (${l.organization})` : ''}`,
      detail: [l.source && `from ${l.source}`, l.campaign, l.job_title].filter(Boolean).join(' · '), status: l.status });
  });
  if (myLeads.length) {
    const ids = myLeads.map((l) => l.id);
    const [notes, fups] = await Promise.all([
      supabase.from('crm_lead_notes').select('*').in('lead_id', ids).then((r) => r.data ?? [], () => []),
      supabase.from('crm_follow_ups').select('*').in('lead_id', ids).then((r) => r.data ?? [], () => []),
    ]);
    notes.forEach((n: any) => events.push({ id: `note-${n.id}`, at: iso(n.created_at), channel: 'crm', title: 'CRM note', detail: String(n.body || '').slice(0, 240) }));
    fups.forEach((f: any) => events.push({ id: `fu-${f.id}`, at: iso(f.scheduled_at) || iso(f.created_at), channel: 'crm', title: `Follow-up: ${f.title || f.type || ''}`.trim(), detail: f.description, status: f.status }));
  }

  // ---- calls: SIM calls and Tele CRM, matched on the phone number
  const phoneList = Array.from(phones);
  if (phoneList.length) {
    const sim = await supabase.from('sim_calls').select('*').in('number_key', phoneList).order('started_at', { ascending: false }).limit(500);
    if (sim.error) skipped.push('SIM calls');
    (sim.data ?? []).forEach((c: any) => events.push({ id: `sim-${c.id}`, at: iso(c.started_at), channel: 'call',
      title: `${c.direction === 'incoming' ? 'Incoming' : c.direction === 'outgoing' ? 'Outgoing' : c.direction === 'missed' ? 'Missed' : 'Phone'} call${c.contact_name ? ` · ${c.contact_name}` : ''}`,
      detail: [c.duration_sec ? `${Math.floor(c.duration_sec / 60)}m ${c.duration_sec % 60}s` : '', c.transcript_summary].filter(Boolean).join(' · '),
      direction: c.direction === 'outgoing' ? 'out' : 'in' }));
    const tele = await supabase.from('tele_calls').select('*').order('started_at', { ascending: false }).limit(2000);
    if (tele.error) skipped.push('Tele CRM calls');
    (tele.data ?? []).filter((c: any) => phones.has(phoneKey(c.customer_number))).forEach((c: any) => events.push({ id: `tele-${c.id}`, at: iso(c.started_at), channel: 'call',
      title: `Tele CRM ${c.direction === 'outbound' ? 'outgoing' : 'incoming'} call`, detail: [c.status, c.duration_seconds ? `${Math.floor(c.duration_seconds / 60)}m ${c.duration_seconds % 60}s` : ''].filter(Boolean).join(' · '),
      direction: c.direction === 'outbound' ? 'out' : 'in' }));
  }

  // ---- BI Chat: team messages that mention the customer (only conversations this user is in)
  const firstWord = customerName.trim().split(/\s+/).slice(0, 2).join(' ');
  if (firstWord.length >= 4) {
    const chat = await supabase.from('bi_chat_messages').select('id, content, created_at, sender_id, is_deleted').ilike('content', `%${firstWord}%`).order('created_at', { ascending: false }).limit(200);
    if (chat.error) skipped.push('BI Chat');
    (chat.data ?? []).filter((m: any) => !m.is_deleted).forEach((m: any) => events.push({ id: `chat-${m.id}`, at: iso(m.created_at), channel: 'chat', title: 'BI Chat message', detail: String(m.content || '').slice(0, 240) }));
  }

  // ---- mail (sent + received through Mail Integration)
  try {
    const [logs, inbound] = await Promise.all([
      mailIntegrationService.getLogs().catch(() => ({ logs: [] as any[] })),
      receivedFrom(Array.from(emails)),
    ]);
    const seen = new Set<string>();
    const mine = (m: any) => {
      const addrs = [m.from_address, m.to_address, ...(Array.isArray(m.to_addresses) ? m.to_addresses : []), ...(Array.isArray(m.cc_addresses) ? m.cc_addresses : [])]
        .map((a) => String(a ?? '').toLowerCase());
      if (addrs.some((a) => Array.from(emails).some((e) => a.includes(e)))) return true;
      return sameName(nameKey(m.from_name), key) || (key.length >= 5 && nameKey(m.subject).includes(key));
    };
    [...(logs.logs ?? []), ...inbound].forEach((m: any) => {
      if (!m || seen.has(String(m.id)) || !mine(m)) return;
      seen.add(String(m.id));
      const out = m.direction === 'outbound' || (!!m.to_addresses && !m.received_at);
      events.push({ id: `mail-${m.id}`, at: iso(m.received_at || m.created_at), channel: 'mail', direction: out ? 'out' : 'in',
        title: `${out ? 'Mail sent' : 'Mail received'}: ${m.subject || '(no subject)'}`,
        detail: String(m.snippet || m.body_text || '').replace(/\s+/g, ' ').slice(0, 240),
        who: out ? (Array.isArray(m.to_addresses) ? m.to_addresses.join(', ') : m.to_address) : (m.from_name || m.from_address) });
    });
  } catch { skipped.push('Mail'); }

  // ---- WhatsApp: chats whose number or name matches, last messages of each
  if (companyId) {
    try {
      const { chats } = await waApi<{ chats: WaChat[] }>(companyId, 'chats');
      const myChats = (chats ?? []).filter((c) => !c.isGroup && (phones.has(phoneKey(String(c.id).split('@')[0])) || sameName(nameKey(c.name), key))).slice(0, 5);
      for (const c of myChats) {
        try {
          const { messages } = await waApi<{ messages: WaMessage[] }>(companyId, 'messages', { query: { chatId: c.id, limit: '60', markRead: '0' } });
          (messages ?? []).forEach((m) => {
            const ts = m.timestamp > 1e12 ? m.timestamp : m.timestamp * 1000;
            events.push({ id: `wa-${m.id}`, at: new Date(ts).toISOString(), channel: 'whatsapp', direction: m.fromMe ? 'out' : 'in',
              title: `WhatsApp ${m.fromMe ? 'sent' : 'received'}${c.name ? ` · ${c.name}` : ''}`,
              detail: m.body ? String(m.body).slice(0, 240) : m.hasMedia ? `📎 ${m.filename || m.type}` : m.type });
          });
        } catch { /* one chat failed */ }
      }
    } catch { skipped.push('WhatsApp'); }
  }

  events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return { events: events.filter((e) => e.at), phones: phoneList, emails: Array.from(emails), skipped };
}
