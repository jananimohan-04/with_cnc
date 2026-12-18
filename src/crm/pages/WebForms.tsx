// Web forms and landing pages: every form the company built, how often it was seen and sent, and the leads it brought.
import { useState } from "react";
import { Link } from "react-router-dom";
import { Copy, ExternalLink, Eye, FileText, Inbox, Pencil, Plus, Trophy } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { formUrl, type WebForm } from "../lib/webForms";
import { PageHeader, StatCard } from "../components/ui/pagebits";
import { Button, Card, EmptyState, Skeleton } from "../components/ui/primitives";
import { formatRelative } from "../lib/format";

interface ListPayload { ready: boolean; message?: string; base_url: string; data: WebForm[] }

export default function WebForms() {
  const { role, currentCompany } = useAuth();
  const toast = useToast();
  const canManage = can(role, PERMISSIONS.INTEGRATION_MANAGE);
  const res = useAsync<ListPayload>((signal) => api.get("/web-forms", undefined, { signal }), [currentCompany?.id]);
  const [busy, setBusy] = useState<string | null>(null);

  const forms = res.data?.data ?? [];
  const total = forms.reduce(
    (t, f) => ({ views: t.views + f.views, sent: t.sent + f.submissions, leads: t.leads + (f.leads ?? 0), won: t.won + (f.won ?? 0) }),
    { views: 0, sent: 0, leads: 0, won: 0 },
  );

  async function toggle(form: WebForm) {
    setBusy(form.id);
    try {
      await api.patch(`/web-forms/${form.id}`, { is_active: !form.is_active });
      toast.success(form.is_active ? "Form paused: it no longer takes entries." : "Form is live again.");
      await res.refetch();
    } catch (e) {
      toast.fromError(e, "Could not change the form.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <PageHeader
        title="Web Forms & Landing Pages"
        subtitle="Build a form or a whole landing page; every entry becomes a lead in the CRM."
        actions={
          <>
            <Link to="/crm/leads?source=website_form">
              <Button size="sm" variant="secondary">Website leads</Button>
            </Link>
            {canManage && res.data?.ready ? (
              <Link to="/crm/web-forms/new">
                <Button variant="primary" size="sm" icon={<Plus className="size-4" />}>New form</Button>
              </Link>
            ) : null}
          </>
        }
      />

      {res.data && !res.data.ready ? (
        <Card className="p-4 text-sm text-amber-800 bg-amber-50 border-amber-200">{res.data.message}</Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Page views" value={total.views.toLocaleString()} icon={<Eye className="size-5" />} color="blue" />
        <StatCard label="Entries sent" value={total.sent.toLocaleString()} icon={<Inbox className="size-5" />} color="violet"
          hint={total.views ? `${((total.sent / total.views) * 100).toFixed(1)}% of views` : undefined} />
        <StatCard label="Leads from forms" value={total.leads.toLocaleString()} icon={<FileText className="size-5" />} color="cyan" />
        <StatCard label="Won" value={total.won.toLocaleString()} icon={<Trophy className="size-5" />} color="emerald"
          hint={total.leads ? `${((total.won / total.leads) * 100).toFixed(1)}% of leads` : undefined} />
      </div>

      {res.loading && !res.data ? (
        <Card className="p-4"><Skeleton className="h-32 w-full" /></Card>
      ) : res.errorMessage ? (
        <Card className="p-4 text-sm text-rose-600">{res.errorMessage}</Card>
      ) : res.data?.ready && forms.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FileText className="size-6" />}
            title="No forms yet"
            description="Make a contact or enquiry form, put it on your website or share its page link in ads, WhatsApp and e-mails."
            action={canManage ? <Link to="/crm/web-forms/new"><Button variant="primary" icon={<Plus className="size-4" />}>Make the first form</Button></Link> : undefined}
          />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {forms.map((f) => {
            const url = formUrl(res.data?.base_url ?? "", f.slug);
            return (
              <Card key={f.id} className="flex flex-col p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate font-display text-sm font-bold text-ink">{f.name}</h3>
                    <p className="text-[11px] text-ink-3">
                      {f.page?.enabled ? "Landing page" : "Form"} · {f.fields.length} field{f.fields.length === 1 ? "" : "s"}
                      {f.last_submission_at ? ` · last entry ${formatRelative(f.last_submission_at)}` : ""}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ring-inset ${f.is_active ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-slate-100 text-slate-600 ring-slate-200"}`}>
                    {f.is_active ? "Live" : "Paused"}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                  {[
                    ["Views", f.views],
                    ["Sent", f.submissions],
                    ["Leads", f.leads ?? "—"],
                    ["Won", f.won ?? "—"],
                  ].map(([label, v]) => (
                    <div key={String(label)} className="rounded-lg bg-surface-2 py-1.5">
                      <div className="font-display text-base font-bold tabular-nums text-ink">{String(v)}</div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-3">{label}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <a href={`${url}?preview=1`} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="secondary" icon={<ExternalLink className="size-3.5" />}>Open</Button>
                  </a>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Copy className="size-3.5" />}
                    onClick={() => void navigator.clipboard.writeText(url).then(() => toast.success("Link copied."), () => toast.error("Copy failed", url))}
                  >
                    Copy link
                  </Button>
                  {canManage ? (
                    <>
                      <Link to={`/crm/web-forms/${f.id}`}>
                        <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" />}>Edit</Button>
                      </Link>
                      <Button size="sm" variant="ghost" loading={busy === f.id} onClick={() => void toggle(f)}>
                        {f.is_active ? "Pause" : "Make live"}
                      </Button>
                    </>
                  ) : null}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
