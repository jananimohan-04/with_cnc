// Parts of the Meta campaign wizard: the place picker (every kind of place Meta's own targeting search knows: countries,
// states, districts, cities with a radius, areas / localities, PIN codes, and any address with a radius) and the ad
// account's billing state with the link to Meta's payment page.
import { useEffect, useState } from "react";
import {
  Calendar, Check, Clock, CreditCard, ExternalLink, Eye, Globe, Heart,
  Image as ImageIcon, Loader2, MapPin, MessageCircle, Play, Plus, RefreshCw,
  Search, Share2, ThumbsUp, Trash2, Video, X,
} from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { Button, Field, Input, Select } from "./ui/primitives";

export interface GeoPlace { key: string; name: string; type: string; country_code: string | null; country_name?: string | null; region?: string | null; primary_city?: string | null; radius?: number; latitude?: number; longitude?: number }

/** Meta's place kinds, in words, and where each goes in geo_locations. "address" is a typed address with a radius. */
const KINDS: Record<string, { label: string; plural: string }> = {
  country: { label: "Country", plural: "countries" }, country_group: { label: "Country group", plural: "country_groups" },
  region: { label: "State", plural: "regions" }, city: { label: "City", plural: "cities" }, subcity: { label: "Area", plural: "subcities" },
  neighborhood: { label: "Locality", plural: "neighborhoods" }, subneighborhood: { label: "Sub-locality", plural: "subneighborhoods" },
  zip: { label: "PIN code", plural: "zips" }, geo_market: { label: "Market area", plural: "geo_markets" },
  electoral_district: { label: "Electoral district", plural: "electoral_districts" }, medium_geo_area: { label: "District", plural: "medium_geo_areas" },
  large_geo_area: { label: "Large area", plural: "large_geo_areas" }, small_geo_area: { label: "Small area", plural: "small_geo_areas" },
  metro_area: { label: "Metro area", plural: "metro_areas" }, address: { label: "Address", plural: "custom_locations" },
};
const kindLabel = (t: string) => KINDS[t]?.label ?? t.replace(/_/g, " ");
const SEARCH_IN = [
  { v: "", l: "All countries" }, { v: "IN", l: "India" }, { v: "AE", l: "UAE" }, { v: "US", l: "United States" }, { v: "GB", l: "United Kingdom" },
  { v: "SG", l: "Singapore" }, { v: "SA", l: "Saudi Arabia" }, { v: "LK", l: "Sri Lanka" }, { v: "MY", l: "Malaysia" },
];
const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim().toUpperCase()).filter(Boolean);
const RADII = [1, 2, 5, 10, 17, 25, 40, 80];

/** Whole countries are kept as two-letter codes (the old "Countries" box); everything else as Meta places. */
export function LocationPicker({ countries, places, onChange }: {
  countries: string; places: GeoPlace[]; onChange: (countries: string, places: GeoPlace[]) => void;
}) {
  const [q, setQ] = useState("");
  const [searchIn, setSearchIn] = useState("IN");
  const [found, setFound] = useState<GeoPlace[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const codes = list(countries);

  useEffect(() => {
    const text = q.trim();
    setError(null);
    if (text.length < 2) { setFound(null); return; }
    let live = true;
    const t = setTimeout(() => {
      setBusy(true);
      api.get<{ data: GeoPlace[] }>("/meta/geo-search", { q: text, ...(searchIn ? { country: searchIn } : {}) })
        .then((r) => { if (live) setFound(r?.data ?? []); })
        .catch((e) => { if (live) { setFound([]); setError(e instanceof Error ? e.message : "Meta did not answer the search."); } })
        .finally(() => { if (live) setBusy(false); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [q, searchIn]);

  function add(p: GeoPlace) {
    setQ(""); setFound(null); setNote(null);
    if (p.type === "country") {
      const c = (p.country_code || p.key).toUpperCase();
      if (!codes.includes(c)) onChange([...codes, c].join(", "), places);
      return;
    }
    if (places.some((x) => x.key === p.key && x.type === p.type)) return;
    // Meta refuses a whole country together with a place inside it: the place wins
    let next = codes;
    if (p.country_code && codes.includes(p.country_code)) {
      next = codes.filter((c) => c !== p.country_code);
      setNote(`Whole-country ${p.country_code} was removed, so the ads show only in the places you picked there.`);
    }
    onChange(next.join(", "), [...places, { ...p, ...(p.type === "city" ? { radius: 0 } : p.type === "address" ? { radius: 5 } : {}) }]);
  }
  const setRadius = (p: GeoPlace, r: number) => onChange(codes.join(", "), places.map((x) => (x === p ? { ...x, radius: r } : x)));
  const text = q.trim();

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {codes.map((c) => (
          <span key={c} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 ring-1 ring-brand-200">
            {c} · whole country
            <button type="button" aria-label={`Remove ${c}`} onClick={() => onChange(codes.filter((x) => x !== c).join(", "), places)}><X className="size-3" /></button>
          </span>
        ))}
        {places.map((p) => (
          <span key={`${p.type}:${p.key}`} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-ink ring-1 ring-line">
            <MapPin className="size-3" /> {p.name} <span className="font-normal text-ink-3">· {kindLabel(p.type)}</span>
            {p.type === "city" || p.type === "address" ? (
              <select className="ml-1 rounded bg-white px-1 text-[11px] ring-1 ring-line" value={p.radius ?? 0} aria-label={`Area around ${p.name}`}
                onChange={(e) => setRadius(p, Number(e.target.value))}>
                {p.type === "city" ? <option value={0}>city only</option> : null}
                {(p.radius && !RADII.includes(p.radius) ? [p.radius, ...RADII] : RADII).map((r) => <option key={r} value={r}>+{r} km</option>)}
              </select>
            ) : null}
            <button type="button" aria-label={`Remove ${p.name}`} onClick={() => onChange(codes.join(", "), places.filter((x) => x !== p))}><X className="size-3" /></button>
          </span>
        ))}
        {!codes.length && !places.length ? <span className="text-xs text-ink-3">No place chosen yet.</span> : null}
      </div>
      <div className="flex gap-2">
        <Select className="w-40 shrink-0" value={searchIn} onChange={(e) => setSearchIn(e.target.value)} aria-label="Search in">
          {SEARCH_IN.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
        </Select>
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <Input className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Country, state, district, city, area, PIN code or address (e.g. Chennai, Anna Nagar, 600040)" />
          {busy ? <Loader2 className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-ink-3" /> : null}
          {found && text.length >= 2 ? (
            <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl bg-white py-1 shadow-pop ring-1 ring-line">
              {found.map((p) => (
                <li key={`${p.type}:${p.key}`}>
                  <button type="button" onClick={() => add(p)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50">
                    <span className="truncate">
                      <b>{p.name}</b>
                      {p.primary_city && p.primary_city !== p.name ? `, ${p.primary_city}` : ""}
                      {p.region && p.type !== "region" ? `, ${p.region}` : ""}
                      {p.country_name && p.type !== "country" ? `, ${p.country_name}` : ""}
                    </span>
                    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-ink-3">{kindLabel(p.type)}</span>
                  </button>
                </li>
              ))}
              {!busy && !found.length && !error ? <li className="px-3 py-2 text-xs text-ink-3">Meta has no place with that name{searchIn ? " in this country" : ""}. Try another spelling, “All countries”, or use it as an address below.</li> : null}
              {text.length >= 3 ? (
                <li className="border-t border-line">
                  <button type="button" onClick={() => add({ key: text, name: text, type: "address", country_code: searchIn || null })}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-brand-700 hover:bg-brand-50">
                    <MapPin className="size-4" /> Use “{text}” as an address with a radius (like dropping a pin)
                  </button>
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
      </div>
      {error ? <p className="text-xs text-rose-700">Location search failed: {error}</p> : null}
      {note ? <p className="text-xs text-amber-700">{note}</p> : null}
      <p className="text-xs text-ink-3">Add whole countries, or only the states, districts, cities (with an area around them), localities, PIN codes or addresses you want.</p>
    </div>
  );
}

/** Meta's own geo_locations as picker values (miles become km), to edit a running ad set. */
export function placesFromGeo(geo: Record<string, unknown> | null | undefined): { countries: string; places: GeoPlace[] } {
  const places: GeoPlace[] = [];
  const text = (x: unknown) => (x === undefined || x === null ? "" : String(x));
  for (const [type, { plural }] of Object.entries(KINDS)) {
    if (plural === "countries" || !Array.isArray(geo?.[plural])) continue;
    for (const raw of geo[plural] as unknown[]) {
      const x = (raw && typeof raw === "object" ? raw : { key: raw }) as Record<string, unknown>;
      const r = Number(x.radius) || 0;
      const pin = type === "address" && Number.isFinite(Number(x.latitude ?? NaN));
      const key = pin ? `${x.latitude},${x.longitude}` : text(x.key ?? x.address_string);
      if (!key) continue;
      places.push({
        key, type, name: text(x.name ?? x.address_string) || key, country_code: text(x.country ?? x.country_code) || null,
        ...(r ? { radius: Math.max(1, Math.min(80, Math.round(x.distance_unit === "kilometer" ? r : r * 1.609))) } : {}),
        ...(pin ? { latitude: Number(x.latitude), longitude: Number(x.longitude) } : {}),
      });
    }
  }
  return { countries: (Array.isArray(geo?.countries) ? geo.countries : []).map(String).join(", "), places };
}

/** The geo_locations object Meta expects, from the picker's values. */
export function geoLocations(countries: string, places: GeoPlace[]) {
  const geo: Record<string, unknown[]> = {};
  const codes = list(countries);
  if (codes.length) geo.countries = codes;
  for (const p of places) {
    const plural = KINDS[p.type]?.plural;
    if (!plural || plural === "countries") continue;
    const item = p.type === "address" && p.latitude !== undefined ? { latitude: p.latitude, longitude: p.longitude, radius: p.radius || 5 }
      : p.type === "address" ? { address_string: p.key, radius: p.radius || 5 }
      : p.type === "country_group" ? p.key
      : { key: p.key, ...(p.type === "city" && p.radius ? { radius: p.radius } : {}) };
    (geo[plural] ??= []).push(item);
  }
  return geo;
}

export function placesSummary(countries: string, places: GeoPlace[]) {
  return [...list(countries).map((c) => `${c} (whole country)`), ...places.map((p) => `${p.name}${(p.type === "city" || p.type === "address") && p.radius ? ` +${p.radius} km` : ""}`)].join(", ") || "—";
}

export type PositionField =
  | "facebook_positions"
  | "instagram_positions"
  | "messenger_positions"
  | "audience_network_positions"
  | "threads_positions";

export interface PlacementSelection {
  placements: "automatic" | "manual";
  device_platforms?: string[];
  publisher_platforms: string[];
  facebook_positions?: string[];
  instagram_positions?: string[];
  messenger_positions?: string[];
  audience_network_positions?: string[];
  threads_positions?: string[];
}

export const DEVICE_OPTIONS = [
  { id: "mobile", label: "Mobile" },
  { id: "desktop", label: "Desktop" },
] as const;

export const META_PLACEMENTS: {
  id: string;
  label: string;
  posKey: PositionField;
  positions: { id: string; label: string; desktopOnly?: boolean }[];
}[] = [
  {
    id: "facebook",
    label: "Facebook",
    posKey: "facebook_positions",
    positions: [
      { id: "feed", label: "Facebook Feed" },
      { id: "facebook_reels", label: "Facebook Reels" },
      { id: "story", label: "Facebook Stories" },
      { id: "video_feeds", label: "Video Feeds" },
      { id: "instream_video", label: "In-stream Video" },
      { id: "marketplace", label: "Marketplace" },
      { id: "search", label: "Search Results" },
      { id: "profile_feed", label: "Profile Feed" },
      { id: "right_hand_column", label: "Right Column (Desktop)", desktopOnly: true },
    ],
  },
  {
    id: "instagram",
    label: "Instagram",
    posKey: "instagram_positions",
    positions: [
      { id: "stream", label: "Instagram Feed" },
      { id: "reels", label: "Instagram Reels" },
      { id: "story", label: "Instagram Stories" },
      { id: "explore_home", label: "Instagram Explore" },
      { id: "profile_feed", label: "Profile Feed" },
      { id: "ig_search", label: "Search Results" },
    ],
  },
  {
    id: "messenger",
    label: "Messenger",
    posKey: "messenger_positions",
    positions: [
      { id: "messenger_home", label: "Messenger Inbox" },
      { id: "story", label: "Messenger Stories" },
    ],
  },
  {
    id: "threads",
    label: "Threads",
    posKey: "threads_positions",
    positions: [
      { id: "threads_stream", label: "Threads Feed" },
    ],
  },
  {
    id: "audience_network",
    label: "Audience Network",
    posKey: "audience_network_positions",
    positions: [
      { id: "classic", label: "Native, Banner & Interstitial" },
      { id: "rewarded_video", label: "Rewarded Videos" },
      { id: "instream_video", label: "In-stream Videos" },
    ],
  },
];

export function placementProblems(s: PlacementSelection): string[] {
  if (s.placements !== "manual") return [];
  const out: string[] = [];
  const devices = s.device_platforms ?? ["mobile", "desktop"];
  if (!devices.length) out.push("Pick at least one device (Mobile or Desktop).");
  if (!s.publisher_platforms.length) out.push("Pick at least one platform under Placements.");
  if (!devices.includes("mobile") && s.publisher_platforms.includes("audience_network")) {
    out.push("Audience Network placements require Mobile devices.");
  }
  for (const plat of META_PLACEMENTS) {
    if (!s.publisher_platforms.includes(plat.id)) continue;
    const picked = s[plat.posKey];
    if (Array.isArray(picked)) {
      if (!picked.length) out.push(`Pick at least one placement under ${plat.label} (or untick ${plat.label}).`);
      if (!devices.includes("desktop") && plat.id === "facebook" && picked.includes("right_hand_column")) {
        out.push("Facebook Right Column requires Desktop devices.");
      }
    }
  }
  return out;
}

export function placementApiPayload(s: PlacementSelection): Partial<PlacementSelection> {
  if (s.placements !== "manual") return {};
  const devices = s.device_platforms;
  const out: Partial<PlacementSelection> = {
    publisher_platforms: s.publisher_platforms,
    ...(Array.isArray(devices) && devices.length > 0 && devices.length < DEVICE_OPTIONS.length ? { device_platforms: devices } : {}),
  };
  for (const plat of META_PLACEMENTS) {
    if (!s.publisher_platforms.includes(plat.id)) continue;
    const picked = s[plat.posKey];
    if (Array.isArray(picked) && picked.length > 0 && picked.length < plat.positions.length) {
      out[plat.posKey] = picked;
    }
  }
  return out;
}

export function placementsSummary(s: PlacementSelection): string {
  if (s.placements === "automatic") return "Advantage+ (automatic)";
  const devices = s.device_platforms ?? ["mobile", "desktop"];
  const devLabel = devices.length === 1 ? (devices[0] === "mobile" ? "Mobile only" : "Desktop only") : "Mobile & Desktop";
  const parts = s.publisher_platforms.map((pid) => {
    const meta = META_PLACEMENTS.find((p) => p.id === pid);
    if (!meta) return pid;
    const picked = s[meta.posKey];
    if (!Array.isArray(picked) || picked.length === meta.positions.length) return `${meta.label} (all)`;
    const names = picked.map((id) => meta.positions.find((x) => x.id === id)?.label ?? id);
    return `${meta.label} (${names.join(", ")})`;
  });
  return `${devLabel} · ${parts.join("; ") || "None"}`;
}

/** Manual placements control: Devices (Mobile/Desktop), all 5 Meta platforms, and individual ad positions per platform. */
export function PlacementPicker({ value, onChange }: {
  value: PlacementSelection;
  onChange: (patch: Partial<PlacementSelection>) => void;
}) {
  const devices = value.device_platforms ?? ["mobile", "desktop"];

  function toggleDevice(id: string, checked: boolean) {
    const next = checked ? [...new Set([...devices, id])] : devices.filter((x) => x !== id);
    onChange({ device_platforms: next });
  }

  function togglePlatform(platId: string, checked: boolean) {
    const next = checked
      ? [...new Set([...value.publisher_platforms, platId])]
      : value.publisher_platforms.filter((x) => x !== platId);
    onChange({ publisher_platforms: next });
  }

  function togglePosition(plat: (typeof META_PLACEMENTS)[number], posId: string, checked: boolean) {
    const allIds = plat.positions.map((p) => p.id);
    const current = value[plat.posKey] ?? allIds;
    const next = checked ? allIds.filter((id) => current.includes(id) || id === posId) : current.filter((id) => id !== posId);
    // All positions selected = omit specific array so Meta allows every position on that platform
    onChange({ [plat.posKey]: next.length === allIds.length ? undefined : next });
  }

  return (
    <div className="space-y-3 rounded-xl border border-line/80 bg-slate-50/70 p-3.5 sm:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/60 pb-2.5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">Devices</p>
          <div className="mt-1 flex flex-wrap gap-4">
            {DEVICE_OPTIONS.map((dev) => (
              <label key={dev.id} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={devices.includes(dev.id)}
                  onChange={(e) => toggleDevice(dev.id, e.target.checked)}
                />
                {dev.label}
              </label>
            ))}
          </div>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">Platforms</p>
          <div className="mt-1 flex flex-wrap gap-3.5">
            {META_PLACEMENTS.map((plat) => (
              <label key={plat.id} className="flex items-center gap-1.5 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={value.publisher_platforms.includes(plat.id)}
                  onChange={(e) => togglePlatform(plat.id, e.target.checked)}
                />
                {plat.label}
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        {META_PLACEMENTS.filter((plat) => value.publisher_platforms.includes(plat.id)).map((plat) => {
          const picked = value[plat.posKey];
          const activeList = picked ?? plat.positions.map((p) => p.id);
          const allSelected = !picked || picked.length === plat.positions.length;
          return (
            <div key={plat.id} className="rounded-lg bg-white p-2.5 ring-1 ring-line/70">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-ink">{plat.label} placements</span>
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    className={`font-semibold ${allSelected ? "text-ink-3" : "text-brand-700 hover:underline"}`}
                    disabled={allSelected}
                    onClick={() => onChange({ [plat.posKey]: undefined })}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    className="text-ink-3 hover:text-ink hover:underline"
                    onClick={() => onChange({ [plat.posKey]: [] })}
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-3">
                {plat.positions.map((pos) => {
                  const checked = activeList.includes(pos.id);
                  const mobileBlocked = pos.desktopOnly && !devices.includes("desktop");
                  return (
                    <label key={pos.id} className={`flex items-center gap-1.5 text-xs ${mobileBlocked ? "text-amber-700" : "text-ink-2"}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => togglePosition(plat, pos.id, e.target.checked)}
                      />
                      <span>{pos.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-ink-3">Leave all positions ticked on a platform for full delivery, or pick exact slots like Feeds, Stories, Reels, Search, or Threads.</p>
    </div>
  );
}

interface Billing {
  name: string; currency: string; status_label: string; can_run: boolean; amount_spent: number | null; balance: number | null;
  spend_cap: number | null; prepaid: boolean; payment_method: string | null; payment_method_known?: boolean; billing_url: string;
}

/** Whether the chosen ad account can pay for ads, and the button to Meta's payment page for it. */
export function BillingPanel({ accountId }: { accountId: string }) {
  const q = useAsync<Billing>((signal) => api.get(`/meta/ad-accounts/${accountId}/billing`, undefined, { signal }), [accountId]);
  const b = q.data;
  const money = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${b?.currency ?? ""} ${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`);
  return (
    <div className="rounded-xl bg-slate-50 p-4 ring-1 ring-line">
      <p className="flex items-center gap-2 text-sm font-semibold text-ink"><CreditCard className="size-4" /> Payment for ads</p>
      {q.loading && !b ? <p className="mt-2 flex items-center gap-2 text-xs text-ink-3"><Loader2 className="size-3.5 animate-spin" /> Checking the ad account with Meta…</p> : null}
      {q.errorMessage && !b ? <p className="mt-2 text-xs text-rose-700">{q.errorMessage}</p> : null}
      {b ? (
        <>
          <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
            <div><dt className="inline text-ink-3">Account status: </dt><dd className={`inline font-semibold ${b.can_run ? "text-emerald-700" : "text-rose-700"}`}>{b.status_label}</dd></div>
            <div><dt className="inline text-ink-3">Payment method: </dt><dd className={`inline font-semibold ${b.payment_method ? "text-ink" : "text-amber-700"}`}>{b.payment_method ?? (b.payment_method_known === false ? "Meta does not show it to the CRM: check on Meta's billing page" : "None found: add one before the ads can run")}</dd></div>
            <div><dt className="inline text-ink-3">Spent so far: </dt><dd className="inline font-semibold text-ink">{money(b.amount_spent)}</dd></div>
            <div><dt className="inline text-ink-3">{b.prepaid ? "Prepaid funds: " : "Amount due: "}</dt><dd className="inline font-semibold text-ink">{money(b.balance)}</dd></div>
            {b.spend_cap ? <div><dt className="inline text-ink-3">Account spending limit: </dt><dd className="inline font-semibold text-ink">{money(b.spend_cap)}</dd></div> : null}
          </dl>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" icon={<ExternalLink className="size-4" />} onClick={() => window.open(b.billing_url, "_blank", "noopener")}>
              {b.payment_method ? "Change payment method / add funds" : "Add payment method"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void q.refetch()}>Check again</Button>
          </div>
          <p className="mt-2 text-[11px] text-ink-3">Meta takes card, UPI or net-banking details only on its own secure billing page (it does not let other apps handle payments). It opens for this ad account; come back and press Check again.</p>
        </>
      ) : null}
    </div>
  );
}

export interface AdScheduleWindow {
  days: number[];        // 0 = Sun .. 6 = Sat
  start_hour: number;    // 0 .. 23
  end_hour: number;      // 1 .. 24
}

export interface ScheduleConfig {
  budget_type: "daily" | "lifetime";
  schedule_mode?: "continuous" | "scheduled";
  start_time: string;
  end_time: string;
  dayparting_enabled?: boolean;
  schedule_timezone?: "USER" | "ADVERTISER";
  adset_schedule?: AdScheduleWindow[];
}

const WEEKDAYS = [
  { id: 1, short: "Mon" },
  { id: 2, short: "Tue" },
  { id: 3, short: "Wed" },
  { id: 4, short: "Thu" },
  { id: 5, short: "Fri" },
  { id: 6, short: "Sat" },
  { id: 0, short: "Sun" },
] as const;

const DAY_SHORT_BY_ID: Record<number, string> = { 0: "Sun", 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat" };
const HOURS_0_23 = Array.from({ length: 24 }, (_, h) => h);
const HOURS_1_24 = Array.from({ length: 24 }, (_, i) => i + 1);

function formatHour(h: number): string {
  const normalized = ((h % 24) + 24) % 24;
  if (h === 24) return "12:00 AM (next day)";
  const suffix = normalized >= 12 ? "PM" : "AM";
  const hr12 = normalized % 12 || 12;
  return `${hr12}:00 ${suffix}`;
}

function formatHourCompact(h: number): string {
  return `${String(h).padStart(2, "0")}:00`;
}

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatScheduleDate(val: string): string {
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Resolves effective schedule mode safely even for older saved drafts without schedule_mode. */
export function effectiveScheduleMode(s: Pick<ScheduleConfig, "budget_type" | "schedule_mode" | "start_time" | "end_time">): "continuous" | "scheduled" {
  if (s.budget_type === "lifetime") return "scheduled";
  if (s.schedule_mode === "continuous" || s.schedule_mode === "scheduled") return s.schedule_mode;
  return s.start_time || s.end_time ? "scheduled" : "continuous";
}

/** Validates start/end schedule dates and optional Meta lifetime dayparting windows. */
export function scheduleProblems(s: ScheduleConfig): string[] {
  const p: string[] = [];
  const startMs = s.start_time ? new Date(s.start_time).getTime() : null;
  const endMs = s.end_time ? new Date(s.end_time).getTime() : null;
  if (s.start_time && (startMs === null || !Number.isFinite(startMs))) p.push("Enter a valid start date and time.");
  if (s.end_time && (endMs === null || !Number.isFinite(endMs))) p.push("Enter a valid end date and time.");
  if (s.budget_type === "lifetime" && !s.end_time) p.push("A lifetime budget needs an end date.");
  if (startMs !== null && Number.isFinite(startMs) && endMs !== null && Number.isFinite(endMs)) {
    if (endMs <= startMs) p.push("The end date and time must be after the start date and time.");
    else if (s.budget_type === "daily" && endMs - startMs < 24 * 60 * 60 * 1000) {
      p.push("Meta requires a lifetime budget when scheduling an ad set for less than 24 hours.");
    }
  }
  if (endMs !== null && Number.isFinite(endMs) && endMs <= Date.now()) {
    p.push("The end date and time must be in the future.");
  }
  if (s.dayparting_enabled) {
    if (s.budget_type !== "lifetime") p.push("Running ads on specific days and hours requires a lifetime budget.");
    const wins = s.adset_schedule ?? [];
    if (!wins.length) p.push("Add at least one day and hour window for the ad schedule.");
    for (const w of wins) {
      if (!w.days?.length) { p.push("Pick at least one day in every ad schedule window."); break; }
      if (!(w.end_hour > w.start_hour)) { p.push("Each ad schedule window's end time must be after its start time."); break; }
    }
  }
  return p;
}

/** Converts schedule fields to UTC ISO timestamps and Meta adset_schedule / pacing_type fields. */
export function scheduleApiPayload(s: ScheduleConfig): {
  start_time?: string;
  end_time?: string;
  pacing_type?: string[];
  adset_schedule?: { days: number[]; start_minute: number; end_minute: number; timezone_type: "USER" | "ADVERTISER" }[];
} {
  const mode = effectiveScheduleMode(s);
  const startIso = mode === "scheduled" && s.start_time && Number.isFinite(new Date(s.start_time).getTime())
    ? new Date(s.start_time).toISOString()
    : undefined;
  const endIso = mode === "scheduled" && s.end_time && Number.isFinite(new Date(s.end_time).getTime())
    ? new Date(s.end_time).toISOString()
    : undefined;
  if (s.budget_type !== "lifetime" || !s.dayparting_enabled || !(s.adset_schedule?.length)) {
    return { start_time: startIso, end_time: endIso };
  }
  const tz = s.schedule_timezone === "ADVERTISER" ? "ADVERTISER" : "USER";
  const adsetSchedule = s.adset_schedule
    .filter((w) => Array.isArray(w.days) && w.days.length > 0 && w.end_hour > w.start_hour)
    .map((w) => ({
      days: [...new Set(w.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b),
      start_minute: Math.max(0, Math.min(23, Math.trunc(w.start_hour))) * 60,
      end_minute: Math.max(1, Math.min(24, Math.trunc(w.end_hour))) * 60,
      timezone_type: tz as "USER" | "ADVERTISER",
    }));
  if (!adsetSchedule.length) return { start_time: startIso, end_time: endIso };
  return { start_time: startIso, end_time: endIso, pacing_type: ["day_parting"], adset_schedule: adsetSchedule };
}

/** Human-readable summary of schedule dates and any Meta dayparting windows. */
export function scheduleSummary(s: ScheduleConfig): string {
  const mode = effectiveScheduleMode(s);
  const base = mode === "continuous"
    ? "Run continuously from activation (no end)"
    : `${s.start_time ? formatScheduleDate(s.start_time) : "when switched on"} → ${s.end_time ? formatScheduleDate(s.end_time) : "no end"}`;
  if (s.budget_type === "lifetime" && s.dayparting_enabled && s.adset_schedule?.length) {
    const wins = s.adset_schedule
      .filter((w) => w.days?.length && w.end_hour > w.start_hour)
      .map((w) => `${w.days.map((d) => DAY_SHORT_BY_ID[d] ?? d).join("/")} ${formatHourCompact(w.start_hour)}–${formatHourCompact(w.end_hour)}`);
    if (wins.length) {
      const tzLabel = s.schedule_timezone === "ADVERTISER" ? "account time" : "viewer local time";
      return `${base} · ${wins.join("; ")} (${tzLabel})`;
    }
  }
  return base;
}

const DEFAULT_WINDOW: AdScheduleWindow = { days: [1, 2, 3, 4, 5], start_hour: 9, end_hour: 18 };

/** Meta Ads schedule builder: continuous vs scheduled dates + Meta lifetime dayparting (days & hours). */
export function SchedulePicker({ value, accountTimezone, onChange }: {
  value: ScheduleConfig;
  accountTimezone?: string;
  onChange: (patch: Partial<ScheduleConfig>) => void;
}) {
  const mode = effectiveScheduleMode(value);
  const windows = value.adset_schedule?.length ? value.adset_schedule : [DEFAULT_WINDOW];
  const daypartingOn = value.budget_type === "lifetime" && Boolean(value.dayparting_enabled);

  function setMode(next: "continuous" | "scheduled") {
    if (next === "continuous") {
      onChange({ schedule_mode: "continuous", start_time: "", end_time: "", dayparting_enabled: false });
      return;
    }
    onChange({ schedule_mode: "scheduled" });
  }

  function applyStartPreset(kind: "now" | "tomorrow9") {
    const d = new Date();
    if (kind === "tomorrow9") {
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
    } else {
      d.setMinutes(d.getMinutes() + 5, 0, 0);
    }
    onChange({ schedule_mode: "scheduled", start_time: toDatetimeLocalValue(d) });
  }

  function applyEndPreset(daysFromStart: number) {
    const base = value.start_time && Number.isFinite(new Date(value.start_time).getTime())
      ? new Date(value.start_time)
      : new Date();
    const end = new Date(base.getTime() + daysFromStart * 24 * 60 * 60 * 1000);
    onChange({ schedule_mode: "scheduled", end_time: toDatetimeLocalValue(end) });
  }

  function switchToLifetimeAndSchedule() {
    onChange({
      budget_type: "lifetime",
      schedule_mode: "scheduled",
      dayparting_enabled: true,
      adset_schedule: value.adset_schedule?.length ? value.adset_schedule : [{ ...DEFAULT_WINDOW }],
      ...(value.end_time ? {} : (() => {
        const base = value.start_time && Number.isFinite(new Date(value.start_time).getTime()) ? new Date(value.start_time) : new Date();
        return { end_time: toDatetimeLocalValue(new Date(base.getTime() + 14 * 24 * 60 * 60 * 1000)) };
      })()),
    });
  }

  function updateWindow(idx: number, patch: Partial<AdScheduleWindow>) {
    const next = windows.map((w, i) => (i === idx ? { ...w, ...patch } : w));
    onChange({ dayparting_enabled: true, adset_schedule: next });
  }

  function toggleDay(idx: number, dayId: number) {
    const cur = windows[idx]?.days ?? [];
    const nextDays = cur.includes(dayId) ? cur.filter((d) => d !== dayId) : [...cur, dayId];
    updateWindow(idx, { days: nextDays });
  }

  return (
    <div className="space-y-3 rounded-xl border border-line/80 bg-slate-50/70 p-3 sm:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
          <Calendar className="size-4 text-ink-3" /> Ad schedule
        </p>
        <div className="inline-flex rounded-lg bg-white p-0.5 ring-1 ring-line">
          <button
            type="button"
            disabled={value.budget_type === "lifetime"}
            onClick={() => setMode("continuous")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
              mode === "continuous" ? "bg-brand-600 text-white" : "text-ink-2 hover:text-ink"
            } disabled:cursor-not-allowed disabled:opacity-45`}
            title={value.budget_type === "lifetime" ? "Lifetime budgets require an end date on Meta" : undefined}
          >
            Run continuously
          </button>
          <button
            type="button"
            onClick={() => setMode("scheduled")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
              mode === "scheduled" ? "bg-brand-600 text-white" : "text-ink-2 hover:text-ink"
            }`}
          >
            Set start &amp; end dates
          </button>
        </div>
      </div>

      {mode === "continuous" ? (
        <p className="text-xs text-ink-3">
          Ads begin as soon as switched on and run continuously with no end date until you pause them. Switch to{" "}
          <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => setMode("scheduled")}>
            Set start &amp; end dates
          </button>{" "}
          to schedule exact start/end dates.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Field label="Start date & time" htmlFor="w-start" hint="Leave empty to start as soon as switched on">
              <Input
                id="w-start"
                type="datetime-local"
                value={value.start_time}
                onChange={(e) => onChange({ schedule_mode: "scheduled", start_time: e.target.value })}
              />
            </Field>
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
              <button type="button" className="rounded bg-white px-2 py-0.5 font-medium text-ink-2 ring-1 ring-line hover:text-ink" onClick={() => applyStartPreset("now")}>Now</button>
              <button type="button" className="rounded bg-white px-2 py-0.5 font-medium text-ink-2 ring-1 ring-line hover:text-ink" onClick={() => applyStartPreset("tomorrow9")}>Tomorrow 9 AM</button>
              {value.start_time ? (
                <button type="button" className="px-1.5 py-0.5 text-ink-3 hover:text-ink" onClick={() => onChange({ start_time: "" })}>Clear</button>
              ) : null}
            </div>
          </div>
          <div>
            <Field
              label="End date & time"
              htmlFor="w-end"
              hint={value.budget_type === "lifetime" ? "Required for a lifetime budget" : "Optional (runs until paused if empty)"}
            >
              <Input
                id="w-end"
                type="datetime-local"
                value={value.end_time}
                onChange={(e) => onChange({ schedule_mode: "scheduled", end_time: e.target.value })}
              />
            </Field>
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
              <button type="button" className="rounded bg-white px-2 py-0.5 font-medium text-ink-2 ring-1 ring-line hover:text-ink" onClick={() => applyEndPreset(7)}>+7 days</button>
              <button type="button" className="rounded bg-white px-2 py-0.5 font-medium text-ink-2 ring-1 ring-line hover:text-ink" onClick={() => applyEndPreset(14)}>+14 days</button>
              <button type="button" className="rounded bg-white px-2 py-0.5 font-medium text-ink-2 ring-1 ring-line hover:text-ink" onClick={() => applyEndPreset(30)}>+30 days</button>
              {value.end_time && value.budget_type !== "lifetime" ? (
                <button type="button" className="px-1.5 py-0.5 text-ink-3 hover:text-ink" onClick={() => onChange({ end_time: "" })}>Clear</button>
              ) : null}
            </div>
          </div>
        </div>
      )}

      <div className="border-t border-line/70 pt-3">
        {value.budget_type !== "lifetime" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2.5 ring-1 ring-line/80">
            <div className="text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-ink">
                <Clock className="size-3.5 text-ink-3" /> Run ads on specific days &amp; hours (dayparting)
              </p>
              <p className="mt-0.5 text-[11px] text-ink-3">Meta only enables day and hour scheduling when using a Lifetime budget.</p>
            </div>
            <Button size="sm" variant="secondary" onClick={switchToLifetimeAndSchedule}>
              Switch to Lifetime budget
            </Button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <label className="flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={daypartingOn}
                onChange={(e) => onChange({
                  dayparting_enabled: e.target.checked,
                  adset_schedule: value.adset_schedule?.length ? value.adset_schedule : [{ ...DEFAULT_WINDOW }],
                })}
              />
              <span>
                <b className="text-ink">Run ads on a schedule (specific days &amp; hours)</b>
                <span className="block text-[11px] text-ink-3">Meta delivers ads only inside the active hour windows below.</span>
              </span>
            </label>

            {daypartingOn ? (
              <div className="space-y-2.5 rounded-lg bg-white p-3 ring-1 ring-line/80">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <button
                      type="button"
                      className="rounded bg-slate-100 px-2 py-0.5 font-medium text-ink-2 hover:bg-slate-200"
                      onClick={() => onChange({ dayparting_enabled: true, adset_schedule: [{ days: [1, 2, 3, 4, 5], start_hour: 9, end_hour: 18 }] })}
                    >
                      Mon–Fri 9 AM–6 PM
                    </button>
                    <button
                      type="button"
                      className="rounded bg-slate-100 px-2 py-0.5 font-medium text-ink-2 hover:bg-slate-200"
                      onClick={() => onChange({ dayparting_enabled: true, adset_schedule: [{ days: [0, 1, 2, 3, 4, 5, 6], start_hour: 8, end_hour: 21 }] })}
                    >
                      Every day 8 AM–9 PM
                    </button>
                    <button
                      type="button"
                      className="rounded bg-slate-100 px-2 py-0.5 font-medium text-ink-2 hover:bg-slate-200"
                      onClick={() => onChange({ dayparting_enabled: true, adset_schedule: [{ days: [0, 6], start_hour: 9, end_hour: 21 }] })}
                    >
                      Weekends 9 AM–9 PM
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="text-ink-3">Time zone:</span>
                    <Select
                      aria-label="Schedule time zone"
                      value={value.schedule_timezone ?? "USER"}
                      onChange={(e) => onChange({ schedule_timezone: e.target.value as "USER" | "ADVERTISER" })}
                    >
                      <option value="USER">Viewer&apos;s local time</option>
                      <option value="ADVERTISER">Ad account time{accountTimezone ? ` (${accountTimezone})` : ""}</option>
                    </Select>
                  </div>
                </div>

                {windows.map((win, idx) => (
                  <div key={idx} className="space-y-2 rounded-lg border border-line/80 bg-slate-50/60 p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1">
                        {WEEKDAYS.map((day) => {
                          const active = win.days.includes(day.id);
                          return (
                            <button
                              key={day.id}
                              type="button"
                              onClick={() => toggleDay(idx, day.id)}
                              className={`rounded-md px-2 py-1 text-[11px] font-semibold ring-1 transition ${
                                active ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-2 ring-line hover:text-ink"
                              }`}
                            >
                              {day.short}
                            </button>
                          );
                        })}
                      </div>
                      {windows.length > 1 ? (
                        <button
                          type="button"
                          className="text-rose-600 hover:text-rose-700"
                          title="Remove window"
                          onClick={() => onChange({ adset_schedule: windows.filter((_, i) => i !== idx) })}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-ink-3">Run from</span>
                      <Select
                        aria-label={`Window ${idx + 1} start hour`}
                        value={String(win.start_hour)}
                        onChange={(e) => {
                          const sh = Number(e.target.value);
                          updateWindow(idx, { start_hour: sh, end_hour: win.end_hour <= sh ? Math.min(24, sh + 1) : win.end_hour });
                        }}
                      >
                        {HOURS_0_23.map((h) => <option key={h} value={String(h)}>{formatHour(h)}</option>)}
                      </Select>
                      <span className="text-ink-3">to</span>
                      <Select
                        aria-label={`Window ${idx + 1} end hour`}
                        value={String(win.end_hour)}
                        onChange={(e) => updateWindow(idx, { end_hour: Number(e.target.value) })}
                      >
                        {HOURS_1_24.filter((h) => h > win.start_hour).map((h) => <option key={h} value={String(h)}>{formatHour(h)}</option>)}
                      </Select>
                    </div>
                  </div>
                ))}

                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline"
                  onClick={() => onChange({ adset_schedule: [...windows, { ...DEFAULT_WINDOW }] })}
                >
                  <Plus className="size-3.5" /> Add another time window
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

export interface MediaLibraryItem {
  id: string;
  source: "instagram" | "facebook_page" | "db" | "meta_account";
  kind: "image" | "video";
  title: string;
  caption: string;
  media_url: string | null;
  thumbnail_url: string | null;
  image_hash?: string | null;
  video_id?: string | null;
  storage_path?: string | null;
  storage_bucket?: string | null;
  permalink?: string | null;
  created_at?: string | null;
  badge?: string | null;
}

interface MediaLibraryResponse {
  items: {
    db: MediaLibraryItem[];
    meta_account: MediaLibraryItem[];
    instagram: MediaLibraryItem[];
    facebook_page: MediaLibraryItem[];
  };
  errors: Record<string, string | null>;
}

export interface PickedCreativeMedia {
  media_kind: "image" | "video";
  image_hash?: string;
  image_name?: string;
  video_id?: string;
  video_name?: string;
  preview_url?: string;
  thumbnail_url?: string;
  storage_path?: string;
  storage_bucket?: string;
  primary_text_suggestion?: string;
}

type LibrarySourceTab = "all" | "instagram" | "facebook_page" | "db" | "meta_account";

function sourceTagLabel(item: MediaLibraryItem): string {
  if (item.badge) return item.badge;
  if (item.source === "instagram") return "Instagram";
  if (item.source === "facebook_page") return "Facebook Page";
  if (item.source === "meta_account") return "Meta Ad Account";
  return "CRM DB";
}

/**
 * Browses photos & videos from Instagram posts/Reels, Facebook Page posts/videos, CRM DB/Storage uploads,
 * and Meta Ad Account adimages/advideos, importing the picked asset into the chosen Ad Account when needed.
 */
export function MediaLibraryPicker({
  companyId, adAccountId, pageId, pageName, igId, igUsername,
  selectedImageHash, selectedVideoId, selectedStoragePath, mode = "ad", onlyKind, onSelect, onError,
}: {
  companyId?: string;
  adAccountId: string;
  pageId: string;
  pageName?: string;
  igId: string;
  igUsername?: string;
  selectedImageHash: string;
  selectedVideoId: string;
  selectedStoragePath?: string;
  mode?: "ad" | "post";
  /** Show only photos or only videos (Create Post: what the chosen format can use). */
  onlyKind?: "image" | "video";
  onSelect: (picked: PickedCreativeMedia) => void;
  onError?: (msg: string) => void;
}) {
  const [tab, setTab] = useState<LibrarySourceTab>("all");
  const [kindFilter, setKindFilter] = useState<"all" | "image" | "video">("all");
  const [q, setQ] = useState("");
  const [importingId, setImportingId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const lib = useAsync<MediaLibraryResponse>(
    (signal) => api.get("/meta/media-library", {
      ...(adAccountId ? { ad_account_id: adAccountId } : {}),
      ...(pageId ? { page_id: pageId } : {}),
      ...(igId ? { ig_id: igId } : {}),
    }, { signal }),
    [companyId, adAccountId, pageId, igId],
    { enabled: !!companyId },
  );

  const isPost = mode === "post";
  const loaded = lib.data?.items ?? { db: [], meta_account: [], instagram: [], facebook_page: [] };
  // A post needs a file it can send, of the kind the format takes; the ad library belongs to the Ads page only.
  const usable = (list: MediaLibraryItem[]) => list.filter((item) =>
    (!onlyKind || item.kind === onlyKind) && (!isPost || Boolean(item.storage_path || (item.media_url
      // an old ad video kept only as its cover picture cannot be posted as a video
      && !(item.kind === "video" && item.media_url === item.thumbnail_url)))));
  const grouped = {
    instagram: usable(loaded.instagram),
    facebook_page: usable(loaded.facebook_page),
    db: usable(loaded.db),
    meta_account: isPost ? [] : usable(loaded.meta_account),
  };
  const things = onlyKind === "image" ? "photos" : onlyKind === "video" ? "videos" : "photos or videos";
  const errors = lib.data?.errors ?? {};
  const allItems = [
    ...grouped.instagram,
    ...grouped.facebook_page,
    ...grouped.db,
    ...grouped.meta_account,
  ];

  const sourceList = tab === "all" ? allItems : (grouped[tab] ?? []);
  const needle = q.trim().toLowerCase();
  const visible = sourceList.filter((item) => {
    if (!onlyKind && kindFilter !== "all" && item.kind !== kindFilter) return false;
    if (!needle) return true;
    return `${item.title} ${item.caption} ${item.badge ?? ""}`.toLowerCase().includes(needle);
  });

  const tabs: { key: LibrarySourceTab; label: string; count: number }[] = [
    { key: "all", label: "All", count: allItems.length },
    { key: "instagram", label: igUsername ? `Instagram (@${igUsername})` : "Instagram", count: grouped.instagram.length },
    { key: "facebook_page", label: pageName ? `FB Page (${pageName})` : "Facebook Page", count: grouped.facebook_page.length },
    { key: "db", label: "DB & Uploads", count: grouped.db.length },
    ...(isPost ? [] : [{ key: "meta_account" as const, label: "Meta Ad Library", count: grouped.meta_account.length }]),
  ];

  function isSelected(item: MediaLibraryItem): boolean {
    if (item.kind === "image" && item.image_hash && selectedImageHash && item.image_hash === selectedImageHash) return true;
    if (item.kind === "video" && item.video_id && selectedVideoId && item.video_id === selectedVideoId) return true;
    if (item.storage_path && selectedStoragePath && item.storage_path === selectedStoragePath) return true;
    return false;
  }

  async function pick(item: MediaLibraryItem) {
    setLocalError(null);
    if (mode === "post") {
      if (!item.storage_path && !item.media_url) {
        const msg = "That item has no downloadable URL to attach.";
        setLocalError(msg);
        onError?.(msg);
        return;
      }
      onSelect({
        media_kind: item.kind,
        ...(item.kind === "image"
          ? { image_hash: item.image_hash ?? "", image_name: item.title }
          : { video_id: item.video_id ?? "", video_name: item.title, image_hash: item.image_hash ?? undefined }),
        preview_url: item.media_url ?? item.thumbnail_url ?? undefined,
        thumbnail_url: item.thumbnail_url ?? item.media_url ?? undefined,
        storage_path: item.storage_path ?? undefined,
        storage_bucket: item.storage_bucket ?? undefined,
        primary_text_suggestion: item.caption || undefined,
      });
      return;
    }
    if (!adAccountId) {
      const msg = "Choose an Ad account in Step 1 first.";
      setLocalError(msg);
      onError?.(msg);
      return;
    }

    // Already in Meta Ad Account (or a DB record that already holds Meta's hash / video_id)
    if (item.kind === "image" && item.image_hash) {
      onSelect({
        media_kind: "image",
        image_hash: item.image_hash,
        image_name: item.title,
        preview_url: item.media_url ?? item.thumbnail_url ?? undefined,
        thumbnail_url: item.thumbnail_url ?? item.media_url ?? undefined,
        storage_path: item.storage_path ?? undefined,
        storage_bucket: item.storage_bucket ?? undefined,
        primary_text_suggestion: item.caption || undefined,
      });
      return;
    }
    if (item.kind === "video" && item.video_id) {
      onSelect({
        media_kind: "video",
        video_id: item.video_id,
        video_name: item.title,
        preview_url: item.media_url ?? undefined,
        thumbnail_url: item.thumbnail_url ?? undefined,
        image_hash: item.image_hash ?? undefined,
        storage_path: item.storage_path ?? undefined,
        storage_bucket: item.storage_bucket ?? undefined,
        primary_text_suggestion: item.caption || undefined,
      });
      return;
    }

    // Import from CRM DB/Storage, Instagram, or Facebook Page into the selected Meta Ad Account
    setImportingId(item.id);
    try {
      const res = await api.post<{
        image_hash?: string;
        video_id?: string;
        url?: string | null;
        preview_url?: string | null;
        thumbnail_url?: string | null;
        storage_path?: string | null;
        bucket?: string | null;
      }>("/meta/media", {
        ad_account_id: adAccountId,
        kind: item.kind,
        ...(item.storage_path ? { storage_path: item.storage_path, bucket: item.storage_bucket || undefined } : {
          source_url: item.media_url,
          thumbnail_url: item.thumbnail_url || undefined,
          filename: item.title,
        }),
      });
      if (item.kind === "image") {
        onSelect({
          media_kind: "image",
          image_hash: res.image_hash ?? "",
          image_name: item.title,
          preview_url: res.preview_url ?? res.url ?? item.media_url ?? item.thumbnail_url ?? undefined,
          thumbnail_url: res.url ?? res.preview_url ?? item.thumbnail_url ?? undefined,
          storage_path: res.storage_path ?? item.storage_path ?? undefined,
          storage_bucket: res.bucket ?? item.storage_bucket ?? undefined,
          primary_text_suggestion: item.caption || undefined,
        });
      } else {
        onSelect({
          media_kind: "video",
          video_id: res.video_id ?? "",
          video_name: item.title,
          image_hash: res.image_hash ?? undefined,
          preview_url: res.preview_url ?? item.media_url ?? undefined,
          thumbnail_url: res.thumbnail_url ?? item.thumbnail_url ?? undefined,
          storage_path: res.storage_path ?? item.storage_path ?? undefined,
          storage_bucket: res.bucket ?? item.storage_bucket ?? undefined,
          primary_text_suggestion: item.caption || undefined,
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not load that media into the ad account.";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setImportingId(null);
    }
  }

  const activeError = tab === "all" ? null : errors[tab];

  return (
    <div className="space-y-3 rounded-xl border border-line/80 bg-slate-50/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                tab === t.key ? "bg-ink text-white" : "bg-white text-ink-2 ring-1 ring-line hover:text-ink"
              }`}
            >
              <span>{t.label}</span>
              <span className={`rounded-full px-1.5 text-[10px] ${tab === t.key ? "bg-white/20 text-white" : "bg-slate-100 text-ink-3"}`}>
                {t.count}
              </span>
            </button>
          ))}
        </div>
        <Button size="sm" variant="ghost" icon={<RefreshCw className={`size-3.5 ${lib.loading ? "animate-spin" : ""}`} />} onClick={() => void lib.refetch()}>
          Refresh
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-ink-3" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`Filter ${things} by name or caption...`}
            className="pl-8 text-xs"
          />
        </div>
        {onlyKind ? null : <div className="inline-flex rounded-lg bg-white p-0.5 text-xs ring-1 ring-line">
          {(["all", "image", "video"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={`rounded-md px-2 py-1 font-medium capitalize ${
                kindFilter === k ? "bg-brand-600 text-white" : "text-ink-2 hover:text-ink"
              }`}
            >
              {k === "all" ? "All" : k === "image" ? "Photos" : "Videos"}
            </button>
          ))}
        </div>}
      </div>

      {localError ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{localError}</p> : null}
      {activeError ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{activeError}</p> : null}
      {lib.error && !lib.data ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{lib.errorMessage}</p> : null}

      {lib.loading && !lib.data ? (
        <p className="flex items-center gap-2 py-4 text-xs text-ink-3">
          <Loader2 className="size-4 animate-spin" /> Loading {things} from {isPost ? "Instagram, Facebook Page & your uploads" : "DB, Meta, Facebook Page & Instagram"}...
        </p>
      ) : !visible.length ? (
        <div className="rounded-lg bg-white p-4 text-center text-xs text-ink-3 ring-1 ring-line/60">
          {tab === "instagram" && !igId
            ? "No linked Instagram Business account detected on this Facebook Page yet."
            : tab === "facebook_page" && !pageId
              ? "Choose a Facebook Page first to list its posted photos and videos."
              : `No matching ${things} found in this library yet.`}
        </div>
      ) : (
        <div className="grid max-h-72 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2 md:grid-cols-3">
          {visible.map((item) => {
            const active = isSelected(item);
            const busy = importingId === item.id;
            const thumb = item.thumbnail_url || (item.kind === "image" ? item.media_url : null);
            const showVideoInline = playingId === item.id && item.kind === "video" && item.media_url;
            return (
              <div
                key={item.id}
                className={`flex flex-col overflow-hidden rounded-xl bg-white ring-1 transition ${
                  active ? "ring-2 ring-brand-600 shadow-sm" : "ring-line/80 hover:ring-ink/30"
                }`}
              >
                <div className="relative aspect-video w-full overflow-hidden bg-slate-900">
                  {showVideoInline ? (
                    <video src={item.media_url!} poster={thumb || undefined} controls autoPlay playsInline className="h-full w-full object-contain" />
                  ) : thumb ? (
                    <img src={thumb} alt={item.title} className="h-full w-full object-cover" loading="lazy" />
                  ) : item.kind === "video" && item.media_url ? (
                    <video src={item.media_url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-slate-400">
                      {item.kind === "video" ? <Video className="size-7" /> : <ImageIcon className="size-7" />}
                    </div>
                  )}
                  <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    {isPost && item.source === "db" && (item.badge === "Saved Ad" || item.badge === "Campaign Draft") ? "Saved media" : sourceTagLabel(item)}
                  </span>
                  <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    {item.kind === "video" ? <Video className="size-2.5" /> : <ImageIcon className="size-2.5" />}
                    {item.kind === "video" ? "Video" : "Photo"}
                  </span>
                  {item.kind === "video" && item.media_url && !showVideoInline ? (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setPlayingId(item.id); }}
                      className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-semibold text-ink shadow hover:bg-white"
                      title="Play video"
                    >
                      <Play className="size-2.5 fill-current" /> Preview
                    </button>
                  ) : null}
                </div>
                <div className="flex flex-1 flex-col justify-between gap-2 p-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-ink" title={item.title}>{item.title}</p>
                    {item.caption ? <p className="line-clamp-2 text-[11px] text-ink-3">{item.caption}</p> : null}
                  </div>
                  <Button
                    size="sm"
                    variant={active ? "primary" : "secondary"}
                    loading={busy}
                    disabled={!!importingId && !busy}
                    onClick={() => void pick(item)}
                    icon={active ? <Check className="size-3.5" /> : undefined}
                  >
                    {busy ? "Preparing..." : active ? "Selected" : !isPost ? "Run as ad" : item.kind === "video" ? "Use this video" : "Use this photo"}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ctaLabelForPreview(objective: string, cta: string): string {
  if (objective === "WHATSAPP") return "Send WhatsApp message";
  const clean = (cta || (objective === "OUTCOME_LEADS" ? "SIGN_UP" : "LEARN_MORE")).replace(/_/g, " ").toLowerCase();
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function domainHint(objective: string, link: string, whatsappNumber?: string): string {
  if (objective === "WHATSAPP") return whatsappNumber ? `WhatsApp · ${whatsappNumber}` : "WhatsApp";
  if (objective === "OUTCOME_LEADS") return "Instant lead form";
  try {
    if (link) return new URL(link).hostname.replace(/^www\./, "");
  } catch { /* ignore invalid link during typing */ }
  return "yourwebsite.com";
}

/** Realistic live Facebook Feed, Instagram Feed, Stories/Reels, and official Meta iframe ad preview. */
export function MetaAdPreview({
  adAccountId, pageId, pageName, instagramActorId, instagramUsername, objective,
  mediaKind, previewUrl, thumbnailUrl, imageName, videoName,
  primaryText, headline, description, callToAction, link, whatsappNumber,
  imageHash, videoId, leadFormId, compact = false,
}: {
  adAccountId: string;
  pageId: string;
  pageName?: string;
  instagramActorId?: string;
  instagramUsername?: string;
  objective: string;
  mediaKind: "image" | "video";
  previewUrl?: string;
  thumbnailUrl?: string;
  imageName?: string;
  videoName?: string;
  primaryText: string;
  headline: string;
  description: string;
  callToAction: string;
  link: string;
  whatsappNumber?: string;
  imageHash?: string;
  videoId?: string;
  leadFormId?: string;
  compact?: boolean;
}) {
  const [surface, setSurface] = useState<"fb_feed" | "ig_feed" | "stories" | "meta_iframe">("fb_feed");
  const [iframeState, setIframeState] = useState<{ loading: boolean; url: string | null; error: string | null }>({ loading: false, url: null, error: null });
  const [metaFmt, setMetaFmt] = useState<"DESKTOP_FEED_STANDARD" | "MOBILE_FEED_STANDARD" | "INSTAGRAM_STANDARD">("MOBILE_FEED_STANDARD");

  const brandName = pageName || "Your Facebook Page";
  const igHandle = instagramUsername || brandName.toLowerCase().replace(/[^a-z0-9._]+/g, "") || "yourbrand";
  const initial = (brandName.trim()[0] || "A").toUpperCase();
  const ctaText = ctaLabelForPreview(objective, callToAction);
  const displayHeadline = headline.trim() || (objective === "WHATSAPP" ? `Chat with ${brandName}` : "Your headline here");
  const displayDesc = description.trim();
  const displayCopy = primaryText.trim() || "Write primary text to see your message above the photo or video.";
  const displayDomain = domainHint(objective, link, whatsappNumber);
  const canFetchOfficial = Boolean(adAccountId && pageId && (imageHash || videoId));

  async function loadOfficialPreview(fmt = metaFmt) {
    if (!canFetchOfficial) {
      setIframeState({ loading: false, url: null, error: "Select a Page and upload/pick an image or video first." });
      return;
    }
    setIframeState({ loading: true, url: null, error: null });
    try {
      const r = await api.post<{ iframe_url: string }>("/meta/preview", {
        ad_account_id: adAccountId,
        ad_format: fmt,
        campaign: { objective },
        lead_form_id: leadFormId || undefined,
        creative: {
          page_id: pageId,
          instagram_actor_id: instagramActorId || undefined,
          image_hash: imageHash || undefined,
          video_id: mediaKind === "video" ? (videoId || undefined) : undefined,
          thumbnail_url: thumbnailUrl || undefined,
          primary_text: primaryText,
          headline,
          description,
          call_to_action: callToAction,
          link,
        },
      });
      setIframeState({ loading: false, url: r.iframe_url, error: null });
    } catch (e) {
      setIframeState({ loading: false, url: null, error: e instanceof Error ? e.message : "Could not load Meta official preview." });
    }
  }

  const renderMedia = (aspectClass: string, darkFallback = false) => {
    const imgSrc = mediaKind === "image" ? (previewUrl || thumbnailUrl) : thumbnailUrl;
    if (mediaKind === "video") {
      if (previewUrl) {
        return (
          <video
            key={previewUrl}
            src={previewUrl}
            poster={thumbnailUrl || undefined}
            controls
            playsInline
            className={`w-full bg-black object-contain ${aspectClass}`}
          />
        );
      }
      if (thumbnailUrl) {
        return (
          <div className={`relative w-full overflow-hidden bg-black ${aspectClass}`}>
            <img src={thumbnailUrl} alt={videoName || "Video thumbnail"} className="h-full w-full object-cover opacity-90" />
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/30 text-white">
              <span className="flex size-11 items-center justify-center rounded-full bg-black/65 ring-2 ring-white/80">
                <Play className="ml-0.5 size-5 fill-white" />
              </span>
              <span className="mt-1.5 rounded bg-black/70 px-2 py-0.5 text-[10px] font-medium">
                {videoName || "Video on Meta"}
              </span>
            </div>
          </div>
        );
      }
      return (
        <div className={`flex w-full flex-col items-center justify-center gap-1.5 px-4 text-center ${aspectClass} ${darkFallback ? "bg-slate-900 text-slate-300" : "bg-slate-100 text-ink-3"}`}>
          <Video className="size-8 opacity-75" />
          <p className="text-xs font-medium">{videoId ? (videoName || "Video uploaded on Meta (playable once synced/loaded)") : "Upload or pick a video to preview"}</p>
        </div>
      );
    }

    if (imgSrc) {
      return <img src={imgSrc} alt={imageName || "Ad image"} className={`w-full bg-slate-100 object-cover ${aspectClass}`} />;
    }
    return (
      <div className={`flex w-full flex-col items-center justify-center gap-1.5 px-4 text-center ${aspectClass} ${darkFallback ? "bg-slate-900 text-slate-300" : "bg-slate-100 text-ink-3"}`}>
        <ImageIcon className="size-8 opacity-75" />
        <p className="text-xs font-medium">{imageHash ? (imageName || "Image on Meta") : "Upload or pick a photo to preview"}</p>
      </div>
    );
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-line/80 bg-slate-50/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-2">
          <Eye className="size-3.5" /> Ad preview
        </p>
        <div className="inline-flex flex-wrap rounded-lg bg-white p-0.5 text-[11px] ring-1 ring-line">
          {([
            ["fb_feed", "FB Feed"],
            ["ig_feed", "IG Feed"],
            ["stories", "Reels / Story"],
            ...(!compact ? [["meta_iframe", "Meta Live"]] : []),
          ] as [typeof surface, string][]).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setSurface(k);
                if (k === "meta_iframe" && !iframeState.url && !iframeState.loading && canFetchOfficial) {
                  void loadOfficialPreview(metaFmt);
                }
              }}
              className={`rounded-md px-2 py-1 font-semibold transition ${
                surface === k ? "bg-brand-600 text-white" : "text-ink-2 hover:text-ink"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {surface === "fb_feed" ? (
        <div className="overflow-hidden rounded-xl bg-white text-left shadow-sm ring-1 ring-line/80">
          <div className="flex items-center gap-2.5 px-3 py-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-bold text-white">
              {initial}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-ink">{brandName}</p>
              <p className="flex items-center gap-1 text-[11px] text-ink-3">
                <span>Sponsored</span> · <Globe className="size-2.5" />
              </p>
            </div>
          </div>
          <p className={`whitespace-pre-wrap px-3 pb-2.5 text-xs ${primaryText.trim() ? "text-ink" : "italic text-ink-3"}`}>
            {displayCopy}
          </p>
          {renderMedia(compact ? "max-h-56" : "max-h-72")}
          <div className="flex items-center justify-between gap-2 border-t border-line/70 bg-slate-50 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[10px] font-semibold uppercase tracking-wide text-ink-3">{displayDomain}</p>
              <p className="truncate text-xs font-bold text-ink">{displayHeadline}</p>
              {displayDesc ? <p className="truncate text-[11px] text-ink-3">{displayDesc}</p> : null}
            </div>
            <span className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-bold ${
              objective === "WHATSAPP" ? "bg-emerald-600 text-white" : "bg-slate-200 text-ink"
            }`}>
              {objective === "WHATSAPP" ? <MessageCircle className="size-3" /> : null}
              {ctaText}
            </span>
          </div>
          <div className="flex items-center justify-around border-t border-line/60 px-3 py-1.5 text-[11px] font-medium text-ink-3">
            <span className="inline-flex items-center gap-1"><ThumbsUp className="size-3" /> Like</span>
            <span className="inline-flex items-center gap-1"><MessageCircle className="size-3" /> Comment</span>
            <span className="inline-flex items-center gap-1"><Share2 className="size-3" /> Share</span>
          </div>
        </div>
      ) : null}

      {surface === "ig_feed" ? (
        <div className="overflow-hidden rounded-xl bg-white text-left shadow-sm ring-1 ring-line/80">
          <div className="flex items-center gap-2.5 px-3 py-2">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-amber-500 via-rose-500 to-purple-600 p-0.5">
              <div className="flex h-full w-full items-center justify-center rounded-full bg-white text-xs font-bold text-ink">
                {initial}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-ink">@{igHandle}</p>
              <p className="text-[10px] text-ink-3">Sponsored</p>
            </div>
          </div>
          {renderMedia(compact ? "aspect-square max-h-56" : "aspect-square max-h-72")}
          <div className="flex items-center justify-between bg-brand-600 px-3 py-2 text-xs font-semibold text-white">
            <span className="truncate">{ctaText}</span>
            <span>&rsaquo;</span>
          </div>
          <div className="space-y-1 px-3 py-2">
            <div className="flex items-center gap-3 text-ink-2">
              <Heart className="size-4" />
              <MessageCircle className="size-4" />
              <Share2 className="size-4" />
            </div>
            <p className="text-xs text-ink">
              <span className="font-bold">{igHandle}</span>{" "}
              <span className={primaryText.trim() ? "text-ink" : "italic text-ink-3"}>{displayCopy}</span>
            </p>
          </div>
        </div>
      ) : null}

      {surface === "stories" ? (
        <div className="relative mx-auto aspect-[9/16] max-h-80 w-full max-w-[220px] overflow-hidden rounded-2xl bg-slate-950 text-white shadow-md">
          <div className="absolute inset-0 flex items-center justify-center">
            {renderMedia("h-full max-h-none", true)}
          </div>
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/70 to-transparent p-2.5">
            <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[10px] font-bold text-white">
              {initial}
            </div>
            <div className="min-w-0">
              <p className="truncate text-[11px] font-semibold">{brandName}</p>
              <p className="text-[9px] text-white/75">Sponsored</p>
            </div>
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 space-y-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-3 pt-8 text-center">
            <p className="line-clamp-2 text-[11px] text-white/95">{displayCopy}</p>
            <span className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[11px] font-bold text-slate-900 shadow">
              {ctaText}
            </span>
          </div>
        </div>
      ) : null}

      {surface === "meta_iframe" ? (
        <div className="space-y-2 rounded-xl bg-white p-2.5 ring-1 ring-line/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Select
              aria-label="Official Meta preview format"
              value={metaFmt}
              onChange={(e) => {
                const nextFmt = e.target.value as typeof metaFmt;
                setMetaFmt(nextFmt);
                if (canFetchOfficial) void loadOfficialPreview(nextFmt);
              }}
            >
              <option value="MOBILE_FEED_STANDARD">Facebook Mobile Feed</option>
              <option value="DESKTOP_FEED_STANDARD">Facebook Desktop Feed</option>
              <option value="INSTAGRAM_STANDARD">Instagram Feed</option>
            </Select>
            <Button size="sm" variant="secondary" loading={iframeState.loading} onClick={() => void loadOfficialPreview(metaFmt)}>
              Refresh from Meta
            </Button>
          </div>
          {iframeState.loading ? (
            <p className="flex items-center gap-2 py-6 text-xs text-ink-3">
              <Loader2 className="size-4 animate-spin" /> Requesting official ad preview from Meta...
            </p>
          ) : iframeState.error ? (
            <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">{iframeState.error}</p>
          ) : iframeState.url ? (
            <div className="space-y-1.5">
              <iframe
                title="Official Meta Ad Preview"
                src={iframeState.url}
                className="h-80 w-full rounded-lg border border-line/60 bg-white"
              />
              <p className="text-[10px] text-ink-3">
                If Meta&apos;s frame looks blank, a browser ad blocker may be blocking facebook.com preview frames — use FB Feed / IG Feed tabs above.
              </p>
            </div>
          ) : (
            <p className="py-4 text-center text-xs text-ink-3">Upload or pick media, then press Refresh from Meta.</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
