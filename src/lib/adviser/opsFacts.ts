// The rest of Argus BI for the Adviser's AI: Clarity, Product Routing + BOM, Purchase Requisitions + Material Requests,
// Stock movements + Warehouses, Accounts (journals, chart of accounts, opening balances), Digital Store, JD Build,
// BI Chat meetings, WhatsApp, Mail and Audit Logs.
// Each part is read only when the person may view its menu, with their own access: tables through row-level security,
// WhatsApp and Mail through the BI server, which checks the person's WhatsApp / mailbox rights again.
// Personal parts (Clarity, meetings) are the asking person's own only. Facts are short summaries, never whole tables.

/* eslint-disable @typescript-eslint/no-explicit-any -- rows from many tables are read loosely */
import { waApi, type WaChat } from '@/lib/whatsapp';
import { mailIntegrationApi } from '@/lib/mailIntegrationService';
import { str, num, money, day, clip, countBy, todayIso, daysAgo, withTimeout, read, myUserIds, when, type Row } from './moreFacts';

/** First day of the Indian financial year (1 April) that today falls in. */
function fyStart(): string {
  const d = new Date();
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-04-01`;
}

// ---------------------------------------------------------------- Clarity (the person's own)
async function clarityFacts(mine: string[]): Promise<string[]> {
  if (!mine.length) return [];
  const own = (q: any) => q.in('owner_id', mine);
  const [stmts, lines, goals, tasks] = await Promise.all([
    read('clarity_statements', 'kind, body, target_year, updated_at', 'updated_at', 10, own),
    read('clarity_lines', 'kind, body, sort_order', 'sort_order', 40, own),
    read('clarity_goals', 'id, title, assignee, start_date, end_date', 'created_at', 60, own),
    read('clarity_tasks', 'goal_id, title, assignee, due_date, today, done, done_at', 'created_at', 300, own),
  ]);
  const out: string[] = [];
  const parts: string[] = [];
  for (const s of stmts ?? []) if (str(s.body)) parts.push(`${str(s.kind).toUpperCase()}${s.target_year ? ` (${num(s.target_year)})` : ''}: ${clip(s.body, 240)}`);
  const v3 = (lines ?? []).filter((l) => str(l.kind) === 'vision3y' && str(l.body));
  const yg = (lines ?? []).filter((l) => str(l.kind) === 'year_goal' && str(l.body));
  if (v3.length) parts.push(`3-year picture: ${v3.slice(0, 10).map((l) => clip(l.body, 100)).join('; ')}`);
  if (yg.length) parts.push(`This year's goals: ${yg.slice(0, 10).map((l) => clip(l.body, 100)).join('; ')}`);
  if (parts.length) out.push(`CLARITY (the asking person's own, /clarity): ${parts.join('. ')}.`);
  if ((goals ?? []).length || (tasks ?? []).length) {
    const t = tasks ?? [];
    const open = t.filter((x) => !x.done);
    const late = open.filter((x) => x.due_date && str(x.due_date) < todayIso());
    const todayList = open.filter((x) => str(x.today) === todayIso());
    const goalName = new Map((goals ?? []).map((g) => [String(g.id), str(g.title)]));
    out.push(`CLARITY GOALS AND TO-DO (${(goals ?? []).length} goals, ${t.length} tasks: ${open.length} open, ${t.length - open.length} done, ${late.length} past due, ${todayList.length} on today's list):`
      + ` Goals: ${(goals ?? []).slice(0, 12).map((g) => `${str(g.title)}${str(g.assignee) ? ` (${str(g.assignee)})` : ''}${g.end_date ? ` by ${day(g.end_date)}` : ''}`).join('; ') || 'none'}.`
      + ` Open tasks: ${open.slice(0, 15).map((x) => `${str(x.title)}${x.due_date ? ` due ${day(x.due_date)}` : ''}${x.goal_id && goalName.get(String(x.goal_id)) ? ` [${goalName.get(String(x.goal_id))}]` : ''}`).join('; ') || 'none'}.`);
  }
  return out;
}

// ---------------------------------------------------------------- Product Routing + BOM
async function routingFacts(can: (m: string) => boolean): Promise<string[]> {
  const out: string[] = [];
  if (can('product-blueprint')) {
    const routings = await read('cnc_part_routings', 'id, product_code, product_name, revision, status, effective_from, updated_at', 'updated_at', 300);
    if (routings && routings.length) {
      const active = routings.filter((r) => str(r.status) === 'Active');
      const ids = (active.length ? active : routings).slice(0, 40).map((r) => r.id);
      const steps = await read('cnc_part_routing_steps', 'routing_id, sequence, process_name, machine, setup_time, cycle_time, cost_per_component', 'sequence', 1500,
        (q) => q.in('routing_id', ids));
      const byRouting = new Map<string, Row[]>();
      for (const s of steps ?? []) { const k = String(s.routing_id); byRouting.set(k, [...(byRouting.get(k) ?? []), s]); }
      out.push(`PRODUCT ROUTING (how each product is made, /product-blueprint; ${routings.length} routings: ${countBy(routings, (r) => str(r.status))}):`
        + ` ${(active.length ? active : routings).slice(0, 25).map((r) => {
          const st = (byRouting.get(String(r.id)) ?? []).sort((a, b) => num(a.sequence) - num(b.sequence));
          const cost = st.reduce((a, s) => a + num(s.cost_per_component), 0);
          return `${str(r.product_code)} ${str(r.product_name)} rev ${num(r.revision)}: ${st.map((s) => `${str(s.process_name)}${str(s.machine) ? ` @${str(s.machine)}` : ''}${num(s.cycle_time) ? ` ${num(s.cycle_time)}min` : ''}`).join(' → ') || 'no steps'}${cost ? ` (process cost ${money(cost)}/pc)` : ''}`;
        }).join('; ')}.`);
    }
  }
  if (can('engineering')) {
    const bom = await read('cnc_bom', 'parent_part_no, level, project_name, part_no, part_name, material, quantity, unit', 'created_at', 1000);
    if (bom && bom.length) {
      const parents = new Map<string, Row[]>();
      for (const b of bom) { const k = str(b.parent_part_no); parents.set(k, [...(parents.get(k) ?? []), b]); }
      out.push(`BILL OF MATERIALS (${parents.size} products, ${bom.length} lines): ${[...parents.entries()].slice(0, 20).map(([p, items]) => `${p}: ${items.slice(0, 8).map((i) => `${str(i.part_name) || str(i.part_no)}${str(i.material) ? ` (${str(i.material)})` : ''} x${num(i.quantity)}${str(i.unit) ? ` ${str(i.unit)}` : ''}`).join(', ')}${items.length > 8 ? ` +${items.length - 8} more` : ''}`).join('; ')}.`);
    }
  }
  return out;
}

// ---------------------------------------------------------------- Purchase Requisitions + Material Requests
async function requestFacts(can: (m: string) => boolean): Promise<string[]> {
  const out: string[] = [];
  const [prs, mrs] = await Promise.all([
    can('purchase-requisitions') ? read('cnc_purchase_requisitions', '*', 'created_at', 300) : Promise.resolve(null),
    can('inventory') || can('production') ? read('cnc_material_requests', 'request_no, request_date, required_date, work_order_no, part_name, production_qty, requested_by, priority, status, created_at', 'created_at', 300) : Promise.resolve(null),
  ]);
  if (prs && prs.length) {
    const open = prs.filter((p) => !/approved|closed|converted|cancel|reject|ordered/i.test(str(p.status)));
    out.push(`PURCHASE REQUISITIONS (${prs.length}; ${open.length} waiting): By status: ${countBy(prs, (p) => str(p.status))}. By department: ${countBy(prs, (p) => str(p.department))}. By priority: ${countBy(prs, (p) => str(p.priority))}.`
      + ` Latest: ${prs.slice(0, 12).map((p) => `${str(p.pr_no)} ${str(p.department)} by ${str(p.requested_by) || '?'} ${day(p.created_at)} [${str(p.status)}]${str(p.priority) && str(p.priority) !== 'Normal' ? ` ${str(p.priority)}` : ''}`).join('; ')}.`);
  }
  if (mrs && mrs.length) {
    const pending = mrs.filter((m) => /pending/i.test(str(m.status)));
    out.push(`MATERIAL REQUESTS from production (${mrs.length}; ${pending.length} pending): By status: ${countBy(mrs, (m) => str(m.status))}.`
      + ` Latest: ${mrs.slice(0, 12).map((m) => `${str(m.request_no)} for ${str(m.work_order_no) || str(m.part_name)}${m.required_date ? ` needed ${day(m.required_date)}` : ''} by ${str(m.requested_by) || '?'} [${str(m.status)}]`).join('; ')}.`);
  }
  return out;
}

// ---------------------------------------------------------------- Stock movements + Warehouses
async function stockFacts(): Promise<string[]> {
  const out: string[] = [];
  const [moves, whs] = await Promise.all([
    read('cnc_stock_movements', '*', 'created_at', 600, (q) => q.gte('created_at', daysAgo(60))),
    read('cnc_warehouses', 'code, name, type, status', 'created_at', 100),
  ]);
  if (moves && moves.length) {
    const week = moves.filter((m) => str(m.created_at) >= daysAgo(7));
    out.push(`STOCK MOVEMENTS (last 60 days: ${moves.length}; last 7 days ${week.length}): By type: ${countBy(moves, (m) => str(m.type))}. Most moved: ${countBy(moves, (m) => str(m.material), 10)}.`
      + ` Latest: ${moves.slice(0, 15).map((m) => `${day(m.date || m.created_at)} ${str(m.type)} ${str(m.material)} ${num(m.qty)}${str(m.uom) ? ` ${str(m.uom)}` : ''}${str(m.from) || str(m.to) ? ` ${str(m.from) || '-'}→${str(m.to) || '-'}` : ''}${str(m.reference) ? ` ref ${str(m.reference)}` : ''}`).join('; ')}.`);
  }
  if (whs && whs.length) {
    out.push(`WAREHOUSES (${whs.length}): ${whs.slice(0, 20).map((w) => `${str(w.name) || str(w.code)}${str(w.type) ? ` (${str(w.type)})` : ''}${str(w.status) && str(w.status) !== 'Active' ? ` [${str(w.status)}]` : ''}`).join('; ')}.`);
  }
  return out;
}

// ---------------------------------------------------------------- Accounts: journals, chart of accounts, opening balances
/** Every journal line since the date, page by page (the database gives at most 1,000 rows a request), up to 20,000. */
async function journalLines(from: string): Promise<Row[] | null> {
  const all: Row[] = [];
  for (let page = 0; page < 20; page++) {
    const rows = await read('journal_entry_lines', 'id, account_id, debit, credit, journal_entries!inner(entry_date)', 'id', 1000,
      (q) => q.gte('journal_entries.entry_date', from).range(page * 1000, page * 1000 + 999));
    if (!rows) return page ? all : null;
    all.push(...rows);
    if (rows.length < 1000) break;
  }
  return all;
}
async function accountFacts(can: (m: string) => boolean): Promise<string[]> {
  const out: string[] = [];
  const from = fyStart();
  const [accounts, lines, entries, openings] = await Promise.all([
    read('chart_of_accounts', 'id, code, name, account_type, is_group, status', 'sort_order', 1000),
    journalLines(from),
    read('journal_entries', 'entry_no, entry_date, voucher_type, narration, reference, is_system', 'entry_date', 300, (q) => q.gte('entry_date', from)),
    can('opening-balances') ? read('cnc_opening_entries', 'entry_type, status, party_name, item_name, side, amount, opening_date', 'opening_date', 500) : Promise.resolve(null),
  ]);
  if (accounts && accounts.length && lines && lines.length) {
    const acc = new Map(accounts.map((a) => [String(a.id), a]));
    const bal = new Map<string, number>();
    for (const l of lines) bal.set(String(l.account_id), (bal.get(String(l.account_id)) ?? 0) + num(l.debit) - num(l.credit));
    const ofType = (t: string) => [...bal.entries()].filter(([id]) => str(acc.get(id)?.account_type) === t);
    const income = -ofType('INCOME').reduce((a, [, v]) => a + v, 0);
    const expense = ofType('EXPENSE').reduce((a, [, v]) => a + v, 0);
    const top = (t: string, sign: number) => ofType(t).map(([id, v]) => [str(acc.get(id)?.name), v * sign] as const).filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, v]) => `${n} ${money(v)}`).join('; ');
    out.push(`ACCOUNTS (from the journals, this financial year since ${from}; ${lines.length} journal lines${lines.length >= 20000 ? ', more not read' : ''}): Income ${money(income)}, Expenses ${money(expense)}, Profit ${money(income - expense)}.`
      + ` Top income: ${top('INCOME', -1) || 'none'}. Top expenses: ${top('EXPENSE', 1) || 'none'}.`
      + ` Asset balances: ${top('ASSET', 1) || 'none'}. Liability balances: ${top('LIABILITY', -1) || 'none'}.`
      + ` (The Profit & Loss, Balance Sheet and Trial Balance pages are the exact figures; these are totals of the journals read.)`);
  }
  if (entries && entries.length) {
    out.push(`VOUCHERS THIS FINANCIAL YEAR (${entries.length} read): By type: ${countBy(entries, (e) => str(e.voucher_type))}; ${entries.filter((e) => !e.is_system).length} entered by hand.`
      + ` Latest: ${entries.slice(0, 10).map((e) => `${str(e.entry_no)} ${day(e.entry_date)} ${str(e.voucher_type)}${str(e.narration) ? `: ${clip(e.narration, 60)}` : ''}`).join('; ')}.`);
  } else if (accounts && accounts.length) {
    out.push(`CHART OF ACCOUNTS (${accounts.length} accounts): By type: ${countBy(accounts, (a) => str(a.account_type))}. No journal entries this financial year yet.`);
  }
  if (openings && openings.length) {
    const posted = openings.filter((o) => str(o.status) === 'Posted');
    const sum = (t: string) => money(posted.filter((o) => str(o.entry_type) === t).reduce((a, o) => a + num(o.amount), 0));
    out.push(`OPENING BALANCES (${openings.length} entries: ${countBy(openings, (o) => str(o.status))}): Posted totals — bank ${sum('BANK')}, customers ${sum('CUSTOMER')}, suppliers ${sum('SUPPLIER')}, stock ${sum('STOCK')}.`);
  }
  return out;
}

// ---------------------------------------------------------------- Digital Store
async function digitalStoreFacts(): Promise<string[]> {
  const out: string[] = [];
  const [stores, items, orders] = await Promise.all([
    read('digital_stores', 'id, name, racks, rows_per_rack, slots_per_row', 'created_at', 20),
    read('digital_store_items', 'store_id, name, sku, price', 'created_at', 500),
    read('digital_store_orders', 'order_no, item_name, qty, unit, total, customer_name, status, ordered_by_name, created_at', 'created_at', 300),
  ]);
  if (stores && stores.length) {
    out.push(`DIGITAL STORE (${stores.length} store${stores.length > 1 ? 's' : ''}, ${(items ?? []).length} items on the shelves): ${stores.map((s) => `${str(s.name)} ${num(s.racks)} racks`).join('; ')}.`
      + ((items ?? []).length ? ` Items: ${(items ?? []).slice(0, 20).map((i) => `${str(i.name)}${i.price != null ? ` ${money(num(i.price))}` : ''}`).join('; ')}.` : ''));
  }
  if (orders && orders.length) {
    const month = orders.filter((o) => str(o.created_at).slice(0, 7) === todayIso().slice(0, 7));
    out.push(`DIGITAL STORE ORDERS (${orders.length}; this month ${month.length} worth ${money(month.reduce((a, o) => a + num(o.total), 0))}): By status: ${countBy(orders, (o) => str(o.status))}.`
      + ` Latest: ${orders.slice(0, 10).map((o) => `${str(o.order_no)} ${str(o.item_name)} x${num(o.qty)} for ${str(o.customer_name)} ${money(num(o.total))} [${str(o.status)}]`).join('; ')}.`);
  }
  return out;
}

// ---------------------------------------------------------------- JD Build
async function jdFacts(names: Map<string, string>): Promise<string[]> {
  const [jds, links] = await Promise.all([
    read('cnc_job_descriptions', 'id, title', 'created_at', 200),
    read('cnc_user_job_descriptions', 'user_id, user_email, jd_id', 'created_at', 500),
  ]);
  if (!jds || !jds.length) return [];
  const holders = new Map<string, string[]>();
  for (const l of links ?? []) {
    const k = String(l.jd_id);
    holders.set(k, [...(holders.get(k) ?? []), names.get(str(l.user_id)) || str(l.user_email).split('@')[0]]);
  }
  return [`JOB DESCRIPTIONS (JD Build, ${jds.length}; ${(links ?? []).length} people linked): ${jds.slice(0, 40).map((j) => `${str(j.title)}${holders.get(String(j.id))?.length ? ` → ${holders.get(String(j.id))!.slice(0, 6).join(', ')}` : ' (no one yet)'}`).join('; ')}.`];
}

// ---------------------------------------------------------------- BI Chat meetings (the person's own)
async function meetingFacts(mine: string[], names: Map<string, string>): Promise<string[]> {
  if (!mine.length) return [];
  const parts = await read('bi_chat_meeting_participants', 'meeting_id, status', 'meeting_id', 300, (q) => q.in('user_id', mine));
  const invited = (parts ?? []).map((p) => String(p.meeting_id));
  const cols = 'id, title, description, start_time, end_time, meeting_type, status, organizer_id';
  const [org, inv] = await Promise.all([
    read('bi_chat_meetings', cols, 'start_time', 60, (q) => q.in('organizer_id', mine).gte('start_time', daysAgo(14))),
    invited.length ? read('bi_chat_meetings', cols, 'start_time', 60, (q) => q.in('id', invited.slice(0, 200)).gte('start_time', daysAgo(14))) : Promise.resolve([] as Row[]),
  ]);
  const all = new Map<string, Row>();
  for (const m of [...(org ?? []), ...(inv ?? [])]) all.set(String(m.id), m);
  if (!all.size) return [];
  const now = new Date().toISOString();
  const list = [...all.values()].sort((a, b) => str(a.start_time).localeCompare(str(b.start_time)));
  const next = list.filter((m) => str(m.end_time) >= now && str(m.status) !== 'cancelled');
  const past = list.filter((m) => str(m.end_time) < now).reverse();
  const fmt = (m: Row) => `${when(m.start_time)} ${str(m.title)} (${str(m.meeting_type)}, by ${names.get(str(m.organizer_id)) || 'someone'})${str(m.status) !== 'scheduled' ? ` [${str(m.status)}]` : ''}`;
  return [`BI CHAT MEETINGS (the asking person's own): coming up ${next.length}: ${next.slice(0, 10).map(fmt).join('; ') || 'none'}. Last 14 days: ${past.slice(0, 8).map(fmt).join('; ') || 'none'}.`];
}

// ---------------------------------------------------------------- WhatsApp (through the BI server, which checks WhatsApp View)
async function whatsappFacts(companyId: string): Promise<string[]> {
  const { chats } = await waApi<{ chats: WaChat[] }>(companyId, 'chats');
  const list = (chats ?? []).filter((c) => !c.archived).sort((a, b) => num(b.timestamp) - num(a.timestamp));
  if (!list.length) return [];
  const unread = list.filter((c) => num(c.unreadCount) > 0);
  const ts = (t: number) => when(new Date(t > 1e12 ? t : t * 1000).toISOString());
  return [`WHATSAPP (the company's linked number, ${list.length} chats; ${unread.length} with unread messages, ${unread.reduce((a, c) => a + num(c.unreadCount), 0)} unread in all; ${list.filter((c) => c.isGroup).length} groups):`
    + ` Unread: ${unread.slice(0, 10).map((c) => `${str(c.name) || str(c.phone) || 'contact'} (${num(c.unreadCount)})`).join('; ') || 'none'}.`
    + ` Latest chats: ${list.slice(0, 15).map((c) => `${str(c.name) || str(c.phone) || 'contact'} ${ts(num(c.timestamp))}: "${clip(c.lastMessage || c.lastMessageType, 80)}"`).join('; ')}.`];
}

// ---------------------------------------------------------------- Mail (through the BI server: only mailboxes and mails this person may see)
async function mailFacts(companyId: string): Promise<string[]> {
  const out: string[] = [];
  const { accounts } = await mailIntegrationApi.getAccounts(companyId);
  const boxes = (accounts ?? []).slice(0, 3);
  const inboxes = await Promise.all(boxes.map((a) => withTimeout(mailIntegrationApi.listMail({ account_id: a.id, folder: 'inbox', page: 0 }), 7000)
    .then((r) => ({ box: a, mails: r?.mails ?? [] }))));
  for (const { box, mails } of inboxes) {
    if (!mails.length) continue;
    const unread = mails.filter((m) => !m.read);
    const from = (m: { from: { name: string; address: string }[] }) => str(m.from?.[0]?.name) || str(m.from?.[0]?.address);
    out.push(`MAIL INBOX ${box.email} (latest ${mails.length}; ${unread.length} unread): ${mails.slice(0, 12).map((m) => `${from(m)} ${when(m.at)}: "${clip(m.subject, 80)}"${m.read ? '' : ' [unread]'}${m.answered ? ' [replied]' : ''}`).join('; ')}.`);
  }
  const logs = await withTimeout(mailIntegrationApi.getLogs(), 6000);
  const sent = (logs?.logs ?? []).filter((l: Row) => str(l.created_at) >= daysAgo(30));
  if (sent.length) {
    out.push(`MAILS SENT FROM BI (last 30 days, ${sent.length}): ${sent.slice(0, 10).map((l: Row) => `${when(l.created_at)} to ${(Array.isArray(l.to_addresses) ? l.to_addresses : []).slice(0, 2).join(', ')}: "${clip(l.subject, 70)}"${l.ai_generated ? ' (AI)' : ''}`).join('; ')}.`);
  }
  return out;
}

// ---------------------------------------------------------------- Audit Logs (admins only, by the database's own rule)
async function auditFacts(): Promise<string[]> {
  const ev = await read('erp_audit_events', 'created_at, actor_name, actor_email, category, action, entity, record_label, summary', 'created_at', 300, (q) => q.gte('created_at', daysAgo(7)));
  if (!ev || !ev.length) return [];
  const actor = (e: Row) => str(e.actor_name) || str(e.actor_email).split('@')[0] || 'system';
  return [`AUDIT LOG (last 7 days, ${ev.length} events): By kind: ${countBy(ev, (e) => `${str(e.category)}/${str(e.action)}`, 10)}. By person: ${countBy(ev, actor)}. By table: ${countBy(ev.filter((e) => e.entity), (e) => str(e.entity))}.`
    + ` Latest: ${ev.slice(0, 15).map((e) => `${when(e.created_at)} ${actor(e)} ${str(e.action)}${str(e.entity) ? ` ${str(e.entity)}` : ''}${str(e.record_label) ? ` ${clip(e.record_label, 40)}` : ''}${str(e.summary) ? ` — ${clip(e.summary, 80)}` : ''}`).join('; ')}.`];
}

/** Facts for the rest of BI, each only for the menus this person may view. */
export async function opsFacts(can: (m: string) => boolean, companyId: string, names: Map<string, string>): Promise<string[]> {
  const mine = (can('clarity') || can('bi-chat')) ? ((await withTimeout(myUserIds(), 4000)) ?? []) : [];
  const acc = can('ledger') || can('trial-balance') || can('profit-loss') || can('balance-sheet') || can('money-flow') || can('opening-balances');
  const parts = await Promise.all([
    can('clarity') ? withTimeout(clarityFacts(mine)) : null,
    can('product-blueprint') || can('engineering') ? withTimeout(routingFacts(can)) : null,
    can('purchase-requisitions') || can('inventory') || can('production') ? withTimeout(requestFacts(can)) : null,
    can('inventory') || can('stock-adjustment') ? withTimeout(stockFacts()) : null,
    acc ? withTimeout(accountFacts(can), 10000) : null,
    can('digital-store') ? withTimeout(digitalStoreFacts()) : null,
    can('jd-build') ? withTimeout(jdFacts(names)) : null,
    can('bi-chat') ? withTimeout(meetingFacts(mine, names)) : null,
    can('whatsapp') && companyId ? withTimeout(whatsappFacts(companyId), 8000) : null,
    can('email-integration') && companyId ? withTimeout(mailFacts(companyId), 9000) : null,
    can('audit-logs') ? withTimeout(auditFacts()) : null,
  ]);
  return parts.flatMap((p) => p ?? []);
}
