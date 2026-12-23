// Who an ad set / ad group targets, in plain words, from the targeting the platform sync stored (crm_ad_sets.targeting):
// Meta (places, age, gender, interests and other detailed targeting, audiences, languages, placements) and Google Ads
// (keywords, negative keywords, match type). Only what the platform reported is shown; nothing is guessed.

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface TargetLine { label: string; values: string[]; tone?: "exclude" }

const names = (list: unknown): string[] =>
  Array.isArray(list) ? list.map((x) => (x && typeof x === "object" ? String((x as Any).name ?? (x as Any).address_string ?? (x as Any).key ?? (x as Any).id ?? "") : String(x))).filter(Boolean) : [];

const DETAILED: Record<string, string> = {
  interests: "Interests", behaviors: "Behaviours", life_events: "Life events", industries: "Industries",
  work_positions: "Job titles", work_employers: "Employers", education_schools: "Schools", education_majors: "Fields of study",
  education_statuses: "Education", family_statuses: "Family", income: "Income", user_adclusters: "Interests",
  relationship_statuses: "Relationship", interested_in: "Interested in",
};

function places(geo: Any | undefined): string[] {
  if (!geo) return [];
  const out = [
    ...(Array.isArray(geo.countries) ? geo.countries.map(String) : []),
    ...names(geo.country_groups),
    ...names(geo.regions),
    ...(Array.isArray(geo.cities) ? geo.cities.map((c: Any) => `${c.name ?? c.key}${c.radius ? ` (+${c.radius} ${c.distance_unit === "mile" ? "mi" : "km"})` : ""}`) : []),
    ...names(geo.zips),
    ...names(geo.geo_markets),
    ...names(geo.electoral_districts),
    ...(Array.isArray(geo.custom_locations)
      ? geo.custom_locations.map((c: Any) => `${c.name ?? c.address_string ?? `${c.latitude}, ${c.longitude}`}${c.radius ? ` (+${c.radius} ${c.distance_unit === "mile" ? "mi" : "km"})` : ""}`)
      : []),
    ...names(geo.places),
  ];
  return out.filter(Boolean);
}

function detailed(spec: unknown): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (k: string, v: string[]) => { if (v.length) out.set(DETAILED[k] ?? k, [...(out.get(DETAILED[k] ?? k) ?? []), ...v]); };
  for (const group of Array.isArray(spec) ? spec : spec && typeof spec === "object" ? [spec] : []) {
    for (const [k, v] of Object.entries(group as Any)) if (DETAILED[k]) add(k, names(v));
  }
  return out;
}

const POSITION: Record<string, string> = {
  feed: "Feed", right_hand_column: "Right column", marketplace: "Marketplace", video_feeds: "Video feeds", story: "Stories",
  search: "Search", instream_video: "In-stream video", facebook_reels: "Reels", stream: "Feed", explore: "Explore",
  explore_home: "Explore home", reels: "Reels", profile_feed: "Profile feed", ig_search: "Search",
};

export function targetingLines(t: Any | null | undefined, provider: string): TargetLine[] {
  if (!t || typeof t !== "object") return [];
  const lines: TargetLine[] = [];
  const push = (label: string, values: string[], tone?: "exclude") => { if (values.length) lines.push({ label, values, ...(tone ? { tone } : {}) }); };

  if (provider === "google_ads") {
    push("Keywords", names(t.keywords));
    if (t.match_type) push("Match type", [String(t.match_type).toLowerCase().replace(/_/g, " ")]);
    push("Negative keywords", names(t.negative_keywords), "exclude");
    if (t.type) push("Ad group type", [String(t.type).toLowerCase().replace(/_/g, " ")]);
    return lines;
  }

  push("Places", places(t.geo_locations));
  if (Array.isArray(t.geo_locations?.location_types) && t.geo_locations.location_types.length) {
    push("Who", [t.geo_locations.location_types.includes("recent") ? "People living in or recently in these places" : "People living in these places"]);
  }
  push("Excluded places", places(t.excluded_geo_locations), "exclude");
  if (t.age_min || t.age_max) push("Age", [`${t.age_min ?? 18} – ${Number(t.age_max) >= 65 || !t.age_max ? "65+" : t.age_max}`]);
  const g = Array.isArray(t.genders) ? t.genders.map(Number) : [];
  push("Gender", [g.length === 1 ? (g[0] === 1 ? "Men" : "Women") : "All"]);
  for (const [label, values] of detailed([...(Array.isArray(t.flexible_spec) ? t.flexible_spec : []), { interests: t.interests, behaviors: t.behaviors }])) push(label, [...new Set(values)]);
  for (const [label, values] of detailed(t.exclusions)) push(`Excluded ${label.toLowerCase()}`, values, "exclude");
  push("Custom audiences", names(t.custom_audiences));
  push("Excluded audiences", names(t.excluded_custom_audiences), "exclude");
  if (Array.isArray(t.locales) && t.locales.length) push("Languages", [`${t.locales.length} language${t.locales.length > 1 ? "s" : ""} chosen`]);
  if (t.targeting_automation?.advantage_audience === 1) push("Advantage+ audience", ["On: Meta may reach beyond these settings"]);
  const plat = names(t.publisher_platforms);
  if (plat.length) {
    const pos = [...names(t.facebook_positions), ...names(t.instagram_positions)].map((p) => POSITION[p] ?? p.replace(/_/g, " "));
    push("Placements", [plat.map((p) => p.replace(/_/g, " ")).join(", "), ...(pos.length ? [[...new Set(pos)].join(", ")] : [])]);
  } else if (lines.length) {
    push("Placements", ["Advantage+ (automatic)"]);
  }
  return lines;
}

/** One short line for a list row: places · age · gender · first interests / keywords. */
export function targetingShort(t: Any | null | undefined, provider: string): string {
  const lines = targetingLines(t, provider);
  const pick = (label: string, n = 3) => {
    const l = lines.find((x) => x.label === label);
    return l ? `${l.values.slice(0, n).join(", ")}${l.values.length > n ? ` +${l.values.length - n}` : ""}` : "";
  };
  if (provider === "google_ads") return pick("Keywords", 5);
  return [pick("Places"), pick("Age", 1), pick("Gender", 1) === "All" ? "" : pick("Gender", 1), pick("Interests", 4)].filter(Boolean).join(" · ");
}
