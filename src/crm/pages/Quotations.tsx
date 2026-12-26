// Every quotation and proforma invoice made in the CRM: open, download, or start a new one.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Download, FilePlus2, FileText, Package, Search } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { can, PERMISSIONS } from "../lib/permissions";
import { formatDate } from "../lib/format";
import { KIND_LABEL, type QuoteKind } from "../lib/quotes";
import { useAuth } from "../providers/AuthProvider";
import { PageHeader, TableWrap, Td, Th } from "../components/ui/pagebits";
import { Button, EmptyState, ErrorState, Input, Select, TableSkeleton } from "../components/ui/primitives";
import { newQuoteUrl, QuotesSetupCard, rupees, useQuoteDownload, type QuoteList } from "../components/QuoteBits";

export default function Quotations() {
  const { role, currentCompany } = useAuth();
  const res = useAsync<QuoteList>((signal) => api.get("/quotes", undefined, { signal }), [currentCompany?.id]);
  const { busyId, download } = useQuoteDownload();
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<QuoteKind | "">("");
  const rows = res.data?.data ?? [];
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (!kind || r.kind === kind) && (!q || [r.doc_no, r.client.name, r.client.contact, r.client.phone].some((v) => v?.toLowerCase().includes(q))));
  }, [rows, search, kind]);
  const canMake = can(role, PERMISSIONS.LEAD_CREATE);

  return (
    <div className="space-y-3">
      <PageHeader title="Quotations" subtitle="Quotations and proforma invoices made for your leads."
        actions={<>
          <Link to="/crm/products"><Button icon={<Package className="size-3.5" />}>Products</Button></Link>
          {canMake && res.data?.ready ? <>
            <Link to={newQuoteUrl("proforma")}><Button icon={<FilePlus2 className="size-3.5" />}>New proforma</Button></Link>
            <Link to={newQuoteUrl("quotation")}><Button variant="primary" icon={<FilePlus2 className="size-3.5" />}>New quotation</Button></Link>
          </> : null}
        </>} />
      {res.error ? <ErrorState description={res.errorMessage} onRetry={() => void res.refetch()} /> : null}
      {res.data && !res.data.ready ? <QuotesSetupCard message={res.data.message} /> : null}
      {res.loading && !res.data ? <TableSkeleton /> : null}
      {res.data?.ready && rows.length === 0 ? <EmptyState icon={<FileText className="size-6" />} title="No quotations yet" description="Make one here, or from a card in the Quotation / Invoice column of the Sales Pipeline." /> : null}
      {rows.length ? (
        <>
          <div className="flex flex-wrap gap-2">
            <div className="relative w-64">
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
              <Input className="w-full pl-7" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number or customer" aria-label="Search quotations" />
            </div>
            <Select className="w-44" value={kind} onChange={(e) => setKind(e.target.value as QuoteKind | "")} aria-label="Type">
              <option value="">All types</option><option value="quotation">Quotation</option><option value="proforma">Proforma Invoice</option>
            </Select>
          </div>
          <TableWrap>
            <thead><tr><Th>Number</Th><Th>Type</Th><Th>Date</Th><Th>Customer</Th><Th className="text-right">Total</Th><Th className="text-right">PDF</Th></tr></thead>
            <tbody>
              {shown.map((q) => (
                <tr key={q.id} className="hover:bg-slate-50">
                  <Td><Link to={`/crm/quotations/${q.id}`} className="font-bold text-brand-700 hover:underline">{q.doc_no}</Link></Td>
                  <Td>{KIND_LABEL[q.kind]}</Td>
                  <Td>{formatDate(q.doc_date)}</Td>
                  <Td>{q.lead_id ? <Link to={`/crm/leads/${q.lead_id}`} className="hover:text-brand-700 hover:underline">{q.client.name}</Link> : q.client.name}</Td>
                  <Td className="text-right font-bold tabular-nums text-ink">{rupees(q.total)}</Td>
                  <Td className="text-right"><Button size="sm" variant="ghost" loading={busyId === q.id} disabled={busyId !== null} icon={<Download className="size-3.5" />} onClick={() => void download(q.id)}>Download</Button></Td>
                </tr>
              ))}
              {shown.length === 0 ? <tr><Td className="py-4 text-ink-3">Nothing matches.</Td></tr> : null}
            </tbody>
          </TableWrap>
        </>
      ) : null}
    </div>
  );
}
