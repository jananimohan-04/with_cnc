// Editing a saved invoice in the pipeline's Invoice Details panel: the lines, the totals they make, and what changed.
// The totals follow the database function erp_save_invoice line for line, so what is shown while typing is what is saved.

export interface InvoiceEditLine {
  id?: string;
  description: string;
  hsn: string;
  quantity: string;
  unit: string;
  rate: string;
  discount_pct: string;
  gst_rate: string;
}
export interface InvoiceTotals { basic: number; discount: number; taxable: number; cgst: number; sgst: number; igst: number; roundOff: number; total: number }

const num = (v: unknown) => Number(String(v ?? '').replace(/,/g, '')) || 0;
const round2 = (n: number) => (Math.sign(n) * Math.round((Math.abs(n) + 1e-9) * 100)) / 100;
const str = (v: unknown) => String(v ?? '').trim();

/** Amount of one line before GST. */
export const lineTaxable = (l: InvoiceEditLine) => round2(num(l.quantity) * num(l.rate) * (1 - num(l.discount_pct) / 100));

/** Two-digit GST state code from "33", "33BBC…" or "Tamil Nadu (33)"; '' when there is none. */
export function stateCode(v: unknown): string {
  const s = str(v);
  return /^\d{2}(?!\d)/.exec(s)?.[0] || /^\d{2}(?=[A-Z]{5}\d{4})/i.exec(s)?.[0] || /\((\d{2})\)\s*$/.exec(s)?.[1] || '';
}

/** Same state (or an unknown one) = CGST + SGST, another state = IGST. */
export function isIntraState(placeOfSupply: string, companyState: string): boolean {
  return !placeOfSupply || !companyState || placeOfSupply === companyState;
}

export function invoiceTotals(lines: InvoiceEditLine[], intra: boolean, defaultGst = 18): InvoiceTotals {
  let basic = 0, taxable = 0, tax = 0;
  for (const l of lines) {
    const t = lineTaxable(l);
    basic += round2(num(l.quantity) * num(l.rate));
    taxable += t;
    tax += round2((t * (str(l.gst_rate) === '' ? defaultGst : num(l.gst_rate))) / 100);
  }
  basic = round2(basic); taxable = round2(taxable); tax = round2(tax);
  const cgst = intra ? round2(tax / 2) : 0;
  const exact = round2(taxable + tax);
  const total = Math.sign(exact) * Math.round(Math.abs(exact));
  return { basic, discount: round2(basic - taxable), taxable, cgst, sgst: intra ? round2(tax - cgst) : 0, igst: intra ? 0 : tax, roundOff: round2(total - exact), total };
}

/** The editable lines of a saved invoice. An old invoice without lines gets one made from its header. */
export function linesOf(inv: any): InvoiceEditLine[] {
  const taxable = num(inv?.taxable_value) || num(inv?.basic_value) - num(inv?.discount_amount);
  const tax = num(inv?.cgst) + num(inv?.sgst) + num(inv?.igst);
  const headerGst = taxable > 0 ? String(round2((tax / taxable) * 100)) : '';
  const items: any[] = Array.isArray(inv?.items) ? inv.items : [];
  if (!items.length) {
    const qty = num(inv?.quantity) || 1;
    return [{
      description: str(inv?.part_name || inv?.description), hsn: '', quantity: String(qty), unit: str(inv?.unit) || 'Nos',
      rate: String(round2((taxable || num(inv?.amount) - tax) / qty)), discount_pct: '0', gst_rate: headerGst,
    }];
  }
  // the header carries GST but no line does (older invoices): the header's rate belongs to the lines
  const lineGst = items.some((i) => num(i.gst_rate) > 0);
  return items.map((i) => ({
    id: i.id, description: str(i.description || i.partName || i.part_name), hsn: str(i.hsn),
    quantity: str(i.quantity ?? i.qty), unit: str(i.unit), rate: str(i.rate ?? i.unitPrice), discount_pct: str(i.discount_pct ?? 0),
    gst_rate: !lineGst && tax > 0 ? headerGst : str(i.gst_rate),
  }));
}

const same = (a: InvoiceEditLine, b: InvoiceEditLine) => str(a.description) === str(b.description) && str(a.unit) === str(b.unit)
  && num(a.quantity) === num(b.quantity) && num(a.rate) === num(b.rate) && num(a.discount_pct) === num(b.discount_pct)
  && str(a.gst_rate) === str(b.gst_rate) && a.id === b.id;

/** 'none', only HSN codes ('hsn'), or anything that needs the invoice saved again with its totals ('lines'). */
export function lineChange(before: InvoiceEditLine[], after: InvoiceEditLine[]): 'none' | 'hsn' | 'lines' {
  if (before.length !== after.length || !after.every((l, i) => same(before[i], l))) return 'lines';
  const hsn = after.filter((l, i) => str(l.hsn) !== str(before[i].hsn));
  if (!hsn.length) return 'none';
  return hsn.every((l) => l.id) ? 'hsn' : 'lines';
}

/** The first thing wrong with the lines, or ''. */
export function lineError(lines: InvoiceEditLine[]): string {
  if (!lines.length) return 'Keep at least one product.';
  for (const [i, l] of lines.entries()) {
    const name = str(l.description) || `line ${i + 1}`;
    if (!str(l.description)) return `Enter the product name on line ${i + 1}.`;
    if (!(num(l.quantity) > 0)) return `Enter a quantity greater than 0 for ${name}.`;
    if (num(l.rate) < 0) return `The price of ${name} cannot be negative.`;
    if (num(l.discount_pct) < 0 || num(l.discount_pct) > 100) return `The discount of ${name} must be between 0 and 100.`;
    if (num(l.gst_rate) < 0 || num(l.gst_rate) > 100) return `The GST % of ${name} must be between 0 and 100.`;
  }
  return '';
}

/** `dc_no` can hold several challans ("2369, 2370"): replaces one number in it, whole numbers only. */
export function renameInDcList(list: string, from: string, to: string): string {
  const swap = (rx: RegExp) => String(list || '').replace(rx, (p) => (p.trim().toLowerCase() === from.trim().toLowerCase() ? p.replace(p.trim(), () => to) : p));
  const out = swap(/[^,;]+/g);   // a number may itself contain "/" (DC/12/26-27) ...
  return out !== String(list || '') ? out : swap(/[^,;/]+/g);   // ... or "/" may separate two numbers
}

/** What an invoice PDF prints as value before tax and before discount. basic_value is before the discount, taxable_value after it. */
export function printedValues(inv: any): { subtotal: number; discount: number; taxable: number } {
  const discount = num(inv?.discount_amount ?? inv?.discount);
  const basic = num(inv?.basic_value ?? inv?.taxable_value ?? inv?.subtotal);
  if (!discount) return { subtotal: num(inv?.subtotal) || basic, discount: 0, taxable: basic };
  const taxable = num(inv?.taxable_value) || round2(basic - discount);
  return { subtotal: round2(taxable + discount), discount, taxable };
}
