// One campaign: its ad sets and ads, the daily numbers the platform reported, and the CRM leads it brought in.
// Pause / resume and budget changes are sent to the platform and shown only after it confirms them.
import { useState } from "react";
import { Pause, Pencil, Play, Wallet } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useToast } from "../providers/ToastProvider";
import { Badge, Button, Field, Input, Select } from "./ui/primitives";
import { Modal, ConfirmDialog } from "./ui/Modal";
import { MetaEdit } from "./MetaEdit";
import { PlatformBadge, money } from "./socialhub";
import { formatDateTime } from "../lib/format";
import { targetingLines } from "../lib/targeting";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Detail { campaign: Row; ad_sets: Row[]; ads: Row[]; metrics: Row[]; leads: Row[] }

const tone = (s: string | null | undefined) => (/active|enabled|serving/i.test(s || "") ? "success" : /paused/i.test(s || "") ? "warning" : /disapproved|error|deleted/i.test(s || "") ? "danger" : "neutral");

export function CampaignDetail({ id, canPublish, onClose, onChanged }: { id: string | null; canPublish: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const q = useAsync<Detail>((signal) => api.get(`/campaigns/${id}`, undefined, { signal }), [id], { enabled: !!id });
  const [pending, setPending] = useState<null | { kind: "status"; object: Row; level: string; to: "ACTIVE" | "PAUSED" } | { kind: "budget"; object: Row; level: string; key: "daily_budget" | "lifetime_budget"; amount: string }>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; level: string } | null>(null);
  const c = q.data?.campaign;
  const isGoogle = c?.provider === "google_ads";
  const isLinkedin = c?.provider === "linkedin";
  const live = !!c?.external_id && (c?.provider === "facebook" || isGoogle || isLinkedin);
  const platformName = isGoogle ? "Google" : isLinkedin ? "LinkedIn" : "Meta";
  // Google / LinkedIn: only the campaign itself is paused or budgeted from here
  const campaignOnly = isGoogle || isLinkedin;

  async function apply() {
    if (!pending) return;
    setBusy(true);
    try {
      if (pending.kind === "status") {
        const r = isGoogle
          ? await api.post<{ effective_status: string | null; status: string }>(`/google-ads/campaigns/${pending.object.id}/status`, { status: pending.to === "ACTIVE" ? "ENABLED" : "PAUSED", confirm: true })
          : isLinkedin
          ? await api.post<{ effective_status: string | null; status: string }>(`/linkedin-ads/campaigns/${pending.object.id}/status`, { status: pending.to, confirm: true })
          : await api.post<{ effective_status: string | null; status: string }>(`/meta/objects/${pending.object.id}/status`, { status: pending.to, confirm: true });
        toast.success(`${platformName} confirmed: ${r.effective_status || r.status}`);
      } else {
        if (isGoogle) await api.post(`/google-ads/campaigns/${pending.object.id}/budget`, { amount: Number(pending.amount), confirm: true });
        else if (isLinkedin) await api.post(`/linkedin-ads/campaigns/${pending.object.id}/budget`, { amount: Number(pending.amount), confirm: true });
        else await api.post(`/meta/objects/${pending.object.id}/budget`, { [pending.key]: Number(pending.amount), confirm: true });
        toast.success(`${platformName} confirmed the new budget`);
      }
      setPending(null);
      await q.refetch();
      onChanged();
    } catch (e) { toast.fromError(e, `${platformName} did not accept the change`); }
    finally { setBusy(false); }
  }

  const totals = (q.data?.metrics ?? []).reduce((s, m) => ({ spend: s.spend + Number(m.spend || 0), impressions: s.impressions + Number(m.impressions || 0), clicks: s.clicks + Number(m.clicks || 0), leads: s.leads + Number(m.platform_leads || 0) }), { spend: 0, impressions: 0, clicks: 0, leads: 0 });

  const controls = (o: Row, level: string, status: string | null | undefined) => live && canPublish && (!campaignOnly || level === "campaign") ? (
    <div className="flex flex-wrap gap-1.5">
      {!campaignOnly ? (
        <Button size="sm" variant="primary" icon={<Pencil className="size-3.5" />} onClick={() => setEditing({ id: o.id, level })}>Edit {level}</Button>
      ) : null}
      {/paused/i.test(status || "") && !/removed/i.test(status || "") ? (
        <Button size="sm" variant="outline" icon={<Play className="size-3.5" />} onClick={() => setPending({ kind: "status", object: o, level, to: "ACTIVE" })}>Resume</Button>
      ) : /active|enabled/i.test(status || "") ? (
        <Button size="sm" variant="outline" icon={<Pause className="size-3.5" />} onClick={() => setPending({ kind: "status", object: o, level, to: "PAUSED" })}>Pause</Button>
      ) : null}
      {level !== "ad" && (o.daily_budget || (!campaignOnly && o.lifetime_budget)) ? (
        <Button size="sm" variant="ghost" icon={<Wallet className="size-3.5" />}
          onClick={() => setPending({ kind: "budget", object: o, level, key: o.daily_budget ? "daily_budget" : "lifetime_budget", amount: String(o.daily_budget ?? o.lifetime_budget ?? "") })}>Budget</Button>
      ) : null}
    </div>
  ) : null;

  return (
    <Modal open={!!id} onClose={onClose} title={c?.name ?? "Campaign"} size="xl">
      {q.loading && !q.data ? <p className="text-sm text-ink-3">Loading…</p> : q.error && !q.data ? <p className="text-sm text-rose-600">{q.errorMessage}</p> : c ? (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
              <PlatformBadge platform={c.provider} />
              <Badge tone={tone(c.effective_status || c.status)}>{c.effective_status || c.status}</Badge>
              {c.objective ? <span>{c.objective}</span> : null}
              {c.external_id ? <span>ID {c.external_id}</span> : <Badge tone="warning">Draft — not on the platform</Badge>}
              {c.last_synced_at ? <span>synced {formatDateTime(c.last_synced_at)}</span> : null}
            </div>
            {controls(c, "campaign", c.effective_status || c.status)}
          </div>
          {c.last_error ? <p className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{c.last_error}</p> : null}
          {live && !canPublish ? <p className="text-xs text-ink-3">Editing, pausing, resuming and budget changes are for owners and admins.</p> : null}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {([
              ["Budget", c.daily_budget ? `${money(c.daily_budget, c.currency)}/day` : c.lifetime_budget ? `${money(c.lifetime_budget, c.currency)} total` : "On ad sets"],
              ["Spend (synced)", q.data!.metrics.length ? money(totals.spend, c.currency) : "Not synced"],
              ["Impressions", q.data!.metrics.length ? totals.impressions.toLocaleString("en-IN") : "—"],
              ["Clicks", q.data!.metrics.length ? totals.clicks.toLocaleString("en-IN") : "—"],
              [`Leads (${platformName} / CRM)`, `${q.data!.metrics.length ? totals.leads : "—"} / ${q.data!.leads.length}`],
            ] as [string, string][]).map(([k, v]) => (
              <div key={k} className="rounded-xl border border-line/80 p-3"><p className="text-[11px] uppercase tracking-wider text-ink-3">{k}</p><p className="mt-1 font-bold text-ink">{v}</p></div>
            ))}
          </div>

          <section>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-3">{isGoogle ? "Ad groups" : "Ad sets"}</h3>
            {q.data!.ad_sets.length ? q.data!.ad_sets.map((s) => (
              <div key={s.id} className="mb-2 rounded-xl border border-line/80 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ink">{s.name}</p>
                    <p className="text-xs text-ink-3">
                      <Badge tone={tone(s.status)}>{s.status ?? "—"}</Badge>{" "}
                      {s.daily_budget ? `${money(s.daily_budget, c.currency)}/day` : s.lifetime_budget ? `${money(s.lifetime_budget, c.currency)} total` : ""}
                    </p>
                  </div>
                  {controls(s, "ad set", s.status)}
                </div>
                {(() => {
                  const lines = targetingLines(s.targeting, c.provider);
                  return lines.length ? (
                    <dl className="mt-2 grid gap-x-3 gap-y-1 rounded-lg bg-slate-50 p-2.5 text-xs sm:grid-cols-[150px_1fr]">
                      {lines.map((l) => (
                        <div key={l.label} className="contents">
                          <dt className="font-semibold text-ink-3">{l.label}</dt>
                          <dd className="flex flex-wrap gap-1">
                            {l.values.map((v, i) => (
                              <span key={`${v}-${i}`} className={`rounded-md px-1.5 py-0.5 ${l.tone === "exclude" ? "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200" : "bg-white text-ink ring-1 ring-inset ring-line"}`}>{v}</span>
                            ))}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : <p className="mt-2 text-xs text-ink-3">No targeting reported by {platformName} yet. Press Sync to read it.</p>;
                })()}
                <ul className="mt-2 space-y-1.5 border-t border-line/60 pt-2">
                  {q.data!.ads.filter((a) => a.ad_set_id === s.id).map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span><b className="text-ink">{a.name}</b> <Badge tone={tone(a.status)}>{a.status ?? "—"}</Badge> {a.creative?.title || a.creative?.headline || ""}</span>
                      {controls(a, "ad", a.status)}
                    </li>
                  ))}
                </ul>
              </div>
            )) : <p className="text-ink-3">No ad sets synced.</p>}
          </section>

          <section>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-3">Daily numbers from {c.provider === "facebook" ? "Meta" : isGoogle ? "Google Ads (leads = conversions)" : isLinkedin ? "LinkedIn (leads = lead form submissions)" : "the platform"}</h3>
            {q.data!.metrics.length ? (
              <div className="max-h-56 overflow-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-left text-ink-3"><tr><th className="px-2 py-1.5">Day</th><th className="px-2 text-right">Spend</th><th className="px-2 text-right">Impr.</th><th className="px-2 text-right">Clicks</th><th className="px-2 text-right">Reach</th><th className="px-2 text-right">Leads</th></tr></thead>
                  <tbody>{[...q.data!.metrics].reverse().map((m) => (
                    <tr key={m.day} className="border-t border-line/60"><td className="px-2 py-1">{m.day}</td><td className="px-2 text-right">{money(Number(m.spend), m.currency ?? c.currency)}</td><td className="px-2 text-right">{Number(m.impressions).toLocaleString("en-IN")}</td><td className="px-2 text-right">{Number(m.clicks).toLocaleString("en-IN")}</td><td className="px-2 text-right">{m.reach ?? "—"}</td><td className="px-2 text-right">{m.platform_leads ?? "—"}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <p className="text-ink-3">Nothing synced yet.</p>}
          </section>

          <section>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-3">Leads in the CRM from this campaign</h3>
            {q.data!.leads.length ? (
              <ul className="divide-y divide-line/60">{q.data!.leads.map((l) => (
                <li key={l.id} className="flex items-center justify-between py-1.5 text-xs"><a className="font-semibold text-ink hover:underline" href={`/crm/leads/${l.id}`}>{l.full_name}</a><span className="text-ink-3">{l.ad_name ?? ""} · {l.status} · {formatDateTime(l.created_at)}</span></li>
              ))}</ul>
            ) : <p className="text-ink-3">None yet.</p>}
          </section>
        </div>
      ) : null}

      <MetaEdit target={editing} onClose={() => setEditing(null)} onSaved={() => { void q.refetch(); onChanged(); }} />

      <ConfirmDialog
        open={pending?.kind === "status"}
        onClose={() => setPending(null)}
        onConfirm={apply}
        loading={busy}
        tone={pending?.kind === "status" && pending.to === "ACTIVE" ? "primary" : "danger"}
        title={pending?.kind === "status" ? `${pending.to === "ACTIVE" ? "Resume" : "Pause"} this ${pending.level}?` : ""}
        description={pending?.kind === "status" ? `"${pending.object.name}" will be ${pending.to === "ACTIVE" ? `switched on in ${platformName} and can start spending` : `paused in ${platformName} and stop spending`}. It changes here only after ${platformName} confirms.` : undefined}
        confirmLabel={pending?.kind === "status" ? (pending.to === "ACTIVE" ? `Resume on ${platformName}` : `Pause on ${platformName}`) : "Confirm"}
      />
      <Modal open={pending?.kind === "budget"} onClose={() => setPending(null)} title={`Change the ${pending?.level ?? ""} budget`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setPending(null)} disabled={busy}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void apply()} disabled={!(pending?.kind === "budget" && Number(pending.amount) > 0)}>Change on {platformName}</Button></>}>
        {pending?.kind === "budget" ? (
          <div className="space-y-3 text-sm">
            <p className="text-ink-2">"{pending.object.name}" — the new amount is sent to {platformName} and shown here once {platformName} confirms it.</p>
            {campaignOnly ? null : <Field label="Budget type" htmlFor="b-key">
              <Select id="b-key" value={pending.key} onChange={(e) => setPending({ ...pending, key: e.target.value as "daily_budget" | "lifetime_budget" })}>
                <option value="daily_budget">Daily</option><option value="lifetime_budget">Lifetime</option>
              </Select>
            </Field>}
            <Field label={`Amount (${c?.currency ?? ""})`} htmlFor="b-amt"><Input id="b-amt" inputMode="decimal" value={pending.amount} onChange={(e) => setPending({ ...pending, amount: e.target.value })} /></Field>
          </div>
        ) : null}
      </Modal>
    </Modal>
  );
}
