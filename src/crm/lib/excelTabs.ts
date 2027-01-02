// Import leads from an Excel workbook with several tabs: the tabs that hold leads are joined into one list.
export interface Tab { name: string; rows: string[][] }

/** The column that tells which tab a row came from (read as the campaign when there is no campaign column). */
export const TAB_COLUMN = 'Sheet tab';

const key = (h: string) => h.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Tabs may have different columns or another order: the same heading is one column. Tabs without a heading row of leads
 * are left out; when no tab has one, the first tab that has rows is read as it is, so the columns can be chosen by hand.
 */
export function joinTabs(tabs: Tab[], isLeadHeader: (headers: string[]) => boolean): { head: string[]; rows: string[][]; used: { name: string; rows: number }[]; left: string[] } {
  const filled = tabs.map((t) => ({ name: t.name, rows: t.rows.filter((r) => r.some((c) => String(c ?? '').trim())) }));
  let take = filled.filter((t) => t.rows.length > 1 && isLeadHeader(t.rows[0]));
  if (!take.length) take = filled.filter((t) => t.rows.length > 1).slice(0, 1);

  const head: string[] = [];
  const at = new Map<string, number>();
  const rows: { cells: string[]; tab: string }[] = [];
  for (const t of take) {
    const seen = new Map<string, number>();
    const width = Math.max(...t.rows.map((r) => r.length));
    const places = Array.from({ length: width }, (_, i) => {
      const h = (t.rows[0][i] ?? '').trim();
      // the same heading twice in one tab (or none) keeps its own column
      const n = (seen.get(key(h)) ?? 0) + 1;
      seen.set(key(h), n);
      const k = `${key(h)}#${n}`;
      if (!at.has(k)) { at.set(k, head.length); head.push(h); }
      return at.get(k) as number;
    });
    for (const r of t.rows.slice(1)) {
      const cells: string[] = [];
      r.forEach((c, i) => { cells[places[i]] = c ?? ''; });
      rows.push({ cells, tab: t.name });
    }
  }
  const withTab = take.length > 1;
  const full = rows.map((r) => {
    const line = Array.from({ length: head.length }, (_, i) => r.cells[i] ?? '');
    return withTab ? [...line, r.tab] : line;
  });
  return {
    head: withTab ? [...head, TAB_COLUMN] : head, rows: full,
    used: take.map((t) => ({ name: t.name, rows: t.rows.length - 1 })),
    left: filled.filter((t) => !take.includes(t)).map((t) => t.name),
  };
}
