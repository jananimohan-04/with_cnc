// Which leads came from which Excel / CSV file or Google Sheet (the "Sheet" filter of Leads and the Sales Pipeline).
// An import does not write its name on the leads, but it saves one line in the import history right after it (file name,
// person, time). So a lead belongs to the first import line of the same person after the lead was made.

export interface ImportLine { filename: string; created_by: string | null; created_at: string; imported_rows: number }
export interface SheetLead {
  id: string; created_by: string | null; created_at: string; source: string; external_id: string | null; archived_at?: string | null;
}
export interface SheetFile {
  /** the file name as saved, or ANY_OTHER */
  key: string;
  label: string;
  /** the active leads of it */
  count: number;
  lead_ids: string[];
}

/** Filter value: every lead that came from any sheet or file. */
export const ANY_SHEET = '__any';
/** Leads that came in with a list, where the list's name was not saved. */
export const OTHER_SHEET = '__other';
/** The history line is written when the import ends; the longest one takes a few minutes. */
const WINDOW_MS = 15 * 60_000;

export function sheetLabel(filename: string): string {
  const g = filename.match(/^Google Sheet: ?(.+)$/);
  return g ? `${g[1]} (Google Sheet)` : filename;
}

export function sheetFiles(imports: ImportLine[], leads: SheetLead[]): SheetFile[] {
  const byPerson = new Map<string, { at: number; name: string }[]>();
  for (const i of imports) {
    if (!i.created_by || !(i.imported_rows > 0)) continue;
    const list = byPerson.get(i.created_by) ?? [];
    list.push({ at: Date.parse(i.created_at), name: i.filename });
    byPerson.set(i.created_by, list);
  }
  for (const list of byPerson.values()) list.sort((a, b) => a.at - b.at);

  const files = new Map<string, SheetFile>();
  for (const l of leads) {
    // no person: it came straight from Facebook, a web form ...; 'manual': typed in
    if (!l.created_by || l.source === 'manual') continue;
    const at = Date.parse(l.created_at);
    const line = byPerson.get(l.created_by)?.find((i) => i.at >= at);
    const key = line && line.at - at <= WINDOW_MS ? line.name
      : l.source === 'csv_import' || (l.external_id ?? '').trim() ? OTHER_SHEET : '';
    if (!key) continue;
    const f = files.get(key) ?? { key, label: key === OTHER_SHEET ? 'Other imported list' : sheetLabel(key), count: 0, lead_ids: [] };
    f.lead_ids.push(l.id);
    if (!l.archived_at) f.count += 1;
    files.set(key, f);
  }
  return [...files.values()].sort((a, b) => Number(a.key === OTHER_SHEET) - Number(b.key === OTHER_SHEET) || a.label.localeCompare(b.label));
}

/** The leads of the chosen sheets. */
export function leadsOfSheets(files: SheetFile[], chosen: string[]): Set<string> {
  const any = chosen.includes(ANY_SHEET);
  return new Set(files.filter((f) => any || chosen.includes(f.key)).flatMap((f) => f.lead_ids));
}
