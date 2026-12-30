// CRM > Call Reports > Daily report: how many leads there are, which of them were called on the day, and by whom.
import { numberKey } from './callCounts';

export interface ReportLead { id: string; full_name: string; organization?: string | null; phone: string | null; /** the sign-in id of the person it is assigned to */ assigned_to?: string | null }
export interface DayCall { id: string; number: string; user_id: string | null; direction: string; started_at: string; duration_sec: number }

export interface CallerPart { user_id: string | null; leads: number; /** of those leads, the ones assigned to this caller */ assigned: number; talked: number; calls: number; seconds: number }
export interface LeadLine { lead: ReportLead; calls: number; seconds: number; callers: (string | null)[]; last: string }
export interface LeadCalls {
  total: number;
  /** leads called on the day, and how many of those were really talked to */
  called: number; talked: number;
  /** leads without a usable phone number: no call can be matched to them */
  noPhone: number;
  callers: CallerPart[];
  /** the called leads, latest call first */
  lines: LeadLine[];
}

/** A call was "done" when our side dialled, or a customer's call was answered. A missed call is not. */
export const isDone = (c: DayCall) => c.direction === 'outgoing' || (c.direction === 'incoming' && c.duration_sec > 0);
/** Last 10 digits of a lead's phone; '' when it has no usable number. */
export const leadKey = (l: Pick<ReportLead, 'phone'>) => {
  const digits = String(l.phone ?? '').replace(/\D/g, '');
  return digits.length >= 7 ? digits.slice(-10) : '';
};

export function leadCalls(leads: ReportLead[], calls: DayCall[], signInIdOf: (userId: string) => string | undefined = () => undefined): LeadCalls {
  const byNumber = new Map<string, DayCall[]>();
  for (const c of calls) if (isDone(c)) byNumber.set(numberKey(c), [...(byNumber.get(numberKey(c)) ?? []), c]);

  const lines: LeadLine[] = [];
  const parts = new Map<string | null, CallerPart>();
  const counted = new Set<string>();   // two leads can share a phone: its calls are added to a caller once
  for (const lead of leads) {
    const key = leadKey(lead);
    const mine = key ? byNumber.get(key) ?? [] : [];
    if (!mine.length) continue;
    const callers = [...new Set(mine.map((c) => c.user_id))];
    lines.push({
      lead, calls: mine.length, seconds: mine.reduce((n, c) => n + c.duration_sec, 0), callers,
      last: mine.reduce((a, c) => (Date.parse(c.started_at) > Date.parse(a) ? c.started_at : a), mine[0].started_at),
    });
    for (const u of callers) {
      const own = mine.filter((c) => c.user_id === u);
      const p = parts.get(u) ?? { user_id: u, leads: 0, assigned: 0, talked: 0, calls: 0, seconds: 0 };
      p.leads += 1;
      if (u && lead.assigned_to && signInIdOf(u) === lead.assigned_to) p.assigned += 1;
      if (own.some((c) => c.duration_sec > 0)) p.talked += 1;
      for (const c of own) if (!counted.has(c.id)) { counted.add(c.id); p.calls += 1; p.seconds += c.duration_sec; }
      parts.set(u, p);
    }
  }
  return {
    total: leads.length, called: lines.length, talked: lines.filter((l) => l.seconds > 0).length,
    noPhone: leads.filter((l) => !leadKey(l)).length,
    callers: [...parts.values()].sort((a, b) => b.leads - a.leads || b.calls - a.calls),
    lines: lines.sort((a, b) => Date.parse(b.last) - Date.parse(a.last)),
  };
}
