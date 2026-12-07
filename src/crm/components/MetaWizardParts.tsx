// Parts of the Meta campaign wizard: the place picker (every kind of place Meta's own targeting search knows: countries,
// states, districts, cities with a radius, areas / localities, PIN codes, and any address with a radius) and the ad
// account's billing state with the link to Meta's payment page.
import { useEffect, useState } from "react";
import { CreditCard, ExternalLink, Loader2, MapPin, Search, X } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { Button, Input, Select } from "./ui/primitives";

export interface GeoPlace { key: string; name: string; type: string; country_code: string | null; country_name?: string | null; region?: string | null; primary_city?: string | null; radius?: number }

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
                {RADII.map((r) => <option key={r} value={r}>+{r} km</option>)}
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

/** The geo_locations object Meta expects, from the picker's values. */
export function geoLocations(countries: string, places: GeoPlace[]) {
  const geo: Record<string, unknown[]> = {};
  const codes = list(countries);
  if (codes.length) geo.countries = codes;
  for (const p of places) {
    const plural = KINDS[p.type]?.plural;
    if (!plural || plural === "countries") continue;
    const item = p.type === "address" ? { address_string: p.key, radius: p.radius || 5 }
      : p.type === "country_group" ? p.key
      : { key: p.key, ...(p.type === "city" && p.radius ? { radius: p.radius } : {}) };
    (geo[plural] ??= []).push(item);
  }
  return geo;
}

export function placesSummary(countries: string, places: GeoPlace[]) {
  return [...list(countries).map((c) => `${c} (whole country)`), ...places.map((p) => `${p.name}${(p.type === "city" || p.type === "address") && p.radius ? ` +${p.radius} km` : ""}`)].join(", ") || "—";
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
