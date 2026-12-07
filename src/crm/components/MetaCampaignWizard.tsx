// Meta campaign wizard: ad account -> campaign -> ad set -> creative -> lead form -> review & publish.
// Everything is made on Meta through the BI server (server/crm/metaAds.cjs), paused, and is only switched on when
// "Start the ads right away" is ticked and Meta accepted every step. The CRM shows the campaign from Meta's own
// read-back, never from what was typed here. Managers can save the settings as a draft; owners / admins publish.
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, ImagePlus, Loader2, Save, Send, Video } from "lucide-react";
import { api } from "../lib/api";
import { supabase } from "../lib/supabase";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { Badge, Button, Field, Input, Select, Textarea } from "./ui/primitives";
import { Modal } from "./ui/Modal";
import { BillingPanel, geoLocations, LocationPicker, placesSummary, type GeoPlace } from "./MetaWizardParts";

interface Assets {
  pages: { id: string; name: string; instagram: { id: string; username?: string } | null }[];
  ad_accounts: { id: string; name: string; currency: string; timezone: string; status: number | string }[];
  ad_accounts_error: string | null;
}
interface LeadForm { id: string; provider: string; page_or_account_id: string | null; external_id: string; name: string | null; status: string | null }

export interface WizardDraft {
  ad_account_id: string;
  campaign: { name: string; objective: string; special_ad_categories: string[]; budget_level: "adset" | "campaign"; budget: string };
  adset: {
    name: string; budget_type: "daily" | "lifetime"; budget: string; start_time: string; end_time: string;
    countries: string; cities: string; locations?: GeoPlace[]; age_min: string; age_max: string; genders: "all" | "1" | "2";
    placements: "automatic" | "manual"; publisher_platforms: string[];
  };
  creative: {
    page_id: string; instagram_actor_id: string; media_kind: "image" | "video"; image_hash: string; image_name: string; video_id: string; video_name: string;
    primary_text: string; headline: string; description: string; call_to_action: string; link: string; ad_name: string; whatsapp_number?: string;
  };
  lead_form: { mode: "existing" | "new"; form_id: string; name: string; questions: string[]; privacy_policy_url: string; thank_you_url: string };
  start_active: boolean;
}

const OBJECTIVES = [
  { v: "WHATSAPP", l: "WhatsApp chats (people tap the ad and message you)" },
  { v: "OUTCOME_LEADS", l: "Leads (instant form)" },
  { v: "OUTCOME_TRAFFIC", l: "Traffic (website visits)" },
  { v: "OUTCOME_AWARENESS", l: "Awareness" },
  { v: "OUTCOME_ENGAGEMENT", l: "Engagement" },
  { v: "OUTCOME_SALES", l: "Sales" },
];
const SPECIAL = [
  { v: "HOUSING", l: "Housing" }, { v: "EMPLOYMENT", l: "Employment" }, { v: "CREDIT", l: "Credit / financial products" }, { v: "ISSUES_ELECTIONS_POLITICS", l: "Social issues, elections or politics" },
];
const CTAS = ["SIGN_UP", "LEARN_MORE", "APPLY_NOW", "GET_QUOTE", "SUBSCRIBE", "CONTACT_US", "DOWNLOAD", "GET_OFFER", "SHOP_NOW", "BOOK_TRAVEL"];
const QUESTIONS = [
  { v: "FULL_NAME", l: "Full name" }, { v: "EMAIL", l: "E-mail" }, { v: "PHONE", l: "Phone" }, { v: "CITY", l: "City" },
  { v: "STATE", l: "State" }, { v: "COMPANY_NAME", l: "Company name" }, { v: "JOB_TITLE", l: "Job title" }, { v: "WORK_EMAIL", l: "Work e-mail" },
];
const STEPS = ["Ad account", "Campaign", "Ad set", "Creative", "Lead form", "Review & publish"];

export function emptyDraft(): WizardDraft {
  return {
    ad_account_id: "",
    campaign: { name: "", objective: "OUTCOME_LEADS", special_ad_categories: [], budget_level: "adset", budget: "" },
    adset: { name: "", budget_type: "daily", budget: "500", start_time: "", end_time: "", countries: "IN", cities: "", locations: [], age_min: "18", age_max: "65", genders: "all", placements: "automatic", publisher_platforms: ["facebook", "instagram"] },
    creative: { page_id: "", instagram_actor_id: "", media_kind: "image", image_hash: "", image_name: "", video_id: "", video_name: "", primary_text: "", headline: "", description: "", call_to_action: "SIGN_UP", link: "", ad_name: "", whatsapp_number: "" },
    lead_form: { mode: "existing", form_id: "", name: "", questions: ["FULL_NAME", "EMAIL", "PHONE"], privacy_policy_url: "", thank_you_url: "" },
    start_active: false,
  };
}

/** What still has to be filled in for a step (empty = the step is complete). */
function problems(d: WizardDraft, step: number): string[] {
  const p: string[] = [];
  const isLeads = d.campaign.objective === "OUTCOME_LEADS";
  const isWa = d.campaign.objective === "WHATSAPP";
  if (step === 0 && !d.ad_account_id) p.push("Choose an ad account.");
  if (step === 1) {
    if (!d.campaign.name.trim()) p.push("Give the campaign a name.");
    if (d.campaign.budget_level === "campaign" && !(Number(d.campaign.budget) > 0)) p.push("Give a campaign budget.");
  }
  if (step === 2) {
    if (!d.adset.name.trim()) p.push("Give the ad set a name.");
    if (d.campaign.budget_level === "adset" && !(Number(d.adset.budget) > 0)) p.push("Give an ad set budget.");
    if (d.adset.budget_type === "lifetime" && !d.adset.end_time) p.push("A lifetime budget needs an end date.");
    if (!d.adset.countries.trim() && !(d.adset.locations ?? []).length) p.push("Choose where the ads show (a country, state, city or PIN code).");
    if (Number(d.adset.age_min) > Number(d.adset.age_max)) p.push("The minimum age is above the maximum.");
    if (d.adset.placements === "manual" && !d.adset.publisher_platforms.length) p.push("Pick at least one placement.");
  }
  if (step === 3) {
    if (!d.creative.page_id) p.push("Choose the Facebook Page that runs the ad.");
    if (!d.creative.primary_text.trim()) p.push("Write the primary text.");
    if (d.creative.media_kind === "image" && !d.creative.image_hash) p.push("Upload an image.");
    if (d.creative.media_kind === "video" && (!d.creative.video_id || !d.creative.image_hash)) p.push("Upload the video and a thumbnail image.");
    if (!isLeads && !isWa && !/^https?:\/\//i.test(d.creative.link)) p.push("Give the website link (https://...).");
    if (isWa && d.creative.whatsapp_number && !/^\+?\d{8,15}$/.test(d.creative.whatsapp_number.replace(/[\s-]/g, ""))) p.push("The WhatsApp number: country code and number (e.g. 919876543210).");
  }
  if (step === 4 && isLeads) {
    if (d.lead_form.mode === "existing" && !d.lead_form.form_id) p.push("Pick a lead form, or create a new one.");
    if (d.lead_form.mode === "new") {
      if (!d.lead_form.name.trim()) p.push("Give the form a name.");
      if (!d.lead_form.questions.length) p.push("Pick at least one question.");
      if (!/^https:\/\//i.test(d.lead_form.privacy_policy_url)) p.push("Meta needs a privacy policy link (https://...).");
    }
  }
  return p;
}

/** The body the server's /meta/publish expects. */
function publishBody(d: WizardDraft, draftId: string | null) {
  const isLeads = d.campaign.objective === "OUTCOME_LEADS";
  const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const geo = geoLocations(d.adset.countries, d.adset.locations ?? []);
  const budget = d.campaign.budget_level === "campaign" ? Number(d.campaign.budget) : Number(d.adset.budget);
  return {
    confirm: true,
    draft_id: draftId,
    ad_account_id: d.ad_account_id,
    start_active: d.start_active,
    campaign: { name: d.campaign.name.trim(), objective: d.campaign.objective, special_ad_categories: d.campaign.special_ad_categories, budget_level: d.campaign.budget_level, budget },
    adset: {
      name: d.adset.name.trim(), budget_type: d.adset.budget_type, budget,
      start_time: d.adset.start_time || undefined, end_time: d.adset.end_time || undefined,
      targeting: { geo_locations: geo, age_min: Number(d.adset.age_min), age_max: Number(d.adset.age_max), genders: d.adset.genders === "all" ? [] : [Number(d.adset.genders)] },
      placements: d.adset.placements, publisher_platforms: d.adset.placements === "manual" ? d.adset.publisher_platforms : undefined,
    },
    creative: {
      page_id: d.creative.page_id, instagram_actor_id: d.creative.instagram_actor_id || undefined,
      image_hash: d.creative.image_hash || undefined, video_id: d.creative.media_kind === "video" ? d.creative.video_id : undefined,
      primary_text: d.creative.primary_text, headline: d.creative.headline || undefined, description: d.creative.description || undefined,
      call_to_action: d.creative.call_to_action, link: d.creative.link || undefined, ad_name: d.creative.ad_name || undefined,
      whatsapp_number: d.campaign.objective === "WHATSAPP" && d.creative.whatsapp_number ? d.creative.whatsapp_number.replace(/[^\d]/g, "") : undefined,
    },
    lead_form_id: isLeads && d.lead_form.mode === "existing" ? d.lead_form.form_id : undefined,
    new_lead_form: isLeads && d.lead_form.mode === "new"
      ? { confirm: true, name: d.lead_form.name, questions: d.lead_form.questions, privacy_policy_url: d.lead_form.privacy_policy_url, thank_you_url: d.lead_form.thank_you_url || undefined }
      : undefined,
  };
}

export function MetaCampaignWizard({ open, onClose, onDone, initial }: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  initial?: { id: string; draft: WizardDraft | null } | null;
}) {
  const { currentCompany, role } = useAuth();
  const toast = useToast();
  const canPublish = can(role, PERMISSIONS.CAMPAIGN_PUBLISH);
  const [step, setStep] = useState(0);
  const [d, setD] = useState<WizardDraft>(emptyDraft());
  const [draftId, setDraftId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "publish" | "image" | "video">("");
  const [understood, setUnderstood] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(0); setResult(null); setSaved(null); setUnderstood(false);
    setD(initial?.draft ? { ...emptyDraft(), ...initial.draft } : emptyDraft());
    setDraftId(initial?.id ?? null);
  }, [open, initial]);

  const assets = useAsync<Assets>((signal) => api.get("/meta/assets", undefined, { signal }), [currentCompany?.id, open], { enabled: open });
  const forms = useAsync<{ ready: boolean; data: LeadForm[] }>((signal) => api.get("/lead-forms", undefined, { signal }), [currentCompany?.id, open], { enabled: open });
  const account = assets.data?.ad_accounts.find((a) => a.id === d.ad_account_id);
  const page = assets.data?.pages.find((p) => p.id === d.creative.page_id);
  const pageForms = useMemo(() => (forms.data?.data ?? []).filter((f) => f.provider === "facebook" && (!d.creative.page_id || f.page_or_account_id === d.creative.page_id)), [forms.data, d.creative.page_id]);
  const isLeads = d.campaign.objective === "OUTCOME_LEADS";
  const isWa = d.campaign.objective === "WHATSAPP";
  const issues = problems(d, step);
  const allIssues = [0, 1, 2, 3, 4].flatMap((s) => problems(d, s));

  const set = <K extends keyof WizardDraft>(k: K, v: Partial<WizardDraft[K]> | WizardDraft[K]) =>
    setD((x) => ({ ...x, [k]: typeof v === "object" && !Array.isArray(v) && v !== null ? { ...(x[k] as object), ...(v as object) } : v }));

  async function upload(kind: "image" | "video", file: File) {
    if (!currentCompany || !d.ad_account_id) { toast.error("Choose the ad account first."); return; }
    if (kind === "image" && !/^image\/(jpeg|png)$/.test(file.type)) { toast.error("Use a JPG or PNG image."); return; }
    if (kind === "video" && !/^video\//.test(file.type)) { toast.error("Use a video file (MP4 or MOV)."); return; }
    if (file.size > (kind === "image" ? 30 : 1024) * 1024 * 1024) { toast.error(kind === "image" ? "Images can be up to 30 MB." : "Videos can be up to 1 GB."); return; }
    setBusy(kind);
    try {
      const path = `${currentCompany.id}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, "_").slice(-80)}`;
      const up = await supabase.storage.from("crm-ad-media").upload(path, file, { contentType: file.type, upsert: false });
      if (up.error) throw new Error(/bucket/i.test(up.error.message) ? "The ad media storage is not set up yet (run the SocialHub SQL)." : up.error.message);
      const r = await api.post<{ image_hash?: string; video_id?: string }>("/meta/media", { ad_account_id: d.ad_account_id, kind, storage_path: path });
      if (kind === "image") set("creative", { image_hash: r.image_hash ?? "", image_name: file.name });
      else set("creative", { video_id: r.video_id ?? "", video_name: file.name });
      toast.success(kind === "image" ? "Image uploaded to Meta" : "Video uploaded to Meta (Meta may still be processing it)");
    } catch (e) { toast.fromError(e, "Upload failed"); }
    finally { setBusy(""); }
  }

  async function saveDraft() {
    setBusy("save");
    try {
      const body = { provider: "facebook", name: d.campaign.name || "Untitled campaign", draft: d };
      if (draftId) await api.patch(`/campaigns/drafts/${draftId}`, body);
      else { const r = await api.post<{ id: string }>("/campaigns/drafts", body); setDraftId(r.id); }
      toast.success("Draft saved in the CRM (not on Meta)");
      setSaved(`Draft saved at ${new Date().toLocaleTimeString()}. It is listed in Campaign Manager as a draft; open it from there to continue.`);
      onDone();
    } catch (e) {
      setSaved(null);
      setResult({ ok: false, message: `The draft was not saved: ${e instanceof Error ? e.message : String(e)}` });
      toast.fromError(e, "Could not save the draft");
    }
    finally { setBusy(""); }
  }

  async function publish() {
    setBusy("publish"); setResult(null);
    try {
      const r = await api.post<{ campaign: { external_id: string; status: string; effective_status: string | null } }>("/meta/publish", publishBody(d, draftId));
      setResult({ ok: true, message: `Meta created campaign ${r.campaign.external_id}. Status on Meta: ${r.campaign.effective_status || r.campaign.status}.` });
      toast.success("Campaign created on Meta");
      onDone();
    } catch (e) {
      setResult({ ok: false, message: e instanceof Error ? e.message : String(e) });
    } finally { setBusy(""); }
  }

  const footer = result?.ok ? <Button variant="primary" onClick={onClose}>Close</Button> : (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <Button variant="ghost" icon={<Save className="size-4" />} onClick={() => void saveDraft()} loading={busy === "save"} disabled={!d.campaign.name.trim() || !!busy}>Save draft</Button>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0 || !!busy}>Back</Button>
        {step < 5 ? (
          <Button variant="primary" onClick={() => setStep((s) => (s === 3 && !isLeads ? 5 : s + 1))} disabled={issues.length > 0}>Next</Button>
        ) : (
          <Button variant="primary" icon={<Send className="size-4" />} onClick={() => void publish()} loading={busy === "publish"}
            disabled={!canPublish || allIssues.length > 0 || !understood}
            title={canPublish ? undefined : "Only owners and admins can publish. Save it as a draft for them."}>
            Publish to Meta
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <Modal open={open} onClose={busy ? () => undefined : onClose} title="New Meta campaign" description="Facebook & Instagram ads through the Meta Marketing API" size="xl" closeOnBackdrop={false} footer={footer}>
      <ol className="mb-5 flex flex-wrap gap-1.5">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button type="button" onClick={() => setStep(i)} disabled={i === 4 && !isLeads}
              className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${i === step ? "bg-ink text-white ring-ink" : problems(d, i).length ? "bg-surface text-ink-3 ring-line" : "bg-emerald-50 text-emerald-700 ring-emerald-200"} disabled:opacity-40`}>
              {i + 1}. {s}
            </button>
          </li>
        ))}
      </ol>

      {assets.error && !assets.data ? (
        <p className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{assets.errorMessage}</p>
      ) : null}

      {step === 0 ? (
        <div className="space-y-4">
          {assets.loading && !assets.data ? <p className="flex items-center gap-2 text-sm text-ink-3"><Loader2 className="size-4 animate-spin" /> Reading your ad accounts from Meta…</p> : null}
          {assets.data?.ad_accounts_error ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{assets.data.ad_accounts_error}</p> : null}
          <Field label="Ad account" htmlFor="w-acct" hint="Spend is charged to this account">
            <Select id="w-acct" value={d.ad_account_id} onChange={(e) => set("ad_account_id", e.target.value)}>
              <option value="">Choose…</option>
              {(assets.data?.ad_accounts ?? []).map((a) => <option key={a.id} value={a.id}>{a.name} · {a.currency} · {a.id}{String(a.status) !== "1" ? " (not active)" : ""}</option>)}
            </Select>
          </Field>
          {account && String(account.status) !== "1" ? <p className="text-xs text-amber-700">Meta reports this account as not active (status {account.status}); ads may not run until it is fixed in Meta Business settings.</p> : null}
          {d.ad_account_id ? <BillingPanel accountId={d.ad_account_id} /> : null}
        </div>
      ) : null}

      {step === 1 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Campaign name" htmlFor="w-cname"><Input id="w-cname" value={d.campaign.name} onChange={(e) => set("campaign", { name: e.target.value })} placeholder="e.g. CNC machines — Chennai leads — Dec" /></Field>
          <Field label="Objective" htmlFor="w-obj">
            <Select id="w-obj" value={d.campaign.objective} onChange={(e) => set("campaign", { objective: e.target.value })}>
              {OBJECTIVES.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
            </Select>
          </Field>
          {isWa ? (
            <p className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800 ring-1 ring-emerald-200 sm:col-span-2">
              No form needed: the ad has a <b>Send WhatsApp message</b> button and the chat opens in WhatsApp with your business number.
              The Facebook Page must have that WhatsApp Business number linked (Page settings, Linked accounts, WhatsApp).
              With WhatsApp connected under Integrations, Additional Channels, every new chat also becomes a lead here.
            </p>
          ) : null}
          <Field label="Budget is set on" htmlFor="w-blevel" hint="Campaign budget lets Meta share it across ad sets">
            <Select id="w-blevel" value={d.campaign.budget_level} onChange={(e) => set("campaign", { budget_level: e.target.value as "adset" | "campaign" })}>
              <option value="adset">The ad set</option><option value="campaign">The campaign (Advantage campaign budget)</option>
            </Select>
          </Field>
          {d.campaign.budget_level === "campaign" ? (
            <Field label={`Campaign ${d.adset.budget_type} budget (${account?.currency ?? ""})`} htmlFor="w-cbudget">
              <Input id="w-cbudget" inputMode="decimal" value={d.campaign.budget} onChange={(e) => set("campaign", { budget: e.target.value })} />
            </Field>
          ) : <div />}
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-sm font-semibold text-ink">Special ad category</legend>
            <p className="mb-2 text-xs text-ink-3">Required by Meta if the ads are about these. Leave all unticked otherwise.</p>
            <div className="flex flex-wrap gap-3">
              {SPECIAL.map((s) => (
                <label key={s.v} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={d.campaign.special_ad_categories.includes(s.v)}
                    onChange={(e) => set("campaign", { special_ad_categories: e.target.checked ? [...d.campaign.special_ad_categories, s.v] : d.campaign.special_ad_categories.filter((x) => x !== s.v) })} />
                  {s.l}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Ad set name" htmlFor="w-aname"><Input id="w-aname" value={d.adset.name} onChange={(e) => set("adset", { name: e.target.value })} placeholder="e.g. Tamil Nadu 25-55" /></Field>
          <Field label="Budget type" htmlFor="w-btype">
            <Select id="w-btype" value={d.adset.budget_type} onChange={(e) => set("adset", { budget_type: e.target.value as "daily" | "lifetime" })}>
              <option value="daily">Daily budget</option><option value="lifetime">Lifetime budget</option>
            </Select>
          </Field>
          {d.campaign.budget_level === "adset" ? (
            <Field label={`Budget (${account?.currency ?? ""})`} htmlFor="w-abudget"><Input id="w-abudget" inputMode="decimal" value={d.adset.budget} onChange={(e) => set("adset", { budget: e.target.value })} /></Field>
          ) : <p className="self-end text-xs text-ink-3">The budget is set on the campaign.</p>}
          <div />
          <Field label="Start" htmlFor="w-start" hint="Empty = as soon as it is switched on"><Input id="w-start" type="datetime-local" value={d.adset.start_time} onChange={(e) => set("adset", { start_time: e.target.value })} /></Field>
          <Field label="End" htmlFor="w-end" hint={d.adset.budget_type === "lifetime" ? "Required for a lifetime budget" : "Optional"}><Input id="w-end" type="datetime-local" value={d.adset.end_time} onChange={(e) => set("adset", { end_time: e.target.value })} /></Field>
          <div className="sm:col-span-2">
            <p className="mb-1.5 text-sm font-semibold text-ink">Locations</p>
            <LocationPicker countries={d.adset.countries} places={d.adset.locations ?? []} onChange={(countries, locations) => set("adset", { countries, locations })} />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Age from" htmlFor="w-amin"><Input id="w-amin" inputMode="numeric" value={d.adset.age_min} onChange={(e) => set("adset", { age_min: e.target.value })} /></Field>
            <Field label="to" htmlFor="w-amax"><Input id="w-amax" inputMode="numeric" value={d.adset.age_max} onChange={(e) => set("adset", { age_max: e.target.value })} /></Field>
            <Field label="Gender" htmlFor="w-gender">
              <Select id="w-gender" value={d.adset.genders} onChange={(e) => set("adset", { genders: e.target.value as "all" | "1" | "2" })}>
                <option value="all">All</option><option value="1">Men</option><option value="2">Women</option>
              </Select>
            </Field>
          </div>
          <Field label="Placements" htmlFor="w-place">
            <Select id="w-place" value={d.adset.placements} onChange={(e) => set("adset", { placements: e.target.value as "automatic" | "manual" })}>
              <option value="automatic">Automatic (recommended by Meta)</option><option value="manual">Choose platforms</option>
            </Select>
          </Field>
          {d.adset.placements === "manual" ? (
            <div className="flex items-end gap-4 pb-2">
              {["facebook", "instagram", "messenger", "audience_network"].map((p) => (
                <label key={p} className="flex items-center gap-1.5 text-sm capitalize">
                  <input type="checkbox" checked={d.adset.publisher_platforms.includes(p)}
                    onChange={(e) => set("adset", { publisher_platforms: e.target.checked ? [...d.adset.publisher_platforms, p] : d.adset.publisher_platforms.filter((x) => x !== p) })} />
                  {p.replace("_", " ")}
                </label>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {step === 3 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Facebook Page" htmlFor="w-page">
            <Select id="w-page" value={d.creative.page_id} onChange={(e) => set("creative", { page_id: e.target.value, instagram_actor_id: "" })}>
              <option value="">Choose…</option>
              {(assets.data?.pages ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
          <Field label="Instagram account" htmlFor="w-ig" hint={page && !page.instagram ? "No Instagram account is linked to this Page" : "Optional"}>
            <Select id="w-ig" value={d.creative.instagram_actor_id} disabled={!page?.instagram} onChange={(e) => set("creative", { instagram_actor_id: e.target.value })}>
              <option value="">Use the Page</option>
              {page?.instagram ? <option value={page.instagram.id}>@{page.instagram.username ?? page.instagram.id}</option> : null}
            </Select>
          </Field>
          <Field label="Media" htmlFor="w-kind">
            <Select id="w-kind" value={d.creative.media_kind} onChange={(e) => set("creative", { media_kind: e.target.value as "image" | "video" })}>
              <option value="image">Single image</option><option value="video">Video</option>
            </Select>
          </Field>
          <div className="flex flex-wrap items-end gap-2">
            <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold ring-1 ring-inset ring-line hover:bg-slate-50 ${busy ? "pointer-events-none opacity-60" : ""}`}>
              {busy === "image" ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
              {d.creative.media_kind === "video" ? "Thumbnail image" : "Image"}
              <input type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload("image", f); }} />
            </label>
            {d.creative.media_kind === "video" ? (
              <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold ring-1 ring-inset ring-line hover:bg-slate-50 ${busy ? "pointer-events-none opacity-60" : ""}`}>
                {busy === "video" ? <Loader2 className="size-4 animate-spin" /> : <Video className="size-4" />} Video
                <input type="file" accept="video/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload("video", f); }} />
              </label>
            ) : null}
            <div className="text-xs text-ink-3">
              {d.creative.image_hash ? <p className="text-emerald-700">✓ {d.creative.image_name || "Image"} on Meta</p> : null}
              {d.creative.media_kind === "video" && d.creative.video_id ? <p className="text-emerald-700">✓ {d.creative.video_name || "Video"} on Meta</p> : null}
            </div>
          </div>
          <Field label="Primary text" htmlFor="w-text" className="sm:col-span-2"><Textarea id="w-text" rows={3} value={d.creative.primary_text} onChange={(e) => set("creative", { primary_text: e.target.value })} /></Field>
          <Field label="Headline" htmlFor="w-head"><Input id="w-head" value={d.creative.headline} maxLength={255} onChange={(e) => set("creative", { headline: e.target.value })} /></Field>
          <Field label="Description" htmlFor="w-desc"><Input id="w-desc" value={d.creative.description} onChange={(e) => set("creative", { description: e.target.value })} /></Field>
          {isWa ? (
            <>
              <Field label="Button" htmlFor="w-cta-wa"><Input id="w-cta-wa" value="Send WhatsApp message" disabled /></Field>
              <Field label="WhatsApp number (optional)" htmlFor="w-wa" hint="Country code + number, e.g. 919876543210. Empty = the number linked to the Page.">
                <Input id="w-wa" inputMode="tel" value={d.creative.whatsapp_number ?? ""} onChange={(e) => set("creative", { whatsapp_number: e.target.value })} placeholder="91…" />
              </Field>
            </>
          ) : (
            <>
              <Field label="Call to action" htmlFor="w-cta">
                <Select id="w-cta" value={d.creative.call_to_action} onChange={(e) => set("creative", { call_to_action: e.target.value })}>
                  {CTAS.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ").toLowerCase()}</option>)}
                </Select>
              </Field>
              <Field label={isLeads ? "Website link (optional)" : "Website link"} htmlFor="w-link"><Input id="w-link" value={d.creative.link} onChange={(e) => set("creative", { link: e.target.value })} placeholder="https://" /></Field>
            </>
          )}
        </div>
      ) : null}

      {step === 4 ? (
        isLeads ? (
          <div className="space-y-4">
            <div className="flex gap-3 text-sm">
              <label className="flex items-center gap-1.5"><input type="radio" checked={d.lead_form.mode === "existing"} onChange={() => set("lead_form", { mode: "existing" })} /> Use an existing form</label>
              <label className="flex items-center gap-1.5"><input type="radio" checked={d.lead_form.mode === "new"} onChange={() => set("lead_form", { mode: "new" })} /> Create a new form</label>
            </div>
            {d.lead_form.mode === "existing" ? (
              <Field label="Lead form" htmlFor="w-form" hint={pageForms.length ? "Forms of the chosen Page, from the last sync" : "No synced forms for this Page. Sync the ad account, or create one."}>
                <Select id="w-form" value={d.lead_form.form_id} onChange={(e) => set("lead_form", { form_id: e.target.value })}>
                  <option value="">Choose…</option>
                  {pageForms.map((f) => <option key={f.id} value={f.external_id}>{f.name ?? f.external_id}{f.status ? ` (${f.status.toLowerCase()})` : ""}</option>)}
                </Select>
              </Field>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Form name" htmlFor="w-fname"><Input id="w-fname" value={d.lead_form.name} onChange={(e) => set("lead_form", { name: e.target.value })} /></Field>
                <Field label="Privacy policy link" htmlFor="w-priv" hint="Required by Meta"><Input id="w-priv" value={d.lead_form.privacy_policy_url} onChange={(e) => set("lead_form", { privacy_policy_url: e.target.value })} placeholder="https://" /></Field>
                <Field label="Thank-you page link" htmlFor="w-thanks" hint="Optional"><Input id="w-thanks" value={d.lead_form.thank_you_url} onChange={(e) => set("lead_form", { thank_you_url: e.target.value })} placeholder="https://" /></Field>
                <fieldset className="sm:col-span-2">
                  <legend className="mb-1.5 text-sm font-semibold text-ink">Questions</legend>
                  <div className="flex flex-wrap gap-3">
                    {QUESTIONS.map((q) => (
                      <label key={q.v} className="flex items-center gap-1.5 text-sm">
                        <input type="checkbox" checked={d.lead_form.questions.includes(q.v)}
                          onChange={(e) => set("lead_form", { questions: e.target.checked ? [...d.lead_form.questions, q.v] : d.lead_form.questions.filter((x) => x !== q.v) })} />
                        {q.l}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <p className="text-xs text-ink-3 sm:col-span-2">The form is created on the Page when you publish. Leads from it come into this CRM through the Meta webhook.</p>
              </div>
            )}
          </div>
        ) : <p className="text-sm text-ink-3">{isWa ? "WhatsApp campaigns need no form: people tap the ad and chat with you on WhatsApp." : "Only lead campaigns use an instant form. This campaign sends people to the website link."}</p>
      ) : null}

      {step === 5 ? (
        <div className="space-y-4 text-sm">
          <dl className="grid gap-x-6 gap-y-2 rounded-xl border border-line/80 bg-slate-50/70 p-4 sm:grid-cols-2">
            {([
              ["Ad account", account ? `${account.name} (${account.id})` : d.ad_account_id],
              ["Campaign", `${d.campaign.name} · ${OBJECTIVES.find((o) => o.v === d.campaign.objective)?.l}`],
              ["Special category", d.campaign.special_ad_categories.join(", ") || "None"],
              ["Budget", `${d.campaign.budget_level === "campaign" ? d.campaign.budget : d.adset.budget} ${account?.currency ?? ""} ${d.adset.budget_type} (on the ${d.campaign.budget_level === "campaign" ? "campaign" : "ad set"})`],
              ["Ad set", d.adset.name],
              ["Audience", `${placesSummary(d.adset.countries, d.adset.locations ?? [])} · age ${d.adset.age_min}-${d.adset.age_max} · ${d.adset.genders === "all" ? "all genders" : d.adset.genders === "1" ? "men" : "women"}`],
              ["Schedule", `${d.adset.start_time || "when switched on"} → ${d.adset.end_time || "no end"}`],
              ["Placements", d.adset.placements === "automatic" ? "Automatic" : d.adset.publisher_platforms.join(", ")],
              ["Page", page?.name ?? d.creative.page_id],
              ["Media", d.creative.media_kind === "video" ? `Video ${d.creative.video_name}` : `Image ${d.creative.image_name}`],
              ["Text", d.creative.primary_text],
              ["Call to action", isWa ? `Send WhatsApp message${d.creative.whatsapp_number ? ` (${d.creative.whatsapp_number})` : ""}` : d.creative.call_to_action.replace(/_/g, " ").toLowerCase()],
              ["Lead form", !isLeads ? "—" : d.lead_form.mode === "new" ? `New: ${d.lead_form.name}` : pageForms.find((f) => f.external_id === d.lead_form.form_id)?.name ?? d.lead_form.form_id],
            ] as [string, string][]).map(([k, v]) => (
              <div key={k} className="min-w-0"><dt className="text-xs text-ink-3">{k}</dt><dd className="truncate font-semibold text-ink" title={v}>{v}</dd></div>
            ))}
          </dl>
          {allIssues.length ? (
            <ul className="list-disc rounded-xl bg-amber-50 p-3 pl-8 text-amber-800">{allIssues.map((i) => <li key={i}>{i}</li>)}</ul>
          ) : null}
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={d.start_active} onChange={(e) => set("start_active", e.target.checked)} />
            <span><b>Start the ads right away.</b> Unticked, everything is created <b>paused</b> on Meta and nothing is spent until it is switched on.</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            <span>I understand this creates a real campaign in the Meta ad account{d.start_active ? " that starts spending the budget above" : ""}.</span>
          </label>
          {!canPublish ? <Badge tone="warning">Only owners and admins can publish. Save it as a draft and ask them.</Badge> : null}
          {result ? (
            <div className={`flex items-start gap-2 rounded-xl p-3 ${result.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>
              {result.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : null}<p>{result.message}</p>
            </div>
          ) : null}
        </div>
      ) : null}

      {issues.length && step < 5 ? <p className="mt-4 text-xs text-ink-3">{issues.join(" ")}</p> : null}
      {saved ? <p className="mt-4 flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 className="mt-0.5 size-4 shrink-0" />{saved}</p> : null}
      {result && !result.ok && step < 5 ? <p className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{result.message}</p> : null}
    </Modal>
  );
}
