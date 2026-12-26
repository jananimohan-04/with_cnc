// Campaign Manager: the campaigns, ad accounts and numbers the platforms have synced, per platform.
// Nothing here is typed in or invented: a campaign appears once its platform has reported it (or as a draft made
// here). Publishing, pausing and budget changes go through the platform's own API and are confirmed by it first.
import { targetingShort } from "../lib/targeting";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { Facebook, Linkedin, Megaphone, Pencil, Plug, Plus, RefreshCw, Trash2, Youtube } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import type { ProviderStatus } from "../lib/types";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, TableSkeleton } from "../components/ui/primitives";
import { NotReadyNotice, PlatformBadge, money } from "../components/socialhub";
import { useToast } from "../providers/ToastProvider";
import { MetaCampaignWizard, type WizardDraft } from "../components/MetaCampaignWizard";
import { GoogleCampaignWizard, type GoogleDraft } from "../components/GoogleCampaignWizard";
import { LinkedinCampaignWizard, type LinkedinDraft } from "../components/LinkedinCampaignWizard";
import { CampaignDetail } from "../components/CampaignDetail";
import { ConfirmDialog } from "../components/ui/Modal";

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
  targeting?: Record<string, unknown>[];
  last_error: string | null;
  updated_at: string;
  draft: WizardDraft | null;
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

export default function Campaigns() {
  const { currentCompany, role } = useAuth();
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("meta");
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setTopbarSlot(document.getElementById("crm-topbar-slot")); }, []);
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
  const toast = useToast();
  const canManage = can(role, PERMISSIONS.CAMPAIGN_MANAGE);
  const canPublish = can(role, PERMISSIONS.CAMPAIGN_PUBLISH);
  const [wizard, setWizard] = useState<{ open: boolean; initial: { id: string; draft: WizardDraft | null } | null }>({ open: false, initial: null });
  const [gWizard, setGWizard] = useState<{ open: boolean; initial: { id: string; draft: Partial<GoogleDraft> | null } | null }>({ open: false, initial: null });
  const [liWizard, setLiWizard] = useState<{ open: boolean; initial: { id: string; draft: Partial<LinkedinDraft> | null } | null }>({ open: false, initial: null });
  const [detail, setDetail] = useState<string | null>(null);
  const [removing, setRemoving] = useState<CampaignRow | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState(false);
  const metaConnected = statuses.some((x) => x.provider === "facebook" && x.status === "connected");
  const googleConnected = statuses.some((x) => x.provider === "google_ads" && x.status === "connected");
  const linkedinConnected = statuses.some((x) => x.provider === "linkedin" && x.status === "connected");
  const [liAccounts, setLiAccounts] = useState<{ id: string; name: string; currency?: string; error?: string }[] | null>(null);

  async function listLinkedin() {
    setBusy(true);
    try { const r = await api.get<{ accounts: NonNullable<typeof liAccounts> }>("/linkedin-ads/accounts"); setLiAccounts(r.accounts); await camp.refetch(); }
    catch (e) { toast.fromError(e, "Could not read the LinkedIn ad accounts"); }
    finally { setBusy(false); }
  }
  async function selectLinkedin(id: string) {
    setBusy(true);
    try { await api.post("/linkedin-ads/accounts/select", { account_id: id }); toast.success("Ad account chosen. Sync to load its campaigns."); setLiAccounts(null); await camp.refetch(); }
    catch (e) { toast.fromError(e, "Could not choose the ad account"); }
    finally { setBusy(false); }
  }
  async function syncLinkedin() {
    setSyncing(true);
    try {
      const r = await api.post<{ campaigns: number; metric_days: number }>("/linkedin-ads/sync", { days: 30 });
      toast.success(`Synced from LinkedIn: ${r.campaigns} campaigns, ${r.metric_days} campaign-days`);
      await camp.refetch();
    } catch (e) { toast.fromError(e, "LinkedIn sync failed"); }
    finally { setSyncing(false); }
  }
  const [gCustomers, setGCustomers] = useState<{ id: string; name: string; currency?: string; manager?: boolean; error?: string }[] | null>(null);

  async function listGoogle() {
    setBusy(true);
    try { const r = await api.get<{ customers: NonNullable<typeof gCustomers> }>("/google-ads/customers"); setGCustomers(r.customers); await camp.refetch(); }
    catch (e) { toast.fromError(e, "Could not read the Google Ads accounts"); }
    finally { setBusy(false); }
  }
  async function selectGoogle(id: string) {
    setBusy(true);
    try { await api.post("/google-ads/customers/select", { customer_id: id }); toast.success("Account chosen. Sync to load its campaigns."); setGCustomers(null); await camp.refetch(); }
    catch (e) { toast.fromError(e, "Could not choose the account"); }
    finally { setBusy(false); }
  }
  async function syncGoogle() {
    setSyncing(true);
    try {
      const r = await api.post<{ campaigns: number; ad_groups: number; metric_days: number }>("/google-ads/sync", { days: 30 });
      toast.success(`Synced from Google Ads: ${r.campaigns} campaigns, ${r.ad_groups} ad groups, ${r.metric_days} campaign-days`);
      await camp.refetch();
    } catch (e) { toast.fromError(e, "Google Ads sync failed"); }
    finally { setSyncing(false); }
  }

  async function syncMeta() {
    setSyncing(true);
    try {
      const r = await api.post<{ campaigns: number; ad_sets: number; ads: number; metric_days: number; lead_forms: number; messages: string[] }>("/meta/sync-ads", { days: 30 });
      toast.success(`Synced from Meta: ${r.campaigns} campaigns, ${r.ad_sets} ad sets, ${r.ads} ads, ${r.metric_days} days of spend, ${r.lead_forms} lead forms`);
      for (const m of r.messages ?? []) toast.info?.(m);
      await camp.refetch();
    } catch (e) { toast.fromError(e, "Meta sync failed"); }
    finally { setSyncing(false); }
  }

  /** A platform campaign opens its detail; a draft opens the wizard of its platform (for those who may edit drafts). */
  function openRow(c: CampaignRow) {
    if (c.external_id || !canManage) { setDetail(c.id); return; }
    const draft = c.draft as unknown;
    if (c.provider === "facebook") setWizard({ open: true, initial: { id: c.id, draft: draft as WizardDraft | null } });
    else if (c.provider === "google_ads") setGWizard({ open: true, initial: { id: c.id, draft: draft as Partial<GoogleDraft> | null } });
    else if (c.provider === "linkedin") setLiWizard({ open: true, initial: { id: c.id, draft: draft as Partial<LinkedinDraft> | null } });
    else setDetail(c.id);
  }
  async function removeDraft() {
    if (!removing) return;
    setBusy(true);
    try { await api.delete(`/campaigns/drafts/${removing.id}`); toast.success("Draft deleted"); setRemoving(null); await camp.refetch(); }
    catch (e) { toast.fromError(e, "Could not delete the draft"); }
    finally { setBusy(false); }
  }

  return (
    <div className="w-full space-y-5 animate-in">
      {(() => {
        // title and the platform tabs on one line in the top bar, before the bell (like Leads and the Dashboard)
        const titleLine = (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <h1 className="shrink-0 whitespace-nowrap font-display text-lg font-extrabold text-ink"
              title="Campaigns, ad sets and spend as reported by each ad platform, next to the leads and sales they brought in.">Campaign Manager</h1>
            <div className="ml-auto flex min-w-0 items-center gap-1.5 overflow-x-auto">
              {TABS.map((t) => (
                <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-pressed={tab === t.key}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold ring-1 ring-inset transition ${tab === t.key ? "bg-ink text-white ring-ink" : "bg-surface text-ink-2 ring-line hover:bg-slate-50"}`}>
                  <t.icon className="size-3.5" aria-hidden /> {t.label}
                </button>
              ))}
            </div>
          </div>
        );
        return topbarSlot ? createPortal(titleLine, topbarSlot) : titleLine;
      })()}
      {camp.data && !camp.data.ready ? <NotReadyNotice /> : null}

      <div>
        <Card>
          <CardHeader
            title="Campaigns"
            subtitle={rows.length ? `${rows.length} campaign${rows.length === 1 ? "" : "s"}` : undefined}
            actions={
              tab === "meta" && canManage ? (
                <div className="flex gap-2">
                  <Button icon={<RefreshCw className={`size-4 ${syncing ? "animate-spin" : ""}`} />} onClick={() => void syncMeta()} disabled={!metaConnected || syncing}
                    title={metaConnected ? "Read ad accounts, campaigns, ad sets, ads, lead forms and the last 30 days of spend from Meta" : "Connect Facebook in Integrations first"}>
                    {syncing ? "Syncing…" : "Sync from Meta"}
                  </Button>
                  <Button variant="primary" icon={<Plus className="size-4" />} disabled={!metaConnected} onClick={() => setWizard({ open: true, initial: null })}
                    title={metaConnected ? undefined : "Connect Facebook in Integrations first"}>
                    New campaign
                  </Button>
                </div>
              ) : tab === "linkedin" && canManage ? (
                <div className="flex gap-2">
                  <Button onClick={() => void listLinkedin()} disabled={!linkedinConnected || busy} title={linkedinConnected ? "List the LinkedIn ad accounts this sign-in can use" : "Connect LinkedIn in Integrations first"}>Choose account</Button>
                  <Button icon={<RefreshCw className={`size-4 ${syncing ? "animate-spin" : ""}`} />} onClick={() => void syncLinkedin()} disabled={!linkedinConnected || syncing || !accounts.some((a) => a.is_selected)}
                    title={accounts.some((a) => a.is_selected) ? "Read campaigns and the last 30 days from LinkedIn" : "Choose the ad account first"}>
                    {syncing ? "Syncing…" : "Sync from LinkedIn"}
                  </Button>
                  <Button variant="primary" icon={<Plus className="size-4" />} disabled={!linkedinConnected || !accounts.some((a) => a.is_selected)} onClick={() => setLiWizard({ open: true, initial: null })}
                    title={!linkedinConnected ? "Connect LinkedIn in Integrations first" : accounts.some((a) => a.is_selected) ? undefined : "Choose the ad account first"}>
                    New campaign
                  </Button>
                </div>
              ) : tab === "google_ads" && canManage ? (
                <div className="flex gap-2">
                  <Button onClick={() => void listGoogle()} disabled={!googleConnected || busy} title={googleConnected ? "List the Google Ads accounts this sign-in can open" : "Connect Google Ads in Integrations first"}>Choose account</Button>
                  <Button icon={<RefreshCw className={`size-4 ${syncing ? "animate-spin" : ""}`} />} onClick={() => void syncGoogle()} disabled={!googleConnected || syncing || !accounts.some((a) => a.is_selected)}
                    title={accounts.some((a) => a.is_selected) ? "Read campaigns, ad groups and the last 30 days from Google Ads" : "Choose the account first"}>
                    {syncing ? "Syncing…" : "Sync from Google"}
                  </Button>
                  <Button variant="primary" icon={<Plus className="size-4" />} disabled={!googleConnected || !accounts.some((a) => a.is_selected)} onClick={() => setGWizard({ open: true, initial: null })}
                    title={!googleConnected ? "Connect Google Ads in Integrations first" : accounts.some((a) => a.is_selected) ? undefined : "Choose the account first"}>
                    New campaign
                  </Button>
                </div>
              ) : null
            }
          />
          {tab === "linkedin" && liAccounts ? (
            <div className="border-b border-line/70 bg-slate-50/60 px-5 py-3 text-sm">
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-3">LinkedIn ad accounts this sign-in can use</p>
              {liAccounts.length ? liAccounts.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-2 py-1">
                  <span>{a.name} <span className="text-xs text-ink-3">{a.id}{a.currency ? ` · ${a.currency}` : ""}</span>{a.error ? <span className="block text-xs text-rose-600">{a.error}</span> : null}</span>
                  {!a.error ? <Button size="sm" variant="primary" disabled={busy} onClick={() => void selectLinkedin(a.id)}>Use</Button> : null}
                </div>
              )) : <p className="text-ink-3">None found for this LinkedIn sign-in.</p>}
            </div>
          ) : null}
          {tab === "google_ads" && gCustomers ? (
            <div className="border-b border-line/70 bg-slate-50/60 px-5 py-3 text-sm">
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-3">Google Ads accounts this sign-in can open</p>
              {gCustomers.length ? gCustomers.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 py-1">
                  <span>{c.name} <span className="text-xs text-ink-3">{c.id}{c.currency ? ` · ${c.currency}` : ""}{c.manager ? " · manager account" : ""}</span>{c.error ? <span className="block text-xs text-rose-600">{c.error}</span> : null}</span>
                  {!c.error && !c.manager ? <Button size="sm" variant="primary" disabled={busy} onClick={() => void selectGoogle(c.id)}>Use</Button> : null}
                </div>
              )) : <p className="text-ink-3">None found for this Google sign-in.</p>}
            </div>
          ) : null}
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
                    <tr key={c.id} className="cursor-pointer border-t border-line/70 align-top hover:bg-slate-50/70"
                      onClick={() => openRow(c)}>
                      <td className="px-5 py-3">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-semibold text-ink">{c.name}</p>
                          <span className="flex shrink-0 items-center gap-2">
                          {(c.external_id ? c.provider === "facebook" && canPublish : canManage) ? (
                            <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" />} title="Edit the campaign, its ad sets and its ads"
                              onClick={(e) => { e.stopPropagation(); openRow(c); }}>Edit</Button>
                          ) : null}
                          {!c.external_id && canManage ? (
                            <button type="button" className="text-ink-3 hover:text-rose-600" title="Delete draft" onClick={(e) => { e.stopPropagation(); setRemoving(c); }}>
                              <Trash2 className="size-4" />
                            </button>
                          ) : null}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-3">
                          <PlatformBadge platform={c.provider} />
                          {c.objective ? <span>{c.objective}</span> : null}
                          {c.external_id ? <span>ID {c.external_id}</span> : <Badge tone="warning">Draft — not on the platform</Badge>}
                        </div>
                        {(() => {
                          const who = [...new Set((c.targeting ?? []).map((t) => targetingShort(t, c.provider)).filter(Boolean))];
                          return who.length ? (
                            <p className="mt-1 text-[11px] text-ink-2" title="Who the ads target, as the platform reports it. Open the campaign for the full targeting.">
                              <span className="font-semibold text-ink-3">{c.provider === "google_ads" ? "Keywords:" : "Targets:"}</span> {who.join(" | ")}
                            </p>
                          ) : null;
                        })()}
                        {c.last_error ? <p className="mt-1 text-[11px] text-rose-600">{c.last_error}</p> : null}
                      </td>
                      <td className="px-3 py-3"><Badge tone={/active|enabled|serving/i.test(c.effective_status || c.status) ? "success" : /paused/i.test(c.effective_status || c.status) ? "warning" : "neutral"}>{c.effective_status || c.status}</Badge></td>
                      <td className="px-3 py-3 text-right">{c.daily_budget ? `${money(c.daily_budget, c.currency)}/day` : c.lifetime_budget ? `${money(c.lifetime_budget, c.currency)} total` : "—"}</td>
                      {c.metrics.state === "synced" ? (
                        <>
                          <td className="px-3 py-3 text-right font-semibold">{money(c.metrics.spend, c.currency)}</td>
                          <td className="px-3 py-3 text-right">{c.metrics.impressions.toLocaleString("en-IN")}</td>
                          <td className="px-3 py-3 text-right">{c.metrics.clicks.toLocaleString("en-IN")}</td>
                        </>
                      ) : <td colSpan={3} className="px-3 py-3 text-right text-xs text-slate-400">{c.external_id ? "No spend synced yet. Press Sync" : "Not on the platform yet"}</td>}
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

      </div>

      <GoogleCampaignWizard open={gWizard.open} initial={gWizard.initial} onClose={() => setGWizard({ open: false, initial: null })} onDone={() => void camp.refetch()}
        account={accounts.find((a) => a.provider === "google_ads" && a.is_selected) ?? null} />
      <LinkedinCampaignWizard open={liWizard.open} initial={liWizard.initial} onClose={() => setLiWizard({ open: false, initial: null })} onDone={() => void camp.refetch()} />
      <MetaCampaignWizard open={wizard.open} initial={wizard.initial} onClose={() => setWizard({ open: false, initial: null })} onDone={() => void camp.refetch()} />
      <CampaignDetail id={detail} canPublish={canPublish} onClose={() => setDetail(null)} onChanged={() => void camp.refetch()} />
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} onConfirm={removeDraft} loading={busy}
        title="Delete this draft?" description={`"${removing?.name ?? ""}" is only a draft in the CRM; nothing on the ad platform changes.`} confirmLabel="Delete draft" />
    </div>
  );
}
