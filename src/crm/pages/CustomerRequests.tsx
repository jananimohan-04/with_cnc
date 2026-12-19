// Customer Portal: everything customers sent through their private links (messages, call backs, service requests,
// feedback, referrals), open first. A link is made on each lead's page.
import { useState } from "react";
import { Link } from "react-router-dom";
import { Gift, Globe, Inbox, Search, Star, Wrench } from "lucide-react";
import { api } from "../lib/api";
import { useAsync, useDebounced } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { formatDateTime, formatRelative } from "../lib/format";
import { PORTAL_KIND_LABELS, PORTAL_KIND_STYLES, requestSummary, type PortalKind, type PortalRequest } from "../lib/portalRequests";
import { PageHeader, StatCard } from "../components/ui/pagebits";
import { Button, Card, EmptyState, Input, Select, Skeleton } from "../components/ui/primitives";
import { Modal } from "../components/ui/Modal";
import { PortalLinkBox } from "../components/LeadPortalCard";
import type { Lead } from "../lib/types";

interface Payload {
  ready: boolean;
  message?: string;
  data: PortalRequest[];
  summary: { open: number; open_service: number; rating_avg: number | null; rating_count: number; referrals: number; referrals_won: number } | null;
}

export default function CustomerRequests() {
  const { role, currentCompany } = useAuth();
  const toast = useToast();
  const [status, setStatus] = useState("open");
  const [kind, setKind] = useState("");
  const [mine, setMine] = useState(role === "salesperson");
  const res = useAsync<Payload>(
    (signal) => api.get("/portal-requests", { status, kind, mine: mine ? "true" : "" }, { signal }),
    [currentCompany?.id, status, kind, mine],
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const s = res.data?.summary;

  async function mark(r: PortalRequest) {
    setBusy(r.id);
    try {
      await api.post(`/portal-requests/${r.id}/${r.status === "open" ? "done" : "reopen"}`);
      await res.refetch();
    } catch (e) {
      toast.fromError(e, "Could not change the request.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <PageHeader
        title="Customer Portal"
        subtitle="What customers sent from their private page. Make a link here, or on the lead's own page."
        actions={res.data?.ready && role !== "viewer" && role !== "marketing" ? (
          <Button variant="primary" size="sm" icon={<Globe className="size-4" />} onClick={() => setShareOpen(true)}>Make a portal link</Button>
        ) : null}
      />
      {shareOpen ? <ShareLinkModal onClose={() => setShareOpen(false)} /> : null}
      {res.data && !res.data.ready ? <Card className="border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{res.data.message}</Card> : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Open requests" value={s?.open ?? "—"} icon={<Inbox className="size-5" />} color="blue" />
        <StatCard label="Open service requests" value={s?.open_service ?? "—"} icon={<Wrench className="size-5" />} color="red" />
        <StatCard label="Feedback (90 days)" value={s?.rating_avg !== null && s?.rating_avg !== undefined ? `${s.rating_avg} ★` : "—"} hint={s ? `${s.rating_count} rating${s.rating_count === 1 ? "" : "s"}` : undefined} icon={<Star className="size-5" />} color="amber" />
        <StatCard label="Referrals" value={s?.referrals ?? "—"} hint={s?.referrals ? `${s.referrals_won} won` : undefined} icon={<Gift className="size-5" />} color="emerald" />
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
          <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="open">Open</option>
            <option value="done">Done</option>
            <option value="all">All</option>
          </Select>
          <Select className="w-auto" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind">
            <option value="">Every kind</option>
            {(Object.keys(PORTAL_KIND_LABELS) as PortalKind[]).map((k) => <option key={k} value={k}>{PORTAL_KIND_LABELS[k]}</option>)}
          </Select>
          <label className="flex items-center gap-1.5 text-xs text-ink-2">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only my leads
          </label>
        </div>
        {res.loading && !res.data ? (
          <div className="p-4"><Skeleton className="h-24 w-full" /></div>
        ) : res.errorMessage ? (
          <p className="p-4 text-sm text-rose-600">{res.errorMessage}</p>
        ) : !res.data?.data.length ? (
          <EmptyState icon={<Inbox className="size-6" />} title={status === "open" ? "Nothing waiting" : "No requests"} description="Requests appear here as soon as a customer sends one from their portal page." />
        ) : (
          <ul className="divide-y divide-line">
            {res.data.data.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-3 px-3 py-2.5">
                <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ring-inset ${PORTAL_KIND_STYLES[r.kind]}`}>{PORTAL_KIND_LABELS[r.kind]}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    {r.lead ? (
                      <Link to={`/crm/leads/${r.lead.id}`} className="font-semibold text-ink hover:text-brand-700">{r.lead.full_name}</Link>
                    ) : <span className="font-semibold text-ink-3">Lead removed</span>}
                    <span className="text-[11px] text-ink-3" title={formatDateTime(r.created_at)}>{formatRelative(r.created_at)}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-ink-2">{requestSummary(r)}</p>
                  {r.referral_lead ? (
                    <Link to={`/crm/leads/${r.referral_lead.id}`} className="text-xs font-semibold text-emerald-700 hover:underline">
                      New lead: {r.referral_lead.full_name} →
                    </Link>
                  ) : null}
                </div>
                <Button size="sm" variant={r.status === "open" ? "secondary" : "ghost"} loading={busy === r.id} onClick={() => void mark(r)}>
                  {r.status === "open" ? "Mark done" : "Reopen"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** Pick a lead, make its private link and send it, without leaving this page. */
function ShareLinkModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [term, setTerm] = useState("");
  const search = useDebounced(term, 300);
  const [picked, setPicked] = useState<Lead | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const leads = useAsync<{ data: Lead[] }>(
    (signal) => api.get("/leads", { search, page: 1, page_size: 8, view: "active", sort: "updated_at", order: "desc" }, { signal }),
    [search],
  );

  async function make(lead: Lead) {
    setPicked(lead);
    setUrl("");
    setBusy(true);
    try {
      const r = await api.post<{ url: string }>(`/leads/${lead.id}/portal-link`);
      setUrl(r.url);
    } catch (e) {
      toast.fromError(e, "Could not make the link.");
      setPicked(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Make a portal link" description="Choose the customer, then copy the link or send it by WhatsApp or e-mail.">
      {picked && url ? (
        <div className="space-y-3">
          <p className="text-sm text-ink">Link for <b>{picked.full_name}</b>:</p>
          <PortalLinkBox url={url} lead={picked} />
          <Button size="sm" variant="ghost" onClick={() => { setPicked(null); setUrl(""); }}>Choose another lead</Button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
            <Input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search by name, phone or e-mail" className="pl-8" />
          </div>
          {leads.loading && !leads.data ? <Skeleton className="h-24 w-full" /> : null}
          <ul className="divide-y divide-line rounded-lg border border-line">
            {(leads.data?.data ?? []).map((l) => (
              <li key={l.id} className="flex items-center gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-ink">{l.full_name}</div>
                  <div className="truncate text-[11px] text-ink-3">{[l.phone, l.email, l.organization].filter(Boolean).join(" · ") || "No contact details"}</div>
                </div>
                <Button size="sm" variant="secondary" loading={busy && picked?.id === l.id} disabled={busy} onClick={() => void make(l)}>Make link</Button>
              </li>
            ))}
            {leads.data && !leads.data.data.length ? <li className="px-3 py-4 text-center text-xs text-ink-3">No leads found.</li> : null}
          </ul>
        </div>
      )}
    </Modal>
  );
}
