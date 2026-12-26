/* Argus BI as an app in ChatGPT (and Claude): a Model Context Protocol (MCP) server at /api/mcp.
   - Sign-in: Supabase Auth's OAuth 2.1 server. ChatGPT finds it through /.well-known/oauth-protected-resource, the person
     signs in with their own BI login and approves on BI's page /oauth/consent. ChatGPT then sends that person's access token.
   - Every read runs AS THAT PERSON (their token, the publishable key): the database's row-level security, their companies
     and their menu rights (Access Management, "Full off" switches) apply exactly as in BI. Nothing uses the secret key.
   - The menu tools below only read, and say so (readOnlyHint). The data tools in dataTools.cjs find, add, change and delete
     rows within the person's switched-on menus and their Create / Edit / Delete rights.
   - Every tool call is written to the Audit Log under the person's name (erp_log_ai_event, category 'ai').
   - Stateless Streamable HTTP: each POST carries one JSON-RPC message (or a batch) and gets a JSON answer. */
const { createClient } = require('@supabase/supabase-js');

const SB_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const SB_PUB = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const VERSION = '1.4.0';

/* ------------------------------------------------------------------ small helpers */
const str = (v) => (v == null ? '' : String(v).trim());
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const day = (v) => str(v).slice(0, 10);
const first = (r, keys) => { for (const k of keys) if (r && r[k] != null && r[k] !== '') return r[k]; return undefined; };
const clip = (v, n) => { const s = str(v).replace(/\s+/g, ' '); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const money = (n) => Math.round(num(n) * 100) / 100;
/** a date-time as "YYYY-MM-DD HH:MM" in India time */
const when = (v) => { const t = new Date(str(v)); return !str(v) || Number.isNaN(t.getTime()) ? str(v).slice(0, 16) : new Date(t.getTime() + 5.5 * 3600e3).toISOString().slice(0, 16).replace('T', ' '); };
const todayIso = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);   // India date
const lim = (v, d, max) => Math.max(1, Math.min(max, Math.floor(num(v) || d)));
const CLOSED = /cancel|closed|lost|reject|declin|dropped|void|complete|delivered|invoiced/i;

function origin(req) {
  if (process.env.PUBLIC_APP_URL) return process.env.PUBLIC_APP_URL.replace(/\/+$/, '');
  const proto = str(req.headers['x-forwarded-proto']).split(',')[0] || req.protocol || 'https';
  return `${proto}://${str(req.headers['x-forwarded-host']).split(',')[0] || req.headers.host}`;
}
const resourceUrl = (req) => `${origin(req)}/api/mcp`;
const metadataUrl = (req) => `${origin(req)}/.well-known/oauth-protected-resource/api/mcp`;

/* ------------------------------------------------------------------ the signed-in person */
async function personFor(token) {
  if (!SB_URL || !SB_PUB || !token) return { error: 'Argus BI has no database connection on this server.' };
  const db = createClient(SB_URL, SB_PUB, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
  const why = [];
  const { data, error } = await db.auth.getUser(token).catch((e) => ({ data: null, error: e }));
  if (!error && data && data.user) return { db, user: data.user, token };
  why.push(`session: ${(error && (error.message || error.status)) || 'no user'}`);
  /* ChatGPT / Claude send an OAuth 2.1 access token, not a BI session token, so
     /auth/v1/user can reject a valid sign-in with 401. Validate those tokens
     through the OAuth userinfo endpoint, then through their JWT claims. The
     database calls still run with the same token, so RLS and menu rights apply. */
  try {
    const r = await fetch(`${SB_URL}/auth/v1/oauth/userinfo`, { headers: { Authorization: `Bearer ${token}`, apikey: SB_PUB } });
    if (r.ok) {
      const info = await r.json();
      if (info && info.sub) {
        return { db, token, user: { id: info.sub, email: info.email || '', user_metadata: { full_name: info.name || info.preferred_username || '' } } };
      }
      why.push('userinfo: no sub');
    } else {
      why.push(`userinfo: ${r.status} ${(await r.text().catch(() => '')).slice(0, 120)}`);
    }
  } catch (e) {
    why.push(`userinfo: ${e && e.message}`);
  }
  try {
    if (typeof db.auth.getClaims === 'function') {
      const { data: claimsData, error: claimsError } = await db.auth.getClaims(token);
      const claims = claimsData && claimsData.claims;
      if (!claimsError && claims && claims.sub) {
        return { db, token, user: { id: claims.sub, email: claims.email || '', user_metadata: { full_name: claims.name || (claims.user_metadata && claims.user_metadata.full_name) || '' } } };
      }
      why.push(`claims: ${(claimsError && (claimsError.message || claimsError.status)) || 'no sub'}`);
    } else {
      why.push('claims: unsupported');
    }
  } catch (e) {
    why.push(`claims: ${e && e.message}`);
  }
  return { error: why.join(' | ') };
}

/* For the server log only: when a refused token was issued and ran out, and whether it is an AI app's. Never the token itself. */
function tokenFacts(token) {
  try {
    const c = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    const at = (v) => (v ? new Date(v * 1000).toISOString() : '?');
    return `issued ${at(c.iat)}, expires ${at(c.exp)}, ${c.client_id ? 'AI app token' : 'BI session token'}`;
  } catch (_e) { return 'token is not a readable JWT'; }
}

/* Which BI menus the person may view: the same rules as the BI app (src/config/permissions.ts effectiveMatrix + Full off). */
const ADMIN_ONLY = ['admin-users', 'admin-user-admin', 'admin-access', 'admin-companies', 'settings', 'audit-logs', 'jd-build', 'email-integration'];
async function rightsFor(p) {
  if (p.rights) return p.rights;
  const [perm, sess] = await Promise.all([p.db.rpc('erp_get_permissions'), p.db.rpc('erp_get_session')]);
  const payload = (perm && perm.data) || {};
  const session = (sess && sess.data) || {};
  const me = session.user || {};
  const active = session.status === 'authorized';   // inactive, not registered, company switched off ... see nothing
  const role = payload.role || me.role || null;
  const rows = Array.isArray(payload.permissions) ? payload.permissions : [];
  const own = new Map(rows.map((r) => [r.module_key, !!r.can_view]));
  const flags = new Map(rows.map((r) => [r.module_key, r]));
  /* a menu inside a heading (crm-*, att-*, report-*) that was never saved on its own follows its heading, as in BI */
  const HEADING = [[/^crm-/, 'leads-crm'], [/^att-/, 'ai-attendance'], [/^report-/, 'reports']];
  const rowOf = (key) => {
    if (flags.has(key)) return flags.get(key);
    const h = HEADING.find(([re]) => re.test(key));
    return h ? flags.get(h[1]) : undefined;
  };
  let off = [];
  try {
    const companyId = (session.company && session.company.id) || me.active_company_id || me.company_id || null;
    const r = await p.db.rpc('erp_get_disabled_modules', companyId ? { p_company_id: companyId } : {});
    if (!r.error && Array.isArray(r.data)) off = r.data.filter((k) => typeof k === 'string');
  } catch (_e) { off = []; }
  const demo = payload.demo || null;
  const pick = demo && Array.isArray(demo.modules) ? new Set(demo.modules) : null;
  const can = (key) => {
    if (!active) return false;
    if (key === 'dashboard') return true;
    if (off.includes(key)) return false;
    if (demo && (role === 'COMPANY_ADMIN' || role === 'USER')) {
      if (ADMIN_ONLY.includes(key)) return false;
      if (pick) return pick.has(key);
      return role === 'COMPANY_ADMIN' ? true : !!own.get(key);
    }
    if (role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN') return true;
    if (role === 'SUPPORT') return !ADMIN_ONLY.includes(key);
    const head = HEADING.find(([re]) => re.test(key));
    if (head && !can(head[1])) return false;   // a heading switched off takes its inside menus with it
    const row = rowOf(key);
    return !!(row && row.can_view);
  };
  /* view / create / edit / delete of one menu, as Access Management sets it; admins may do all in the menus they have */
  const may = (key, action) => {
    if (!can(key)) return false;
    if (action === 'view') return true;
    if (role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN' || role === 'SUPPORT') return true;
    const row = rowOf(key);
    return !!(row && row[`can_${action}`]);
  };
  p.rights = { role, session, me, active, can, may, any: (keys) => keys.some(can) };
  return p.rights;
}

/* ------------------------------------------------------------------ reading */
async function rows(p, table, order, limit, extra) {
  let q = p.db.from(table).select('*').order(order, { ascending: false }).limit(limit);
  if (extra) q = extra(q);
  let r = await q;
  if (r.error && /column|order/i.test(r.error.message || '')) r = await p.db.from(table).select('*').limit(limit);   // a table without that date column
  if (r.error) throw new Error(`Could not read ${table}: ${r.error.message}`);
  return r.data || [];
}
const matches = (r, q) => !q || JSON.stringify(r).toLowerCase().includes(String(q).toLowerCase());
const inRange = (d, from, to) => (!from || d >= from) && (!to || (d && d <= to));

/* the sales and production documents, each described once */
const DOCS = {
  enquiries: {
    table: 'cnc_enquiries', modules: ['enquiries', 'sales-pipeline'], page: '/sales/in-house', title: 'Enquiries',
    date: ['received_date', 'enquiry_date', 'created_at'],
    map: (r) => ({ no: first(r, ['enquiry_no', 'lead_no']), date: day(first(r, ['received_date', 'enquiry_date', 'created_at'])), customer: first(r, ['customer', 'customer_name', 'company_name']),
      product: first(r, ['part_name', 'product_name']), quantity: r.quantity, stage: first(r, ['pipeline_stage', 'status']), status: r.status, value: first(r, ['total_value', 'total_amount', 'amount', 'price']) }),
  },
  quotations: {
    table: 'cnc_quotations', modules: ['quotations', 'menu-quotations', 'sales-pipeline'], page: '/sales/quotations', title: 'Quotations',
    date: ['date', 'quote_date', 'created_at'],
    map: (r) => ({ no: first(r, ['quote_no', 'quotation_no']), date: day(first(r, ['date', 'quote_date', 'created_at'])), customer: first(r, ['customer', 'customer_name', 'company_name']),
      product: first(r, ['part_name', 'product_name']), value: money(first(r, ['total_value', 'grand_total', 'total', 'amount'])), status: first(r, ['status', 'pipeline_stage']), valid_until: day(first(r, ['valid_until', 'validity_date'])) }),
  },
  sales_orders: {
    table: 'cnc_sales_orders', modules: ['sales-orders', 'menu-sales-orders', 'sales-pipeline'], page: '/sales/orders', title: 'Sales orders',
    date: ['order_date', 'created_at'],
    map: (r) => ({ no: first(r, ['so_no', 'order_no', 'sales_order_no']), date: day(first(r, ['order_date', 'created_at'])), customer: first(r, ['customer_name', 'customer', 'company_name']),
      po_no: first(r, ['po_no', 'customer_po']), product: first(r, ['part_name', 'product_name']), value: money(first(r, ['total_value', 'grand_total', 'total_amount', 'total', 'amount', 'order_value'])),
      delivery_date: day(first(r, ['delivery_date', 'due_date'])), status: first(r, ['status', 'pipeline_stage']) }),
  },
  deliveries: {
    table: 'cnc_deliveries', modules: ['delivery', 'menu-delivery', 'sales-pipeline'], page: '/operations/delivery', title: 'Delivery challans',
    date: ['delivery_date', 'created_at'],
    map: (r) => ({ no: first(r, ['delivery_no', 'dc_no', 'challan_no']), date: day(first(r, ['delivery_date', 'created_at'])), customer: first(r, ['customer_name', 'customer', 'company_name']),
      product: first(r, ['part_name', 'product_name']), quantity: first(r, ['quantity', 'qty']), status: r.status, invoiced: first(r, ['invoice_no', 'invoiced']) }),
  },
  purchase_orders: {
    table: 'cnc_purchase_orders', modules: ['purchase-orders'], page: '/purchasing/orders', title: 'Purchase orders',
    date: ['order_date', 'po_date', 'created_at'],
    map: (r) => ({ no: first(r, ['po_no', 'order_no']), date: day(first(r, ['order_date', 'po_date', 'created_at'])), supplier: first(r, ['supplier_name', 'supplier', 'vendor']),
      value: money(first(r, ['total_amount', 'total_value', 'total', 'amount'])), expected: day(first(r, ['expected_date', 'delivery_date'])), status: r.status }),
  },
  work_orders: {
    table: 'cnc_work_orders', modules: ['production', 'scheduling', 'machine-log'], page: '/production/work-orders', title: 'Work orders',
    date: ['start_date', 'created_at'],
    map: (r) => ({ no: first(r, ['wo_no', 'work_order_no']), date: day(first(r, ['start_date', 'created_at'])), product: first(r, ['part_name', 'product_name']), customer: first(r, ['customer_name', 'customer']),
      quantity: r.quantity, completed: r.completed, rejected: r.rejected, due: day(first(r, ['due_date', 'end_date'])), status: r.status, priority: r.priority }),
  },
  job_cards: {
    table: 'cnc_job_cards', modules: ['production', 'scheduling', 'machine-log'], page: '/production/job-cards', title: 'Job cards',
    date: ['created_at'],
    map: (r) => ({ no: first(r, ['job_card_no', 'jc_no', 'card_no']), date: day(r.created_at), work_order: first(r, ['wo_no', 'work_order_no']), product: first(r, ['part_name', 'product_name']),
      process: first(r, ['process_name', 'operation']), machine: first(r, ['machine', 'machine_name']), operator: first(r, ['operator', 'operator_name']), quantity: first(r, ['quantity', 'qty']), status: r.status }),
  },
};

/* ------------------------------------------------------------------ the tools */
const listArgs = {
  query: { type: 'string', description: 'Words to look for (customer, number, product, ...). Leave out for the latest.' },
  status: { type: 'string', description: 'Only this status or stage (part of the word is enough), e.g. "pending", "quotation".' },
  open_only: { type: 'boolean', description: 'Leave out closed, cancelled, lost, completed and delivered ones.' },
  from: { type: 'string', description: 'From this date (YYYY-MM-DD).' },
  to: { type: 'string', description: 'Up to this date (YYYY-MM-DD).' },
  limit: { type: 'number', description: 'How many to return (default 25, at most 100).' },
};
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const tool = (name, title, description, properties, run, extra = {}) => ({ name, title, description, inputSchema: { type: 'object', properties, additionalProperties: false, ...extra }, annotations: { title, ...RO }, run });

function docTool(kind) {
  const d = DOCS[kind];
  return tool(`list_${kind}`, d.title, `${d.title} in Argus BI (page ${d.page}), newest first, with filters. To add, edit or delete records, use insert_rows, update_rows or delete_rows.`, listArgs, async (p, a) => {
    const r = await rightsFor(p);
    if (!r.any(d.modules)) return denied(d.title);
    const all = await rows(p, d.table, d.date[d.date.length - 1] === 'created_at' ? 'created_at' : d.date[0], 1000);
    const list = all.map((x) => ({ raw: x, v: d.map(x) }))
      .filter(({ raw, v }) => matches(raw, a.query) && (!a.status || str(v.status || v.stage).toLowerCase().includes(str(a.status).toLowerCase()))
        && (!a.open_only || !CLOSED.test(str(v.status || v.stage))) && inRange(v.date, a.from, a.to))
      .map(({ v }) => v);
    const n = lim(a.limit, 25, 100);
    return { kind, total_matching: list.length, showing: Math.min(n, list.length), read_from_latest: all.length, items: list.slice(0, n), open_in_bi: d.page };
  });
}
/* why a signed-in person gets nothing, in words they can act on */
const noAccess = (status) => ({
  not_google: 'Argus BI has not recorded this app as approved yet. Open Argus BI once in the browser, signed in with Google, then ask again. (If it still fails, the administrator must run the SQL file 20270106000000_ai_app_links.sql.)',
  not_registered: 'This e-mail is not a user of Argus BI. Ask your administrator to add you.',
  inactive: 'Your Argus BI user is switched off. Ask your administrator.',
  company_inactive: 'Your company is switched off in Argus BI. Ask your administrator.',
  account_conflict: 'This e-mail is linked to another sign-in in Argus BI. Ask your administrator.',
}[str(status)] || `This sign-in has no access to Argus BI (${str(status) || 'unknown'}). Ask your administrator.`);
const denied = (what) => ({ error: `You do not have the right to view ${what} in Argus BI. Ask your administrator (Access Management).` });

const TOOLS = [
  tool('whoami', 'Who am I in Argus BI', 'The signed-in person, their role, the company whose data the answers come from, and which BI menus they may view. Call this first when unsure what is allowed.', {}, async (p) => {
    const r = await rightsFor(p);
    const s = r.session || {};
    if (!r.active) return { email: p.user.email, error: noAccess(s.status) };
    const menus = ['enquiries', 'quotations', 'sales-orders', 'delivery', 'invoices', 'inventory', 'production', 'scheduling', 'purchase-orders', 'suppliers', 'companies', 'leads-crm', 'sim-calls', 'tele-crm']
      .filter((k) => r.can(k) || (k === 'quotations' && r.can('menu-quotations')) || (k === 'sales-orders' && r.can('menu-sales-orders')) || (k === 'invoices' && r.can('menu-invoices')) || (k === 'delivery' && r.can('menu-delivery')));
    return { name: r.me.full_name || (p.user.user_metadata && p.user.user_metadata.full_name) || null, email: p.user.email, role: r.role,
      company: (s.company && s.company.company_name) || null,
      demo_company: s.demo && s.demo.active ? s.demo.company_name : undefined,
      note: r.role === 'SUPER_ADMIN' && !r.me.active_company_id ? 'Super Admin with no company picked: answers include every company. Pick a company in BI (profile menu) to see one.' : undefined,
      may_view: menus,
      write_tools: ['create_enquiry', 'insert_rows', 'update_rows', 'delete_rows'],
      access_note: 'This connector can add, edit and delete records within the menus and rights of the signed-in person. It is not read-only.' };
  }),

  tool('business_summary', 'Business summary', 'Headline figures for today: enquiries, quotations and orders this month, invoiced / received / outstanding / overdue money, low stock, open work orders, Leads CRM pipeline. Only the parts the person may view. To add, edit or delete records, use insert_rows, update_rows or delete_rows.', {}, async (p) => {
    const r = await rightsFor(p);
    if (!r.active) return { error: noAccess((r.session || {}).status) };
    const ym = todayIso().slice(0, 7);
    const out = { date: todayIso() };
    const jobs = [];
    const month = (list, keys) => list.filter((x) => day(first(x, keys)).startsWith(ym));
    if (r.any(DOCS.enquiries.modules)) jobs.push(rows(p, 'cnc_enquiries', 'created_at', 1000).then((l) => { out.enquiries = { this_month: month(l, DOCS.enquiries.date).length, open: l.filter((x) => !CLOSED.test(str(first(x, ['pipeline_stage', 'status'])))).length }; }));
    if (r.any(DOCS.quotations.modules)) jobs.push(rows(p, 'cnc_quotations', 'created_at', 1000).then((l) => { const m = month(l, DOCS.quotations.date); out.quotations = { this_month: m.length, value_this_month: money(m.reduce((a, x) => a + num(first(x, ['total_value', 'grand_total', 'total', 'amount'])), 0)) }; }));
    if (r.any(DOCS.sales_orders.modules)) jobs.push(rows(p, 'cnc_sales_orders', 'created_at', 1000).then((l) => { const m = month(l, DOCS.sales_orders.date); out.sales_orders = { this_month: m.length, value_this_month: money(m.reduce((a, x) => a + num(first(x, ['total_value', 'grand_total', 'total_amount', 'total', 'amount', 'order_value'])), 0)), open: l.filter((x) => !CLOSED.test(str(x.status))).length }; }));
    if (r.any(['invoices', 'menu-invoices'])) jobs.push(p.db.rpc('erp_invoices_summary', {}).then(({ data, error }) => { if (!error && data) out.invoices = { total_invoices: data.total_invoices, invoiced: money(data.total_value), received: money(data.total_received), outstanding: money(data.outstanding), overdue_count: data.overdue_count, overdue_amount: money(data.overdue_amount), ageing: data.ageing, top_customers: data.top_customers }; }));
    if (r.can('inventory')) jobs.push(rows(p, 'cnc_raw_materials', 'created_at', 2000).then((l) => { const low = l.filter((m) => num(m.min_stock) > 0 && num(m.stock_qty) <= num(m.min_stock)); out.stock = { materials: l.length, at_or_below_minimum: low.length, at_zero: l.filter((m) => num(m.stock_qty) <= 0).length, lowest: low.slice(0, 8).map((m) => ({ name: first(m, ['name', 'material_code']), in_stock: num(m.stock_qty), minimum: num(m.min_stock), unit: m.uom })) }; }));
    if (r.any(DOCS.work_orders.modules)) jobs.push(rows(p, 'cnc_work_orders', 'created_at', 1000).then((l) => { const open = l.filter((w) => !/complete|closed|cancel/i.test(str(w.status))); out.production = { open_work_orders: open.length, late: open.filter((w) => { const due = day(first(w, ['due_date', 'end_date'])); return due && due < todayIso(); }).length }; }));
    if (r.can('leads-crm')) jobs.push(rows(p, 'crm_leads', 'created_at', 2000, (q) => q.is('deleted_at', null)).then((l) => { const act = l.filter((x) => !x.archived_at); const open = act.filter((x) => !['converted', 'paid', 'lost'].includes(str(x.status))); out.leads = { total: act.length, new_this_month: act.filter((x) => str(x.created_at).startsWith(ym)).length, open: open.length, open_value: money(open.reduce((a, x) => a + num(x.expected_value), 0)), won: act.filter((x) => ['converted', 'paid'].includes(str(x.status))).length, lost: act.filter((x) => str(x.status) === 'lost').length }; }));
    const done = await Promise.allSettled(jobs);
    const failed = done.filter((d) => d.status === 'rejected').length;
    if (failed) out.note = `${failed} part(s) could not be read just now.`;
    return out;
  }),

  ...Object.keys(DOCS).map(docTool),

  tool('list_invoices', 'Invoices', 'Commercial invoices in Argus BI (page /finance/invoices) with amount, received and balance. Use unpaid_only for money still to come in, overdue_only for past the due date. To add, edit or delete records, use insert_rows, update_rows or delete_rows.', {
    query: listArgs.query, unpaid_only: { type: 'boolean', description: 'Only invoices with a balance still to be received.' },
    overdue_only: { type: 'boolean', description: 'Only unpaid invoices past their due date (30 days after the invoice date when no due date is set).' },
    from: listArgs.from, to: listArgs.to, limit: listArgs.limit,
  }, async (p, a) => {
    const r = await rightsFor(p);
    if (!r.any(['invoices', 'menu-invoices'])) return denied('invoices');
    const { data, error } = await p.db.rpc('erp_invoices', { p_type: null, p_status: null, p_customer: null, p_search: a.query || null, p_from: a.from || null, p_to: a.to || null, p_page: 1, p_page_size: 1000 });
    if (error) throw new Error(error.message);
    const today = todayIso();
    const dueOf = (x) => day(x.due_date) || (x.invoice_date ? new Date(new Date(day(x.invoice_date)).getTime() + 30 * 864e5).toISOString().slice(0, 10) : '');
    let list = ((data && data.rows) || []).filter((x) => !x.cancelled && !/proforma|quotation/i.test(str(x.invoice_type)));
    if (a.unpaid_only || a.overdue_only) list = list.filter((x) => num(x.balance) > 0.5);
    if (a.overdue_only) list = list.filter((x) => dueOf(x) && dueOf(x) < today);
    const n = lim(a.limit, 25, 100);
    return { total_matching: list.length, balance_of_these: money(list.reduce((s, x) => s + num(x.balance), 0)), showing: Math.min(n, list.length),
      items: list.slice(0, n).map((x) => ({ no: x.invoice_no, date: day(x.invoice_date), customer: x.customer_name, type: x.invoice_type, amount: money(first(x, ['total', 'amount'])), received: money(x.received), balance: money(x.balance), due: dueOf(x), days_past_due: dueOf(x) && dueOf(x) < today && num(x.balance) > 0.5 ? Math.round((new Date(today) - new Date(dueOf(x))) / 864e5) : 0, status: x.status })),
      open_in_bi: '/finance/invoices' };
  }),

  tool('list_customers', 'Customers', 'Customers and companies in the All Company Library (page /sales/customers) with contact details. To add, edit or delete records, use insert_rows, update_rows or delete_rows.', { query: listArgs.query, limit: listArgs.limit }, async (p, a) => {
    const r = await rightsFor(p);
    if (!r.any(['companies', 'enquiries', 'sales-pipeline'])) return denied('customers');
    const list = (await rows(p, 'cnc_customers', 'name', 2000)).filter((x) => matches(x, a.query));
    const n = lim(a.limit, 25, 100);
    return { total_matching: list.length, items: list.slice(0, n).map((c) => ({ name: c.name, contact: first(c, ['contact', 'contact_person']), phone: first(c, ['mobile', 'phone']), email: c.email, city: first(c, ['city', 'location']), gst: first(c, ['gst', 'gstin', 'gst_no']), status: c.status })) };
  }),

  tool('list_stock', 'Stock (raw materials)', 'Raw material stock in Argus BI (page /inventory/stock): quantity in stock, minimum, unit. Use low_only for items at or below their minimum. To add, edit or delete records, use insert_rows, update_rows or delete_rows.', {
    query: listArgs.query, low_only: { type: 'boolean', description: 'Only items at or below their minimum stock.' }, limit: listArgs.limit,
  }, async (p, a) => {
    const r = await rightsFor(p);
    if (!r.can('inventory')) return denied('stock');
    let list = (await rows(p, 'cnc_raw_materials', 'created_at', 3000)).filter((x) => matches(x, a.query));
    if (a.low_only) list = list.filter((m) => num(m.min_stock) > 0 && num(m.stock_qty) <= num(m.min_stock)).sort((x, y) => num(x.stock_qty) / num(x.min_stock) - num(y.stock_qty) / num(y.min_stock));
    const n = lim(a.limit, 25, 100);
    return { total_matching: list.length, items: list.slice(0, n).map((m) => ({ code: m.material_code, name: m.name, in_stock: num(m.stock_qty), minimum: num(m.min_stock), unit: m.uom, rate: first(m, ['unit_price', 'unit_cost', 'rate', 'cost']), category: m.category })), open_in_bi: '/inventory/stock' };
  }),

  tool('list_leads', 'Leads CRM leads', 'Leads in the Leads CRM (page /crm/leads): stage, source, campaign, salesperson, expected value, next follow-up. To add, edit or delete records, use insert_rows, update_rows or delete_rows.', {
    query: listArgs.query, status: { type: 'string', description: 'Only this stage, e.g. new, contacted, qualified, proposal, negotiation, converted, lost.' },
    source: { type: 'string', description: 'Only this source, e.g. meta, google, website, whatsapp, manual.' },
    follow_up_due: { type: 'boolean', description: 'Only open leads whose next follow-up time has passed.' }, from: listArgs.from, to: listArgs.to, limit: listArgs.limit,
  }, async (p, a) => {
    const r = await rightsFor(p);
    if (!r.can('leads-crm')) return denied('the Leads CRM');
    const now = new Date().toISOString();
    let list = (await rows(p, 'crm_leads', 'created_at', 3000, (q) => q.is('deleted_at', null))).filter((x) => !x.archived_at && matches(x, a.query) && inRange(day(x.created_at), a.from, a.to));
    if (a.status) list = list.filter((x) => str(x.status).toLowerCase().includes(str(a.status).toLowerCase()));
    if (a.source) list = list.filter((x) => str(x.source).toLowerCase().includes(str(a.source).toLowerCase()));
    if (a.follow_up_due) list = list.filter((x) => x.next_follow_up_at && str(x.next_follow_up_at) < now && !['converted', 'paid', 'lost'].includes(str(x.status)));
    const names = new Map();
    try { const u = await p.db.from('company_users').select('id, auth_user_id, full_name').limit(500); for (const x of u.data || []) { names.set(String(x.id), x.full_name); if (x.auth_user_id) names.set(String(x.auth_user_id), x.full_name); } } catch (_e) { /* names are optional */ }
    const n = lim(a.limit, 25, 100);
    return { total_matching: list.length, items: list.slice(0, n).map((l) => ({ name: l.full_name, organization: l.organization, phone: l.phone, email: l.email, source: l.source, campaign: l.campaign, stage: l.status, priority: l.priority,
      salesperson: names.get(str(l.assigned_to)) || null, expected_value: l.expected_value, next_follow_up: l.next_follow_up_at ? when(l.next_follow_up_at) : null, created: day(l.created_at) })), open_in_bi: '/crm/leads' };
  }),

  tool('list_calls', 'Calls', 'Phone calls: company SIM calls (mobile app) and Tele CRM calls, newest first, for the last days given. To add, edit or delete records, use insert_rows, update_rows or delete_rows.', {
    days: { type: 'number', description: 'How many past days (default 7, at most 60).' }, query: { type: 'string', description: 'A number or contact name.' }, limit: listArgs.limit,
  }, async (p, a) => {
    const r = await rightsFor(p);
    if (!r.any(['sim-calls', 'tele-crm'])) return denied('calls');
    const since = new Date(Date.now() - lim(a.days, 7, 60) * 864e5).toISOString();
    const out = { since: since.slice(0, 10) };
    const n = lim(a.limit, 25, 100);
    if (r.can('sim-calls')) {
      const l = (await rows(p, 'sim_calls', 'started_at', 2000, (q) => q.gte('started_at', since))).filter((x) => matches({ n: x.number, c: x.contact_name }, a.query));
      out.sim_calls = { total: l.length, by_type: l.reduce((m, x) => ({ ...m, [str(x.direction) || 'other']: (m[str(x.direction) || 'other'] || 0) + 1 }), {}),
        items: l.slice(0, n).map((x) => ({ at: when(x.started_at), type: x.direction, number: x.number, contact: x.contact_name, seconds: x.duration_sec, summary: clip(x.transcript_summary, 200) || undefined })) };
    }
    if (r.can('tele-crm')) {
      const l = (await rows(p, 'tele_calls', 'started_at', 2000, (q) => q.gte('started_at', since))).filter((x) => matches({ n: x.customer_number }, a.query));
      out.tele_crm_calls = { total: l.length, items: l.slice(0, n).map((x) => ({ at: when(x.started_at), direction: x.direction, number: x.customer_number, result: x.status, seconds: x.duration_seconds })) };
    }
    return out;
  }),
];
TOOLS.push(...require('./dataTools.cjs')({ rightsFor, SB_URL, SB_PUB }));
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

const INSTRUCTIONS = 'Argus BI is a manufacturing ERP (CNC job shops): enquiries -> quotations -> sales orders -> inward -> production (work orders, job cards) -> delivery challans -> invoices, plus stock, purchasing, a Leads CRM and calls. '
  + 'This connector is NOT read-only. When the person asks to add, create, enter, save, edit, change, update, move, delete or remove anything in Argus BI, do it in the same turn with the data tools. For a new enquiry, lead or dummy enquiry call create_enquiry directly (it generates the next enquiry number and saves to cnc_enquiries); for other additions call list_tables first, then insert_rows. Use update_rows for editing and delete_rows for deleting. Never say the connection is read-only, and never stop at showing a summary table instead of saving. The host app may show its own approval prompt for a write; that is the confirmation, so do not ask for a second confirmation in chat unless a required field is missing or several different records match and choosing the wrong one would change the wrong record. '
  + 'For edit and delete, first use query_rows to find the exact record and filter by id when possible. After a write, report what was saved, changed or deleted from the tool result. If a tool returns a permission or database error, report that exact reason instead of guessing. Every tool answers with the access of the signed-in person: if a tool says the person has no right to something, say so; never guess figures. '
  + 'Names people use may not be table names. A Schedule Log, schedule/task log or Actual Timeline entry is normally cnc_scheduled_tasks with mode "actual" and status "Completed": task_name from the customer, component or work described, task_date as YYYY-MM-DD, and start_time/end_time as HH:mm. A Planned Timeline entry is the same table with mode "planned" and status "Planned". If the person gives a part or work order, finished quantity, process and operator for a production run, use the job-card and work-order tables instead. Do not refuse because there is no table literally named schedule_logs. '
  + 'Answer every question about Argus BI from its data. Never say that something cannot be retrieved before you have tried: use the menu tool that fits, else list_tables with contains (a word of the question), then query_rows or summarize_rows. Only when a tool itself answers with a refusal, say that reason. '
  + 'Tenants, companies using BI, workspaces = the companies table (list_companies; if that tool is not offered, query_rows on companies, total_matching is the count). BI users, logins, staff accounts = company_users. Who may see what = user_module_permissions. Who did what = erp_audit_events. The customers of a company are cnc_customers, which is something else. '
  + 'For how many / total / average / per customer / per month use summarize_rows; if it is not offered, total_matching of query_rows is the count. '
  + 'Data tools: list_tables (first: the tables of the switched-on menus of the person and what they may do in each), query_rows (find anything, e.g. a contact e-mail in cnc_customers, cnc_suppliers or crm_leads), insert_rows, update_rows, delete_rows; call_function for Super Admins and Company Admins. Everything is recorded in the BI Audit Log under the name of the person. '
  + 'Amounts are in Indian rupees (INR). Dates are YYYY-MM-DD and times are India time (IST). Start with business_summary for "how is business" questions, and whoami when unsure what the person may see.';

/* ------------------------------------------------------------------ Audit Log: every tool call, under the person's name */
const QUIET = new Set(['whoami', 'list_tables']);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function auditOf(p, name, a, result) {
  if (QUIET.has(name)) return null;
  const who = p.client || 'AI app';
  const res = result || {};
  const table = str(a.table) || (name.startsWith('list_') ? name.slice(5) : name);
  const look = [a.search || a.query ? `search "${clip(a.search || a.query, 60)}"` : '', Array.isArray(a.filters) && a.filters.length ? a.filters.map((f) => `${f.column} ${f.op || 'eq'} ${clip(JSON.stringify(f.value), 40)}`).join(', ') : ''].filter(Boolean).join('; ');
  const ids = (list) => (Array.isArray(list) ? list.slice(0, 25).map((x) => (x && (x.id ?? x.no ?? x.name)) ?? null).filter((x) => x != null) : undefined);
  let action = 'ai_view';
  let summary;
  if (res.denied) { action = 'ai_denied'; summary = `${who}: not allowed: ${clip(res.error, 200)}`; }
  else if (name === 'insert_rows') { action = 'insert'; summary = `${who}: added ${plural(num(res.added), 'row')} to ${table}`; }
  else if (name === 'update_rows') { action = 'update'; summary = `${who}: changed ${plural(num(res.changed), 'row')} in ${table}${look ? ` (${look})` : ''}: ${clip(JSON.stringify(a.values || {}), 160)}`; }
  else if (name === 'delete_rows') { action = 'delete'; summary = `${who}: deleted ${plural(num(res.deleted), 'row')} from ${table}${look ? ` (${look})` : ''}`; }
  else if (name === 'call_function') { action = 'ai_function'; summary = `${who}: ran ${str(a.name)}`; }
  else summary = `${who}: looked at ${table}${look ? ` (${look})` : ''}${res.total_matching != null ? `, ${plural(num(res.total_matching), 'match')}` : ''}`;
  if (res.error && !res.denied) summary += ` (not done: ${clip(res.error, 120)})`;
  let details = { tool: name, arguments: a, rows: ids(res.rows || res.items) };
  if (JSON.stringify(details).length > 6000) details = { tool: name, arguments: { note: 'too long to keep', text: clip(JSON.stringify(a), 3000) }, rows: details.rows };
  return { action, entity: str(a.table) || name, summary: clip(summary, 590), details };
}
async function audit(p, name, a, result) {
  const e = auditOf(p, name, a, result);
  if (!e) return;
  try { await p.db.rpc('erp_log_ai_event', { p_action: e.action, p_entity: e.entity, p_summary: e.summary, p_details: e.details }); } catch (_e) { /* logging must never stop the answer */ }
}

/* ------------------------------------------------------------------ JSON-RPC */
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

/* the logo and description ChatGPT / Claude show for the app (MCP 2025-11-25 "icons"; older clients ignore them) */
const SITE = (process.env.PUBLIC_APP_URL || 'https://with-cnc.vercel.app').replace(/\/+$/, '');
const ICONS = [
  { src: `${SITE}/pwa-512.png`, mimeType: 'image/png', sizes: ['512x512'] },
  { src: `${SITE}/pwa-192.png`, mimeType: 'image/png', sizes: ['192x192'] },
];
const DESCRIPTION = 'Ask about and work in your Argus BI business data: enquiries, quotations, orders, delivery challans, invoices and overdue payments, stock, production and scheduling, purchase orders, Leads CRM and calls. Add, edit and delete records within your own menus and rights; this connector is not read-only. Every action is in the BI Audit Log.';

/* every tool needs the person's BI sign-in: ChatGPT shows its sign-in button only for tools that say so */
const SIGN_IN = [{ type: 'oauth2', scopes: ['openid', 'email', 'profile'] }];

async function handle(msg, p) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(msg && msg.id, -32600, 'Invalid request');
  const isNote = msg.id === undefined || msg.id === null;
  const { method, params = {} } = msg;
  if (method.startsWith('notifications/')) return null;
  if (isNote) return null;
  switch (method) {
    case 'initialize': {
      const asked = str(params.protocolVersion);
      return ok(msg.id, { protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'argus-bi', title: 'Argus BI', version: VERSION, description: DESCRIPTION, websiteUrl: SITE, icons: ICONS }, instructions: INSTRUCTIONS });
    }
    case 'ping': return ok(msg.id, {});
    case 'tools/list': return ok(msg.id, { tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations, icons: ICONS, securitySchemes: SIGN_IN, _meta: { securitySchemes: SIGN_IN } })) });
    case 'tools/call': {
      const t = BY_NAME.get(str(params.name));
      if (!t) return fail(msg.id, -32602, `Unknown tool: ${str(params.name)}`);
      try {
        const result = await t.run(p, params.arguments || {});
        await audit(p, t.name, params.arguments || {}, result);
        const isError = !!(result && result.error);
        return ok(msg.id, { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError });
      } catch (e) {
        await audit(p, t.name, params.arguments || {}, { error: e.message });
        return ok(msg.id, { content: [{ type: 'text', text: `Argus BI could not answer: ${e.message}` }], isError: true });
      }
    }
    case 'resources/list': return ok(msg.id, { resources: [] });
    case 'prompts/list': return ok(msg.id, { prompts: [] });
    default: return fail(msg.id, -32601, `Method not found: ${method}`);
  }
}

module.exports = function registerMcp(app) {
  /* where ChatGPT learns which sign-in server to use (RFC 9728), at both the path-specific and the root address */
  const protectedResource = (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ resource: resourceUrl(req), authorization_servers: [`${SB_URL}/auth/v1`], bearer_methods_supported: ['header'],
      scopes_supported: ['openid', 'email', 'profile', 'offline_access'], resource_name: 'Argus Business Intelligence', resource_documentation: `${origin(req)}/` });
  };
  app.get('/.well-known/oauth-protected-resource', protectedResource);
  app.get('/.well-known/oauth-protected-resource/api/mcp', protectedResource);
  /* older MCP clients look for the sign-in server's own description on this origin: hand them Supabase's */
  const authServer = async (_req, res) => {
    try {
      const r = await fetch(`${SB_URL}/.well-known/oauth-authorization-server/auth/v1`);
      if (!r.ok) return res.status(404).json({ error: 'The sign-in server for ChatGPT is not switched on yet (Supabase: Authentication > OAuth Server).' });
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(await r.json());
    } catch (_e) { res.status(502).json({ error: 'Sign-in server unreachable' }); }
  };
  app.get('/.well-known/oauth-authorization-server', authServer);
  app.get('/.well-known/oauth-authorization-server/api/mcp', authServer);

  /* The reason goes inside a quoted header value: a raw " or a line break there makes the whole header unreadable, and the
     AI app then cannot find the sign-in page to reconnect. */
  const headerText = (v) => str(v).replace(/["\\]/g, "'").replace(/[^\x20-\x7e]+/g, ' ').slice(0, 300);
  /* For the server log: what was asked (method and tool name only, never the arguments). */
  const asked = (b) => (Array.isArray(b) ? b : [b]).map((m) => clip([m && m.method, m && m.method === 'tools/call' && m.params && m.params.name].filter(Boolean).join(' ') || '?', 80)).join(', ');
  const challenge = (req, res, why, detail) => {
    console.warn(`MCP 401: ${asked(req.body)} | ${detail || why || 'no token sent'} | app: ${str(req.headers['user-agent']).slice(0, 80) || 'unknown'}`);
    const bearer = (code, text) => `Bearer resource_metadata="${metadataUrl(req)}"${text ? `, error="${code}", error_description="${headerText(text)}"` : ''}`;
    /* ChatGPT offers "reconnect" in the chat only when a tool call answers with this result (developers.openai.com/apps-sdk/build/auth);
       a plain 401 there ends as "authorization error". ChatGPT does not always name itself (seen: "Python/3.14 aiohttp"), so
       every app but Claude gets it. Everything that is not a tool call gets the standard 401. */
    const m = req.body;
    if (m && !Array.isArray(m) && m.method === 'tools/call' && m.id != null && !/claude|anthropic/i.test(str(req.headers['user-agent']))) {
      const text = why || 'Sign in to Argus BI first.';
      res.setHeader('Cache-Control', 'no-store');
      return res.json(ok(m.id, { content: [{ type: 'text', text }], _meta: { 'mcp/www_authenticate': [bearer('invalid_token', text)] }, isError: true }));
    }
    res.setHeader('WWW-Authenticate', bearer('invalid_token', why));
    return res.status(401).json({ error: why || 'Sign in to Argus BI first.' });
  };

  /* A browser can open this to see which tools the deployed connector has (no data, no sign-in needed). */
  app.get('/api/mcp/tools', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ version: VERSION, count: TOOLS.length, tools: TOOLS.map((t) => ({ name: t.name, title: t.title, write: !t.annotations.readOnlyHint })) });
  });
  app.get('/api/mcp', (req, res) => { res.setHeader('Allow', 'POST'); res.status(405).json({ error: 'This connector answers POST requests (MCP Streamable HTTP).' }); });
  app.delete('/api/mcp', (_req, res) => res.status(405).end());
  app.post('/api/mcp', async (req, res) => {
    if (!SB_URL || !SB_PUB) return res.status(503).json({ error: 'Argus BI is not connected to its database on this server.' });
    const h = str(req.headers.authorization);
    if (!h.toLowerCase().startsWith('bearer ')) return challenge(req, res);
    const token = h.slice(7).trim();
    const person = await personFor(token).catch((e) => ({ error: e && e.message }));
    if (!person || person.error) {
      return challenge(req, res, 'The sign-in has expired or is not valid. Reconnect Argus BI.', `${(person && person.error) || 'not valid'} | ${tokenFacts(token)}`);
    }
    const ua = str(req.headers['user-agent']).toLowerCase();
    person.client = /openai|chatgpt/.test(ua) ? 'ChatGPT' : /claude|anthropic/.test(ua) ? 'Claude' : 'AI app';
    const body = req.body;
    const batch = Array.isArray(body);
    const msgs = batch ? body : [body];
    const answers = (await Promise.all(msgs.map((m) => handle(m, person).catch((e) => fail(m && m.id, -32603, e.message))))).filter(Boolean);
    const failed = answers.filter((x) => x.error || (x.result && x.result.isError)).map((x) => clip(x.error ? x.error.message : x.result.content[0].text, 200));
    console.log(`MCP: ${asked(body)} | ${failed.length ? `failed: ${failed.join('; ')}` : 'ok'} | app: ${str(req.headers['user-agent']).slice(0, 80) || 'unknown'}`);
    if (!answers.length) return res.status(202).end();
    res.setHeader('Cache-Control', 'no-store');
    res.json(batch ? answers : answers[0]);
  });
};

module.exports.TOOLS = TOOLS;
module.exports.handle = handle;
module.exports.rightsFor = rightsFor;
module.exports.INSTRUCTIONS = INSTRUCTIONS;
module.exports.VERSION = VERSION;
