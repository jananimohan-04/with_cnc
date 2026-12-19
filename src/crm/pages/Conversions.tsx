// Conversion tracking: report won (or other chosen) leads back to Meta and Google Ads, and see what was sent.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Clock, RefreshCw, Send, SkipForward, XCircle } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import {
  CONVERSION_STAGES, META_EVENT_NAME, PROVIDER_LABEL, STAGE_LABEL, STATUS_STYLE,
  type ConversionOverview, type ConversionProvider, type ConversionSetting, type ConversionSettingValues,
} from "../lib/conversions";
import { PageHeader, StatCard, TableWrap, Td, Th } from "../components/ui/pagebits";
import { Button, Card, CardHeader, EmptyState, Field, Input, Select, Skeleton } from "../components/ui/primitives";
import { formatDateTime } from "../lib/format";
import { HIDDEN_STATUSES, STATUS_LABELS, type LeadStatus } from "../lib/types";

/** The company's own name for a stage (Settings), else ours. */
const stageName = (s: string) => STATUS_LABELS[s as LeadStatus] ?? STAGE_LABEL[s] ?? s;

interface RunResult { sent: number; failed: number; skipped: number; retry: number; setup_needed?: boolean }

export default function Conversions() {
  const { currentCompany } = useAuth();
  const toast = useToast();
  const res = useAsync<ConversionOverview>((signal) => api.get("/conversions", undefined, { signal }), [currentCompany?.id]);
  const [running, setRunning] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const data = res.data;

  function report(r: RunResult) {
    const parts = [`${r.sent} sent`];
    if (r.failed) parts.push(`${r.failed} not accepted`);
    if (r.retry) parts.push(`${r.retry} will be tried again`);
    if (r.skipped) parts.push(`${r.skipped} skipped`);
    toast.success(r.sent + r.failed + r.retry + r.skipped === 0 ? "Nothing was waiting to be sent." : parts.join(", ") + ".");
  }

  async function runNow() {
    setRunning(true);
    try {
      report(await api.post<RunResult>("/conversions/run", {}));
      await res.refetch();
    } catch (e) {
      toast.fromError(e, "Could not send the waiting conversions.");
    } finally {
      setRunning(false);
    }
  }

  async function retry(id: string) {
    setRetrying(id);
    try {
      report(await api.post<RunResult>(`/conversions/events/${id}/retry`, {}));
      await res.refetch();
    } catch (e) {
      toast.fromError(e, "Could not send it again.");
    } finally {
      setRetrying(null);
    }
  }

  const counts = data?.counts ?? {};
  return (
    <div className="space-y-3">
      <PageHeader
        title="Conversion Tracking"
        subtitle="When a lead becomes a customer, tell Meta and Google Ads, so they show your ads to people who buy, not only to people who enquire."
        actions={data?.ready ? (
          <Button size="sm" variant="secondary" loading={running} icon={<Send className="size-4" />} onClick={runNow}>Send now</Button>
        ) : null}
      />

      {data && !data.ready ? (
        <Card className="p-4 text-sm text-amber-800 bg-amber-50 border-amber-200">
          Conversion tracking is not set up in the database yet. Please ask your administrator to run the SQL file
          20270102000000_crm_conversion_tracking.sql, then refresh this page.
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Sent" value={String(counts.sent ?? 0)} icon={<CheckCircle2 className="size-5" />} color="emerald" hint="Last 100 events" />
        <StatCard label="Waiting" value={String(counts.queued ?? 0)} icon={<Clock className="size-5" />} color="amber" />
        <StatCard label="Not accepted" value={String(counts.failed ?? 0)} icon={<XCircle className="size-5" />} color="red" />
        <StatCard label="Skipped" value={String(counts.skipped ?? 0)} icon={<SkipForward className="size-5" />} color="blue" />
      </div>

      {res.loading && !data ? (
        <Card className="p-4"><Skeleton className="h-40 w-full" /></Card>
      ) : res.errorMessage ? (
        <Card className="p-4 text-sm text-rose-600">{res.errorMessage}</Card>
      ) : data?.ready ? (
        <>
          <div className="grid gap-3 lg:grid-cols-2">
            {(["facebook", "google_ads"] as ConversionProvider[]).map((p) => (
              <ProviderCard
                key={p}
                provider={p}
                saved={data.settings[p]}
                connected={!!data.connected[p]}
                canManage={data.can_manage}
                onSaved={() => res.refetch()}
              />
            ))}
          </div>

          <Card>
            <CardHeader title="What was sent" subtitle="The latest 100. A lead and stage is sent once per platform." />
            {data.events.length === 0 ? (
              <EmptyState
                title="Nothing sent yet"
                description="Switch a platform on above. When a lead from that platform reaches a chosen stage, it shows here."
              />
            ) : (
              <TableWrap className="rounded-none border-0 shadow-none">
                <thead>
                  <tr><Th>Lead</Th><Th>Platform</Th><Th>Stage</Th><Th>Status</Th><Th>When</Th><Th>Detail</Th><Th> </Th></tr>
                </thead>
                <tbody>
                  {data.events.map((e) => (
                    <tr key={e.id}>
                      <Td>
                        <Link to={`/crm/leads/${e.lead_id}`} className="font-semibold text-brand-700 hover:underline">{e.lead_name ?? "Lead"}</Link>
                      </Td>
                      <Td>{e.provider === "facebook" ? "Meta" : "Google Ads"}</Td>
                      <Td>{stageName(e.stage)}</Td>
                      <Td>
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[e.status]}`}>
                          {e.status === "queued" ? "Waiting" : e.status === "sent" ? "Sent" : e.status === "failed" ? "Not accepted" : "Skipped"}
                        </span>
                        {e.status === "sent" && e.response?.test ? <span className="ml-1 text-[11px] text-ink-3">(test)</span> : null}
                      </Td>
                      <Td className="whitespace-nowrap">{formatDateTime(e.sent_at ?? e.created_at)}</Td>
                      <Td className="max-w-[22rem] text-ink-3">{e.last_error ?? ""}</Td>
                      <Td>
                        {data.can_manage && (e.status === "failed" || e.status === "skipped") ? (
                          <Button size="sm" variant="ghost" loading={retrying === e.id} icon={<RefreshCw className="size-3.5" />} onClick={() => retry(e.id)}>
                            Send again
                          </Button>
                        ) : null}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}

interface Option { id: string; name: string; account?: string }

function ProviderCard({
  provider, saved, connected, canManage, onSaved,
}: {
  provider: ConversionProvider;
  saved: ConversionSetting | undefined;
  connected: boolean;
  canManage: boolean;
  onSaved: () => void;
}) {
  const toast = useToast();
  const meta = provider === "facebook";
  const [enabled, setEnabled] = useState(!!saved?.is_enabled);
  const [stages, setStages] = useState<string[]>(saved?.stages ?? ["converted"]);
  const [vals, setVals] = useState<ConversionSettingValues>(saved?.settings ?? {});
  const [options, setOptions] = useState<Option[] | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEnabled(!!saved?.is_enabled);
    setStages(saved?.stages ?? ["converted"]);
    setVals(saved?.settings ?? {});
  }, [saved]);

  const set = (patch: Partial<ConversionSettingValues>) => setVals((v) => ({ ...v, ...patch }));
  const toggleStage = (s: string) => setStages((list) => (list.includes(s) ? list.filter((x) => x !== s) : [...list, s]));

  async function loadOptions() {
    setLoadingOptions(true);
    try {
      if (meta) {
        const r = await api.get<{ datasets: Option[]; errors?: string[] }>("/conversions/meta/datasets");
        setOptions(r.datasets);
        if (!r.datasets.length) toast.error("No datasets found", "Create one in Meta Events Manager (Connect data sources → Web or CRM), then load again.");
      } else {
        const r = await api.get<{ actions: Option[] }>("/conversions/google/actions");
        setOptions(r.actions);
        if (!r.actions.length) toast.error("No upload conversion actions", "In Google Ads: Goals → Conversions → New conversion action → Import → CRMs, files or other data sources → Track conversions from clicks. Then load again.");
      }
    } catch (e) {
      toast.fromError(e, meta ? "Could not load the Meta datasets." : "Could not load the Google Ads conversion actions.");
    } finally {
      setLoadingOptions(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      await api.post(`/conversions/settings/${provider}`, { is_enabled: enabled, stages, settings: vals });
      toast.success(enabled ? `${meta ? "Meta" : "Google Ads"} conversion tracking is on.` : "Saved. Nothing is sent while it is off.");
      onSaved();
    } catch (e) {
      toast.fromError(e, "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  const disabled = !canManage;
  const datasetOptions: Option[] = [
    ...(vals.dataset_id && !options?.some((o) => o.id === vals.dataset_id) ? [{ id: vals.dataset_id, name: vals.dataset_name || vals.dataset_id }] : []),
    ...(options ?? []),
  ];
  const actionOptions = (stage: string): Option[] => {
    const cur = vals.actions?.[stage];
    return [...(cur && !options?.some((o) => o.id === cur.id) ? [{ id: cur.id, name: cur.name || cur.id }] : []), ...(options ?? [])];
  };

  return (
    <Card>
      <CardHeader
        title={PROVIDER_LABEL[provider]}
        subtitle={meta
          ? "Only leads from your Meta lead forms. Matched by Meta's own lead id; e-mail and phone go only as one-way hashes."
          : "Only leads with a Google click id: Google lead forms, or website forms opened from a Google ad."}
        actions={
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${saved?.is_enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
            {saved?.is_enabled ? "On" : "Off"}
          </span>
        }
      />
      <div className="space-y-3 p-3 text-sm">
        {!connected ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">
            {meta ? "Facebook" : "Google Ads"} is not connected. Connect it in <Link to="/crm/integrations" className="font-semibold underline">Integrations</Link> first.
          </p>
        ) : null}

        <div>
          <p className="mb-1 text-xs font-semibold text-ink-2">Send when a lead reaches</p>
          <div className="flex flex-wrap gap-1.5">
            {CONVERSION_STAGES.filter((s) => !HIDDEN_STATUSES.has(s) || stages.includes(s)).map((s) => (
              <label key={s} className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-xs ${stages.includes(s) ? "border-brand-400 bg-brand-50 text-brand-800" : "border-line text-ink-2"}`}>
                <input type="checkbox" className="size-3.5" disabled={disabled} checked={stages.includes(s)} onChange={() => toggleStage(s)} />
                {stageName(s)}
                {meta ? <span className="text-[10px] text-ink-3">“{META_EVENT_NAME[s]}”</span> : null}
              </label>
            ))}
          </div>
        </div>

        {meta ? (
          <>
            <Field label="Meta dataset (pixel) to send to">
              <div className="flex gap-2">
                <Select disabled={disabled} value={vals.dataset_id ?? ""} onChange={(e) => {
                  const o = datasetOptions.find((x) => x.id === e.target.value);
                  set({ dataset_id: e.target.value || undefined, dataset_name: o?.name ?? null });
                }}>
                  <option value="">{options ? "Choose a dataset" : "Load the list first"}</option>
                  {datasetOptions.map((o) => <option key={o.id} value={o.id}>{o.name}{o.account ? ` · ${o.account}` : ""}</option>)}
                </Select>
                <Button size="sm" variant="secondary" disabled={disabled || !connected} loading={loadingOptions} onClick={loadOptions}>Load</Button>
              </div>
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Test event code" hint="Optional: from Events Manager → Test events. Remove it when it works.">
                <Input disabled={disabled} value={vals.test_event_code ?? ""} onChange={(e) => set({ test_event_code: e.target.value })} placeholder="TEST12345" />
              </Field>
              <Field label="Phone country code" hint="Added to 10-digit numbers.">
                <Input disabled={disabled} value={vals.country_code ?? "91"} onChange={(e) => set({ country_code: e.target.value })} />
              </Field>
              <Field label="Currency" hint="For the value sent.">
                <Input disabled={disabled} value={vals.currency ?? "INR"} maxLength={3} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} />
              </Field>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-ink-3">Each stage goes to a Google Ads conversion action of the kind “Import from clicks”.</p>
              <Button size="sm" variant="secondary" disabled={disabled || !connected} loading={loadingOptions} onClick={loadOptions}>Load actions</Button>
            </div>
            {stages.length === 0 ? <p className="text-xs text-ink-3">Choose a stage above.</p> : null}
            {CONVERSION_STAGES.filter((s) => stages.includes(s)).map((s) => (
              <Field key={s} label={`${stageName(s)} →`}>
                <Select disabled={disabled} value={vals.actions?.[s]?.id ?? ""} onChange={(e) => {
                  const o = actionOptions(s).find((x) => x.id === e.target.value);
                  const next = { ...(vals.actions ?? {}) };
                  if (o) next[s] = { id: o.id, name: o.name }; else delete next[s];
                  set({ actions: next });
                }}>
                  <option value="">{options ? "Choose a conversion action" : "Load the list first"}</option>
                  {actionOptions(s).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </Select>
              </Field>
            ))}
            <Field label="Currency" hint="For the value sent.">
              <Input disabled={disabled} className="max-w-[8rem]" value={vals.currency ?? ""} placeholder="Account's" maxLength={3} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} />
            </Field>
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
            <input type="checkbox" className="size-4" disabled={disabled} checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Send to {meta ? "Meta" : "Google Ads"}
          </label>
          {canManage ? (
            <Button size="sm" variant="primary" loading={saving} onClick={save}>Save</Button>
          ) : (
            <span className="text-xs text-ink-3">Only owners and admins change this.</span>
          )}
        </div>
        <p className="text-[11px] text-ink-3">
          Only stage changes after it is switched on are sent{meta ? "; Meta takes them for up to 7 days" : ""}. Payment Done and Won carry the lead's won value (or its expected value).
        </p>
      </div>
    </Card>
  );
}
