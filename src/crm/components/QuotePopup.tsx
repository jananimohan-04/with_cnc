// The popup of one quotation or sales invoice: customer, items (picked from the product list or typed), GST, terms, the
// PDF, and sending it on WhatsApp or by e-mail (with or without a payment link). Opened with useQuotePopup (QuoteBits.tsx).
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { Download, Eye, Mail, MessageCircle, Palette, Plus, Save, Trash2 } from "lucide-react";
import { calcLine, calcTotals, QUOTE_UNITS, type QuoteLine } from "@/lib/quotationCalc";
import { defaultTermsText } from "@/lib/termsLibrary";
import type { QuoteSeller } from "@/lib/companyProfile";
import type { ShareDoc } from "@/lib/shareDoc";
import { EmailQuoteModal } from "@/pages/quotation/EmailQuoteModal";
import { WhatsappQuoteModal } from "@/pages/quotation/WhatsappQuoteModal";
import { GlobalPdfPreviewModal } from "@/pages/quotation/GlobalPdfPreviewModal";
import { PdfTemplateSelectorModal } from "@/pages/quotation/PdfTemplateSelectorModal";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { can, PERMISSIONS } from "../lib/permissions";
import type { Lead } from "../lib/types";
import {
  DESIGN_KEYS, discountOf, emptyClient, findProduct, getDesign, KIND_LABEL, lineFrom, loadSeller, newLine, quoteFileName, quotePdf, quoteShare, sameDiscount, taxFrom, taxRate,
  type CrmProduct, type CrmQuote, type CrmQuoteClient, type QuoteKind,
} from "../lib/quotes";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { ConfirmDialog, Modal } from "./ui/Modal";
import { TableWrap, Td, Th } from "./ui/pagebits";
import { Button, Card, CardHeader, ErrorState, Field, Input, PageLoader, Select, Textarea } from "./ui/primitives";
import { QuotesSetupCard, rupees, type QuoteList, type QuoteTarget } from "./QuoteBits";

interface Draft { doc_date: string; client: CrmQuoteClient; lines: QuoteLine[]; rate: string; igst: boolean; terms: string; notes: string }
interface Loaded { ready: boolean; message?: string; products: CrmProduct[]; quote: CrmQuote | null; kind: QuoteKind; leadId: string | null; start: Draft; from?: string; seller: QuoteSeller; complete: boolean }

type Action = "save" | "download" | "preview" | "whatsapp" | "email";

const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
const toDraft = (q: CrmQuote): Draft => {
  const { rate, igst } = taxRate(q.tax);
  return { doc_date: q.doc_date, client: { ...emptyClient(), ...q.client }, lines: q.lines, rate, igst, terms: q.terms ?? "", notes: q.notes ?? "" };
};
/** The last document's customer details over the lead's; what is empty there (a phone, an e-mail) stays from the lead. */
const over = (lead: CrmQuoteClient, last: CrmQuoteClient): CrmQuoteClient =>
  ({ ...lead, ...Object.fromEntries(Object.entries(last).filter(([, v]) => v)) });
/** The first line of an item is the product name, the rest are its details. */
const nameOf = (l: QuoteLine) => l.description.split("\n")[0];
const detailsOf = (l: QuoteLine) => l.description.split("\n").slice(1).join("\n");
const describe = (name: string, details: string) => (details ? `${name}\n${details}` : name);
const fill = (p: CrmProduct, l: QuoteLine): QuoteLine => ({ ...lineFrom(p, l), description: describe(p.name, p.description ?? "") });

interface PopupProps { onClose: () => void; /** saved or deleted: the lists behind the popup read again */ onChanged: () => void }

export default function QuotePopup({ target, onClose, onChanged }: PopupProps & { target: QuoteTarget }) {
  const { quoteId, leadId: leadParam = null, kind: kindParam } = target;
  const { currentCompany, companyId } = useAuth();

  const res = useAsync<Loaded>(async (signal) => {
    const sellerJob = loadSeller(currentCompany!);
    const list = await api.get<{ ready: boolean; message?: string; data: CrmProduct[] }>("/products", undefined, { signal });
    const base = { products: list.data, ready: list.ready, message: list.message, ...(await sellerJob) };
    if (quoteId && list.ready) {
      const quote = await api.get<CrmQuote>(`/quotes/${quoteId}`, undefined, { signal });
      return { ...base, quote, kind: quote.kind, leadId: quote.lead_id, start: toDraft(quote) };
    }
    const start: Draft = { doc_date: today(), client: emptyClient(), lines: [newLine()], rate: "18", igst: false, terms: defaultTermsText(companyId), notes: "" };
    let from: string | undefined;
    if (leadParam && list.ready) {
      const [lead, made] = await Promise.all([
        api.get<Lead>(`/leads/${leadParam}`, undefined, { signal }),
        api.get<QuoteList>("/quotes", { lead_id: leadParam }, { signal }),
      ]);
      start.client = { ...emptyClient(), name: lead.organization || lead.full_name, contact: lead.full_name, phone: lead.phone ?? "", email: lead.email ?? "", address: lead.location ?? "" };
      const wanted = findProduct(list.data, lead.interested_in);
      if (wanted) start.lines = [fill(wanted, start.lines[0])];
      // the customer details (GSTIN, address) come from the last document; an invoice also takes over the last quotation's items
      const quotation = kindParam === "proforma" ? made.data.find((q) => q.kind === "quotation") : undefined;
      if (quotation) {
        const q = toDraft(await api.get<CrmQuote>(`/quotes/${quotation.id}`, undefined, { signal }));
        Object.assign(start, q, { doc_date: start.doc_date, client: over(start.client, q.client) });
        from = quotation.doc_no;
      } else if (made.data[0]) start.client = over(start.client, made.data[0].client);
    }
    return { ...base, quote: null, kind: kindParam, leadId: leadParam, start, from };
  }, [quoteId, leadParam, kindParam, companyId], { enabled: Boolean(currentCompany) });

  if (res.data?.ready && !res.loading && !res.error) return <Editor loaded={res.data} onClose={onClose} onChanged={onChanged} />;
  return (
    <Modal open onClose={onClose} title={KIND_LABEL[kindParam]} size="full">
      {res.error ? <ErrorState description={res.errorMessage} onRetry={() => void res.refetch()} />
        : res.data && !res.data.ready ? <QuotesSetupCard message={res.data.message} />
        : <PageLoader label="Loading" />}
    </Modal>
  );
}

function Editor({ loaded, onClose, onChanged }: PopupProps & { loaded: Loaded }) {
  const { products, kind, leadId, seller, complete } = loaded;
  const { role, user } = useAuth();
  const toast = useToast();
  const [saved, setSaved] = useState(loaded.quote);
  const [d, setD] = useState<Draft>(loaded.start);
  const [dirty, setDirty] = useState(!loaded.quote);
  const [touched, setTouched] = useState(false); // something was typed since the last save: ask before closing
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState<Action | "">("");
  const [share, setShare] = useState<{ by: "whatsapp" | "email"; doc: ShareDoc } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [designOpen, setDesignOpen] = useState(false);
  const [design, setDesign] = useState(getDesign);
  const [removing, setRemoving] = useState(false);
  const working = useRef(false);

  const manager = role === "owner" || role === "admin" || role === "manager";
  const canEdit = can(role, PERMISSIONS.LEAD_CREATE) && (!saved || manager || saved.created_by === user?.id);
  const tax = useMemo(() => taxFrom(d.rate, d.igst), [d.rate, d.igst]);
  const totals = useMemo(() => calcTotals(d.lines, tax), [d.lines, tax]);
  const discount = sameDiscount(d.lines); // null = the rows have different discounts
  const less = useMemo(() => discountOf(d.lines), [d.lines]);
  const units = [...new Set<string>([...QUOTE_UNITS, ...products.map((p) => p.unit), ...d.lines.map((l) => l.unit)])];

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => {
    if (!touched || !canEdit) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [touched, canEdit]);

  const edit = (next: (v: Draft) => Draft) => { setD(next); setDirty(true); setTouched(true); };
  const change = (patch: Partial<Draft>) => edit((v) => ({ ...v, ...patch }));
  const client = (key: keyof CrmQuoteClient, value: string) => edit((v) => ({ ...v, client: { ...v.client, [key]: value } }));
  const line = (id: string, next: (l: QuoteLine) => QuoteLine) => edit((v) => ({ ...v, lines: v.lines.map((l) => (l.id === id ? next(l) : l)) }));
  /** Picking (or fully typing) a product name fills its HSN, unit, amount and details. */
  const rename = (id: string, name: string) => line(id, (l) => {
    const p = findProduct(products, name);
    return p && findProduct(products, nameOf(l))?.id !== p.id ? fill(p, l) : { ...l, description: describe(name, detailsOf(l)) };
  });

  const body = () => ({ kind, lead_id: leadId, doc_date: d.doc_date, client: d.client, lines: d.lines, tax, terms: d.terms, notes: d.notes });
  async function store(): Promise<CrmQuote> {
    if (saved && !dirty) return saved;
    const q = saved ? await api.patch<CrmQuote>(`/quotes/${saved.id}`, body()) : await api.post<CrmQuote>("/quotes", body());
    setSaved(q);
    setDirty(false);
    setTouched(false);
    onChanged();
    return q;
  }
  async function run(what: Action) {
    if (working.current) return;
    working.current = true;
    setBusy(what);
    try {
      if (what === "preview") {
        const pdf = await quotePdf({ ...body(), doc_no: saved?.doc_no ?? "Draft" }, seller);
        setPreview(URL.createObjectURL(pdf.output("blob")));
        return;
      }
      const q = canEdit ? await store() : saved!;
      if (what === "save") toast.success(`${KIND_LABEL[kind]} ${q.doc_no} saved.`);
      else if (what === "whatsapp" || what === "email") setShare({ by: what, doc: quoteShare(q, seller) });
      else (await quotePdf(q, seller)).save(quoteFileName(q));
    } catch (e) {
      toast.fromError(e, what === "download" || what === "preview" ? "Could not make the PDF." : "Could not save.");
    } finally {
      working.current = false;
      setBusy("");
    }
  }
  async function remove() {
    if (!saved) return;
    try {
      await api.delete(`/quotes/${saved.id}`);
      onChanged();
      onClose();
    } catch (e) {
      toast.fromError(e, "Could not delete.");
    }
  }
  const pickDesign = (key: keyof typeof DESIGN_KEYS, value: string) => {
    try { localStorage.setItem(DESIGN_KEYS[key], value); } catch { /* private mode */ }
    setDesign(getDesign());
  };

  const close = () => {
    if (preview || designOpen || share) return; // Escape belongs to the window on top
    if (touched && canEdit) setLeaving(true);
    else onClose();
  };

  return (
    <>
      <Modal open onClose={close} closeOnBackdrop={false} size="full"
        title={`${saved ? "" : "New "}${KIND_LABEL[kind]}${saved ? ` ${saved.doc_no}` : ""}`}
        footer={<>
          {saved && manager ? <Button variant="ghost" icon={<Trash2 className="size-3.5 text-rose-600" />} onClick={() => setRemoving(true)}>Delete</Button> : null}
          <Button icon={<Palette className="size-3.5" />} onClick={() => setDesignOpen(true)}>PDF design</Button>
          <Button icon={<Eye className="size-3.5" />} loading={busy === "preview"} disabled={busy !== ""} onClick={() => void run("preview")}>Preview</Button>
          {canEdit ? <Button icon={<Save className="size-3.5" />} loading={busy === "save"} disabled={busy !== "" || !dirty} onClick={() => void run("save")}>Save</Button> : null}
          {canEdit || saved ? <>
            <Button icon={<MessageCircle className="size-3.5 text-emerald-600" />} loading={busy === "whatsapp"} disabled={busy !== ""} onClick={() => void run("whatsapp")}>Send on WhatsApp</Button>
            <Button icon={<Mail className="size-3.5 text-blue-600" />} loading={busy === "email"} disabled={busy !== ""} onClick={() => void run("email")}>Send by e-mail</Button>
            <Button variant="primary" icon={<Download className="size-3.5" />} loading={busy === "download"} disabled={busy !== ""} onClick={() => void run("download")}>{canEdit && dirty ? "Save & download" : "Download PDF"}</Button>
          </> : null}
        </>}
      >
      <div className="space-y-3">
      {!complete ? (
        <Card className="border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          Your company details (GSTIN, address, phone, bank, logo) are empty, so the PDF prints only the company name. <a href="/quotation/company-profile" target="_blank" rel="noreferrer" className="font-bold underline">Fill the Company Profile</a>
        </Card>
      ) : null}
      {loaded.from ? <p className="text-xs text-ink-2">Filled from quotation <b>{loaded.from}</b>. Change anything you need.</p> : null}
      {!canEdit && saved ? <p className="text-xs text-ink-2">You can view and download this. Only the person who made it, a manager or an admin can change it.</p> : null}

      <fieldset disabled={!canEdit} className="min-w-0 space-y-3">
        <Card>
          <CardHeader title="Customer" />
          <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Customer / company name" htmlFor="q-name" required><Input id="q-name" value={d.client.name} maxLength={200} onChange={(e) => client("name", e.target.value)} /></Field>
            <Field label="Contact person" htmlFor="q-contact"><Input id="q-contact" value={d.client.contact} maxLength={200} onChange={(e) => client("contact", e.target.value)} /></Field>
            <Field label="Phone" htmlFor="q-phone"><Input id="q-phone" value={d.client.phone} maxLength={60} onChange={(e) => client("phone", e.target.value)} /></Field>
            <Field label="E-mail" htmlFor="q-email"><Input id="q-email" value={d.client.email} maxLength={200} onChange={(e) => client("email", e.target.value)} /></Field>
            <Field label="Address" htmlFor="q-address" className="sm:col-span-2"><Input id="q-address" value={d.client.address} maxLength={600} onChange={(e) => client("address", e.target.value)} /></Field>
            <Field label="GSTIN" htmlFor="q-gstin"><Input id="q-gstin" value={d.client.gstin} maxLength={15} onChange={(e) => client("gstin", e.target.value.toUpperCase())} /></Field>
            <Field label="Date" htmlFor="q-date" required><Input id="q-date" type="date" value={d.doc_date} onChange={(e) => change({ doc_date: e.target.value })} /></Field>
          </div>
        </Card>

        <Card>
          <CardHeader title="Products" subtitle={products.length ? "Type or choose a product name; its amount is filled in. Give a discount on one product in Disc. %, or on the whole bill below." : "Your product list is empty. Type the items here, or add products first."}
            actions={<Link to="/crm/products" target="_blank" className="text-xs font-semibold text-brand-700 hover:underline">Product list</Link>} />
          <datalist id="crm-products">{products.map((p) => <option key={p.id} value={p.name}>{rupees(p.price)}</option>)}</datalist>
          <TableWrap className="border-0 shadow-none">
            <thead><tr><Th className="w-8">#</Th><Th>Product name</Th><Th className="w-28 min-w-28">HSN / SAC</Th><Th className="w-20 min-w-20">Qty</Th><Th className="w-28 min-w-28">Unit</Th><Th className="w-32 min-w-32">Amount ₹</Th><Th className="w-24 min-w-24">Disc. %</Th><Th className="w-32 min-w-32 text-right">Total</Th><Th className="w-10"> </Th></tr></thead>
            <tbody>
              {d.lines.map((l, i) => {
                const r = calcLine(l);
                return (
                  <tr key={l.id} className="align-top">
                    <Td className="text-ink-3">{i + 1}</Td>
                    <Td className="min-w-56 space-y-1">
                      <Input list="crm-products" value={nameOf(l)} maxLength={200} placeholder="Type or choose a product" aria-label={`Product name, row ${i + 1}`} onChange={(e) => rename(l.id, e.target.value)} />
                      <Input value={detailsOf(l)} maxLength={1000} placeholder="Details (optional)" aria-label={`Details, row ${i + 1}`} className="w-full text-[11px]" onChange={(e) => line(l.id, (x) => ({ ...x, description: describe(nameOf(x), e.target.value) }))} />
                    </Td>
                    <Td><Input value={l.hsn} maxLength={20} aria-label={`HSN, row ${i + 1}`} onChange={(e) => line(l.id, (x) => ({ ...x, hsn: e.target.value }))} /></Td>
                    <Td><Input inputMode="decimal" value={l.qty} invalid={Boolean(r.issues.qty)} title={r.issues.qty} aria-label={`Quantity, row ${i + 1}`} onChange={(e) => line(l.id, (x) => ({ ...x, qty: e.target.value }))} /></Td>
                    <Td><Select value={l.unit} aria-label={`Unit, row ${i + 1}`} onChange={(e) => line(l.id, (x) => ({ ...x, unit: e.target.value }))}>{units.map((u) => <option key={u}>{u}</option>)}</Select></Td>
                    <Td><Input inputMode="decimal" value={l.unitPrice} invalid={Boolean(r.issues.unitPrice)} title={r.issues.unitPrice} aria-label={`Amount, row ${i + 1}`} onChange={(e) => line(l.id, (x) => ({ ...x, unitPrice: e.target.value }))} /></Td>
                    <Td><Input inputMode="decimal" value={l.discount} placeholder="0" invalid={Boolean(r.issues.discount)} title={r.issues.discount} aria-label={`Discount, row ${i + 1}`} onChange={(e) => line(l.id, (x) => ({ ...x, discount: e.target.value }))} /></Td>
                    <Td className="text-right font-bold tabular-nums text-ink">{rupees(r.amount)}</Td>
                    <Td><button type="button" aria-label={`Remove row ${i + 1}`} disabled={d.lines.length === 1} onClick={() => change({ lines: d.lines.filter((x) => x.id !== l.id) })} className="rounded-md p-1 text-ink-3 hover:text-rose-600 disabled:opacity-30"><Trash2 className="size-3.5" /></button></Td>
                  </tr>
                );
              })}
            </tbody>
          </TableWrap>
          <div className="flex flex-wrap items-start justify-between gap-4 p-3">
            <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => change({ lines: [...d.lines, { ...newLine(), discount: discount ?? "" }] })}>Add product</Button>
            <div className="w-full space-y-1.5 text-xs sm:w-80">
              <div className="flex gap-2">
                <Field label="GST %" htmlFor="q-gst" className="w-24"><Input id="q-gst" inputMode="decimal" value={d.rate} onChange={(e) => change({ rate: e.target.value })} /></Field>
                <Field label="GST type" htmlFor="q-gst-type" className="flex-1"><Select id="q-gst-type" value={d.igst ? "igst" : "cgst"} onChange={(e) => change({ igst: e.target.value === "igst" })}><option value="cgst">Same state (CGST + SGST)</option><option value="igst">Other state (IGST)</option></Select></Field>
              </div>
              <Field label="Discount % on the whole bill" htmlFor="q-discount" hint={discount === null ? "Each product has its own discount now. Typing here gives all of them the same one." : undefined}>
                <Input id="q-discount" inputMode="decimal" value={discount ?? ""} maxLength={6} placeholder={discount === null ? "Different per product" : "0"}
                  invalid={Boolean(discount && !(Number(discount) >= 0 && Number(discount) <= 100))}
                  onChange={(e) => edit((v) => ({ ...v, lines: v.lines.map((l) => ({ ...l, discount: e.target.value })) }))} />
              </Field>
              {less.off ? <>
                <Row label="Amount" value={less.before} />
                <div className="flex justify-between font-semibold text-emerald-700"><span>Discount{discount ? ` ${discount}%` : ""}</span><span className="tabular-nums" data-off>− {rupees(less.off)}</span></div>
              </> : null}
              <Row label="Amount before tax" value={totals.subtotal} />
              {totals.cgst ? <Row label={`CGST ${tax.cgst}%`} value={totals.cgst} /> : null}
              {totals.sgst ? <Row label={`SGST ${tax.sgst}%`} value={totals.sgst} /> : null}
              {totals.igst ? <Row label={`IGST ${tax.igst}%`} value={totals.igst} /> : null}
              {totals.roundOff ? <Row label="Round off" value={totals.roundOff} /> : null}
              <div className="flex justify-between border-t border-line pt-1.5 text-sm font-extrabold text-ink"><span>Total</span><span data-total>{rupees(totals.total)}</span></div>
            </div>
          </div>
        </Card>

        <div className="grid gap-3 lg:grid-cols-2">
          <Card className="p-3"><Field label="Terms and conditions" htmlFor="q-terms"><Textarea id="q-terms" rows={7} maxLength={8000} value={d.terms} onChange={(e) => change({ terms: e.target.value })} /></Field></Card>
          <Card className="p-3"><Field label="Notes" htmlFor="q-notes"><Textarea id="q-notes" rows={7} maxLength={4000} value={d.notes} onChange={(e) => change({ notes: e.target.value })} /></Field></Card>
        </div>
      </fieldset>
      </div>
      </Modal>

      {createPortal(<>
      <GlobalPdfPreviewModal open={Boolean(preview)} onClose={() => setPreview(null)} blobUrl={preview} filename={quoteFileName({ kind, doc_no: saved?.doc_no ?? "", client: d.client })} clientName={d.client.name} quoteNo={kind === "quotation" ? saved?.doc_no : undefined} />
      <PdfTemplateSelectorModal open={designOpen} onClose={() => setDesignOpen(false)} companyName={seller.name}
        activeTemplateId={design.templateId} onSelectTemplate={(id) => pickDesign("template", id)} activeColorId={design.colorId} onSelectColor={(id) => pickDesign("color", id)} />
      </>, document.body)}
      {share?.by === "whatsapp" ? <WhatsappQuoteModal open onClose={() => setShare(null)} share={share.doc} /> : null}
      {share?.by === "email" ? <EmailQuoteModal open onClose={() => setShare(null)} share={share.doc} /> : null}
      <ConfirmDialog open={leaving} onClose={() => setLeaving(false)} onConfirm={onClose} title="Close without saving?" description="What you typed is not saved yet." confirmLabel="Close without saving" tone="danger" />
      <ConfirmDialog open={removing} onClose={() => setRemoving(false)} onConfirm={remove} title={`Delete ${saved?.doc_no ?? ""}?`} description="The document is removed for everyone. This cannot be undone." confirmLabel="Delete" tone="danger" />
    </>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return <div className="flex justify-between text-ink-2"><span>{label}</span><span className="tabular-nums">{rupees(value)}</span></div>;
}
