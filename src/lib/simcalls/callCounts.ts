// CRM > Call Reports > Calls: what the top boxes count, and one row per phone number ("No duplicates").

export interface CountedCall { id: string; number: string; direction: string; started_at: string; duration_sec: number; recording_path?: string; transcript_at?: string | null }

/** The same phone written in different ways (+91 96554 06743, 09655406743) is one number: its last 10 digits.
 *  Private calls have no number, so each stays on its own. */
export const numberKey = (c: Pick<CountedCall, 'id' | 'number'>): string => {
  const d = (c.number || '').replace(/\D/g, '');
  return d ? (d.length > 10 ? d.slice(-10) : d) : `private:${c.id}`;
};

/** One row per number (its latest call), with how many calls that number has in the list. */
export function onePerNumber<T extends CountedCall>(calls: T[]): { rows: T[]; times: Map<string, number> } {
  const latest = new Map<string, T>();
  const count = new Map<string, number>();
  for (const c of calls) {
    const k = numberKey(c);
    const have = latest.get(k);
    if (!have || Date.parse(c.started_at) > Date.parse(have.started_at)) latest.set(k, c);
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  const rows = [...latest.values()].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  return { rows, times: new Map(rows.map((r) => [r.id, count.get(numberKey(r))!])) };
}

/** The numbers in the top boxes. With `unique` every box counts different phone numbers instead of calls (talk time stays the total). */
export function callTotals<T extends CountedCall>(calls: T[], unique: boolean, hasTranscript: (c: T) => boolean) {
  const n = (keep: (c: T) => boolean) => {
    const list = calls.filter(keep);
    return unique ? new Set(list.map(numberKey)).size : list.length;
  };
  return {
    all: n(() => true),
    incoming: n((c) => c.direction === 'incoming'),
    outgoing: n((c) => c.direction === 'outgoing'),
    missed: n((c) => c.direction === 'missed' || c.direction === 'rejected'),
    recorded: n((c) => !!c.recording_path),
    transcript: n(hasTranscript),
    talk: calls.reduce((a, c) => a + (c.duration_sec || 0), 0),
  };
}
