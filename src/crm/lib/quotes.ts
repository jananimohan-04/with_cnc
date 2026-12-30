// Quotations and sales invoices of the CRM: their shape, and the PDF. A sales invoice is stored as kind "proforma"
// (its first name; the database only knows that word). The PDF is BI's own quotation document
// (src/lib/quotationDocument.ts) with the company details, design and colour chosen in BI.
import { buildQuotePdf, type QuoteDoc } from "@/lib/quotationDocument";
import { calcLine, emptyLine, money, type QuoteLine, type QuoteTaxInput } from "@/lib/quotationCalc";
import { salesDocShareDoc, type ShareDoc } from "@/lib/shareDoc";
import { hasContent, resolveSeller, syncProfileStore, type QuoteSeller } from "@/lib/companyProfile";

export type QuoteKind = "quotation" | "proforma";
export const KIND_LABEL: Record<QuoteKind, string> = { quotation: "Quotation", proforma: "Sales Invoice" };

export interface CrmProduct { id: string; name: string; description: string | null; hsn: string | null; unit: string; price: number }
export interface CrmQuoteClient { name: string; contact: string; phone: string; email: string; address: string; gstin: string }
export interface CrmQuote {
  id: string;
  lead_id: string | null;
  kind: QuoteKind;
  doc_no: string;
  doc_date: string;
  client: CrmQuoteClient;
  lines: QuoteLine[];
  tax: QuoteTaxInput;
  terms: string | null;
  notes: string | null;
  total: number;
  created_by: string | null;
  created_at: string;
}
/** What a list or a pipeline card needs. */
export type CrmQuoteRow = Pick<CrmQuote, "id" | "lead_id" | "kind" | "doc_no" | "doc_date" | "client" | "total" | "created_by" | "created_at">;

export const emptyClient = (): CrmQuoteClient => ({ name: "", contact: "", phone: "", email: "", address: "", gstin: "" });

const num = (s: string) => { const n = Number(String(s).replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
/** GST as it is typed on the page (one rate, same or other state) and as the document keeps it. */
export const taxFrom = (rate: string, igst: boolean): QuoteTaxInput => {
  const n = Math.max(0, Math.min(100, num(rate)));
  return igst ? { cgst: "0", sgst: "0", igst: String(n) } : { cgst: String(n / 2), sgst: String(n / 2), igst: "0" };
};
export const taxRate = (t: QuoteTaxInput) => ({ rate: String(num(t.cgst) + num(t.sgst) + num(t.igst)), igst: num(t.igst) > 0 });

/** A line filled from the product list. */
export const lineFrom = (p: CrmProduct, line: QuoteLine): QuoteLine => ({ ...line, hsn: p.hsn ?? "", unit: p.unit, unitPrice: String(p.price) });
export const findProduct = (list: CrmProduct[], name: string | null | undefined) => {
  const n = (name ?? "").trim().toLowerCase();
  return n ? list.find((p) => p.name.trim().toLowerCase() === n) : undefined;
};
let lineNo = 0;
export const newLine = (): QuoteLine => ({ ...emptyLine(`c${Date.now()}-${++lineNo}`), unit: "Nos" });

/** The discount % when every row has the same one ("" = no discount), or null when the rows differ. */
export const sameDiscount = (lines: QuoteLine[]): string | null => {
  const first = lines[0]?.discount.trim() ?? "";
  return lines.every((l) => l.discount.trim() === first || (Number(l.discount) === 0 && Number(first) === 0)) ? first : null;
};
/** The items' amount before the discount, and what the discount takes off (rows with a mistake are left out, as in the total). */
export function discountOf(lines: QuoteLine[]): { before: number; off: number } {
  let before = 0, after = 0;
  for (const l of lines) {
    const r = calcLine(l);
    if (!r.active || Object.keys(r.issues).length) continue;
    before += money(num(l.unitPrice) * num(l.qty));
    after += r.amount;
  }
  return { before: money(before), off: money(before - after) };
}

/** The issuing company as BI's Quotation Profile has it; complete = false while nothing has been filled in there. */
export async function loadSeller(company: { id: string; name: string }): Promise<{ seller: QuoteSeller; complete: boolean }> {
  const store = await syncProfileStore(company.id, { orgName: company.name, email: "" });
  return { seller: resolveSeller(store, undefined), complete: hasContent(store) };
}

/** The design picked in BI (Quotations > PDF design); the CRM changes the same choice. */
export const DESIGN_KEYS = { template: "metal-pdf-template", color: "metal-pdf-color" };
export function getDesign(): { templateId: string; colorId: string } {
  try {
    return { templateId: localStorage.getItem(DESIGN_KEYS.template) || "template-1", colorId: localStorage.getItem(DESIGN_KEYS.color) || "orange" };
  } catch { return { templateId: "template-1", colorId: "orange" }; }
}

export function quoteDoc(q: Pick<CrmQuote, "kind" | "doc_no" | "doc_date" | "client" | "lines" | "tax" | "terms" | "notes">, seller: QuoteSeller): QuoteDoc {
  const c = { ...emptyClient(), ...q.client };
  return {
    quoteNo: q.doc_no, date: q.doc_date, sellerName: seller.name,
    clients: [{ key: c.name.toLowerCase(), name: c.name, email: c.email, phone: c.phone, address: c.address, gstin: c.gstin }],
    lines: q.lines, tax: q.tax, terms: q.terms ?? "", notes: q.notes ?? "",
    extraInfo: c.contact && c.contact !== c.name ? `Contact: ${c.contact}` : undefined,
    noSampleDetails: true,
    ...(q.kind === "proforma" ? { kind: "invoice" as const, docTitle: KIND_LABEL.proforma } : {}),
  };
}

export const quoteFileName = (q: Pick<CrmQuote, "kind" | "doc_no" | "client">) =>
  `${KIND_LABEL[q.kind].replace(/ /g, "_")}_${(q.client.name || "Customer").replace(/[^a-z0-9]+/gi, "_").slice(0, 60)}_${q.doc_no || "draft"}.pdf`;

/** The document for the "Send on WhatsApp" / "Send by e-mail" windows; its total is the amount of the payment link. */
export function quoteShare(q: CrmQuote, seller: QuoteSeller): ShareDoc {
  const c = { ...emptyClient(), ...q.client };
  return salesDocShareDoc({
    kind: KIND_LABEL[q.kind], no: q.doc_no, date: q.doc_date, clientName: c.name, sellerName: seller.name,
    sellerPhone: seller.phones.find(Boolean), sellerEmail: seller.emails.find(Boolean),
    phones: [c.phone], emails: [{ email: c.email, person: c.contact }],
    items: q.lines.map((l) => ({ name: l.description.split("\n")[0], qty: l.qty, unit: l.unit })),
    total: q.total, payAmount: q.total,
    getPdf: async () => ({ blob: (await quotePdf(q, seller)).output("blob"), filename: quoteFileName(q) }),
  });
}

/** The finished PDF (a jsPDF document: .save(name) downloads it, .output("bloburl") shows it). */
export async function quotePdf(q: Parameters<typeof quoteDoc>[0], seller: QuoteSeller) {
  const { templateId, colorId } = getDesign();
  return buildQuotePdf(quoteDoc(q, seller), false, colorId, seller, templateId);
}
