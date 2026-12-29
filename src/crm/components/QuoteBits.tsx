// Quotation / sales invoice pieces used on the pipeline cards, the lead page and the list.
import { lazy, Suspense, useState } from "react";
import { Database, Download, FilePlus2, FileText } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { can, PERMISSIONS } from "../lib/permissions";
import { formatDate } from "../lib/format";
import type { Lead } from "../lib/types";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { KIND_LABEL, loadSeller, quoteFileName, quotePdf, type CrmQuote, type CrmQuoteRow, type QuoteKind } from "../lib/quotes";
import { Button, Card, CardHeader } from "./ui/primitives";

export interface QuoteList { ready: boolean; message?: string; data: CrmQuoteRow[] }
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
/** What the popup shows: a saved document (quoteId) or a new one, for a lead or for anybody. */
export interface QuoteTarget { kind: QuoteKind; quoteId?: string; leadId?: string }

const QuotePopup = lazy(() => import("./QuotePopup"));
/** The quotation / sales invoice popup: open(target) shows it; `popup` goes at the end of the page. */
export function useQuotePopup({ onChanged, onClosed, initial = null }: { onChanged: () => void; onClosed?: () => void; initial?: QuoteTarget | null }) {
  const [target, setTarget] = useState<QuoteTarget | null>(initial);
  return {
    open: setTarget,
    isOpen: target !== null,
    popup: target ? <Suspense fallback={null}><QuotePopup target={target} onClose={() => { setTarget(null); onClosed?.(); }} onChanged={onChanged} /></Suspense> : null,
  };
}

/** Downloads a saved document as the PDF. */
export function useQuoteDownload() {
  const { currentCompany } = useAuth();
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const download = async (id: string) => {
    if (busyId || !currentCompany) return;
    setBusyId(id);
    try {
      const [quote, { seller }] = await Promise.all([api.get<CrmQuote>(`/quotes/${id}`), loadSeller(currentCompany)]);
      (await quotePdf(quote, seller)).save(quoteFileName(quote));
    } catch (e) {
      toast.fromError(e, "Could not make the PDF.");
    } finally {
      setBusyId(null);
    }
  };
  return { busyId, download };
}

/** The SQL file has not been run yet. */
export function QuotesSetupCard({ message }: { message?: string }) {
  return (
    <Card className="border-amber-300 bg-amber-50 p-4">
      <p className="flex items-start gap-2 text-sm text-amber-900"><Database className="mt-0.5 size-4 shrink-0" aria-hidden />{message}</p>
    </Card>
  );
}

/** Pipeline card, Quotation / Invoice column: make the document, or open / download the latest one. */
export function QuoteOnCard({ lead, kind, latest, onOpen }: { lead: Lead; kind: QuoteKind; latest?: CrmQuoteRow; onOpen: (target: QuoteTarget) => void }) {
  const { role } = useAuth();
  const { busyId, download } = useQuoteDownload();
  if (!latest) {
    if (!can(role, PERMISSIONS.LEAD_CREATE)) return null;
    return (
      <button type="button" onClick={() => onOpen({ kind, leadId: lead.id })}
        className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-white px-2 py-1 text-[11px] font-bold text-amber-800 ring-1 ring-amber-300 hover:bg-amber-100">
        <FilePlus2 className="size-3.5 shrink-0" aria-hidden />Create {KIND_LABEL[kind]}
      </button>
    );
  }
  return (
    <div className="mt-1.5 flex items-center gap-1 rounded-lg bg-white p-0.5 ring-1 ring-amber-300">
      <button type="button" onClick={() => onOpen({ kind, quoteId: latest.id })} title={`Open ${KIND_LABEL[kind]} ${latest.doc_no}`}
        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-50">
        <FileText className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">{latest.doc_no}</span>
        <span className="ml-auto shrink-0">{rupees(latest.total)}</span>
      </button>
      <button type="button" onClick={() => void download(latest.id)} disabled={busyId !== null} title="Download PDF" aria-label={`Download ${latest.doc_no}`}
        className="shrink-0 rounded-md bg-amber-500 p-1.5 text-white hover:bg-amber-600 disabled:opacity-50">
        <Download className={`size-3.5 ${busyId ? "animate-pulse" : ""}`} aria-hidden />
      </button>
    </div>
  );
}

/** Lead page: every quotation and sales invoice of this lead. */
export function LeadQuotesCard({ lead }: { lead: Lead }) {
  const { role } = useAuth();
  const list = useAsync<QuoteList>((signal) => api.get("/quotes", { lead_id: lead.id }, { signal }), [lead.id]);
  const { busyId, download } = useQuoteDownload();
  const quote = useQuotePopup({ onChanged: () => void list.refetch() });
  if (list.data && !list.data.ready) return null;
  const rows = list.data?.data ?? [];
  return (
    <Card>
      <CardHeader title="Quotations" />
      <div className="space-y-2 p-3">
        {list.errorMessage ? <p className="text-xs text-danger">{list.errorMessage}</p> : null}
        {!list.loading && !list.error && rows.length === 0 ? <p className="text-xs text-ink-3">No quotation or sales invoice made yet.</p> : null}
        {rows.map((q) => (
          <div key={q.id} className="flex items-center gap-2 text-xs">
            <button type="button" onClick={() => quote.open({ kind: q.kind, quoteId: q.id })} className="min-w-0 flex-1 truncate text-left font-semibold text-brand-700 hover:underline" title={KIND_LABEL[q.kind]}>{q.doc_no}</button>
            <span className="text-ink-3">{formatDate(q.doc_date)}</span>
            <b className="text-ink">{rupees(q.total)}</b>
            <button type="button" onClick={() => void download(q.id)} disabled={busyId !== null} title="Download PDF" aria-label={`Download ${q.doc_no}`} className="rounded-md p-1 text-ink-2 hover:bg-slate-100 disabled:opacity-50"><Download className="size-3.5" /></button>
          </div>
        ))}
        {can(role, PERMISSIONS.LEAD_CREATE) ? (
          <div className="flex gap-1.5">
            <Button size="sm" icon={<FilePlus2 className="size-3.5" />} onClick={() => quote.open({ kind: "quotation", leadId: lead.id })}>Quotation</Button>
            <Button size="sm" icon={<FilePlus2 className="size-3.5" />} onClick={() => quote.open({ kind: "proforma", leadId: lead.id })}>Sales Invoice</Button>
          </div>
        ) : null}
      </div>
      {quote.popup}
    </Card>
  );
}
