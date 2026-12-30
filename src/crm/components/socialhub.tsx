// SocialHub building blocks: platform badges, honest metric values (synced / estimated / unavailable), small charts.
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { BRIGHT, type BrightColor } from "./ui/bright";
import { Database, Facebook, Globe, Instagram, Linkedin, Youtube } from "lucide-react";

export type Metric = { state: "synced" | "estimated" | "unavailable"; value: number | null; note?: string };

export const PLATFORM_META: Record<string, { label: string; color: string; bg: string; icon: ReactNode }> = {
  facebook: { label: "Facebook", color: "#1877f2", bg: "bg-blue-50 text-blue-700 ring-blue-200", icon: <Facebook className="size-3.5" aria-hidden /> },
  instagram: { label: "Instagram", color: "#e1306c", bg: "bg-pink-50 text-pink-700 ring-pink-200", icon: <Instagram className="size-3.5" aria-hidden /> },
  linkedin: { label: "LinkedIn", color: "#0a66c2", bg: "bg-sky-50 text-sky-700 ring-sky-200", icon: <Linkedin className="size-3.5" aria-hidden /> },
  google_ads: { label: "YouTube / Google Ads", color: "#ea4335", bg: "bg-red-50 text-red-700 ring-red-200", icon: <Youtube className="size-3.5" aria-hidden /> },
  youtube: { label: "YouTube", color: "#ff0000", bg: "bg-red-50 text-red-700 ring-red-200", icon: <Youtube className="size-3.5" aria-hidden /> },
  website_form: { label: "Website", color: "#64748b", bg: "bg-slate-100 text-slate-700 ring-slate-200", icon: <Globe className="size-3.5" aria-hidden /> },
  other: { label: "Other", color: "#94a3b8", bg: "bg-slate-100 text-slate-700 ring-slate-200", icon: <Database className="size-3.5" aria-hidden /> },
};
export const platformMeta = (p: string) => PLATFORM_META[p] ?? PLATFORM_META.other;

export function PlatformBadge({ platform, label }: { platform: string; label?: string }) {
  const m = platformMeta(platform);
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${m.bg}`}>
      {m.icon}
      {label ?? m.label}
    </span>
  );
}

export function money(value: number | null | undefined, currency: string | null = "INR"): string {
  if (value === null || value === undefined) return "—";
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: currency || "INR", maximumFractionDigits: value >= 1000 ? 0 : 2 }).format(value);
  } catch {
    return `${currency ?? ""} ${value.toLocaleString("en-IN")}`;
  }
}

const STATE_TAG: Record<Metric["state"], { text: string; cls: string }> = {
  synced: { text: "Synced", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  estimated: { text: "Estimated", cls: "bg-amber-50 text-amber-800 ring-amber-200" },
  unavailable: { text: "Unavailable", cls: "bg-slate-100 text-slate-500 ring-slate-200" },
};

/** A KPI tile that says where its number comes from. */
export function MetricTile({ to, title, ...rest }: Parameters<typeof TileBody>[0] & { to?: string; title?: string }) {
  if (!to) return <TileBody {...rest} />;
  return (
    <Link to={to} title={title ?? `Open the ${rest.label.toLowerCase()} details`}
      className="block min-w-0 rounded-xl transition hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 [&>div]:h-full">
      <TileBody {...rest} />
    </Link>
  );
}

function TileBody({ label, metric, format = "number", currency, hint, icon, sourceTag = true, color }: {
  label: string;
  metric: Metric | undefined;
  format?: "number" | "money" | "percent";
  currency?: string | null;
  hint?: ReactNode;
  icon?: ReactNode;
  sourceTag?: boolean;
  /** a bright box with white text */
  color?: BrightColor;
}) {
  const m = metric ?? { state: "unavailable" as const, value: null };
  const shown = m.value === null ? "—"
    : format === "money" ? money(m.value, currency)
      : format === "percent" ? `${m.value}%`
        : m.value.toLocaleString("en-IN");
  const tag = STATE_TAG[m.state];
  if (color) {
    return (
      <div className={`min-w-0 rounded-xl p-2.5 text-white shadow-md flex flex-col min-h-[104px] ${BRIGHT[color]}`}>
        <div className="flex items-start justify-between gap-1">
          <p className="min-w-0 text-[10px] font-bold uppercase leading-tight tracking-wide text-white/90">{label}</p>
          {icon ? <span className="shrink-0 rounded-md bg-white/20 p-1 text-white [&>svg]:size-3.5">{icon}</span> : null}
        </div>
        <p className={`mt-1 truncate font-display text-2xl font-extrabold tracking-tight ${m.state === "unavailable" ? "text-white/60" : "text-white"}`}>{shown}</p>
        <div className="mt-auto flex flex-wrap items-center gap-1 pt-1" title={String(m.note ?? hint ?? "")}>
          {sourceTag && m.state !== "synced" ? <span className="rounded-full bg-white/20 px-1.5 py-px text-[9px] font-bold text-white ring-1 ring-inset ring-white/30">{tag.text}</span> : null}
          <span className="line-clamp-2 text-[10px] leading-snug text-white/85">{m.note ?? hint}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-line/90 bg-surface p-4 shadow-card flex flex-col justify-between min-h-[112px]">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-wider text-ink-3">{label}</p>
        {icon ? <span className="text-ink-3">{icon}</span> : null}
      </div>
      <p className={`mt-2 font-display text-2xl font-extrabold tracking-tight ${m.state === "unavailable" ? "text-slate-300" : "text-ink"}`}>{shown}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {sourceTag && m.state !== "synced" ? <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ring-1 ring-inset ${tag.cls}`}>{tag.text}</span> : null}
        <span className="text-[11px] text-ink-3 leading-snug">{m.note ?? hint}</span>
      </div>
    </div>
  );
}

/** Stacked daily bars (leads by date, per platform). */
export function StackedBars({ rows, keys, height = 160, labels }: { rows: Record<string, number | string>[]; keys: string[]; height?: number; labels?: Record<string, string> }) {
  const max = Math.max(1, ...rows.map((r) => keys.reduce((s, k) => s + Number(r[k] || 0), 0)));
  return (
    <div>
      <div className="flex items-end gap-[2px]" style={{ height }}>
        {rows.map((r) => {
          const total = keys.reduce((s, k) => s + Number(r[k] || 0), 0);
          return (
            <div key={String(r.date)} className="group relative flex h-full flex-1 flex-col-reverse" title={`${r.date}: ${total} lead${total === 1 ? "" : "s"}`}>
              {keys.map((k) => {
                const v = Number(r[k] || 0);
                return v ? <div key={k} style={{ height: `${(v / max) * 100}%`, background: platformMeta(k).color }} className="w-full first:rounded-b-sm last:rounded-t-sm" /> : null;
              })}
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] text-ink-3">
        <span>{String(rows[0]?.date ?? "")}</span>
        <span>{String(rows[rows.length - 1]?.date ?? "")}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-3">
        {keys.map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5 text-[11px] text-ink-2">
            <span className="size-2.5 rounded-sm" style={{ background: platformMeta(k).color }} />
            {labels?.[k] ?? platformMeta(k).label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Daily spend as an area line. */
export function SpendLine({ rows, currency, height = 150 }: { rows: { date: string; spend: number }[]; currency: string | null; height?: number }) {
  const w = 600;
  const max = Math.max(1, ...rows.map((r) => r.spend));
  const pts = rows.map((r, i) => [rows.length === 1 ? w / 2 : (i / (rows.length - 1)) * w, height - (r.spend / max) * (height - 10)] as const);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const total = rows.reduce((s, r) => s + r.spend, 0);
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${height}`} className="w-full" style={{ height }} preserveAspectRatio="none">
        <path d={`${line} L${w},${height} L0,${height} Z`} fill="rgba(234,88,12,0.12)" />
        <path d={line} fill="none" stroke="#ea580c" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-1.5 flex justify-between text-[10px] text-ink-3">
        <span>{rows[0]?.date}</span>
        <span className="font-semibold text-ink-2">Total {money(total, currency)} · peak {money(max, currency)}/day</span>
        <span>{rows[rows.length - 1]?.date}</span>
      </div>
    </div>
  );
}

/** Horizontal funnel. */
export function Funnel({ steps, labels }: { steps: { stage: string; count: number }[]; labels: Record<string, string> }) {
  const top = Math.max(1, steps[0]?.count ?? 1);
  return (
    <div className="space-y-1.5">
      {steps.map((s, i) => {
        const pct = (s.count / top) * 100;
        const prev = i ? steps[i - 1].count : null;
        return (
          <div key={s.stage} className="flex items-center gap-3">
            <span className="w-28 shrink-0 text-xs font-semibold text-ink-2">{labels[s.stage] ?? s.stage}</span>
            <div className="relative h-6 flex-1 rounded-md bg-slate-100">
              <div className="h-full rounded-md bg-gradient-to-r from-brand-500 to-brand-400" style={{ width: `${Math.max(pct, s.count ? 2 : 0)}%` }} />
              <span className="absolute inset-y-0 left-2 flex items-center text-[11px] font-bold text-ink">{s.count.toLocaleString("en-IN")}</span>
            </div>
            <span className="w-12 shrink-0 text-right text-[11px] text-ink-3">{prev ? `${Math.round((s.count / prev) * 100)}%` : ""}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Shown while the SocialHub SQL has not been run. */
export function NotReadyNotice({ className = "" }: { className?: string }) {
  return (
    <div className={`rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 ${className}`}>
      <b>Database update needed.</b> Run <code className="rounded bg-white/70 px-1">supabase/migrations/20261216000000_crm_socialhub.sql</code> in
      the Supabase SQL editor to turn on campaigns, automations, the inbox, ad attribution and revenue on leads.
    </div>
  );
}
