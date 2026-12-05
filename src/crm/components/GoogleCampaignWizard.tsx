// Google Ads (Search) campaign wizard: campaign & budget -> where -> keywords -> the ad -> review & publish.
// Everything is created in one atomic request through the BI server (server/crm/googleAds.cjs): Google either makes
// all of it or nothing. It is made paused unless "Start right away" is ticked. The CRM shows what Google read back.
// Marketing Managers can save drafts; owners / admins publish.
import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, MapPin, Plus, Save, Search, Send, X } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { Button, Field, Input, Textarea } from "./ui/primitives";
import { Modal } from "./ui/Modal";

export interface GoogleDraft {
  name: string; daily_budget: string; bidding: "MAXIMIZE_CONVERSIONS" | "MAXIMIZE_CLICKS" | "MANUAL_CPC"; max_cpc: string;
  countries: string[]; places: { id: string; name: string }[]; languages: string[]; search_partners: boolean;
  match_type: "BROAD" | "PHRASE" | "EXACT"; keywords: string;
  final_url: string; path1: string; path2: string; headlines: string[]; descriptions: string[];
  ad_group_name: string; start_active: boolean;
}

const COUNTRIES = [["IN", "India"], ["AE", "United Arab Emirates"], ["SA", "Saudi Arabia"], ["QA", "Qatar"], ["OM", "Oman"], ["KW", "Kuwait"], ["BH", "Bahrain"], ["SG", "Singapore"], ["MY", "Malaysia"], ["LK", "Sri Lanka"], ["BD", "Bangladesh"], ["NP", "Nepal"], ["US", "United States"], ["GB", "United Kingdom"], ["CA", "Canada"], ["AU", "Australia"], ["DE", "Germany"]] as const;
const LANGUAGES = [["en", "English"], ["hi", "Hindi"], ["ta", "Tamil"], ["te", "Telugu"], ["kn", "Kannada"], ["ml", "Malayalam"], ["mr", "Marathi"], ["bn", "Bengali"], ["gu", "Gujarati"], ["ar", "Arabic"]] as const;
const BIDDING = [
  { v: "MAXIMIZE_CONVERSIONS", l: "Maximise conversions", hint: "Google bids for the most enquiries / sign-ups. Needs conversion tracking for best results." },
  { v: "MAXIMIZE_CLICKS", l: "Maximise clicks", hint: "Google bids for the most visits within the budget. Good for a new account." },
  { v: "MANUAL_CPC", l: "Manual cost per click", hint: "You set the most you pay for one click." },
] as const;
const MATCH = [
  { v: "BROAD", l: "Broad", hint: "Related searches too (widest reach)" },
  { v: "PHRASE", l: "Phrase", hint: "Searches that include the meaning of the keyword" },
  { v: "EXACT", l: "Exact", hint: "Only searches with the same meaning" },
] as const;
const STEPS = ["Campaign", "Where", "Keywords", "The ad", "Review & publish"];

export function emptyGoogleDraft(): GoogleDraft {
  return {
    name: "", daily_budget: "500", bidding: "MAXIMIZE_CLICKS", max_cpc: "",
    countries: ["IN"], places: [], languages: ["en"], search_partners: false,
    match_type: "PHRASE", keywords: "",
    final_url: "", path1: "", path2: "", headlines: ["", "", ""], descriptions: ["", ""],
    ad_group_name: "", start_active: false,
  };
}

const keywordList = (s: string) => [...new Set(s.split(/[\n,]/).map((k) => k.trim().replace(/^["[]+|["\]]+$/g, "").trim().toLowerCase()).filter(Boolean))];
const filled = (l: string[]) => [...new Set(l.map((x) => x.trim()).filter(Boolean))];

function problems(d: GoogleDraft, step: number): string[] {
  const p: string[] = [];
  if (step === 0) {
    if (!d.name.trim()) p.push("Give the campaign a name.");
    if (!(Number(d.daily_budget) > 0)) p.push("Give a daily budget.");
    if (d.bidding === "MANUAL_CPC" && !(Number(d.max_cpc) > 0)) p.push("Give the maximum cost per click.");
  }
  if (step === 1) {
    if (!d.countries.length && !d.places.length) p.push("Choose at least one country or city.");
    if (!d.languages.length) p.push("Choose at least one language.");
  }
  if (step === 2) {
    const k = keywordList(d.keywords);
    if (!k.length) p.push("Add at least one keyword.");
    if (k.length > 200) p.push("Up to 200 keywords per campaign here.");
    if (k.some((x) => x.length > 80 || x.split(/\s+/).length > 10)) p.push("A keyword can have up to 80 characters and 10 words.");
  }
  if (step === 3) {
    if (!/^https?:\/\/[^\s]+\.[^\s]+/i.test(d.final_url.trim())) p.push("Give the landing page link (https://...).");
    const h = filled(d.headlines); const ds = filled(d.descriptions);
    if (h.length < 3) p.push("Write at least 3 different headlines.");
    if (d.headlines.some((x) => x.trim().length > 30)) p.push("Headlines can have up to 30 characters.");
    if (ds.length < 2) p.push("Write at least 2 different descriptions.");
    if (d.descriptions.some((x) => x.trim().length > 90)) p.push("Descriptions can have up to 90 characters.");
    if (d.path2.trim() && !d.path1.trim()) p.push("Fill path 1 before path 2.");
  }
  return p;
}

function publishBody(d: GoogleDraft, draftId: string | null) {
  return {
    confirm: true, draft_id: draftId, name: d.name.trim(), daily_budget: Number(d.daily_budget),
    bidding: d.bidding, max_cpc: d.bidding === "MANUAL_CPC" ? Number(d.max_cpc) : undefined,
    countries: d.countries, locations: d.places.map((p) => p.id), languages: d.languages, search_partners: d.search_partners,
    match_type: d.match_type, keywords: keywordList(d.keywords),
    final_url: d.final_url.trim(), path1: d.path1.trim() || undefined, path2: d.path2.trim() || undefined,
    headlines: filled(d.headlines), descriptions: filled(d.descriptions),
    ad_group_name: d.ad_group_name.trim() || undefined, start_active: d.start_active,
  };
}

/** Text box with a live character counter (red once over the limit). */
function Counted({ id, value, max, onChange, placeholder, onRemove }: { id: string; value: string; max: number; onChange: (v: string) => void; placeholder?: string; onRemove?: () => void }) {
  const over = value.trim().length > max;
  return (
    <div className="flex items-center gap-2">
      <div className="relative flex-1">
        <Input id={id} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} invalid={over} className="pr-14" />
        <span className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] tabular-nums ${over ? "font-semibold text-rose-600" : "text-ink-3"}`}>{value.trim().length}/{max}</span>
      </div>
      {onRemove ? (
        <button type="button" onClick={onRemove} className="rounded-lg p-1.5 text-ink-3 hover:bg-slate-100 hover:text-ink" aria-label="Remove"><X className="size-4" /></button>
      ) : <span className="w-7" />}
    </div>
  );
}

function Chip({ children, onRemove }: { children: React.ReactNode; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 py-1 pl-3 pr-1.5 text-xs font-medium text-sky-800 ring-1 ring-inset ring-sky-200">
      {children}
      <button type="button" onClick={onRemove} className="rounded-full p-0.5 hover:bg-sky-100" aria-label="Remove"><X className="size-3" /></button>
    </span>
  );
}

export function GoogleCampaignWizard({ open, onClose, onDone, initial, account }: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  initial?: { id: string; draft: Partial<GoogleDraft> | null } | null;
  account?: { name: string | null; external_id: string; currency: string | null } | null;
}) {
  const { role } = useAuth();
  const toast = useToast();
  const canPublish = can(role, PERMISSIONS.CAMPAIGN_PUBLISH);
  const [step, setStep] = useState(0);
  const [d, setD] = useState<GoogleDraft>(emptyGoogleDraft());
  const [draftId, setDraftId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "publish" | "geo">("");
  const [understood, setUnderstood] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [geoQ, setGeoQ] = useState("");
  const [geo, setGeo] = useState<{ id: string; name: string; type?: string }[]>([]);

  useEffect(() => {
    if (!open) return;
    setStep(0); setResult(null); setUnderstood(false); setGeoQ(""); setGeo([]);
    setD(initial?.draft ? { ...emptyGoogleDraft(), ...initial.draft } : emptyGoogleDraft());
    setDraftId(initial?.id ?? null);
  }, [open, initial]);

  const set = (v: Partial<GoogleDraft>) => setD((x) => ({ ...x, ...v }));
  const cur = account?.currency ?? "";
  const issues = problems(d, step);
  const allIssues = [0, 1, 2, 3].flatMap((s) => problems(d, s));
  const kws = keywordList(d.keywords);

  async function findPlaces() {
    if (geoQ.trim().length < 2) return;
    setBusy("geo");
    try {
      const r = await api.post<{ places: { id: string; name: string; type?: string }[] }>("/google-ads/geo-suggest", { query: geoQ.trim(), country_code: d.countries.length === 1 ? d.countries[0] : undefined });
      setGeo(r.places);
      if (!r.places.length) toast.info("Google found no place with that name.");
    } catch (e) { toast.fromError(e, "Could not search places"); }
    finally { setBusy(""); }
  }

  async function saveDraft() {
    setBusy("save");
    try {
      const body = { provider: "google_ads", name: d.name || "Untitled campaign", draft: d };
      if (draftId) await api.patch(`/campaigns/drafts/${draftId}`, body);
      else { const r = await api.post<{ id: string }>("/campaigns/drafts", body); setDraftId(r.id); }
      toast.success("Draft saved in the CRM (not in Google Ads)");
      onDone();
    } catch (e) { toast.fromError(e, "Could not save the draft"); }
    finally { setBusy(""); }
  }

  async function publish() {
    setBusy("publish"); setResult(null);
    try {
      const r = await api.post<{ campaign: { external_id: string; status: string; effective_status: string | null } }>("/google-ads/publish", publishBody(d, draftId));
      setResult({ ok: true, message: `Google Ads created campaign ${r.campaign.external_id}. Status in Google Ads: ${(r.campaign.status || "").toLowerCase()}${r.campaign.effective_status ? ` (${r.campaign.effective_status.toLowerCase()})` : ""}.` });
      toast.success("Campaign created in Google Ads");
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
        {step < 4 ? (
          <Button variant="primary" onClick={() => setStep((s) => s + 1)} disabled={issues.length > 0}>Next</Button>
        ) : (
          <Button variant="primary" icon={<Send className="size-4" />} onClick={() => void publish()} loading={busy === "publish"}
            disabled={!canPublish || allIssues.length > 0 || !understood}
            title={canPublish ? undefined : "Only owners and admins can publish. Save it as a draft for them."}>
            Publish to Google Ads
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <Modal open={open} onClose={busy ? () => undefined : onClose} title="New Google Ads campaign"
      description={account ? `Search campaign in ${account.name || account.external_id} · ${cur}` : "Search campaign through the Google Ads API"}
      size="xl" closeOnBackdrop={false} footer={footer}>
      <ol className="mb-5 flex flex-wrap gap-1.5">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button type="button" onClick={() => setStep(i)}
              className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset transition ${i === step ? "bg-ink text-white ring-ink" : i < 4 && problems(d, i).length ? "bg-white text-ink-2 ring-line hover:bg-slate-50" : "bg-emerald-50 text-emerald-700 ring-emerald-200"}`}>
              {i + 1}. {s}
            </button>
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Campaign name" htmlFor="g-name" className="sm:col-span-2"><Input id="g-name" value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. CNC machines — Search — Tamil Nadu" /></Field>
          <Field label={`Average daily budget (${cur})`} htmlFor="g-budget" hint="Google may spend up to twice this on a busy day, but not more than 30.4× in a month">
            <Input id="g-budget" inputMode="decimal" value={d.daily_budget} onChange={(e) => set({ daily_budget: e.target.value })} />
          </Field>
          <Field label="Ad group name" htmlFor="g-agname" hint="Optional — defaults to the campaign name"><Input id="g-agname" value={d.ad_group_name} onChange={(e) => set({ ad_group_name: e.target.value })} /></Field>
          <fieldset className="sm:col-span-2">
            <legend className="mb-2 text-sm font-semibold text-ink">Bidding</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {BIDDING.map((b) => (
                <label key={b.v} className={`cursor-pointer rounded-xl p-3 ring-1 ring-inset transition ${d.bidding === b.v ? "bg-sky-50 ring-sky-300" : "bg-white ring-line hover:bg-slate-50"}`}>
                  <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                    <input type="radio" name="g-bid" checked={d.bidding === b.v} onChange={() => set({ bidding: b.v })} /> {b.l}
                  </span>
                  <span className="mt-1 block text-xs text-ink-3">{b.hint}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {d.bidding === "MANUAL_CPC" ? (
            <Field label={`Maximum cost per click (${cur})`} htmlFor="g-cpc"><Input id="g-cpc" inputMode="decimal" value={d.max_cpc} onChange={(e) => set({ max_cpc: e.target.value })} /></Field>
          ) : null}
        </div>
      ) : null}

      {step === 1 ? (
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-sm font-semibold text-ink">Countries</p>
            <div className="flex flex-wrap gap-1.5">
              {COUNTRIES.map(([code, label]) => {
                const on = d.countries.includes(code);
                return (
                  <button key={code} type="button" onClick={() => set({ countries: on ? d.countries.filter((c) => c !== code) : [...d.countries, code] })}
                    className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition ${on ? "bg-sky-600 text-white ring-sky-600" : "bg-white text-ink-2 ring-line hover:bg-slate-50"}`}>
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <p className="mb-1 text-sm font-semibold text-ink">Cities, states or regions <span className="font-normal text-ink-3">(optional)</span></p>
            <p className="mb-2 text-xs text-ink-3">To show ads only in certain places, untick the country above and add the places here.</p>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <MapPin className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
                <Input value={geoQ} onChange={(e) => setGeoQ(e.target.value)} placeholder="e.g. Chennai, Coimbatore, Tamil Nadu" className="pl-9"
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void findPlaces(); } }} />
              </div>
              <Button variant="secondary" icon={<Search className="size-4" />} onClick={() => void findPlaces()} loading={busy === "geo"} disabled={geoQ.trim().length < 2}>Find</Button>
            </div>
            {geo.length ? (
              <ul className="mt-2 max-h-44 divide-y divide-line overflow-y-auto rounded-xl bg-white ring-1 ring-line">
                {geo.map((g) => {
                  const added = d.places.some((p) => p.id === g.id);
                  return (
                    <li key={g.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                      <span className="min-w-0 truncate">{g.name} {g.type ? <span className="text-xs text-ink-3">· {g.type.toLowerCase()}</span> : null}</span>
                      <Button size="sm" variant={added ? "ghost" : "secondary"} icon={added ? <CheckCircle2 className="size-4" /> : <Plus className="size-4" />} disabled={added}
                        onClick={() => set({ places: [...d.places, { id: g.id, name: g.name }] })}>{added ? "Added" : "Add"}</Button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {d.places.length ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {d.places.map((p) => <Chip key={p.id} onRemove={() => set({ places: d.places.filter((x) => x.id !== p.id) })}>{p.name}</Chip>)}
              </div>
            ) : null}
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold text-ink">Languages people use</p>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {LANGUAGES.map(([code, label]) => (
                <label key={code} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={d.languages.includes(code)} onChange={(e) => set({ languages: e.target.checked ? [...d.languages, code] : d.languages.filter((x) => x !== code) })} /> {label}
                </label>
              ))}
            </div>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={d.search_partners} onChange={(e) => set({ search_partners: e.target.checked })} />
            <span>Also show on Google search partner sites <span className="block text-xs text-ink-3">More reach, usually lower quality traffic</span></span>
          </label>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="space-y-4">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-ink">Match type</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {MATCH.map((m) => (
                <label key={m.v} className={`cursor-pointer rounded-xl p-3 ring-1 ring-inset transition ${d.match_type === m.v ? "bg-sky-50 ring-sky-300" : "bg-white ring-line hover:bg-slate-50"}`}>
                  <span className="flex items-center gap-2 text-sm font-semibold text-ink"><input type="radio" name="g-match" checked={d.match_type === m.v} onChange={() => set({ match_type: m.v })} /> {m.l}</span>
                  <span className="mt-1 block text-xs text-ink-3">{m.hint}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="Keywords" htmlFor="g-kw" hint="One per line (or comma separated): what customers type into Google">
            <Textarea id="g-kw" rows={7} value={d.keywords} onChange={(e) => set({ keywords: e.target.value })}
              placeholder={"cnc machine price\nvmc machine manufacturer\ncnc lathe chennai"} />
          </Field>
          {kws.length ? (
            <div className="flex flex-wrap gap-1.5">
              {kws.slice(0, 40).map((k) => <span key={k} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-ink-2">{d.match_type === "EXACT" ? `[${k}]` : d.match_type === "PHRASE" ? `"${k}"` : k}</span>)}
              {kws.length > 40 ? <span className="text-xs text-ink-3">+{kws.length - 40} more</span> : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {step === 3 ? (
        <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
          <div className="space-y-4">
            <Field label="Landing page" htmlFor="g-url"><Input id="g-url" value={d.final_url} onChange={(e) => set({ final_url: e.target.value })} placeholder="https://www.example.com/cnc-machines" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Display path 1" htmlFor="g-p1" hint="Optional, up to 15"><Input id="g-p1" maxLength={15} value={d.path1} onChange={(e) => set({ path1: e.target.value })} placeholder="cnc" /></Field>
              <Field label="Display path 2" htmlFor="g-p2" hint="Optional, up to 15"><Input id="g-p2" maxLength={15} value={d.path2} onChange={(e) => set({ path2: e.target.value })} placeholder="price" /></Field>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-ink">Headlines <span className="font-normal text-ink-3">({filled(d.headlines).length} of 3–15)</span></p>
                <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} disabled={d.headlines.length >= 15} onClick={() => set({ headlines: [...d.headlines, ""] })}>Add headline</Button>
              </div>
              <div className="space-y-2">
                {d.headlines.map((h, i) => (
                  <Counted key={i} id={`g-h${i}`} value={h} max={30} placeholder={`Headline ${i + 1}`}
                    onChange={(v) => set({ headlines: d.headlines.map((x, j) => (j === i ? v : x)) })}
                    onRemove={d.headlines.length > 3 ? () => set({ headlines: d.headlines.filter((_, j) => j !== i) }) : undefined} />
                ))}
              </div>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-ink">Descriptions <span className="font-normal text-ink-3">({filled(d.descriptions).length} of 2–4)</span></p>
                <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} disabled={d.descriptions.length >= 4} onClick={() => set({ descriptions: [...d.descriptions, ""] })}>Add description</Button>
              </div>
              <div className="space-y-2">
                {d.descriptions.map((h, i) => (
                  <Counted key={i} id={`g-d${i}`} value={h} max={90} placeholder={`Description ${i + 1}`}
                    onChange={(v) => set({ descriptions: d.descriptions.map((x, j) => (j === i ? v : x)) })}
                    onRemove={d.descriptions.length > 2 ? () => set({ descriptions: d.descriptions.filter((_, j) => j !== i) }) : undefined} />
                ))}
              </div>
            </div>
          </div>
          <AdPreview d={d} />
        </div>
      ) : null}

      {step === 4 ? (
        <div className="space-y-4">
          <dl className="grid gap-x-6 gap-y-3 rounded-2xl bg-slate-50 p-4 text-sm ring-1 ring-line sm:grid-cols-2">
            <Row k="Campaign" v={d.name} />
            <Row k="Daily budget" v={`${cur} ${d.daily_budget}`} />
            <Row k="Bidding" v={`${BIDDING.find((b) => b.v === d.bidding)?.l}${d.bidding === "MANUAL_CPC" ? ` · max ${cur} ${d.max_cpc}` : ""}`} />
            <Row k="Where" v={[...d.countries.map((c) => COUNTRIES.find((x) => x[0] === c)?.[1] ?? c), ...d.places.map((p) => p.name)].join(", ") || "—"} />
            <Row k="Languages" v={d.languages.map((c) => LANGUAGES.find((x) => x[0] === c)?.[1] ?? c).join(", ")} />
            <Row k="Keywords" v={`${kws.length} · ${MATCH.find((m) => m.v === d.match_type)?.l.toLowerCase()} match`} />
            <Row k="Landing page" v={d.final_url} />
            <Row k="Ad text" v={`${filled(d.headlines).length} headlines, ${filled(d.descriptions).length} descriptions`} />
          </dl>
          {allIssues.length ? (
            <ul className="space-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-800 ring-1 ring-amber-200">{allIssues.map((x) => <li key={x}>• {x}</li>)}</ul>
          ) : null}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={d.start_active} onChange={(e) => set({ start_active: e.target.checked })} />
            <span>Start the campaign right away <span className="block text-xs text-ink-3">Unticked, it is created paused and you switch it on from the campaign later.</span></span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            <span>I understand this creates a real campaign in Google Ads{d.start_active ? " that starts spending the budget" : ""}, charged to the chosen account.</span>
          </label>
          {!canPublish ? <p className="text-xs text-ink-3">Only owners and admins can publish. Save it as a draft and they can publish it.</p> : null}
          {result ? (
            <p className={`rounded-xl p-3 text-sm ring-1 ${result.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-rose-50 text-rose-700 ring-rose-200"}`}>{result.message}</p>
          ) : null}
        </div>
      ) : null}

      {step < 4 && issues.length ? <p className="mt-4 text-xs text-ink-3">To continue: {issues.join(" ")}</p> : null}
    </Modal>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (<div className="min-w-0"><dt className="text-xs text-ink-3">{k}</dt><dd className="truncate font-medium text-ink" title={v}>{v}</dd></div>);
}

/** Rough look of the text ad on a Google results page. */
function AdPreview({ d }: { d: GoogleDraft }) {
  let host = "www.example.com";
  try { host = new URL(d.final_url.trim()).host || host; } catch { /* not a URL yet */ }
  const h = filled(d.headlines).slice(0, 3);
  const ds = filled(d.descriptions).slice(0, 2);
  return (
    <div className="self-start rounded-2xl bg-white p-4 ring-1 ring-line lg:sticky lg:top-0">
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-ink-3">Preview</p>
      <p className="text-xs text-ink"><span className="font-semibold">Sponsored</span></p>
      <p className="truncate text-xs text-ink-2">{host}{d.path1 ? ` › ${d.path1}` : ""}{d.path1 && d.path2 ? ` › ${d.path2}` : ""}</p>
      <p className="mt-1 text-[17px] leading-snug text-[#1a0dab]">{h.length ? h.join(" | ") : "Your headline | Another headline"}</p>
      <p className="mt-1 text-[13px] leading-snug text-ink-2">{ds.length ? ds.join(" ") : "Your description tells people what you offer and why to choose you."}</p>
      <p className="mt-3 text-[11px] text-ink-3">Google mixes headlines and descriptions; the actual ad may look different.</p>
    </div>
  );
}
