// The rules behind the Excel-style column filter: what kind of column it is (text, numbers, dates), Excel's
// Text / Number / Date Filters, Custom AutoFilter (two conditions with And / Or, * and ? wildcards), Top 10 and
// Above / Below Average. A rule is turned into the set of column values it keeps, so every table that already filters
// by ticked values works with it unchanged.

export const BLANK_VALUE = '(Blanks)';

export type ColumnKind = 'text' | 'number' | 'date';

const NUM = /^[-+]?[₹$]?\s*[-+]?[\d,]+(\.\d+)?\s*%?$/;
const DMY = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[ ,T]+(\d{1,2}):(\d{2}))?/;
const YMD = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/;
const NAMED_DATE = /^(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9},?\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})/;

export function numberOf(v: string): number | null {
  const t = v.trim();
  if (!NUM.test(t)) return null;
  const plain = t.replace(/[₹$,\s]/g, '').replace(/%$/, '');
  if (plain === '' || Number.isNaN(Number(plain))) return null;
  return Number(plain);
}

export function dateOf(v: string): Date | null {
  const t = v.trim();
  let m = DMY.exec(t);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const d = new Date(y, Number(m[2]) - 1, Number(m[1]), Number(m[4] ?? 0), Number(m[5] ?? 0));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  m = YMD.exec(t);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const n = NAMED_DATE.exec(t);
  if (n) {
    const ms = Date.parse(n[1].replace(/(\d)(st|nd|rd|th)\b/, '$1'));
    if (!Number.isNaN(ms)) {
      const d = new Date(ms);
      const time = /(\d{1,2}):(\d{2})\s*(am|pm)?/i.exec(t.slice(n[1].length));
      if (time) {
        let h = Number(time[1]);
        if (time[3]) h = (h % 12) + (/pm/i.test(time[3]) ? 12 : 0);
        d.setHours(h, Number(time[2]));
      }
      return d;
    }
  }
  return null;
}

/** Most real values (70 %) decide the kind; blanks do not count. */
export function columnKind(values: string[]): ColumnKind {
  const real = values.filter((v) => v && v !== BLANK_VALUE);
  if (!real.length) return 'text';
  const dates = real.filter((v) => dateOf(v)).length;
  if (dates / real.length >= 0.7) return 'date';
  const nums = real.filter((v) => numberOf(v) !== null).length;
  if (nums / real.length >= 0.7) return 'number';
  return 'text';
}

// ------------------------------------------------------------------------------------------- conditions
export type TextOp = 'eq' | 'ne' | 'begins' | 'not_begins' | 'ends' | 'not_ends' | 'contains' | 'not_contains';
export type NumOp = 'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le';
export type DateOp = 'eq' | 'ne' | 'before' | 'on_before' | 'after' | 'on_after';
export type Op = TextOp | NumOp | DateOp;

export const TEXT_OPS: { op: TextOp; label: string }[] = [
  { op: 'eq', label: 'equals' }, { op: 'ne', label: 'does not equal' },
  { op: 'begins', label: 'begins with' }, { op: 'not_begins', label: 'does not begin with' },
  { op: 'ends', label: 'ends with' }, { op: 'not_ends', label: 'does not end with' },
  { op: 'contains', label: 'contains' }, { op: 'not_contains', label: 'does not contain' },
];
export const NUM_OPS: { op: NumOp; label: string }[] = [
  { op: 'eq', label: 'equals' }, { op: 'ne', label: 'does not equal' },
  { op: 'gt', label: 'is greater than' }, { op: 'ge', label: 'is greater than or equal to' },
  { op: 'lt', label: 'is less than' }, { op: 'le', label: 'is less than or equal to' },
];
export const DATE_OPS: { op: DateOp; label: string }[] = [
  { op: 'eq', label: 'equals' }, { op: 'ne', label: 'does not equal' },
  { op: 'before', label: 'is before' }, { op: 'on_before', label: 'is before or equal to' },
  { op: 'after', label: 'is after' }, { op: 'on_after', label: 'is after or equal to' },
];

export interface Condition { op: Op; value: string }

/** Excel wildcards: * any text, ? one character, ~* / ~? the character itself. */
function wildcard(pattern: string): RegExp {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '~' && (pattern[i + 1] === '*' || pattern[i + 1] === '?')) { out += '\\' + pattern[++i]; continue; }
    if (c === '*') out += '.*';
    else if (c === '?') out += '.';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, 'is');
}

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

function testOne(kind: ColumnKind, c: Condition, raw: string): boolean {
  const v = raw === BLANK_VALUE ? '' : raw;
  if (!c.value.trim() && c.op !== 'eq' && c.op !== 'ne') return true; // an empty second line does not narrow
  if (kind === 'number') {
    const a = numberOf(v); const b = numberOf(c.value);
    if (b === null) return testText(c, v);
    if (a === null) return c.op === 'ne';
    switch (c.op) {
      case 'eq': return a === b; case 'ne': return a !== b;
      case 'gt': return a > b; case 'ge': return a >= b;
      case 'lt': return a < b; case 'le': return a <= b;
      default: return testText(c, v);
    }
  }
  if (kind === 'date') {
    const a = dateOf(v); const b = dateOf(c.value);
    if (!b) return testText(c, v);
    if (!a) return c.op === 'ne';
    const x = dayStart(a); const y = dayStart(b);
    switch (c.op) {
      case 'eq': return x === y; case 'ne': return x !== y;
      case 'before': return x < y; case 'on_before': return x <= y;
      case 'after': return x > y; case 'on_after': return x >= y;
      default: return testText(c, v);
    }
  }
  return testText(c, v);
}

function testText(c: Condition, v: string): boolean {
  const s = v.toLowerCase(); const w = c.value.toLowerCase();
  switch (c.op) {
    case 'eq': return w === '' ? s === '' : wildcard(c.value).test(v);
    case 'ne': return w === '' ? s !== '' : !wildcard(c.value).test(v);
    case 'begins': return wildcard(c.value + '*').test(v);
    case 'not_begins': return !wildcard(c.value + '*').test(v);
    case 'ends': return wildcard('*' + c.value).test(v);
    case 'not_ends': return !wildcard('*' + c.value).test(v);
    case 'contains': return wildcard('*' + c.value + '*').test(v);
    case 'not_contains': return !wildcard('*' + c.value + '*').test(v);
    default: return s.includes(w);
  }
}

// ------------------------------------------------------------------------------------------- dynamic dates
export type DatePeriod =
  | 'tomorrow' | 'today' | 'yesterday'
  | 'next_week' | 'this_week' | 'last_week'
  | 'next_month' | 'this_month' | 'last_month'
  | 'next_quarter' | 'this_quarter' | 'last_quarter'
  | 'next_year' | 'this_year' | 'last_year' | 'ytd'
  | `q${1 | 2 | 3 | 4}` | `m${number}`;

export const DATE_PERIODS: { key: DatePeriod; label: string }[][] = [
  [{ key: 'tomorrow', label: 'Tomorrow' }, { key: 'today', label: 'Today' }, { key: 'yesterday', label: 'Yesterday' }],
  [{ key: 'next_week', label: 'Next Week' }, { key: 'this_week', label: 'This Week' }, { key: 'last_week', label: 'Last Week' }],
  [{ key: 'next_month', label: 'Next Month' }, { key: 'this_month', label: 'This Month' }, { key: 'last_month', label: 'Last Month' }],
  [{ key: 'next_quarter', label: 'Next Quarter' }, { key: 'this_quarter', label: 'This Quarter' }, { key: 'last_quarter', label: 'Last Quarter' }],
  [{ key: 'next_year', label: 'Next Year' }, { key: 'this_year', label: 'This Year' }, { key: 'last_year', label: 'Last Year' }],
  [{ key: 'ytd', label: 'Year to Date' }],
];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** [from, to) in ms for a period, counted from `now` (weeks start on Sunday, as in Excel). */
export function periodRange(p: DatePeriod, now = new Date()): [number, number] | null {
  const y = now.getFullYear(); const m = now.getMonth(); const d = now.getDate();
  const day = (off: number) => [new Date(y, m, d + off).getTime(), new Date(y, m, d + off + 1).getTime()] as [number, number];
  const week = (off: number) => { const s = d - now.getDay() + off * 7; return [new Date(y, m, s).getTime(), new Date(y, m, s + 7).getTime()] as [number, number]; };
  const month = (off: number) => [new Date(y, m + off, 1).getTime(), new Date(y, m + off + 1, 1).getTime()] as [number, number];
  const q0 = Math.floor(m / 3) * 3;
  const quarter = (off: number) => [new Date(y, q0 + off * 3, 1).getTime(), new Date(y, q0 + off * 3 + 3, 1).getTime()] as [number, number];
  const year = (off: number) => [new Date(y + off, 0, 1).getTime(), new Date(y + off + 1, 0, 1).getTime()] as [number, number];
  switch (p) {
    case 'tomorrow': return day(1); case 'today': return day(0); case 'yesterday': return day(-1);
    case 'next_week': return week(1); case 'this_week': return week(0); case 'last_week': return week(-1);
    case 'next_month': return month(1); case 'this_month': return month(0); case 'last_month': return month(-1);
    case 'next_quarter': return quarter(1); case 'this_quarter': return quarter(0); case 'last_quarter': return quarter(-1);
    case 'next_year': return year(1); case 'this_year': return year(0); case 'last_year': return year(-1);
    case 'ytd': return [new Date(y, 0, 1).getTime(), new Date(y, m, d + 1).getTime()];
    default: return null;
  }
}

function inPeriod(p: DatePeriod, date: Date, now: Date): boolean {
  if (/^q[1-4]$/.test(p)) return Math.floor(date.getMonth() / 3) + 1 === Number(p.slice(1)); // any year, as in Excel
  if (/^m\d+$/.test(p)) return date.getMonth() === Number(p.slice(1));
  const r = periodRange(p, now);
  return !!r && date.getTime() >= r[0] && date.getTime() < r[1];
}

// ------------------------------------------------------------------------------------------- one rule
export type Rule =
  | { type: 'custom'; a: Condition; join: 'and' | 'or'; b: Condition | null }
  | { type: 'top'; which: 'top' | 'bottom'; count: number; by: 'items' | 'percent' }
  | { type: 'average'; which: 'above' | 'below' }
  | { type: 'period'; period: DatePeriod };

/** The column values a rule keeps (Excel keeps whole rows; here every row with a kept value). */
export function applyRule(rule: Rule, values: string[], kind: ColumnKind, now = new Date()): Set<string> {
  if (rule.type === 'custom') {
    return new Set(values.filter((v) => {
      const a = testOne(kind, rule.a, v);
      if (!rule.b || !rule.b.value.trim() && rule.b.op !== 'eq' && rule.b.op !== 'ne') return a;
      const b = testOne(kind, rule.b, v);
      return rule.join === 'and' ? a && b : a || b;
    }));
  }
  if (rule.type === 'period') {
    return new Set(values.filter((v) => { const d = dateOf(v); return !!d && inPeriod(rule.period, d, now); }));
  }
  const nums = values.map((v) => ({ v, n: numberOf(v) })).filter((x): x is { v: string; n: number } => x.n !== null);
  if (rule.type === 'average') {
    if (!nums.length) return new Set();
    const avg = nums.reduce((s, x) => s + x.n, 0) / nums.length;
    return new Set(nums.filter((x) => (rule.which === 'above' ? x.n > avg : x.n < avg)).map((x) => x.v));
  }
  const sorted = [...nums].sort((a, b) => (rule.which === 'top' ? b.n - a.n : a.n - b.n));
  const n = rule.by === 'percent' ? Math.max(1, Math.ceil((sorted.length * Math.min(100, Math.max(0, rule.count))) / 100)) : Math.max(0, Math.floor(rule.count));
  if (!n) return new Set();
  const cut = sorted[Math.min(n, sorted.length) - 1]?.n;
  // ties with the last kept value stay in, as Excel does
  return new Set(sorted.filter((x) => (rule.which === 'top' ? x.n >= cut : x.n <= cut)).map((x) => x.v));
}

export function describeRule(rule: Rule, kind: ColumnKind): string {
  const opLabel = (op: Op) => (kind === 'date' ? DATE_OPS : kind === 'number' ? NUM_OPS : TEXT_OPS).find((o) => o.op === op)?.label
    ?? TEXT_OPS.find((o) => o.op === op)?.label ?? op;
  if (rule.type === 'custom') {
    const one = (c: Condition) => `${opLabel(c.op)} "${c.value}"`;
    return rule.b && (rule.b.value.trim() || rule.b.op === 'eq' || rule.b.op === 'ne') ? `${one(rule.a)} ${rule.join.toUpperCase()} ${one(rule.b)}` : one(rule.a);
  }
  if (rule.type === 'top') return `${rule.which === 'top' ? 'Top' : 'Bottom'} ${rule.count}${rule.by === 'percent' ? ' %' : ' items'}`;
  if (rule.type === 'average') return `${rule.which === 'above' ? 'Above' : 'Below'} average`;
  const p = rule.period;
  if (/^q[1-4]$/.test(p)) return `Quarter ${p.slice(1)}`;
  if (/^m\d+$/.test(p)) return MONTHS[Number(p.slice(1))];
  return DATE_PERIODS.flat().find((x) => x.key === p)?.label ?? p;
}
