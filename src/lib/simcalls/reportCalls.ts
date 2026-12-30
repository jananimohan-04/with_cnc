// CRM > Call Reports > Daily report: which recording belongs to a line of the report.
import { numberKey } from './callCounts';

export interface RecordedCall { id: string; number: string; user_id: string | null; started_at: string; duration_sec: number; recording_path: string }
export interface ReportLine { phone?: string; call_id?: string }

/** The exact call when the report knows it. Reports made before that, or a call that is gone: every recorded call of that
 *  phone number on the day, first call first. */
export function recordingsOf<T extends RecordedCall>(line: ReportLine, calls: T[]): T[] {
  const exact = line.call_id ? calls.find((c) => c.id === line.call_id) : undefined;
  if (exact) return [exact];
  if (!String(line.phone ?? '').replace(/\D/g, '')) return [];
  const key = numberKey({ id: '', number: String(line.phone) });
  return calls.filter((c) => numberKey(c) === key).sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
}
