// Ledger Dashboard: one flat party ledger built from bank entries, invoices and inwards.
// Pure functions (no network) so every rule is unit-tested.
//
// Party-ledger convention (matches the sheet it replaces):
//   Debit  = the party owes us more      (sales invoice to a customer; money paid OUT of the bank)
//   Credit = the party owes us less / we owe them (money received IN; credit note; purchase inward from a supplier)
// Balance = total debit - total credit  (positive = Dr, negative = Cr).

import type { BankRow, InvoiceRow } from './finance';
import { isNonSalesDoc } from '@/lib/invoiceTypes';

export type LedgerSource = 'Bank' | 'Invoice' | 'Inward' | 'Opening';

export interface LedgerLine {
  id: string;
  source: LedgerSource;
  date: string;          // yyyy-mm-dd ('' when unknown)
  ref: string;
  particulars: string;
  narration: string;
  /** For a bank entry: its description (and mode), used to decide whether the Ledger page shows it. */
  detail?: string;
  debit: number;
  credit: number;
  party: string;
  ledgerType: string;
  /** Bills only (invoice / inward): what is still unpaid after receipts already linked to it. */
  due?: number;
  /** Bank rows only: true when the receipt / payment is already linked to a specific invoice. */
  linked?: boolean;
  /** Numbers that lead to the order this bill belongs to (order no, challan no, project no ...), used to find its Company ID. */
  links?: string[];
}

/** The order's stamped unique number, e.g. 1001-06OCT26-0952AM, without the date and time -> 1001. */
export const stripStamp = (s: string) => s.replace(/-\d{2}[A-Za-z]{3}\d{2}-\d{4}(AM|PM)$/i, '');

/** Names compare ignoring capitals and extra spaces, so "Aadhiguru  Engineering" and "AADHIGURU ENGINEERING" are one party. */
export const nameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const day = (v: unknown): string => String(v ?? '').slice(0, 10);
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** The Ledger page shows a bank entry only when its description contains one of these payment words
 *  (UPI, UPI QR, IMPS, Mobile IMPS, NEFT, RTGS, Internal Transfer, Cheque, Demand Draft, POS Payment, ATM Transaction,
 *  Net Banking, Mobile Banking, Digital Wallet, Payment Gateway, NACH, Auto Debit, Bulk Transfer, SWIFT Transfer, Other),
 *  including the short forms banks print (IFT, By Clg, MB/, DD, ECS ...). */
export const PAYMENT_WORDS: RegExp[] = [
  /\bUPI\b/i, /\bIMPS\b/i, /\bNEFT\b/i, /\bRTGS\b/i, /\bSWIFT\b/i, /\bNACH\b/i, /\bPOS\b/i, /\bATM\b/i, /\bECS\b/i,
  /internal\s*(fund\s*)?transfer|\bIFT\b/i, /\bch(e)?que\b|\bchq\b|\bby\s*clg\b|\bclearing\b/i, /demand\s*draft|\bDD\b/i,
  /net\s*banking|internet\s*banking/i, /mobile\s*banking|^\s*MB\//i, /\bwallet\b|paytm|phonepe|gpay|google\s*pay|amazon\s*pay/i,
  /payment\s*gateway|razorpay|payu|ccavenue|billdesk|cashfree/i, /auto\s*debit|\bmandate\b/i, /bulk\s*(transfer|payment|upload)/i, /\bother/i,
  /petty\s*cash/i, /\bcash\b/i,   // petty cash and cash payments are payments too
];
export const hasPaymentWord = (text: string | null | undefined): boolean => PAYMENT_WORDS.some(re => re.test(String(text ?? '')));

export function fromBank(rows: BankRow[]): LedgerLine[] {
  // a cancelled entry is not money that moved: leaving it in made cancelled receipts still count as paid
  return rows.filter(r => String((r as any).status ?? '') !== 'Cancelled').map(r => ({
    id: `bank:${r.id}`, source: 'Bank' as const, date: day(r.txn_date), ref: r.reference_no ?? '',
    particulars: r.account_name ?? '', narration: r.mode || r.description || '', detail: `${r.description ?? ''} ${r.mode ?? ''}`,
    debit: r.direction === 'OUT' ? r2(num(r.amount)) : 0, credit: r.direction === 'IN' ? r2(num(r.amount)) : 0,
    party: r.party_name ?? '', ledgerType: r.party_type ?? '', linked: !!r.invoice_id,
  }));
}

/** Cancelled invoices, Proformas and Quotations are not accounting documents, so they are left out. */
export function fromInvoices(rows: InvoiceRow[]): LedgerLine[] {
  return rows.filter(i => !i.cancelled && !isNonSalesDoc(i.invoice_type)).map(i => {
    const credit = i.invoice_type === 'Credit Note';
    const total = r2(num(i.total));
    return {
      id: `inv:${i.id}`, source: 'Invoice' as const, date: day(i.invoice_date), ref: i.invoice_no ?? '',
      particulars: i.invoice_type || 'Sales Invoice', narration: i.dc_no ? `DC ${i.dc_no}` : (i.part_name ?? ''),
      debit: credit ? 0 : total, credit: credit ? total : 0, party: i.customer_name ?? '', ledgerType: 'Customer',
      links: [i.dc_no, i.po_no].filter((x): x is string => !!x),
      due: credit ? undefined : Math.max(0, i.balance !== undefined && i.balance !== null && i.balance !== '' ? num(i.balance) : total - num(i.received)),
    };
  });
}

/** Inward categories that are bills we owe: purchases from a supplier, and company expenses (rent, EB bill ...) owed to
 *  whoever is paid for them. Material received from a customer (CUSTOMER DC, NO DC, NEW PART ...) is not something we
 *  owe anyone, so it carries no amount. */
const PURCHASE_CATEGORIES = new Set(['GOODS PURCHASE', 'SERVICE PURCHASE', 'EXPENSES']);
export const isPurchaseInward = (category: unknown) => PURCHASE_CATEGORIES.has(String(category ?? '').trim().toUpperCase());

/** A purchase inward is what we owe the supplier: a credit on the supplier's ledger. */
export function fromInwards(rows: Record<string, unknown>[]): LedgerLine[] {
  return rows.filter(r => String(r.status ?? '') !== 'Deleted').flatMap(r => {
    const direct = r.total_amount ?? r.total ?? r.amount;
    const q = num(r.quantity), p = num(r.price), d = num(r.discount_percent ?? r.discount), g = num(r.gst_percent ?? r.gst);
    const amount = direct !== undefined && direct !== null && direct !== '' ? num(direct) : q * p * (1 - d / 100) * (1 + g / 100);
    const bill = isPurchaseInward(r.category);
    const ref = String(r.reference_no || r.inward_no || '');
    // Paid on the spot from petty cash (Inward > "Paid by petty cash"): that part of the bill is already paid.
    // The petty amount is capped at the bill, like the Petty Cash page and the database do.
    const pettyRaw = r.petty_amount;
    const pettyPaid = bill && r.petty_cash === true
      ? r2(Math.min(Math.max(pettyRaw !== undefined && pettyRaw !== null && String(pettyRaw).trim() !== '' ? num(pettyRaw) : amount, 0), amount))
      : 0;
    const lines: LedgerLine[] = [{
      id: `inw:${String(r.id ?? r.inward_no)}`, source: 'Inward' as const, date: day(r.inward_date ?? r.created_at),
      ref, particulars: `Inward ${String(r.category ?? '')}`.trim(),
      narration: String(r.part_name || r.product_name || ''), debit: 0, credit: bill ? r2(amount) : 0,
      party: String(r.party_name ?? ''), ledgerType: bill ? 'Supplier' : 'Customer', due: bill ? r2(amount - pettyPaid) : undefined,
      links: [r.sales_order_ref, r.project_name].filter(x => !!x).map(String),
    }];
    if (pettyPaid > 0) {
      lines.push({
        id: `inw-petty:${String(r.id ?? r.inward_no)}`, source: 'Inward' as const, date: day(r.petty_date ?? r.inward_date ?? r.created_at),
        ref, particulars: 'Paid by petty cash',
        narration: r.paid_by ? `Paid by ${String(r.paid_by)} (petty cash)` : 'Petty cash payment',
        debit: pettyPaid, credit: 0, party: String(r.party_name ?? ''), ledgerType: 'Supplier',
        linked: true,   // already taken off this bill's due above, so it is not used again for other bills
      });
    }
    return lines;
  });
}

/** Petty cash and bank entries are often saved with the party type "Other". When the name is a customer or supplier
 *  that has bills in the ledger, the entry is counted for that party, so a payment made from petty cash to a supplier
 *  (or a receipt from a customer) settles their balance. Money paid out goes to the supplier, money received to the
 *  customer, when a name is both. */
export function adoptPartyTypes(lines: LedgerLine[]): LedgerLine[] {
  const known = new Map<string, Set<string>>();
  for (const l of lines) {
    if (l.source === 'Bank' || (l.ledgerType !== 'Customer' && l.ledgerType !== 'Supplier')) continue;
    const k = nameKey(l.party); if (!k) continue;
    (known.get(k) ?? known.set(k, new Set()).get(k)!).add(l.ledgerType);
  }
  return lines.map(l => {
    if (l.source !== 'Bank' || l.ledgerType === 'Customer' || l.ledgerType === 'Supplier') return l;
    const types = known.get(nameKey(l.party));
    if (!types) return l;
    const t = types.size === 1 ? [...types][0] : l.debit > 0 ? 'Supplier' : 'Customer';
    return { ...l, ledgerType: t };
  });
}

/** Posted opening balances (Opening Balances page): the brought-forward line at the top of a customer's or supplier's ledger.
 *  A customer receivable is a debit, a supplier payable a credit; a credit balance / debit balance reverses it.
 *  It is a bill (`due`) so receipts and payments that are not tied to an invoice settle it first (oldest). */
export function fromOpening(rows: Record<string, unknown>[]): LedgerLine[] {
  return rows.filter(r => String(r.status ?? '') === 'Posted' && (r.entry_type === 'CUSTOMER' || r.entry_type === 'SUPPLIER')).map(r => {
    const amount = r2(num(r.amount));
    const dr = r.side === 'DR';
    const customer = r.entry_type === 'CUSTOMER';
    return {
      id: `open:${String(r.id)}`, source: 'Opening' as const, date: day(r.opening_date), ref: String(r.invoice_ref || r.entry_no || ''),
      particulars: 'Opening Balance', narration: String(r.remarks || r.balance_type || ''),
      debit: dr ? amount : 0, credit: dr ? 0 : amount, party: String(r.party_name ?? ''), ledgerType: customer ? 'Customer' : 'Supplier',
      due: (customer ? dr : !dr) ? amount : undefined,
    };
  });
}

export interface LedgerFilter { from?: string; to?: string; particulars?: string; party?: string; search?: string; sources?: LedgerSource[] }

export function filterLines(lines: LedgerLine[], f: LedgerFilter): LedgerLine[] {
  const part = (f.particulars ?? '').trim().toLowerCase();
  const search = (f.search ?? '').trim().toLowerCase();
  return lines.filter(l => {
    if (f.sources && !f.sources.includes(l.source)) return false;
    if (f.from && (!l.date || l.date < f.from)) return false;
    if (f.to && (!l.date || l.date > f.to)) return false;
    if (part && !l.particulars.toLowerCase().includes(part)) return false;
    if (f.party && nameKey(l.party) !== nameKey(f.party)) return false;
    if (search && ![l.date, l.ref, l.particulars, l.narration, l.party, l.ledgerType, String(l.debit || ''), String(l.credit || '')].some(x => x.toLowerCase().includes(search))) return false;
    return true;
  });
}

export type SortKey = 'date' | 'ref' | 'particulars' | 'narration' | 'debit' | 'credit' | 'party' | 'ledgerType';
export function sortLines(lines: LedgerLine[], key: SortKey, dir: 'asc' | 'desc'): LedgerLine[] {
  const m = dir === 'asc' ? 1 : -1;
  return [...lines].sort((a, b) => {
    const x = a[key], y = b[key];
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
    return c !== 0 ? c * m : a.id.localeCompare(b.id);
  });
}

export const dmy = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');

export interface PartySummary { party: string; ledgerType: string; debit: number; credit: number; balance: number; entries: number }
export function summarizeByParty(lines: LedgerLine[]): PartySummary[] {
  const map = new Map<string, PartySummary>();
  for (const l of lines) {
    const key = nameKey(l.party) || '(no party)';
    const e = map.get(key) ?? { party: l.party.trim() || '(no party)', ledgerType: l.ledgerType, debit: 0, credit: 0, balance: 0, entries: 0 };
    e.debit = r2(e.debit + l.debit); e.credit = r2(e.credit + l.credit); e.entries++;
    if (!e.ledgerType && l.ledgerType) e.ledgerType = l.ledgerType;
    map.set(key, e);
  }
  const out = [...map.values()].map(e => ({ ...e, balance: r2(e.debit - e.credit) }));
  return out.sort((a, b) => a.party.localeCompare(b.party, undefined, { sensitivity: 'base' }));
}

export interface StatementRow extends LedgerLine { balance: number }
export interface Statement { rows: StatementRow[]; opening: number; debit: number; credit: number; closing: number }
/** Party statement: everything before `from` is rolled into the opening balance, the rest runs chronologically. */
export function statementFor(lines: LedgerLine[], party: string, from?: string, to?: string): Statement {
  const mine = lines.filter(l => nameKey(l.party) === nameKey(party));
  // The opening row is everything before From, plus the opening balance entered for the party (Opening Balances page):
  // with no From date, or one on or before the opening date, that entry is still the starting point, not a line below it.
  const broughtForward = (l: LedgerLine) => (!!from && !!l.date && l.date < from)
    || (l.source === 'Opening' && (!from || !l.date || l.date <= from));
  const opening = r2(mine.filter(broughtForward).reduce((n, l) => n + l.debit - l.credit, 0));
  const inRange = mine.filter(l => !broughtForward(l) && (!from || !l.date || l.date >= from) && (!to || !l.date || l.date <= to))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  let bal = opening, debit = 0, credit = 0;
  const rows = inRange.map(l => { bal = r2(bal + l.debit - l.credit); debit = r2(debit + l.debit); credit = r2(credit + l.credit); return { ...l, balance: bal }; });
  return { rows, opening, debit, credit, closing: bal };
}
export const drCr = (n: number) => { const x = Math.round(n * 100) / 100; return x > 0 ? 'Dr' : x < 0 ? 'Cr' : ''; };   // rounded, so 0.1 + 0.2 - 0.3 is not "0.00 Dr"

export interface ReceivablePayable { receivable: number; payable: number; customers: number; suppliers: number }
/** Receivable = what customers owe (debit balances on Customer ledgers). Payable = what we owe suppliers (credit balances on Supplier ledgers).
 *  Customer lines and Supplier lines are totalled separately per party, so a company that is both is counted on each side. */
export function receivablePayable(lines: LedgerLine[]): ReceivablePayable {
  const out = { receivable: 0, payable: 0, customers: 0, suppliers: 0 };
  const bal = new Map<string, number>();
  for (const l of lines) {
    if ((l.ledgerType !== 'Customer' && l.ledgerType !== 'Supplier') || !nameKey(l.party)) continue;
    const k = `${l.ledgerType}|${nameKey(l.party)}`;
    bal.set(k, r2((bal.get(k) ?? 0) + l.debit - l.credit));
  }
  for (const [k, b] of bal) {
    if (k.startsWith('Customer|') && b > 0) { out.receivable = r2(out.receivable + b); out.customers++; }
    else if (k.startsWith('Supplier|') && b < 0) { out.payable = r2(out.payable - b); out.suppliers++; }
  }
  return out;
}

export interface Settlement { state: 'Completed' | 'Part' | 'Pending'; paid: number; left: number; days: number }
const dayNumber = (iso: string) => { const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`); return Number.isFinite(t) ? Math.floor(t / 86400000) : NaN; };

/** Which invoices / inward bills the bank statement has settled.
 *  Receipts from a customer (and payments to a supplier) that are not tied to one invoice are applied to that party's
 *  bills oldest first. Anything still unpaid counts the days since the bill's date: 0 = today, 1, 2, 3 ... */
export function settleDocuments(lines: LedgerLine[], today: string): Map<string, Settlement> {
  const out = new Map<string, Settlement>();
  const pool = new Map<string, number>();
  for (const l of lines) {
    if (l.source !== 'Bank' || l.linked || !l.party.trim()) continue;
    const key = l.ledgerType === 'Customer' && l.credit > 0 ? `C|${nameKey(l.party)}` : l.ledgerType === 'Supplier' && l.debit > 0 ? `S|${nameKey(l.party)}` : '';
    if (key) pool.set(key, r2((pool.get(key) ?? 0) + (l.credit || l.debit)));
  }
  const bills = lines.filter(l => l.due !== undefined && (l.source === 'Invoice' || l.source === 'Inward' || l.source === 'Opening'))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const now = dayNumber(today);
  for (const b of bills) {
    const owedToUs = b.source === 'Invoice' || (b.source === 'Opening' && b.ledgerType === 'Customer');
    const amount = owedToUs ? b.debit : b.credit;
    let left = r2(b.due ?? 0);
    const key = `${owedToUs ? 'C' : 'S'}|${nameKey(b.party)}`;
    const avail = pool.get(key) ?? 0;
    if (left > 0.005 && avail > 0) { const use = Math.min(avail, left); pool.set(key, r2(avail - use)); left = r2(left - use); }
    const paid = r2(Math.max(0, amount - left));
    const d = dayNumber(b.date);
    const days = Number.isFinite(d) && Number.isFinite(now) ? Math.max(0, now - d) : 0;
    out.set(b.id, { state: left <= 0.005 ? 'Completed' : paid > 0.005 ? 'Part' : 'Pending', paid, left: Math.max(0, left), days });
  }
  return out;
}
