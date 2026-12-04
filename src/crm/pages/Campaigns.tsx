// Campaign Manager: the campaigns, ad accounts and numbers the platforms have synced, per platform.
// Nothing here is typed in or invented: a campaign appears once its platform has reported it (or as a draft made
// here). Publishing, pausing and budget changes go through the platform's own API and are confirmed by it first.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Facebook, Linkedin, Megaphone, Plug, Youtube } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import type { ProviderStatus } from "../lib/types";
import { PageHeader } from "../components/ui/pagebits";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, TableSkeleton } from "../components/ui/primitives";
import { NotReadyNotice, PlatformBadge, money } from "../components/socialhub";
import { formatRelative } from "../lib/format";

interface CampaignRow {
  id: string;
  provider: string;
  external_id: string | null;
  name: string;
  objective: string | null;
  status: string;
  effective_status: string | null;
  daily_budget: number | null;
  lifetime_budget: number | null;
  currency: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  updated_at: string;
  metrics: { state: "synced"; spend: number; impressions: number; clicks: number; platform_leads: number; days: number } | { state: "unavailable" };
  crm_leads: number;
  crm_won: number;
}
interface AdAccount { id: string; provider: string; kind: string; external_id: string; name: string | null; currency: string | null; status: string | null; is_selected: boolean }

const TABS = [
  { key: "meta", label: "Facebook & Instagram", providers: ["facebook", "instagram"], icon: Facebook },
  { key: "linkedin", label: "LinkedIn", providers: ["linkedin"], icon: Linkedin },
  { key: "google_ads", label: "YouTube / Google Ads", providers: ["google_ads"], icon: Youtube },
] as const;

const CAPABILITY: Record<string, { title: string; points: string[] }> = {
  meta: {
    title: "Meta Marketing API",
    points: [
      "Campaigns, ad sets, ads and their daily spend are read from the connected ad account.",
      "Creating, publishing, pausing and changing budgets needs the ads_management permission (Meta app review).",
      "A campaign is shown as published only after Meta returns its campaign id and status.",
    ],
  },
  linkedin: {
    title: "LinkedIn Marketing API",
    points: [
      "Leads arrive from Lead Gen Forms through the Lead Sync webhook once LinkedIn is connected.",
      "Campaign reporting and management need LinkedIn's Advertising API access for your developer app.",
      "LinkedIn campaigns use their own structure (campaign groups, campaigns, creatives), not Meta's.",
    ],
  },
  google_ads: {
    title: "Google Ads API",
    points: [
      "Needs a Google Ads developer token and an OAuth connection to the customer account (Phase 3).",
      "YouTube campaigns are read through the same Google Ads account.",
      "Lead form assets deliver leads by webhook; website leads are attributed with UTM tags.",
    ],
  },
};

export default function Campaigns() {
  const { currentCompany, role } = useAuth();
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("meta");
  const camp = useAsync<{ ready: boolean; data: CampaignRow[]; accounts: AdAccount[] }>(
    (signal) => api.get("/campaigns", undefined, { signal }),
    [currentCompany?.id],
  );
  const canSeeIntegrations = can(role, PERMISSIONS.INTEGRATION_READ);
  const integ = useAsync<{ integrations: ProviderStatus[] }>(
    (signal) => api.get("/integrations", undefined, { signal }),
    [currentCompany?.id],
    { enabled: canSeeIntegrations },
  );
  const statuses: ProviderStatus[] = useMemo(() => integ.data?.integrations ?? [], [integ.data]);

  const current = TABS.find((t) => t.key === tab)!;
  const rows = (camp.data?.data ?? []).filter((c) => (current.providers as readonly string[]).includes(c.provider));
  const accounts = (camp.data?.accounts ?? []).filter((a) => (current.providers as readonly string[]).includes(a.provider));
  const conn = statuses.filter((s) => (current.providers as readonly string[]).includes(s.provider));
  const connected = conn.some((s) => s.status === "connected");

  return (
    <div className="mx-auto max-w-7xl space-y-5 animate-in">
      <PageHeader
        title="Campaign Manager"
        subtitle="Campaigns, ad sets and spend as reported by each ad platform, next to the leads and sales they brought in."
      />
      {camp.data && !camp.data.ready ? <NotReadyNotice /> : null}

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold ring-1 ring-inset transition ${tab === t.key ? "bg-ink text-white ring-ink" : "bg-surface text-ink-2 ring-line hover:bg-slate-50"}`}>
            <t.icon className="size-4" aria-hidden /> {t.label}
          </button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Campaigns"
            subtitle={rows.length ? `${rows.length} campaign${rows.length === 1 ? "" : "s"}` : undefined}
            actions={
              tab === "meta" && can(role, PERMISSIONS.CAMPAIGN_MANAGE) ? (
                <Button variant="primary" disabled title="The Meta campaign wizard is the next build step: it needs a connected Meta ad account with the ads_management permission.">
                  New campaign
                </Button>
              ) : null
            }
          />
          {camp.loading && !camp.data ? <TableSkeleton rows={4} columns={6} /> : camp.error && !camp.data ? (
            <ErrorState title="Couldn't load campaigns" description={camp.errorMessage} onRetry={() => void camp.refetch()} />
          ) : rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-ink-3">
                  <tr>
                    <th className="px-5 py-2.5">Campaign</th><th className="px-3">Status</th><th className="px-3 text-right">Budget</th>
                    <th className="px-3 text-right">Spend</th><th className="px-3 text-right">Impr.</th><th className="px-3 text-right">Clicks</th>
                    <th className="px-3 text-right">CRM leads</th><th className="px-5 text-right">Won</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id} className="border-t border-line/70 align-top">
                      <td className="px-5 py-3">
                        <p className="font-semibold text-ink">{c.name}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-3">
                          <PlatformBadge platform={c.provider} />
                          {c.objective ? <span>{c.objective}</span> : null}
                          {c.external_id ? <span>ID {c.external_id}</span> : <Badge tone="warning">Draft — not on the platform</Badge>}
                        </div>
                        {c.last_error ? <p className="mt-1 text-[11px] text-rose-600">{c.last_error}</p> : null}
                      </td>
                      <td className="px-3 py-3"><Badge tone={/active/i.test(c.effective_status || c.status) ? "success" : /paused/i.test(c.effective_status || c.status) ? "warning" : "neutral"}>{c.effective_status || c.status}</Badge></td>
                      <td className="px-3 py-3 text-right">{c.daily_budget ? `${money(c.daily_budget, c.currency)}/day` : c.lifetime_budget ? `${money(c.lifetime_budget, c.currency)} total` : "—"}</td>
                      {c.metrics.state === "synced" ? (
                        <>
                          <td className="px-3 py-3 text-right font-semibold">{money(c.metrics.spend, c.currency)}</td>
                          <td className="px-3 py-3 text-right">{c.metrics.impressions.toLocaleString("en-IN")}</td>
                          <td className="px-3 py-3 text-right">{c.metrics.clicks.toLocaleString("en-IN")}</td>
                        </>
                      ) : <td colSpan={3} className="px-3 py-3 text-right text-xs text-slate-400">Not synced yet</td>}
                      <td className="px-3 py-3 text-right font-bold">{c.crm_leads}</td>
                      <td className="px-5 py-3 text-right">{c.crm_won}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              icon={<Megaphone className="size-6" />}
              title={connected ? "No campaigns synced yet" : `${current.label} is not connected`}
              description={connected
                ? "Campaigns appear here after the ad account is synced."
                : "Connect the account in Integrations. Nothing is shown until the platform itself reports it."}
              action={canSeeIntegrations ? <Link to="/crm/integrations"><Button icon={<Plug className="size-4" />}>Open Integrations</Button></Link> : undefined}
            />
          )}
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Connection" />
            <div className="space-y-2.5 p-5 text-sm">
              {!canSeeIntegrations ? <p className="text-ink-3">Ask a manager or admin to check the platform connection.</p>
                : tab === "google_ads" ? (
                  <div className="flex items-center justify-between"><PlatformBadge platform="google_ads" /><Badge>Not connected</Badge></div>
                ) : conn.length ? conn.map((s) => (
                  <div key={s.provider} className="flex items-center justify-between gap-2">
                    <PlatformBadge platform={s.provider} />
                    <Badge tone={s.status === "connected" ? "success" : s.status === "error" || s.status === "expired" ? "danger" : s.status === "awaiting_approval" ? "warning" : "neutral"}>
                      {s.status.replace(/_/g, " ")}
                    </Badge>
                  </div>
                )) : <p className="text-ink-3">{integ.loading ? "Checking…" : "Not connected"}</p>}
              {conn.find((s) => s.last_sync_at) ? <p className="text-[11px] text-ink-3">Last sync {formatRelative(conn.find((s) => s.last_sync_at)!.last_sync_at)}</p> : null}
            </div>
          </Card>
          <Card>
            <CardHeader title="Ad accounts" />
            <div className="space-y-2 p-5 text-sm">
              {accounts.length ? accounts.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink">{a.name || a.external_id}</p>
                    <p className="text-[11px] text-ink-3">{a.kind.replace(/_/g, " ")} · {a.external_id}{a.currency ? ` · ${a.currency}` : ""}</p>
                  </div>
                  {a.is_selected ? <Badge tone="success">In use</Badge> : null}
                </div>
              )) : <p className="text-ink-3">None found yet. They are listed after the platform is connected and synced.</p>}
            </div>
          </Card>
          <Card>
            <CardHeader title={CAPABILITY[tab].title} subtitle="What works and what it needs" />
            <ul className="list-disc space-y-1.5 px-9 py-4 text-xs text-ink-2">
              {CAPABILITY[tab].points.map((p) => <li key={p}>{p}</li>)}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
