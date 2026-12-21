// More of Argus BI for the Adviser's AI: Leads CRM, Library, Calls (SIM calls + Tele CRM) and the person's own BI Chat;
// the rest of BI (Clarity, Routing, Accounts, WhatsApp, Mail, ...) is in opsFacts.ts, which uses the helpers here.
// Everything is read with the signed-in person's own access (row-level security), so a part they cannot open is left out,
// and only for the menus they may view. Facts are short summaries plus the latest few rows, never whole tables.

/* eslint-disable @typescript-eslint/no-explicit-any -- rows from many tables are read loosely */
import { supabase } from '@/lib/supabase';

export type Row = Record<string, any>;
export const str = (v: unknown): string => (v == null ? '' : String(v).trim());
export const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const money = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
export const day = (v: unknown) => str(v).slice(0, 10);
export const clip = (v: unknown, n: number) => { const s = str(v).replace(/\s+/g, ' '); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
export const countBy = (rows: Row[], f: (r: Row) => string, top = 8) => {
  const m = new Map<string, number>();
  rows.forEach((r) => { const k = f(r) || 'not set'; m.set(k, (m.get(k) ?? 0) + 1); });
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, n]) => `${k} ${n}`).join(', ');
};
/** A date-time as "YYYY-MM-DD HH:MM" in India time. */
export const when = (v: unknown): string => {
  const t = new Date(str(v)); if (!str(v) || Number.isNaN(t.getTime())) return str(v).slice(0, 16).replace('T', ' ');
  return t.toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata', hour12: false }).slice(0, 16);
};
export const todayIso = () => new Date().toISOString().slice(0, 10);
export const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();

export function withTimeout<T>(p: Promise<T>, ms = 7000): Promise<T | null> {
  return Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}
export async function read(table: string, cols: string, order: string, lim: number, extra?: (q: any) => any): Promise<Row[] | null> {
  try {
    let q: any = supabase.from(table as never).select(cols).order(order as never, { ascending: false }).limit(lim);
    if (extra) q = extra(q);
    const r = await q;
    return r.error ? null : ((r.data ?? []) as Row[]);
  } catch { return null; }
}

/** Names of the company's people (company_users id or auth user id → name). */
async function people(): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  const r = await read('company_users', 'id, auth_user_id, full_name, email', 'full_name', 500);
  for (const p of r ?? []) {
    const name = str(p.full_name) || str(p.email);
    if (p.id) m.set(String(p.id), name);
    if (p.auth_user_id) m.set(String(p.auth_user_id), name);
  }
  return m;
}

// ---------------------------------------------------------------- Leads CRM
async function crmFacts(names: Map<string, string>): Promise<string[]> {
  const [leads, follow, campaigns, conversions, convos] = await Promise.all([
    read('crm_leads', 'full_name, organization, source, campaign, status, priority, assigned_to, expected_value, won_value, lost_reason, next_follow_up_at, created_at, archived_at, deleted_at',
      'created_at', 2000, (q) => q.is('deleted_at', null)),
    read('crm_follow_ups', 'title, type, status, scheduled_at, assigned_to, lead_id', 'scheduled_at', 500),
    read('crm_campaigns', 'name, provider, status, effective_status, objective, daily_budget, lifetime_budget, currency, created_at', 'created_at', 100),
    read('crm_conversion_events', 'provider, stage, status, created_at', 'created_at', 300),
    read('crm_conversations', 'provider, customer_name, unread_count, status, last_message_at, last_message_preview, lead_id', 'last_message_at', 100),
  ]);
  const out: string[] = [];
  const who = (id: unknown) => names.get(str(id)) || (id ? 'someone' : 'nobody');
  if (leads && leads.length) {
    const active = leads.filter((l) => !l.archived_at);
    const won = active.filter((l) => ['converted', 'paid'].includes(str(l.status)));
    const lost = active.filter((l) => str(l.status) === 'lost');
    const open = active.filter((l) => !['converted', 'paid', 'lost'].includes(str(l.status)));
    const week = active.filter((l) => str(l.created_at) >= daysAgo(7));
    const month = active.filter((l) => str(l.created_at).slice(0, 7) === todayIso().slice(0, 7));
    const overdue = open.filter((l) => l.next_follow_up_at && str(l.next_follow_up_at) < new Date().toISOString());
    out.push(`LEADS CRM (${active.length} leads; ${leads.length - active.length} archived): new this week ${week.length}, this month ${month.length}.`
      + ` Open ${open.length} worth ${money(open.reduce((a, l) => a + num(l.expected_value), 0))}; won ${won.length} worth ${money(won.reduce((a, l) => a + num(l.won_value || l.expected_value), 0))}; lost ${lost.length}.`
      + ` By stage: ${countBy(active, (l) => str(l.status), 14)}. By source: ${countBy(active, (l) => str(l.source), 10)}.`
      + ` By campaign: ${countBy(active.filter((l) => l.campaign), (l) => str(l.campaign), 6)}. By salesperson: ${countBy(active, (l) => who(l.assigned_to))}.`
      + (lost.length ? ` Lost reasons: ${countBy(lost, (l) => str(l.lost_reason), 6)}.` : '')
      + ` Overdue next follow-up on ${overdue.length} open leads.`
      + ` Latest leads: ${active.slice(0, 15).map((l) => `${str(l.full_name)}${str(l.organization) ? ` (${str(l.organization)})` : ''} ${str(l.source)} [${str(l.status)}] ${day(l.created_at)} → ${who(l.assigned_to)}`).join('; ')}.`);
  }
  if (follow && follow.length) {
    const now = new Date().toISOString();
    const pending = follow.filter((f) => str(f.status) === 'pending');
    const late = pending.filter((f) => str(f.scheduled_at) < now);
    const today = pending.filter((f) => day(f.scheduled_at) === todayIso());
    out.push(`CRM FOLLOW-UPS (${follow.length} recent): pending ${pending.length}, overdue ${late.length}, due today ${today.length}. By type: ${countBy(pending, (f) => str(f.type))}. By person: ${countBy(pending, (f) => who(f.assigned_to))}.`
      + ` Overdue: ${late.slice(0, 10).map((f) => `${str(f.title)} (${day(f.scheduled_at)}, ${who(f.assigned_to)})`).join('; ') || 'none'}.`);
  }
  if (campaigns && campaigns.length) {
    out.push(`CRM AD CAMPAIGNS (${campaigns.length}): By platform: ${countBy(campaigns, (c) => str(c.provider))}. By status: ${countBy(campaigns, (c) => str(c.effective_status) || str(c.status))}.`
      + ` Latest: ${campaigns.slice(0, 10).map((c) => `${str(c.name)} on ${str(c.provider)} [${str(c.effective_status) || str(c.status)}]${c.daily_budget ? ` ${num(c.daily_budget)} ${str(c.currency)}/day` : ''}`).join('; ')}.`);
  }
  if (conversions && conversions.length) {
    out.push(`CRM CONVERSIONS SENT TO AD PLATFORMS (${conversions.length} recent): ${countBy(conversions, (e) => `${str(e.provider)} ${str(e.status)}`)}. By stage: ${countBy(conversions, (e) => str(e.stage))}.`);
  }
  if (convos && convos.length) {
    const unread = convos.filter((c) => num(c.unread_count) > 0);
    out.push(`CRM INBOX (${convos.length} recent customer chats; ${unread.length} with unread messages; ${convos.filter((c) => !c.lead_id).length} not linked to a lead): By channel: ${countBy(convos, (c) => str(c.provider))}.`
      + ` Latest: ${convos.slice(0, 8).map((c) => `${str(c.customer_name) || 'customer'} on ${str(c.provider)}: "${clip(c.last_message_preview, 80)}"`).join('; ')}.`);
  }
  return out;
}

// ---------------------------------------------------------------- Library
async function libraryFacts(current: string): Promise<string[]> {
  const out: string[] = [];
  const contents = await read('library_contents_overview', 'title, description, tags, item_count, updated_at', 'updated_at', 200);
  let media: Row[] | null = null;
  try {
    let companyId: string | null = current || null;
    if (!companyId) {
      const { data: ids } = await supabase.rpc('erp_visible_company_ids' as never);
      companyId = Array.isArray(ids) && ids.length === 1 ? String(ids[0]) : null;
    }
    if (companyId) {
      const r = await supabase.rpc('library_media' as never, { p_company: companyId, p_limit: 200, p_offset: 0 } as never);
      if (!r.error) media = (r.data ?? []) as Row[];
    }
  } catch { media = null; }
  if (media && media.length) {
    const total = num(media[0].total) || media.length;
    out.push(`LIBRARY (images and videos of the company, /library): ${total} files. Of the latest ${media.length}: ${countBy(media, (m) => str(m.kind))}; by module: ${countBy(media, (m) => str(m.source))}.`
      + ` Latest: ${media.slice(0, 10).map((m) => `${str(m.file_name)} (${str(m.kind)}, ${day(m.created_at)})`).join('; ')}.`);
  }
  if (contents && contents.length) {
    out.push(`LIBRARY CONTENTS (${contents.length}; each groups images and videos with a text): ${contents.slice(0, 20).map((c) => `${str(c.title)} — ${num(c.item_count)} files${(c.tags ?? []).length ? ` [${(c.tags as string[]).join(', ')}]` : ''}${str(c.description) ? `: ${clip(c.description, 100)}` : ''}`).join('; ')}.`);
  }
  return out;
}

// ---------------------------------------------------------------- Calls: SIM call history + Tele CRM
async function callFacts(can: (m: string) => boolean, names: Map<string, string>): Promise<string[]> {
  const out: string[] = [];
  const who = (id: unknown) => names.get(str(id)) || 'someone';
  if (can('sim-calls')) {
    const calls = await read('sim_calls', 'user_id, number, contact_name, direction, started_at, duration_sec', 'started_at', 1000, (q) => q.gte('started_at', daysAgo(30)));
    if (calls && calls.length) {
      const today = calls.filter((c) => day(c.started_at) === todayIso());
      const talk = calls.reduce((a, c) => a + num(c.duration_sec), 0);
      out.push(`SIM CALLS (company phones, last 30 days): ${calls.length} calls, ${Math.round(talk / 60)} minutes talked; today ${today.length}. By type: ${countBy(calls, (c) => str(c.direction))}. By person: ${countBy(calls, (c) => who(c.user_id))}.`
        + ` Missed recently: ${calls.filter((c) => str(c.direction) === 'missed').slice(0, 8).map((c) => `${str(c.contact_name) || str(c.number)} ${when(c.started_at)}`).join('; ') || 'none'}.`);
    }
  }
  if (can('tele-crm')) {
    const [tcalls, contacts] = await Promise.all([
      read('tele_calls', 'direction, status, customer_number, agent_user_id, started_at, duration_seconds', 'started_at', 1000, (q) => q.gte('started_at', daysAgo(30))),
      read('tele_contacts', 'name, contact_type, status, assigned_user_id, next_followup_at, created_at', 'created_at', 1000),
    ]);
    if (tcalls && tcalls.length) {
      out.push(`TELE CRM CALLS (last 30 days): ${tcalls.length}. By direction: ${countBy(tcalls, (c) => str(c.direction))}. By result: ${countBy(tcalls, (c) => str(c.status))}. By telecaller: ${countBy(tcalls, (c) => who(c.agent_user_id))}.`
        + ` Talk time ${Math.round(tcalls.reduce((a, c) => a + num(c.duration_seconds), 0) / 60)} minutes.`);
    }
    if (contacts && contacts.length) {
      const due = contacts.filter((c) => c.next_followup_at && str(c.next_followup_at) <= new Date().toISOString());
      out.push(`TELE CRM CONTACTS (${contacts.length}): By status: ${countBy(contacts, (c) => str(c.status))}. By type: ${countBy(contacts, (c) => str(c.contact_type))}. Follow-up due now: ${due.length}${due.length ? ` (${due.slice(0, 8).map((c) => `${str(c.name)} → ${who(c.assigned_user_id)}`).join('; ')})` : ''}.`);
    }
  }
  return out;
}

// ---------------------------------------------------------------- BI Chat: only the person's own chats
// The database lets everyone in a company read every conversation, so the person's own ones are picked here through
// bi_chat_participants: the AI never sees chats the person is not part of.
/** The signed-in person's company_users ids (one per company they belong to). */
export async function myUserIds(): Promise<string[]> {
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth?.user?.id;
  if (!uid) return [];
  const me = await read('company_users', 'id', 'id', 20, (q) => q.eq('auth_user_id', uid));
  return (me ?? []).map((r) => String(r.id));
}

async function myConversationIds(): Promise<string[]> {
  const myIds = await myUserIds();
  if (!myIds.length) return [];
  const parts = await read('bi_chat_participants', 'conversation_id', 'joined_at', 500, (q) => q.in('user_id', myIds));
  return [...new Set((parts ?? []).map((p) => String(p.conversation_id)))];
}

async function chatFacts(names: Map<string, string>): Promise<string[]> {
  const mine = await myConversationIds();
  if (!mine.length) return [];
  const convos = await read('bi_chat_conversations', 'id, type, title, last_message_at, last_message_preview', 'last_message_at', 40,
    (q) => q.in('id', mine.slice(0, 300)));
  if (!convos || !convos.length) return [];
  const msgs = await read('bi_chat_messages', 'conversation_id, sender_id, content, type, created_at', 'created_at', 120,
    (q) => q.in('conversation_id', convos.map((c) => c.id)).eq('is_deleted', false).gte('created_at', daysAgo(7)));
  const titleOf = new Map(convos.map((c) => [String(c.id), str(c.title) || (str(c.type) === 'direct' ? 'direct chat' : 'group')]));
  const out = [`BI CHAT (the asking person's own chats only, ${convos.length} recent): ${convos.slice(0, 12).map((c) => `${titleOf.get(String(c.id))} — last ${when(c.last_message_at)}: "${clip(c.last_message_preview, 70)}"`).join('; ')}.`];
  if (msgs && msgs.length) {
    out.push(`BI CHAT MESSAGES (last 7 days, newest first, ${msgs.length}): ${msgs.slice(0, 40).filter((m) => str(m.content)).map((m) => `[${titleOf.get(String(m.conversation_id))}] ${names.get(str(m.sender_id)) || 'someone'} ${when(m.created_at).slice(5)}: ${clip(m.content, 140)}`).join(' | ')}.`);
  }
  return out;
}

/** Facts for Leads CRM, Library, Calls, BI Chat and (opsFacts.ts) the rest of BI, for the menus this person may view. */
export async function moreFacts(can: (m: string) => boolean, companyId = ''): Promise<string[]> {
  const names = (await withTimeout(people(), 5000)) ?? new Map<string, string>();
  const parts = await Promise.all([
    can('leads-crm') ? withTimeout(crmFacts(names), 9000) : Promise.resolve(null),
    can('library') ? withTimeout(libraryFacts(companyId), 8000) : Promise.resolve(null),
    can('sim-calls') || can('tele-crm') ? withTimeout(callFacts(can, names), 8000) : Promise.resolve(null),
    can('bi-chat') ? withTimeout(chatFacts(names), 7000) : Promise.resolve(null),
    withTimeout(import('./opsFacts').then((m) => m.opsFacts(can, companyId, names)), 11000),
  ]);
  return parts.flatMap((p) => p ?? []);
}
