// Legal: dates and the lists behind the forms (no database here, so it can be tested on its own).

export type LegalArea = 'agreements' | 'documents' | 'due-dates' | 'cases';
export type LegalRow = Record<string, unknown> & { id: string; name: string };

const pad = (n: number) => String(n).padStart(2, '0');
export const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayIso = () => isoOf(new Date());

/** 2026-12-31 -> 31-12-2026 */
export const showDate = (iso: unknown) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('-') : '');

/** Whole days from today to a date; negative when it has passed. */
export function daysLeft(iso: string, today = todayIso()): number {
  const at = (s: string) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((at(iso) - at(today)) / 86400000);
}

export type Urgency = 'past' | 'soon' | 'later';
/** past = the date is over, soon = within 30 days. */
export const urgencyOf = (days: number): Urgency => (days < 0 ? 'past' : days <= 30 ? 'soon' : 'later');
export function leftText(days: number): string {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return days < 0 ? `${-days} days ago` : `In ${days} days`;
}

/** The usual filings of a company in India, offered in one step on the Due Dates page. */
export const USUAL_FILINGS: { name: string; kind: string; day: number; month?: number; repeat_every: 'Monthly' | 'Yearly' }[] = [
  { name: 'TDS payment', kind: 'TDS', day: 7, repeat_every: 'Monthly' },
  { name: 'GSTR-1 filing', kind: 'GST', day: 11, repeat_every: 'Monthly' },
  { name: 'PF payment and return', kind: 'PF', day: 15, repeat_every: 'Monthly' },
  { name: 'ESI payment', kind: 'ESI', day: 15, repeat_every: 'Monthly' },
  { name: 'GSTR-3B filing', kind: 'GST', day: 20, repeat_every: 'Monthly' },
  { name: 'GSTR-9 yearly return', kind: 'GST', day: 31, month: 12, repeat_every: 'Yearly' },
];

/** The next time a usual filing is due, today included. */
export function nextDue(f: { day: number; month?: number }, today = todayIso()): string {
  const [y, m, d] = today.split('-').map(Number);
  if (f.month) return `${m > f.month || (m === f.month && d > f.day) ? y + 1 : y}-${pad(f.month)}-${pad(f.day)}`;
  if (d <= f.day) return `${y}-${pad(m)}-${pad(f.day)}`;
  return m === 12 ? `${y + 1}-01-${pad(f.day)}` : `${y}-${pad(m + 1)}-${pad(f.day)}`;
}

/** One line of the Due Dates page: its own due date, or a date taken from another Legal page. */
export interface DueLine { key: string; area: LegalArea; id: string; name: string; what: string; date: string; done_on: string | null; row: LegalRow }

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
/** The dates that need somebody: agreements ending, documents expiring, cases to answer or attend, and the due dates. */
export function dueLines(rows: Partial<Record<LegalArea, LegalRow[]>>): DueLine[] {
  const out: DueLine[] = [];
  const add = (area: LegalArea, r: LegalRow, field: string, what: string, done: string | null = null) => {
    const date = str(r[field]);
    if (date) out.push({ key: `${r.id}:${field}`, area, id: r.id, name: r.name, what, date, done_on: done, row: r });
  };
  for (const r of rows['due-dates'] ?? []) add('due-dates', r, 'due_date', str(r.kind) ?? '', str(r.done_on));
  for (const r of rows.agreements ?? []) if (r.status !== 'Ended') add('agreements', r, 'end_date', 'Agreement ends');
  for (const r of rows.documents ?? []) add('documents', r, 'expiry_date', 'Document expires');
  for (const r of rows.cases ?? []) {
    if (r.status === 'Closed') continue;
    if (r.status === 'Open') add('cases', r, 'reply_by', 'Reply to notice');
    add('cases', r, 'next_date', 'Next hearing');
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}
