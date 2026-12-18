// "Added" date filter on the Leads page: presets in the user's own time zone, turned into ISO limits for the API.

export const CREATED_PRESETS = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last7", label: "Last 7 days" },
  { value: "last30", label: "Last 30 days" },
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "custom", label: "Custom dates…" },
] as const;

const day = (y: number, m: number, d: number) => new Date(y, m, d);

/** A YYYY-MM-DD input value as a local date, or null. */
function parseDay(v: string | null): Date | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [y, m, d] = v.split("-").map(Number);
  return day(y, m - 1, d);
}

/** created_from (start of the first day) and created_to (end of the last day) for a preset or custom dates. */
export function createdRange(preset: string, from: string | null, to: string | null): { from?: string; to?: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  let start: Date | null = null;
  let end: Date | null = null; // exclusive: the day after the last one
  switch (preset) {
    case "today": start = day(y, m, d); end = day(y, m, d + 1); break;
    case "yesterday": start = day(y, m, d - 1); end = day(y, m, d); break;
    case "last7": start = day(y, m, d - 6); end = day(y, m, d + 1); break;
    case "last30": start = day(y, m, d - 29); end = day(y, m, d + 1); break;
    case "this_month": start = day(y, m, 1); end = day(y, m + 1, 1); break;
    case "last_month": start = day(y, m - 1, 1); end = day(y, m, 1); break;
    case "custom": {
      start = parseDay(from);
      const last = parseDay(to);
      end = last ? day(last.getFullYear(), last.getMonth(), last.getDate() + 1) : null;
      break;
    }
    default: return {};
  }
  return {
    from: start ? start.toISOString() : undefined,
    to: end ? new Date(end.getTime() - 1).toISOString() : undefined,
  };
}

export function createdLabel(preset: string, from: string | null, to: string | null): string {
  if (preset !== "custom") return CREATED_PRESETS.find((p) => p.value === preset)?.label ?? preset;
  if (from && to) return `${from} to ${to}`;
  if (from) return `from ${from}`;
  if (to) return `until ${to}`;
  return "Custom dates";
}
