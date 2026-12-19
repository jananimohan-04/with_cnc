// Lead page: the customer's private portal link (make, send, turn off) and what they sent through it.
import { useState } from "react";
import { Copy, Globe, Mail, MessageCircle } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import type { Lead } from "../lib/types";
import { whatsappNumber } from "../lib/contact";
import { formatRelative } from "../lib/format";
import { PORTAL_KIND_LABELS, PORTAL_KIND_STYLES, requestSummary, type PortalRequest } from "../lib/portalRequests";
import { Button, Card, CardHeader } from "./ui/primitives";

interface PortalState {
  ready: boolean;
  message?: string;
  active_links: number;
  open_count: number;
  last_opened_at: string | null;
  requests: PortalRequest[];
}

export function LeadPortalCard({ lead, onChanged }: { lead: Lead; onChanged: () => void }) {
  const { role, user } = useAuth();
  const toast = useToast();
  const state = useAsync<PortalState>((signal) => api.get(`/leads/${lead.id}/portal`, undefined, { signal }), [lead.id]);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const mayShare = role === "owner" || role === "admin" || role === "manager" || (role === "salesperson" && lead.assigned_to === user?.id);

  async function make() {
    setBusy(true);
    try {
      const r = await api.post<{ url: string }>(`/leads/${lead.id}/portal-link`);
      setUrl(r.url);
      await state.refetch();
    } catch (e) {
      toast.fromError(e, "Could not make the link.");
    } finally {
      setBusy(false);
    }
  }
  async function revoke() {
    setBusy(true);
    try {
      const r = await api.post<{ revoked: number }>(`/leads/${lead.id}/portal/revoke`);
      setUrl("");
      toast.success(r.revoked ? "The customer's links no longer work." : "There were no links to turn off.");
      await state.refetch();
    } catch (e) {
      toast.fromError(e, "Could not turn the links off.");
    } finally {
      setBusy(false);
    }
  }
  async function done(id: string) {
    try {
      await api.post(`/portal-requests/${id}/done`);
      await state.refetch();
      onChanged();
    } catch (e) {
      toast.fromError(e, "Could not close the request.");
    }
  }

  const s = state.data;
  const open = (s?.requests ?? []).filter((r) => r.status === "open");

  return (
    <Card>
      <CardHeader
        title="Customer portal"
        subtitle={s?.ready ? (s.active_links ? `Link opened ${s.open_count} time${s.open_count === 1 ? "" : "s"}${s.last_opened_at ? `, last ${formatRelative(s.last_opened_at)}` : ""}` : "No link sent yet") : undefined}
        actions={open.length ? <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-bold text-white">{open.length} open</span> : undefined}
      />
      <div className="space-y-2 p-3 text-sm">
        {s && !s.ready ? <p className="text-xs text-amber-700">{s.message}</p> : null}
        {s?.ready ? (
          <>
            <p className="text-xs text-ink-3">A private page for this customer (no sign-up): how the enquiry is going, the next appointment, and a place to send a message, ask for a call back, raise a service request, give feedback or refer someone.</p>
            {url ? <PortalLinkBox url={url} lead={lead} /> : null}
            {mayShare ? (
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="primary" loading={busy} icon={<Globe className="size-3.5" />} onClick={() => void make()}>
                  {s.active_links ? "Make a new link" : "Make portal link"}
                </Button>
                {s.active_links ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => void revoke()}>Turn off links</Button> : null}
              </div>
            ) : null}
            {s.requests.length ? (
              <ul className="divide-y divide-line border-t border-line pt-1">
                {s.requests.slice(0, 6).map((r) => (
                  <li key={r.id} className="py-1.5">
                    <div className="flex items-center gap-2">
                      <span className={`rounded-full px-2 py-px text-[10px] font-bold ring-1 ring-inset ${PORTAL_KIND_STYLES[r.kind]}`}>{PORTAL_KIND_LABELS[r.kind]}</span>
                      <span className="text-[11px] text-ink-3">{formatRelative(r.created_at)}</span>
                      {r.status === "open" ? (
                        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void done(r.id)}>Done</Button>
                      ) : <span className="ml-auto text-[11px] font-semibold text-emerald-700">Done</span>}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs text-ink-2">{requestSummary(r)}</p>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    </Card>
  );
}

/** A fresh portal link with Copy / WhatsApp / E-mail (the message is written for the customer). */
export function PortalLinkBox({ url, lead }: { url: string; lead: Pick<Lead, "full_name" | "phone" | "email"> }) {
  const { currentCompany } = useAuth();
  const toast = useToast();
  const company = currentCompany?.name ?? "us";
  const text = `Hello ${lead.full_name.split(/\s+/)[0]}, here is your private page with ${company}: see how your enquiry is going and send us a message any time. ${url}`;
  const phone = lead.phone ? whatsappNumber(lead.phone) : "";
  return (
    <div className="space-y-2 rounded-lg bg-surface-2 p-2">
      <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="w-full rounded border border-line bg-surface px-2 py-1 font-mono text-[11px]" />
      <p className="text-[11px] text-ink-3">Shown only now: copy or send it. You can always make a new one.</p>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="secondary" icon={<Copy className="size-3.5" />} onClick={() => void navigator.clipboard.writeText(url).then(() => toast.success("Link copied."), () => toast.error("Copy failed", "Select the link and copy it."))}>Copy</Button>
        {phone ? (
          <a href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
            <Button size="sm" variant="secondary" icon={<MessageCircle className="size-3.5" />}>WhatsApp</Button>
          </a>
        ) : null}
        {lead.email ? (
          <a href={`mailto:${lead.email}?subject=${encodeURIComponent(`Your enquiry with ${company}`)}&body=${encodeURIComponent(text)}`}>
            <Button size="sm" variant="secondary" icon={<Mail className="size-3.5" />}>E-mail</Button>
          </a>
        ) : null}
      </div>
    </div>
  );
}
