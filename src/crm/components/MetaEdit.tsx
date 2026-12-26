// Edit a campaign, ad set or ad that is already on Meta. The form is filled from Meta itself, only the fields that were
// changed are sent, and the CRM shows them after Meta confirms.
import { useEffect, useState } from "react";
import { FolderOpen, Loader2, Upload } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { supabase } from "../lib/supabase";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { geoLocations, LocationPicker, MediaLibraryPicker, placesFromGeo, type GeoPlace, type PickedCreativeMedia } from "./MetaWizardParts";
import { Modal } from "./ui/Modal";
import { Button, Field, Input, Select, Textarea } from "./ui/primitives";

interface Live {
  level: "campaign" | "adset" | "ad";
  name: string;
  currency: string | null;
  budget_type?: "daily_budget" | "lifetime_budget" | null;
  budget?: number | null;
  end_time?: string | null;
  targeting?: { geo_locations?: Record<string, unknown>; age_min?: number; age_max?: number; genders?: number[] };
  ad_account_id?: string;
  creative?: {
    editable: boolean; reason: string | null; picture: string | null; media_kind?: "image" | "video";
    primary_text?: string; headline?: string; description?: string; call_to_action?: string; cta_editable?: boolean;
    link?: string; link_editable?: boolean; page_id?: string; instagram_id?: string;
  };
}
interface Form {
  name: string; budget: string; end: string; countries: string; places: GeoPlace[]; ageMin: string; ageMax: string; gender: string;
  text: string; headline: string; description: string; cta: string; link: string;
}

const CTAS = ["SIGN_UP", "LEARN_MORE", "APPLY_NOW", "GET_QUOTE", "SUBSCRIBE", "CONTACT_US", "DOWNLOAD", "GET_OFFER", "SHOP_NOW", "ORDER_NOW", "BOOK_TRAVEL", "SEE_MORE"];
const ctaLabel = (v: string) => (v ? v.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()) : "No button");
const AGES = Array.from({ length: 53 }, (_, i) => 13 + i);

function localTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function formOf(l: Live): Form {
  const t = l.targeting ?? {};
  const c = l.creative;
  return {
    name: l.name, budget: l.budget ? String(l.budget) : "", end: localTime(l.end_time), ...placesFromGeo(t.geo_locations),
    ageMin: String(t.age_min ?? 18), ageMax: String(t.age_max ?? 65), gender: t.genders?.length === 1 ? String(t.genders[0]) : "all",
    text: c?.primary_text ?? "", headline: c?.headline ?? "", description: c?.description ?? "", cta: c?.call_to_action ?? "", link: c?.link ?? "",
  };
}

/** Only what differs from what Meta has. */
function changesOf(l: Live, was: Form, f: Form, media: PickedCreativeMedia | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (f.name.trim() !== was.name) out.name = f.name.trim();
  if (l.budget_type && f.budget !== was.budget) out.budget = Number(f.budget);
  if (l.level === "adset") {
    if (f.end !== was.end) out.end_time = f.end ? new Date(f.end).toISOString() : "";
    const t: Record<string, unknown> = {};
    const geo = geoLocations(f.countries, f.places);
    if (JSON.stringify(geo) !== JSON.stringify(geoLocations(was.countries, was.places))) t.geo_locations = geo;
    if (f.ageMin !== was.ageMin || f.ageMax !== was.ageMax) { t.age_min = Number(f.ageMin); t.age_max = Number(f.ageMax); }
    if (f.gender !== was.gender) t.genders = f.gender === "all" ? [] : [Number(f.gender)];
    if (Object.keys(t).length) out.targeting = t;
  }
  if (l.level === "ad" && l.creative?.editable) {
    const c: Record<string, unknown> = {};
    if (f.text !== was.text) c.primary_text = f.text;
    if (f.headline !== was.headline) c.headline = f.headline;
    if (f.description !== was.description) c.description = f.description;
    if (f.cta !== was.cta) c.call_to_action = f.cta;
    if (f.link !== was.link) c.link = f.link.trim();
    if (media) c.media = { kind: media.media_kind, image_hash: media.image_hash, video_id: media.video_id, thumbnail_url: media.thumbnail_url };
    if (Object.keys(c).length) out.creative = c;
  }
  return out;
}

export function MetaEdit({ target, onClose, onSaved }: { target: { id: string; level: string } | null; onClose: () => void; onSaved: () => void }) {
  const { currentCompany } = useAuth();
  const toast = useToast();
  const q = useAsync<Live>((signal) => api.get(`/meta/objects/${target?.id}/edit`, undefined, { signal }), [target?.id], { enabled: !!target });
  const [was, setWas] = useState<Form | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [media, setMedia] = useState<PickedCreativeMedia | null>(null);
  const [library, setLibrary] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "upload">("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setWas(null); setF(null); setMedia(null); setLibrary(false); setError(null); }, [target?.id]);
  useEffect(() => {
    if (!target || !q.data) return;
    const start = formOf(q.data);
    setWas(start); setF(start);
  }, [target, q.data]);

  const l = q.data;
  const c = l?.creative;
  const set = (patch: Partial<Form>) => setF((x) => (x ? { ...x, ...patch } : x));
  const changes = l && was && f ? changesOf(l, was, f, media) : {};
  const content = "creative" in changes;

  const problem = !l || !f ? null
    : !f.name.trim() ? "Give it a name."
    : l.budget_type && !(Number(f.budget) > 0) ? "The budget must be more than 0."
    : l.level === "adset" && !f.countries.trim() && !f.places.length ? "Choose where the ads show."
    : l.level === "adset" && Number(f.ageMin) > Number(f.ageMax) ? "The minimum age is above the maximum."
    : l.level === "adset" && l.budget_type === "lifetime_budget" && !f.end ? "A lifetime budget needs an end date."
    : content && !f.text.trim() ? "Write the primary text."
    : content && c?.link_editable && f.link !== was?.link && !/^https?:\/\//i.test(f.link.trim()) ? "Give the website link (https://...)."
    : null;

  async function uploadPhoto(file: File | undefined) {
    if (!file || !currentCompany || !l?.ad_account_id) return;
    if (!/^image\/(jpeg|png)$/.test(file.type)) { toast.error("Use a JPG or PNG image."); return; }
    if (file.size > 30 * 1024 * 1024) { toast.error("Images can be up to 30 MB."); return; }
    setBusy("upload");
    try {
      const path = `${currentCompany.id}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, "_").slice(-80)}`;
      const up = await supabase.storage.from("crm-ad-media").upload(path, file, { contentType: file.type, upsert: false });
      if (up.error) throw new Error(up.error.message);
      const r = await api.post<{ image_hash?: string; url?: string | null; preview_url?: string | null }>("/meta/media", { ad_account_id: l.ad_account_id, kind: "image", storage_path: path });
      const url = r.url || r.preview_url || undefined;
      setMedia({ media_kind: "image", image_hash: r.image_hash, image_name: file.name, preview_url: url, thumbnail_url: url });
    } catch (e) { toast.fromError(e, "Upload failed"); }
    finally { setBusy(""); }
  }

  async function save() {
    if (!target) return;
    setBusy("save"); setError(null);
    try {
      const r = await api.post<{ status: string | null }>(`/meta/objects/${target.id}/edit`, { ...changes, confirm: true });
      toast.success(`Meta confirmed the change${r.status ? ` (${r.status})` : ""}`);
      onSaved();
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : "Meta did not accept the change."); }
    finally { setBusy(""); }
  }

  const picture = media ? media.thumbnail_url || media.preview_url : c?.picture;

  return (
    <Modal open={!!target} onClose={() => { if (!busy) onClose(); }} title={`Edit ${target?.level ?? ""}`} size="lg" closeOnBackdrop={false}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={!!busy}>Cancel</Button>
        <Button variant="primary" loading={busy === "save"} disabled={!!busy || !!problem || !Object.keys(changes).length} onClick={() => void save()}>Save on Meta</Button>
      </>}>
      {q.error && !q.loading ? <p className="text-sm text-rose-600">{q.errorMessage}</p> : !l || !f || q.loading ? (
        <p className="flex items-center gap-2 text-sm text-ink-3"><Loader2 className="size-4 animate-spin" /> Reading it from Meta…</p>
      ) : (
        <div className="space-y-4 text-sm">
          <Field label="Name" htmlFor="me-name"><Input id="me-name" value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>

          {l.level !== "ad" ? (l.budget_type ? (
            <Field label={`${l.budget_type === "daily_budget" ? "Daily" : "Lifetime"} budget (${l.currency ?? ""})`} htmlFor="me-budget">
              <Input id="me-budget" inputMode="decimal" value={f.budget} onChange={(e) => set({ budget: e.target.value })} />
            </Field>
          ) : (
            <p className="text-xs text-ink-3">{l.level === "campaign" ? "The budget is on the ad sets: edit it there." : "The budget is on the campaign: edit it there."}</p>
          )) : null}

          {l.level === "campaign" ? <p className="text-xs text-ink-3">Places, age and dates are in the ad set. The text and picture are in the ad.</p> : null}

          {l.level === "adset" ? (
            <>
              <Field label="End date and time (empty = no end)" htmlFor="me-end">
                <Input id="me-end" type="datetime-local" className="max-w-xs" value={f.end} onChange={(e) => set({ end: e.target.value })} />
              </Field>
              <div>
                <p className="mb-1.5 text-xs font-semibold text-ink-2">Places</p>
                <LocationPicker countries={f.countries} places={f.places} onChange={(countries, places) => set({ countries, places })} />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Age from" htmlFor="me-a1"><Select id="me-a1" value={f.ageMin} onChange={(e) => set({ ageMin: e.target.value })}>{AGES.map((a) => <option key={a} value={a}>{a}</option>)}</Select></Field>
                <Field label="Age to" htmlFor="me-a2"><Select id="me-a2" value={f.ageMax} onChange={(e) => set({ ageMax: e.target.value })}>{AGES.map((a) => <option key={a} value={a}>{a === 65 ? "65+" : a}</option>)}</Select></Field>
                <Field label="Gender" htmlFor="me-g"><Select id="me-g" value={f.gender} onChange={(e) => set({ gender: e.target.value })}><option value="all">All</option><option value="1">Men</option><option value="2">Women</option></Select></Field>
              </div>
              <p className="text-xs text-ink-3">Interests, audiences and placements stay as they are on Meta.</p>
            </>
          ) : null}

          {l.level === "ad" && c && !c.editable ? (
            <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
              {c.reason} Only the name can be changed here.{" "}
              <a className="font-semibold underline" target="_blank" rel="noreferrer" href={`https://adsmanager.facebook.com/adsmanager/manage/ads?act=${(l.ad_account_id ?? "").replace("act_", "")}`}>Open Meta Ads Manager</a>
            </p>
          ) : null}

          {l.level === "ad" && c?.editable ? (
            <>
              <Field label="Primary text" htmlFor="me-text"><Textarea id="me-text" rows={5} value={f.text} onChange={(e) => set({ text: e.target.value })} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Headline" htmlFor="me-head"><Input id="me-head" maxLength={255} value={f.headline} onChange={(e) => set({ headline: e.target.value })} /></Field>
                <Field label="Description" htmlFor="me-desc"><Input id="me-desc" value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
                <Field label="Button" htmlFor="me-cta">
                  <Select id="me-cta" value={f.cta} disabled={!c.cta_editable} onChange={(e) => set({ cta: e.target.value })}>
                    {[...new Set([was?.cta ?? "", ...CTAS])].map((v) => <option key={v} value={v}>{ctaLabel(v)}</option>)}
                  </Select>
                </Field>
                {c.link_editable ? <Field label="Website link" htmlFor="me-link"><Input id="me-link" type="url" value={f.link} onChange={(e) => set({ link: e.target.value })} /></Field> : null}
              </div>
              <div className="space-y-3 rounded-xl border border-line/80 bg-slate-50/70 p-3">
                <div className="flex flex-wrap items-center gap-3">
                  {picture ? <img src={picture} alt="Ad" className="h-20 w-28 rounded-lg bg-slate-200 object-cover" /> : null}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-ink">{media ? `New ${media.media_kind === "video" ? "video" : "photo"}: ${media.video_name || media.image_name || ""}` : `Current ${c.media_kind === "video" ? "video" : "photo"}`}</p>
                    {media ? <button type="button" className="text-xs font-semibold text-brand-700 hover:underline" onClick={() => setMedia(null)}>Keep the current one</button> : null}
                  </div>
                  <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-semibold ring-1 ring-inset ring-line hover:bg-slate-50 ${busy ? "pointer-events-none opacity-60" : ""}`}>
                    {busy === "upload" ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />} Upload photo
                    <input type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; void uploadPhoto(file); }} />
                  </label>
                  <Button size="sm" variant="secondary" icon={<FolderOpen className="size-3.5" />} onClick={() => setLibrary((v) => !v)}>{library ? "Hide library" : "Photo / video library"}</Button>
                </div>
                {library ? (
                  <MediaLibraryPicker companyId={currentCompany?.id} adAccountId={l.ad_account_id ?? ""} pageId={c.page_id ?? ""} igId={c.instagram_id ?? ""}
                    selectedImageHash={media?.image_hash ?? ""} selectedVideoId={media?.video_id ?? ""}
                    onSelect={(m) => { setMedia(m); setLibrary(false); }} onError={(m) => toast.error(m)} />
                ) : null}
              </div>
              {content ? <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">Meta reviews the ad again after its content changes, and likes and comments on the old version do not carry over.</p> : null}
            </>
          ) : null}

          {problem ? <p className="text-xs text-amber-700">{problem}</p> : null}
          {error ? <p className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</p> : null}
        </div>
      )}
    </Modal>
  );
}
