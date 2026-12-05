// LinkedIn campaign wizard: campaign & budget -> audience location -> the ad (single image) -> review & publish.
// Made through the BI server (server/crm/linkedinAds.cjs) step by step: campaign group -> campaign (paused) -> image ->
// a sponsored-only Page post -> the ad. It is switched on only when "Start right away" is ticked and every step worked;
// if a step fails, the message lists exactly what was already made on LinkedIn. Owners / admins publish.
import { useEffect, useState } from "react";
import { CheckCircle2, ImagePlus, Loader2, MapPin, Plus, Save, Search, Send, X } from "lucide-react";
import { api } from "../lib/api";
import { supabase } from "../lib/supabase";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { Button, Field, Input, Select, Textarea } from "./ui/primitives";
import { Modal } from "./ui/Modal";

interface Setup {
  account: { id: string; currency: string | null };
  groups: { id: string; name: string; status: string }[];
  pages: { id: string; name: string }[];
  lead_forms: { id: string; name: string; status: string | null }[];
  lead_forms_error: string | null;
}

export interface LinkedinDraft {
  name: string; objective: "LEAD_GENERATION" | "WEBSITE_VISIT" | "BRAND_AWARENESS"; daily_budget: string; bid: string;
  campaign_group_id: string; campaign_group_name: string;
  places: { id: string; name: string }[];
  organization_id: string; intro_text: string; headline: string; description: string; link: string;
  image_path: string; image_name: string; image_preview: string;
  lead_form_id: string; call_to_action: string; start_active: boolean;
}

const OBJECTIVES = [
  { v: "LEAD_GENERATION", l: "Lead generation", hint: "A LinkedIn form opens with the member's details filled in. Leads come into the CRM.", bid: "click" },
  { v: "WEBSITE_VISIT", l: "Website visits", hint: "Sends people to your website.", bid: "click" },
  { v: "BRAND_AWARENESS", l: "Brand awareness", hint: "Shown to as many people as possible.", bid: "1,000 impressions" },
] as const;
const CTAS = ["LEARN_MORE", "APPLY", "DOWNLOAD", "VIEW_QUOTE", "SIGN_UP", "SUBSCRIBE", "REGISTER", "REQUEST_DEMO", "JOIN", "ATTEND"];
const STEPS = ["Campaign", "Audience", "The ad", "Review & publish"];

export function emptyLinkedinDraft(): LinkedinDraft {
  return {
    name: "", objective: "LEAD_GENERATION", daily_budget: "", bid: "", campaign_group_id: "", campaign_group_name: "",
    places: [], organization_id: "", intro_text: "", headline: "", description: "", link: "",
    image_path: "", image_name: "", image_preview: "", lead_form_id: "", call_to_action: "LEARN_MORE", start_active: false,
  };
}

function problems(d: LinkedinDraft, step: number): string[] {
  const p: string[] = [];
  const isLead = d.objective === "LEAD_GENERATION";
  if (step === 0) {
    if (!d.name.trim()) p.push("Give the campaign a name.");
    if (!(Number(d.daily_budget) > 0)) p.push("Give a daily budget.");
    if (!(Number(d.bid) > 0)) p.push(d.objective === "BRAND_AWARENESS" ? "Give the maximum cost per 1,000 impressions." : "Give the maximum cost per click.");
  }
  if (step === 1 && !d.places.length) p.push("Add at least one location.");
  if (step === 2) {
    if (!d.organization_id) p.push("Choose the LinkedIn Page that runs the ad.");
    if (!d.intro_text.trim()) p.push("Write the introductory text.");
    if (d.intro_text.length > 600) p.push("The introductory text can have up to 600 characters.");
    if (!d.headline.trim()) p.push("Write the headline.");
    if (!d.image_path) p.push("Upload the ad image.");
    if (!isLead && !/^https?:\/\//i.test(d.link.trim())) p.push("Give the landing page link (https://...).");
    if (isLead && !d.lead_form_id) p.push("Pick the lead form.");
  }
  return p;
}

function publishBody(d: LinkedinDraft, draftId: string | null) {
  const isLead = d.objective === "LEAD_GENERATION";
  return {
    confirm: true, draft_id: draftId, name: d.name.trim(), objective: d.objective,
    daily_budget: Number(d.daily_budget), bid: Number(d.bid),
    campaign_group_id: d.campaign_group_id || undefined, campaign_group_name: d.campaign_group_name.trim() || undefined,
    locations: d.places.map((p) => p.id), organization_id: d.organization_id,
    intro_text: d.intro_text.trim(), headline: d.headline.trim(), description: d.description.trim() || undefined,
    link: isLead ? undefined : d.link.trim(), image_path: d.image_path,
    lead_form_id: isLead ? d.lead_form_id : undefined, call_to_action: d.call_to_action, start_active: d.start_active,
  };
}

export function LinkedinCampaignWizard({ open, onClose, onDone, initial }: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  initial?: { id: string; draft: Partial<LinkedinDraft> | null } | null;
}) {
  const { currentCompany, role } = useAuth();
  const toast = useToast();
  const canPublish = can(role, PERMISSIONS.CAMPAIGN_PUBLISH);
  const [step, setStep] = useState(0);
  const [d, setD] = useState<LinkedinDraft>(emptyLinkedinDraft());
  const [draftId, setDraftId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "publish" | "geo" | "image">("");
  const [understood, setUnderstood] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [geoQ, setGeoQ] = useState("");
  const [geo, setGeo] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    if (!open) return;
    setStep(0); setResult(null); setUnderstood(false); setGeoQ(""); setGeo([]);
    setD(initial?.draft ? { ...emptyLinkedinDraft(), ...initial.draft, image_preview: "" } : emptyLinkedinDraft());
    setDraftId(initial?.id ?? null);
  }, [open, initial]);

  const setup = useAsync<Setup>((signal) => api.get("/linkedin-ads/setup", undefined, { signal }), [currentCompany?.id, open], { enabled: open });
  useEffect(() => {
    // one Page only: choose it
    const pages = setup.data?.pages ?? [];
    if (pages.length === 1 && !d.organization_id) setD((x) => ({ ...x, organization_id: pages[0].id }));
  }, [setup.data, d.organization_id]);

  const set = (v: Partial<LinkedinDraft>) => setD((x) => ({ ...x, ...v }));
  const cur = setup.data?.account.currency ?? "";
  const obj = OBJECTIVES.find((o) => o.v === d.objective)!;
  const isLead = d.objective === "LEAD_GENERATION";
  const issues = problems(d, step);
  const allIssues = [0, 1, 2].flatMap((s) => problems(d, s));

  async function findPlaces() {
    if (geoQ.trim().length < 2) return;
    setBusy("geo");
    try {
      const r = await api.get<{ places: { id: string; name: string }[] }>("/linkedin-ads/geo", { q: geoQ.trim() });
      setGeo(r.places);
      if (!r.places.length) toast.info("LinkedIn found no place with that name.");
    } catch (e) { toast.fromError(e, "Could not search locations"); }
    finally { setBusy(""); }
  }

  async function upload(file: File) {
    if (!currentCompany) return;
    if (!/^image\/(jpeg|png|gif)$/.test(file.type)) { toast.error("Use a JPG, PNG or GIF image."); return; }
    if (file.size > 5 * 1024 * 1024) { toast.error("LinkedIn takes images up to 5 MB."); return; }
    setBusy("image");
    try {
      const path = `${currentCompany.id}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, "_").slice(-80)}`;
      const up = await supabase.storage.from("crm-ad-media").upload(path, file, { contentType: file.type, upsert: false });
      if (up.error) throw new Error(/bucket/i.test(up.error.message) ? "The ad media storage is not set up yet (run the SocialHub SQL)." : up.error.message);
      set({ image_path: path, image_name: file.name, image_preview: URL.createObjectURL(file) });
      toast.success("Image ready — it goes to LinkedIn when you publish");
    } catch (e) { toast.fromError(e, "Upload failed"); }
    finally { setBusy(""); }
  }

  async function saveDraft() {
    setBusy("save");
    try {
      const { image_preview: _skip, ...draft } = d;
      const body = { provider: "linkedin", name: d.name || "Untitled campaign", draft };
      if (draftId) await api.patch(`/campaigns/drafts/${draftId}`, body);
      else { const r = await api.post<{ id: string }>("/campaigns/drafts", body); setDraftId(r.id); }
      toast.success("Draft saved in the CRM (not on LinkedIn)");
      onDone();
    } catch (e) { toast.fromError(e, "Could not save the draft"); }
    finally { setBusy(""); }
  }

  async function publish() {
    setBusy("publish"); setResult(null);
    try {
      const r = await api.post<{ campaign: { external_id: string; status: string } }>("/linkedin-ads/publish", publishBody(d, draftId));
      setResult({ ok: true, message: `LinkedIn created campaign ${r.campaign.external_id}. Status on LinkedIn: ${(r.campaign.status || "").toLowerCase()}.` });
      toast.success("Campaign created on LinkedIn");
      onDone();
    } catch (e) {
      setResult({ ok: false, message: e instanceof Error ? e.message : String(e) });
    } finally { setBusy(""); }
  }

  const footer = result?.ok ? <Button variant="primary" onClick={onClose}>Close</Button> : (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <Button variant="ghost" icon={<Save className="size-4" />} onClick={() => void saveDraft()} loading={busy === "save"} disabled={!d.name.trim() || !!busy}>Save draft</Button>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0 || !!busy}>Back</Button>
        {step < 3 ? (
          <Button variant="primary" onClick={() => setStep((s) => s + 1)} disabled={issues.length > 0}>Next</Button>
        ) : (
          <Button variant="primary" icon={<Send className="size-4" />} onClick={() => void publish()} loading={busy === "publish"}
            disabled={!canPublish || allIssues.length > 0 || !understood}
            title={canPublish ? undefined : "Only owners and admins can publish. Save it as a draft for them."}>
            Publish to LinkedIn
          </Button>
        )}
      </div>
    </div>
  );

  const pageName = setup.data?.pages.find((p) => p.id === d.organization_id)?.name ?? "Your Page";

  return (
    <Modal open={open} onClose={busy ? () => undefined : onClose} title="New LinkedIn campaign"
      description={setup.data ? `Sponsored content in ad account ${setup.data.account.id} · ${cur}` : "Sponsored content through the LinkedIn Advertising API"}
      size="xl" closeOnBackdrop={false} footer={footer}>
      <ol className="mb-5 flex flex-wrap gap-1.5">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button type="button" onClick={() => setStep(i)}
              className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset transition ${i === step ? "bg-ink text-white ring-ink" : i < 3 && problems(d, i).length ? "bg-white text-ink-2 ring-line hover:bg-slate-50" : "bg-emerald-50 text-emerald-700 ring-emerald-200"}`}>
              {i + 1}. {s}
            </button>
          </li>
        ))}
      </ol>

      {setup.loading && !setup.data ? <p className="mb-4 flex items-center gap-2 text-sm text-ink-3"><Loader2 className="size-4 animate-spin" /> Reading your LinkedIn ad account…</p> : null}
      {setup.error && !setup.data ? <p className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700 ring-1 ring-rose-200">{setup.errorMessage}</p> : null}

      {step === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Campaign name" htmlFor="l-name" className="sm:col-span-2"><Input id="l-name" value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. CNC machines — Plant heads — India" /></Field>
          <fieldset className="sm:col-span-2">
            <legend className="mb-2 text-sm font-semibold text-ink">Objective</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {OBJECTIVES.map((o) => (
                <label key={o.v} className={`cursor-pointer rounded-xl p-3 ring-1 ring-inset transition ${d.objective === o.v ? "bg-sky-50 ring-sky-300" : "bg-white ring-line hover:bg-slate-50"}`}>
                  <span className="flex items-center gap-2 text-sm font-semibold text-ink"><input type="radio" name="l-obj" checked={d.objective === o.v} onChange={() => set({ objective: o.v })} /> {o.l}</span>
                  <span className="mt-1 block text-xs text-ink-3">{o.hint}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label={`Daily budget (${cur})`} htmlFor="l-budget" hint="LinkedIn has a minimum daily budget per account currency">
            <Input id="l-budget" inputMode="decimal" value={d.daily_budget} onChange={(e) => set({ daily_budget: e.target.value })} />
          </Field>
          <Field label={`Maximum cost per ${obj.bid} (${cur})`} htmlFor="l-bid" hint="Your bid; LinkedIn shows its suggested range in Campaign Manager">
            <Input id="l-bid" inputMode="decimal" value={d.bid} onChange={(e) => set({ bid: e.target.value })} />
          </Field>
          <Field label="Campaign group" htmlFor="l-group" hint="Groups keep related campaigns together">
            <Select id="l-group" value={d.campaign_group_id} onChange={(e) => set({ campaign_group_id: e.target.value })}>
              <option value="">Make a new group</option>
              {(setup.data?.groups ?? []).map((g) => <option key={g.id} value={g.id}>{g.name}{g.status !== "ACTIVE" ? ` (${g.status.toLowerCase()})` : ""}</option>)}
            </Select>
          </Field>
          {!d.campaign_group_id ? (
            <Field label="New group name" htmlFor="l-gname" hint="Empty = the campaign name"><Input id="l-gname" value={d.campaign_group_name} onChange={(e) => set({ campaign_group_name: e.target.value })} /></Field>
          ) : <div />}
        </div>
      ) : null}

      {step === 1 ? (
        <div className="space-y-4">
          <div>
            <p className="mb-1 text-sm font-semibold text-ink">Locations</p>
            <p className="mb-2 text-xs text-ink-3">Countries, states, cities or regions where the members are.</p>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <MapPin className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
                <Input value={geoQ} onChange={(e) => setGeoQ(e.target.value)} placeholder="e.g. India, Tamil Nadu, Chennai" className="pl-9"
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void findPlaces(); } }} />
              </div>
              <Button variant="secondary" icon={<Search className="size-4" />} onClick={() => void findPlaces()} loading={busy === "geo"} disabled={geoQ.trim().length < 2}>Find</Button>
            </div>
            {geo.length ? (
              <ul className="mt-2 max-h-48 divide-y divide-line overflow-y-auto rounded-xl bg-white ring-1 ring-line">
                {geo.map((g) => {
                  const added = d.places.some((p) => p.id === g.id);
                  return (
                    <li key={g.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                      <span className="min-w-0 truncate">{g.name}</span>
                      <Button size="sm" variant={added ? "ghost" : "secondary"} icon={added ? <CheckCircle2 className="size-4" /> : <Plus className="size-4" />} disabled={added}
                        onClick={() => set({ places: [...d.places, g] })}>{added ? "Added" : "Add"}</Button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {d.places.length ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {d.places.map((p) => (
                  <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-sky-50 py-1 pl-3 pr-1.5 text-xs font-medium text-sky-800 ring-1 ring-inset ring-sky-200">
                    {p.name}
                    <button type="button" onClick={() => set({ places: d.places.filter((x) => x.id !== p.id) })} className="rounded-full p-0.5 hover:bg-sky-100" aria-label="Remove"><X className="size-3" /></button>
                  </span>
                ))}
              </div>
            ) : <p className="mt-3 text-xs text-ink-3">No location added yet.</p>}
          </div>
          <p className="rounded-xl bg-slate-50 p-3 text-xs text-ink-2 ring-1 ring-line">
            The audience is everyone on LinkedIn in these places who uses LinkedIn in English. Narrow it by job title, industry or company size in LinkedIn Campaign Manager after publishing.
          </p>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="LinkedIn Page" htmlFor="l-page" hint={setup.data && !setup.data.pages.length ? "No Page found where you are an administrator" : "The ad shows as posted by this Page"} className="sm:col-span-2">
              <Select id="l-page" value={d.organization_id} onChange={(e) => set({ organization_id: e.target.value })}>
                <option value="">Choose…</option>
                {(setup.data?.pages ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label={`Introductory text (${d.intro_text.length}/600)`} htmlFor="l-text" className="sm:col-span-2" hint="The first ~150 characters show before “see more”">
              <Textarea id="l-text" rows={4} value={d.intro_text} invalid={d.intro_text.length > 600} onChange={(e) => set({ intro_text: e.target.value })} />
            </Field>
            <Field label="Headline" htmlFor="l-head" hint="Up to 70 characters is best"><Input id="l-head" maxLength={200} value={d.headline} onChange={(e) => set({ headline: e.target.value })} /></Field>
            {isLead ? (
              <Field label="Button" htmlFor="l-cta">
                <Select id="l-cta" value={d.call_to_action} onChange={(e) => set({ call_to_action: e.target.value })}>
                  {CTAS.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ").toLowerCase().replace(/^\w/, (x) => x.toUpperCase())}</option>)}
                </Select>
              </Field>
            ) : (
              <Field label="Landing page" htmlFor="l-link"><Input id="l-link" value={d.link} onChange={(e) => set({ link: e.target.value })} placeholder="https://" /></Field>
            )}
            {!isLead ? <Field label="Description" htmlFor="l-desc" hint="Optional" className="sm:col-span-2"><Input id="l-desc" maxLength={250} value={d.description} onChange={(e) => set({ description: e.target.value })} /></Field> : null}
            {isLead ? (
              <Field label="Lead form" htmlFor="l-form" className="sm:col-span-2"
                hint={setup.data?.lead_forms_error ? `LinkedIn did not list the forms (${setup.data.lead_forms_error}). Make the form in Campaign Manager and try again.` : (setup.data && !setup.data.lead_forms.length ? "No lead forms in this ad account yet — make one in LinkedIn Campaign Manager (Account assets → Lead gen forms)." : "Forms of this ad account")}>
                <Select id="l-form" value={d.lead_form_id} onChange={(e) => set({ lead_form_id: e.target.value })}>
                  <option value="">Choose…</option>
                  {(setup.data?.lead_forms ?? []).map((f) => <option key={f.id} value={f.id}>{f.name}{f.status ? ` (${f.status.toLowerCase()})` : ""}</option>)}
                </Select>
              </Field>
            ) : null}
            <div className="sm:col-span-2">
              <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-ink-2">Image</p>
              <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl bg-white px-3 py-2 text-sm font-semibold ring-1 ring-inset ring-line hover:bg-slate-50 ${busy ? "pointer-events-none opacity-60" : ""}`}>
                {busy === "image" ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
                {d.image_path ? "Change image" : "Upload image"}
                <input type="file" accept="image/jpeg,image/png,image/gif" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
              </label>
              <span className="ml-3 text-xs text-ink-3">{d.image_name ? <span className="text-emerald-700">✓ {d.image_name}</span> : "1200 × 627 px (1.91:1) or 1200 × 1200, up to 5 MB"}</span>
            </div>
          </div>
          <div className="self-start overflow-hidden rounded-2xl bg-white ring-1 ring-line lg:sticky lg:top-0">
            <div className="flex items-center gap-2 p-3">
              <span className="grid size-8 place-items-center rounded bg-sky-700 text-xs font-bold text-white">{pageName.slice(0, 1).toUpperCase()}</span>
              <div className="min-w-0"><p className="truncate text-xs font-semibold text-ink">{pageName}</p><p className="text-[11px] text-ink-3">Promoted</p></div>
            </div>
            <p className="line-clamp-3 whitespace-pre-line px-3 pb-2 text-xs text-ink">{d.intro_text || "Your introductory text appears here."}</p>
            <div className="aspect-[1.91/1] bg-slate-100">
              {d.image_preview ? <img src={d.image_preview} alt="" className="size-full object-cover" /> : <div className="grid size-full place-items-center text-xs text-ink-3">{d.image_name ? "Image uploaded" : "Image"}</div>}
            </div>
            <div className="flex items-center justify-between gap-2 bg-slate-50 p-3">
              <p className="line-clamp-2 text-xs font-semibold text-ink">{d.headline || "Headline"}</p>
              <span className="shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold text-sky-700 ring-1 ring-sky-700">{isLead ? d.call_to_action.replace(/_/g, " ").toLowerCase().replace(/^\w/, (x) => x.toUpperCase()) : "Learn more"}</span>
            </div>
          </div>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="space-y-4">
          <dl className="grid gap-x-6 gap-y-3 rounded-2xl bg-slate-50 p-4 text-sm ring-1 ring-line sm:grid-cols-2">
            <Row k="Campaign" v={d.name} />
            <Row k="Objective" v={obj.l} />
            <Row k="Daily budget" v={`${cur} ${d.daily_budget}`} />
            <Row k="Bid" v={`${cur} ${d.bid} per ${obj.bid}`} />
            <Row k="Campaign group" v={d.campaign_group_id ? (setup.data?.groups.find((g) => g.id === d.campaign_group_id)?.name ?? d.campaign_group_id) : `New: ${d.campaign_group_name || d.name}`} />
            <Row k="Locations" v={d.places.map((p) => p.name).join(", ") || "—"} />
            <Row k="Page" v={pageName} />
            <Row k={isLead ? "Lead form" : "Landing page"} v={isLead ? (setup.data?.lead_forms.find((f) => f.id === d.lead_form_id)?.name ?? d.lead_form_id) : d.link} />
          </dl>
          {allIssues.length ? <ul className="space-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-800 ring-1 ring-amber-200">{allIssues.map((x) => <li key={x}>• {x}</li>)}</ul> : null}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={d.start_active} onChange={(e) => set({ start_active: e.target.checked })} />
            <span>Start the campaign right away <span className="block text-xs text-ink-3">Unticked, it is created paused; LinkedIn still reviews the ad before it runs.</span></span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            <span>I understand this creates a real campaign on LinkedIn{d.start_active ? " that starts spending the budget" : ""}, charged to the selected ad account.</span>
          </label>
          {!canPublish ? <p className="text-xs text-ink-3">Only owners and admins can publish. Save it as a draft and they can publish it.</p> : null}
          {result ? <p className={`rounded-xl p-3 text-sm ring-1 ${result.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-rose-50 text-rose-700 ring-rose-200"}`}>{result.message}</p> : null}
        </div>
      ) : null}

      {step < 3 && issues.length ? <p className="mt-4 text-xs text-ink-3">To continue: {issues.join(" ")}</p> : null}
    </Modal>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (<div className="min-w-0"><dt className="text-xs text-ink-3">{k}</dt><dd className="truncate font-medium text-ink" title={v}>{v}</dd></div>);
}
