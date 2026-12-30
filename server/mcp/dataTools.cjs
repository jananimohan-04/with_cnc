/* Argus BI app in ChatGPT / Claude: data tools (find, add, change, delete rows; run BI functions).
   - Every call runs AS THE SIGNED-IN PERSON (their own token and the publishable key, never the secret key), so the
     database's row-level security and company separation apply exactly as in BI.
   - Each table belongs to BI menus (TABLE_MENUS). A person may read a table only when one of its menus is switched on
     for them, and add / change / delete only when Access Management gives them Create / Edit / Delete on that menu.
     Tables of no menu (users, companies, settings, ...) and database functions are for Super Admins and Company
     Admins only. Menus the Super Admin left out of the company are closed for everyone, admins included.
   - Adding, changing and deleting are marked as such (readOnlyHint false, destructiveHint), so ChatGPT asks the person to
     confirm before it runs them. Change and delete need a filter, and touching more than 25 rows needs the exact count.
   - Secrets are never shown or written: tables and columns that hold tokens, keys or passwords are left out.
   - Every call is written to the Audit Log under the person's name (routes.cjs → erp_log_ai_event). */

const NAME = /^[a-z_][a-z0-9_]{0,62}$/i;
const SECRET_TABLE = new RegExp('token|secret|oauth|credential|api_key|apikey|password|webhook_key|_keys?$|vault'
  // where companies keep their mail, payment, AI and social media connections
  + '|_connections$|connected_accounts$|_events_raw$|webhook_events$|^crm_(app_)?settings$|^crm_conversion_settings$|^digital_store_(payment|mail)$|^company_(email_accounts|ai_settings)$|^adviser_user_mail$', 'i');
const SECRET_COL = /_enc$|(^|_)pass(_|$)|token|secret|password|passwd|api_key|apikey|private_key|refresh|access_key|client_secret|(^|_)otp(_|$)|pin_hash|password_hash|token_hash/i;
const BIG_CHANGE = 25;
const todayIso = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in', 'contains'];

const str = (v) => (v == null ? '' : String(v).trim());

/* Which BI menus each table belongs to: [table pattern, any of these menus, and (optional) this heading too]. */
const SALES = ['sales-pipeline'];
const TABLE_MENUS = [
  [/^cnc_enquiries$|^cnc_pipeline_comments$|^pipeline_trash/, ['enquiries', ...SALES]],
  [/^cnc_quotations$/, ['quotations', 'menu-quotations', ...SALES]],
  [/^cnc_sales_orders$/, ['sales-orders', 'menu-sales-orders', ...SALES]],
  [/^cnc_deliveries$|^cnc_dc_/, ['delivery', 'menu-delivery', ...SALES]],
  [/^cnc_invoices?(_items)?$/, ['invoices', 'menu-invoices']],
  [/^cnc_inwards$/, ['inward']],
  [/^cnc_customers$/, ['companies', 'enquiries', ...SALES]],
  [/^cnc_suppliers$|^cnc_purchase_history$/, ['suppliers', 'purchase-orders']],
  [/^cnc_purchase_orders?(_items)?$|^cnc_purchase_order_items$/, ['purchase-orders']],
  [/^cnc_material_requests$/, ['purchase-requisitions']],
  [/^cnc_goods_receipts?(_items)?$|^cnc_goods_receipt_items$/, ['grn']],
  [/^cnc_raw_materials$|^cnc_stock_movements$|^cnc_warehouse|^inventory_/, ['inventory', 'stock-adjustment']],
  [/^cnc_work_orders?$|^cnc_work_order_operations$|^cnc_job_cards$|^cnc_production_batches$|^cnc_operation_plans$|^planned_workings$|^cnc_scheduled_tasks$/, ['production', 'scheduling']],
  [/^cnc_machines$/, ['machine-log', 'maintenance', 'production']],
  [/^cnc_processes$/, ['process-master']],
  [/^cnc_parts$|^cnc_part_routing|^cnc_routing$|^cnc_bom$|^cnc_drawing_versions$/, ['engineering', 'production']],
  [/^cnc_costing_sheets$|^process_costing$/, ['project-costing']],
  [/^product_costing$/, ['product-costing']],
  [/^cnc_bank_transactions$|^cnc_bank_settings$/, ['bank-entry']],
  [/^journal_entr|^chart_of_accounts$/, ['ledger']],
  [/^cnc_opening_entries$/, ['opening-balances']],
  [/^crm_leads$|^crm_lead_notes$|^crm_lead_activities$|^crm_csv_imports$|^crm_products$|^crm_quotes$/, ['crm-leads', 'crm-pipeline'], 'leads-crm'],
  [/^crm_follow_ups$/, ['crm-follow-ups', 'crm-leads'], 'leads-crm'],
  [/^crm_campaigns$|^crm_ad_|^crm_ads$|^crm_campaign_metrics_daily$|^crm_lead_forms$/, ['crm-campaigns'], 'leads-crm'],
  [/^crm_web_forms$/, ['crm-web-forms'], 'leads-crm'],
  [/^crm_conversations$|^crm_messages$/, ['crm-inbox'], 'leads-crm'],
  [/^crm_portal_/, ['crm-customer-portal'], 'leads-crm'],
  [/^crm_automation_/, ['crm-automations'], 'leads-crm'],
  [/^crm_conversion_/, ['crm-conversions'], 'leads-crm'],
  [/^crm_notifications$/, ['crm-notifications'], 'leads-crm'],
  [/^tele_/, ['tele-crm']],
  [/^sim_calls$|^sim_call_shares$/, ['sim-calls']],
  [/^bi_attendance_(employees|records|leaves)$/, ['ai-attendance']],
  [/^clarity_/, ['clarity']],
  [/^mind_map/, ['mind-map']],
  [/^library_/, ['library']],
  [/^budget_plans$/, ['budget-planning']],
  // legal_files has no line here (one table for four menus), so it is for administrators only
  [/^legal_agreements$/, ['legal-agreements']],
  [/^legal_documents$/, ['legal-documents']],
  [/^legal_due_dates$/, ['legal-due-dates']],
  [/^legal_cases$/, ['legal-cases']],
  [/^product_plans$/, ['product-roadmap', 'product-blueprint']],
  [/^sales_site_visits$/, ['site-visit-sales']],
  [/^digital_store/, ['digital-store']],
  [/^retail_store_orders$/, ['retail-orders']],
  [/^support_tickets$|^support_ticket_(comments|attachments)$/, ['support']],
  [/^bi_chat_/, ['bi-chat']],
  [/^bi_attendance_(settings|kiosks|audit_logs)$/, ['ai-attendance']],
  [/^additional_(social_|connected_accounts|external_lead_events)/, ['crm-campaigns', 'crm-inbox'], 'leads-crm'],
  [/^crm_(members|settings|app_settings|social_connections|integration_logs|webhook_events|audit_logs|notification_prefs)$/, ['crm-leads', 'crm-pipeline'], 'leads-crm'],
  [/^sim_(call_reports|lines|settings|upload_tickets)$/, ['sim-calls']],
  [/^support_(demo_videos|notifications|video_companies)$/, ['support']],
  [/^financial_years$/, ['ledger', 'bank-entry']],
  [/^market_rates$/, ['inventory', 'quotations', 'menu-quotations']],
  [/^cnc_cost_to_company$/, ['ledger', 'bank-entry', 'project-costing']],
  [/^cnc_job_descriptions$|^cnc_user_job_descriptions$/, ['jd-build']],
  [/^help_questions$/, ['support']],
  [/^pipeline_trash_settings$/, ['sales-pipeline']],
  [/^cnc_retail_sync_logs$|^retail_roles$/, ['retail-store']],
  [/^company_(received_emails|sent_emails)$/, ['email-integration']],
];
const menusOf = (table) => {
  const m = TABLE_MENUS.find(([re]) => re.test(table));
  return m ? { any: m[1], heading: m[2] || null } : null;
};
const ACTION_WORD = { view: 'view', create: 'add', edit: 'change', delete: 'delete' };
const isAdmin = (r) => r.role === 'SUPER_ADMIN' || r.role === 'COMPANY_ADMIN';

/* What people call a table -> its real name, so asking for "tenant" finds the companies. */
const ALSO = [[/tenant|compan|workspace|organi[sz]ation/, ['companies']], [/user|staff|login|member|people/, ['company_users']], [/employee|worker/, ['bi_attendance_employees', 'company_users']],
  [/permission|access|right/, ['user_module_permissions']], [/customer|client/, ['cnc_customers']], [/audit|history|log/, ['erp_audit_events']]];

/* The tables list_tables offers (each still only within the person's menus). Other names work too when given exactly. */
const TABLES = `additional_external_lead_events additional_integration_logs additional_social_messages additional_social_metrics additional_social_posts
  additional_social_reviews bi_attendance_audit_logs bi_attendance_employees bi_attendance_kiosks bi_attendance_leaves bi_attendance_records
  bi_attendance_settings bi_chat_attachments bi_chat_calls bi_chat_conversations bi_chat_meeting_participants bi_chat_meetings
  bi_chat_message_receipts bi_chat_messages bi_chat_notifications bi_chat_participants budget_plans chart_of_accounts clarity_goals clarity_lines
  clarity_statements clarity_tasks cnc_bank_settings cnc_bank_transactions cnc_bom cnc_company_profiles cnc_cost_to_company cnc_costing_sheets
  cnc_customers cnc_dc_categories cnc_dc_processes cnc_deliveries cnc_disabled_modules cnc_drawing_versions cnc_enquiries
  cnc_goods_receipt_items cnc_goods_receipts cnc_invoice_items cnc_invoices cnc_inwards cnc_job_cards cnc_job_descriptions cnc_machines
  cnc_material_requests cnc_opening_entries cnc_operation_plans cnc_part_routing_steps cnc_part_routings cnc_parts cnc_pipeline_comments
  cnc_processes cnc_production_batches cnc_purchase_history cnc_purchase_order_items cnc_purchase_orders cnc_quotations cnc_raw_materials
  cnc_retail_sync_logs cnc_routing cnc_sales_orders cnc_scheduled_tasks cnc_stock_movements cnc_suppliers cnc_user_job_descriptions
  cnc_warehouse_locations cnc_warehouse_zones cnc_warehouses cnc_work_order_operations cnc_work_orders companies company_received_emails
  company_sent_emails company_users crm_ad_accounts crm_ad_sets crm_ads crm_audit_logs crm_automation_logs crm_automation_outbox
  crm_automation_rules crm_campaign_metrics_daily crm_campaigns crm_conversations crm_conversion_events crm_csv_imports crm_follow_ups
  crm_integration_logs crm_lead_activities crm_lead_forms crm_lead_notes crm_leads crm_members crm_messages crm_notification_prefs
  crm_notifications crm_portal_links crm_portal_requests crm_products crm_quotes crm_sheet_leads crm_web_forms digital_store_items digital_store_orders digital_stores
  email_integration_permissions erp_access_packages erp_ai_app_links erp_audit_events financial_years help_questions inventory_categories
  inventory_source_baselines journal_entries journal_entry_lines legal_agreements legal_cases legal_documents legal_due_dates library_content_items library_contents library_file_names library_folders library_file_places library_content_folders library_content_places market_rates mind_map_edges
  mind_map_members mind_map_nodes mind_maps pipeline_trash pipeline_trash_settings planned_workings portal_profiles process_costing
  product_costing product_plans retail_roles retail_store_orders sales_site_visits sim_call_reports sim_call_shares sim_calls sim_lines
  sim_settings sim_upload_tickets support_access_log support_demo_videos support_notifications support_ticket_attachments
  support_ticket_comments support_tickets support_video_companies tele_agents tele_audit tele_call_notes tele_calls tele_contacts
  tele_followups tele_numbers tele_recordings tele_routing_rules tele_settings user_module_permissions`.split(/\s+/).sort();
/* ... and the ones asked about most, whose columns list_tables shows first */
const MAIN = `companies company_users cnc_enquiries cnc_quotations cnc_sales_orders cnc_inwards cnc_deliveries cnc_invoices cnc_customers cnc_suppliers
  cnc_purchase_orders cnc_raw_materials cnc_work_orders cnc_job_cards cnc_scheduled_tasks cnc_machines cnc_parts cnc_bank_transactions crm_leads
  crm_follow_ups sim_calls bi_attendance_employees bi_attendance_records support_tickets`.split(/\s+/);
const MAX_READ = 20000;     // rows summarize_rows reads at most
const MAX_DESCRIBED = 24;   // tables whose columns list_tables reads in one go

module.exports = function dataTools({ rightsFor }) {
  const RW = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
  const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const DEL = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
  const tool = (name, title, description, properties, run, annotations, required) => ({
    name, title, description, inputSchema: { type: 'object', properties, additionalProperties: false, ...(required ? { required } : {}) },
    annotations: { title, ...annotations }, run,
  });

  /** Whether the person may do this to this table (view / create / edit / delete); an error object when not. */
  function allowed(r, table, action) {
    const m = menusOf(table);
    if (!m) return isAdmin(r);
    if (m.heading && !r.can(m.heading)) return false;
    return m.any.some((k) => r.may(k, action));
  }
  async function gate(p, table, action) {
    const r = await rightsFor(p);
    if (!r.active) return { error: 'This sign-in has no access to Argus BI. Ask your administrator.' };
    if (table === null) {
      return isAdmin(r) ? null : { denied: true, error: 'Running BI functions directly is for Super Admins and Company Admins. Use the table tools, which follow your menu rights.' };
    }
    if (allowed(r, table, action)) return null;
    const m = menusOf(table);
    return { denied: true, error: m
      ? `You do not have the right to ${ACTION_WORD[action]} in this menu (${m.any.join(' / ')}). Ask your administrator (Access Management).`
      : 'This table is for Super Admins and Company Admins only.' };
  }

  /* Supabase gives its list of tables and columns (GET /rest/v1/) only to the secret key ("Secret API key required", 401),
     and this connector never uses that key. So a table's columns are learned by reading a few of its rows as the person. */
  const DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}.*)?$|^\d{2}:\d{2}(:\d{2})?/;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function typeOf(vals) {
    const v = vals.filter((x) => x != null);
    if (!v.length) return 'unknown (empty so far)';
    if (v.every((x) => typeof x === 'number')) return 'number';
    if (v.every((x) => typeof x === 'boolean')) return 'boolean';
    if (v.some((x) => typeof x === 'object')) return 'json';
    if (v.every((x) => UUID.test(x))) return 'uuid';
    if (v.every((x) => DATE.test(x))) return 'date or time';
    return 'text';
  }
  const has = (def, c) => NAME.test(c) && !SECRET_COL.test(c) && (def.open || Object.prototype.hasOwnProperty.call(def.columns, c));
  /** The columns of one table. open: no rows to learn from yet, so the database itself checks the column names. */
  async function tableOf(p, table) {
    const t = str(table);
    if (!NAME.test(t)) throw new Error('Give a table name, as list_tables shows it.');
    p.defs = p.defs || new Map();
    if (p.defs.has(t)) return p.defs.get(t);
    const missing = `There is no table "${t}" you can reach. Use list_tables to see the names.`;
    if (SECRET_TABLE.test(t)) throw new Error(missing);
    const r = await p.db.from(t).select('*').limit(20);
    if (r.error) throw new Error(/PGRST205|42P01/.test(str(r.error.code)) ? missing : dbError(r.error));
    const rows = r.data || [];
    const columns = {};
    for (const c of Object.keys(rows[0] || {})) if (!SECRET_COL.test(c)) columns[c] = { type: typeOf(rows.map((x) => x[c])) };
    const def = { columns, open: !rows.length };
    p.defs.set(t, def);
    return def;
  }
  const plainCols = (def, wanted) => {
    if (!wanted || !wanted.length) return def.open ? ['*'] : Object.keys(def.columns);
    const bad = wanted.filter((c) => !has(def, str(c)));
    if (bad.length) throw new Error(`Unknown column(s): ${bad.join(', ')}.`);
    return wanted;
  };
  /** Applies [{column, op, value}] filters (all must match) and an optional text search over the text columns. */
  function filtered(q, def, filters, search) {
    for (const f of filters || []) {
      const c = str(f && f.column);
      const op = str(f && f.op) || 'eq';
      if (!has(def, c)) throw new Error(`Unknown column "${c}".`);
      if (!OPS.includes(op)) throw new Error(`Unknown filter "${op}". Use one of: ${OPS.join(', ')}.`);
      const v = f.value;
      if (op === 'in') q = q.in(c, Array.isArray(v) ? v : [v]);
      else if (op === 'is') q = q.is(c, v === 'null' || v === null ? null : v === true || v === 'true');
      else if (op === 'contains') q = q.ilike(c, `%${str(v)}%`);
      else q = q[op](c, v);
    }
    const s = str(search).replace(/[,()*%]/g, ' ').trim();
    if (s) {
      const text = Object.entries(def.columns).filter(([, d]) => /text|character|citext|varchar/.test(str(d.type))).map(([c]) => c);
      if (!text.length) throw new Error(def.open ? 'This table has no rows you can see yet.' : 'This table has no text columns to search.');
      q = q.or(text.map((c) => `${c}.ilike.*${s}*`).join(','));
    }
    return q;
  }
  const clean = (row) => {
    if (!row || typeof row !== 'object') return row;
    const out = {};
    for (const [k, v] of Object.entries(row)) if (!SECRET_COL.test(k)) out[k] = v;
    return out;
  };
  function values(def, obj, what) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error(`Give ${what} as an object of column: value.`);
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (SECRET_COL.test(k)) throw new Error(`Column "${k}" holds a secret and cannot be written from here.`);
      if (!has(def, k)) throw new Error(`Unknown column "${k}".`);
      out[k] = v;
    }
    if (!Object.keys(out).length) throw new Error(`Give at least one column in ${what}.`);
    return out;
  }
  const dbError = (e) => {
    const m = str(e && e.message);
    if (/row-level security|permission denied/i.test(m)) return `Argus BI did not allow this: ${m}. Some tables are changed only through BI's own functions (call_function, for admins).`;
    return m || 'The database refused this.';
  };
  /** How many rows a filter reaches; change and delete check it first. */
  async function countOf(p, table, def, filters, search) {
    const r = await filtered(p.db.from(table).select('*', { count: 'exact', head: true }), def, filters, search);
    if (r.error) throw new Error(dbError(r.error));
    return r.count || 0;
  }
  /** Every row a query reaches, read 1,000 at a time (the database gives no more in one go), up to MAX_READ. */
  async function everyRow(p, table, build) {
    const def = await tableOf(p, table);
    const rows = [];
    let total = 0;
    while (rows.length < MAX_READ) {
      let q = build(p.db.from(table).select('*', { count: 'exact' }));
      if (has(def, 'id')) q = q.order('id');   // a fixed order, so no row is read twice or missed between pages
      const r = await q.range(rows.length, rows.length + 999);
      if (r.error) throw new Error(dbError(r.error));
      const got = r.data || [];
      total = r.count ?? rows.length + got.length;
      rows.push(...got);
      if (!got.length || rows.length >= total) break;
    }
    return { rows, total };
  }
  function needFilter(a) {
    if ((!Array.isArray(a.filters) || !a.filters.length) && !str(a.search)) throw new Error('Give filters (e.g. [{ "column": "id", "op": "eq", "value": "..." }]) so only the intended rows change.');
  }
  function bigChange(n, a, verb) {
    if (n > BIG_CHANGE && Number(a.expected_count) !== n) {
      return { error: `This would ${verb} ${n} rows. If that is right, call again with "expected_count": ${n}. Otherwise narrow the filters.`, rows_matching: n };
    }
    return null;
  }

  const filterSchema = {
    type: 'array', description: 'Conditions, all must match. op: eq, neq, gt, gte, lt, lte, like, ilike, is (null/true/false), in (list), contains (part of the text, any case).',
    items: { type: 'object', properties: { column: { type: 'string' }, op: { type: 'string', enum: OPS }, value: {} }, required: ['column'], additionalProperties: false },
  };
  const tableArg = { type: 'string', description: 'Table name, as list_tables shows it (e.g. cnc_customers).' };
  const searchArg = { type: 'string', description: 'Words to look for in any text column of the table (name, e-mail, notes, ...).' };

  return [
    tool('list_tables', 'List data tables', 'The Argus BI tables the signed-in person may use (only those of their switched-on menus), their columns, and what they may do in each (view, add, change, delete). Call this first for every add, edit or delete request, then use insert_rows, update_rows or delete_rows. A Schedule Log or Actual Timeline entry is normally cnc_scheduled_tasks with mode actual.', {
      contains: { type: 'string', description: 'Only tables whose name contains this, e.g. "customer", "invoice", "supplier", "tenant", "user". Use it whenever the table you need shows no columns.' },
    }, async (p, a) => {
      const r = await rightsFor(p);
      if (!r.active) return { error: 'This sign-in has no access to Argus BI. Ask your administrator.' };
      const want = str(a.contains).toLowerCase();
      const also = new Set(want ? ALSO.filter(([re]) => re.test(want)).flatMap(([, t]) => t) : []);
      const names = TABLES.filter((t) => (!want || t.includes(want) || also.has(t)) && !SECRET_TABLE.test(t) && allowed(r, t, 'view'))
        .sort((x, y) => (MAIN.includes(y) - MAIN.includes(x)) || (MAIN.indexOf(x) - MAIN.indexOf(y)));
      const defs = new Map();
      const read = names.slice(0, MAX_DESCRIBED);
      for (let i = 0; i < read.length; i += 8) {
        await Promise.all(read.slice(i, i + 8).map(async (t) => { try { defs.set(t, await tableOf(p, t)); } catch (_e) { defs.set(t, null); } }));
      }
      return {
        tables: names.filter((t) => defs.get(t) !== null).map((t) => {
          const d = defs.get(t);
          return { table: t, columns: !d ? 'call list_tables with contains to see them' : d.open ? 'no rows to read the columns from yet' : Object.entries(d.columns).map(([c, x]) => `${c}: ${x.type}`),
            you_may: ['view', 'create', 'edit', 'delete'].filter((x) => allowed(r, t, x)).map((x) => ACTION_WORD[x]) };
        }),
        ...(want && !names.length ? { all_table_names: TABLES.filter((t) => allowed(r, t, 'view')) } : {}),
        note: 'Only the tables of your switched-on menus are listed; rows are limited to your company. Columns holding secrets are not listed.',
      };
    }, RO),

    tool('query_rows', 'Find rows', 'Read rows from an Argus BI table of the person\'s menus, with filters and/or a text search across its text columns (e.g. find a contact person\'s e-mail). To add, edit or delete records, use insert_rows, update_rows or delete_rows.', {
      table: tableArg, filters: filterSchema, search: searchArg,
      columns: { type: 'array', items: { type: 'string' }, description: 'Only these columns (default all).' },
      order_by: { type: 'string', description: 'Column to sort by.' }, ascending: { type: 'boolean' },
      limit: { type: 'number', description: 'At most this many rows (default 25, at most 200).' },
    }, async (p, a) => {
      const no = await gate(p, str(a.table), 'view'); if (no) return no;
      const def = await tableOf(p, a.table);
      const cols = plainCols(def, a.columns);
      let q = p.db.from(a.table).select(cols.join(','), { count: 'exact' });
      q = filtered(q, def, a.filters, a.search);
      if (a.order_by) { if (!has(def, a.order_by)) throw new Error(`Unknown column "${a.order_by}".`); q = q.order(a.order_by, { ascending: !!a.ascending }); }
      const n = Math.max(1, Math.min(200, Math.floor(Number(a.limit) || 25)));
      const r = await q.limit(n);
      if (r.error) throw new Error(dbError(r.error));
      return { table: a.table, total_matching: r.count ?? (r.data || []).length, showing: (r.data || []).length, rows: (r.data || []).map(clean) };
    }, RO, ['table']),

    tool('list_companies', 'Companies (tenants) in Argus BI', 'How many companies / tenants are registered in the Argus BI system, and which: name, status (Active / Inactive), city, users, demo or not, since when. Use this for "how many tenants / companies / clients use BI". A Super Admin gets every company of the system; a Company Admin only their own. These are NOT the customers of a company (list_customers).', {
      status: { type: 'string', description: 'Only this status, e.g. Active or Inactive.' },
    }, async (p, a) => {
      const no = await gate(p, 'companies', 'view'); if (no) return no;
      const r = await rightsFor(p);
      const [c, u] = await Promise.all([everyRow(p, 'companies', (q) => q), everyRow(p, 'company_users', (q) => q).catch(() => null)]);
      const want = str(a.status).toLowerCase();
      const by = {};
      for (const x of c.rows) by[x.status || 'No status'] = (by[x.status || 'No status'] || 0) + 1;
      const list = c.rows.filter((x) => !want || str(x.status).toLowerCase() === want);
      return {
        scope: r.role === 'SUPER_ADMIN' ? 'every company in the Argus BI system' : 'only your own company: the whole list is for Super Admins',
        total_companies: c.rows.length, by_status: by, demo_companies: c.rows.filter((x) => x.is_demo).length,
        companies: list.slice(0, 500).map((x) => ({ name: x.company_name, status: x.status, city: x.city || null, demo: !!x.is_demo, users: u ? u.rows.filter((y) => y.company_id === x.id).length : null, since: str(x.created_at).slice(0, 10) })),
      };
    }, RO),

    tool('summarize_rows', 'Count, total and group records', 'Counts the records of any Argus BI table and adds up amounts, over ALL matching rows (not only the first 200), optionally per group: "how many", "total value", "per customer", "per month", "top 10". Use list_tables first for the table and column names. Prefer this to adding rows up yourself.', {
      table: tableArg, filters: filterSchema, search: searchArg,
      group_by: { type: 'string', description: 'Column to group by, e.g. customer or status.' },
      by_month: { type: 'boolean', description: 'When group_by is a date column: group per month (YYYY-MM).' },
      sum: { type: 'array', items: { type: 'string' }, description: 'Number columns to add up (total, average, smallest, largest), e.g. ["total_value"].' },
      top: { type: 'number', description: 'At most this many groups, largest first (default 50, at most 200).' },
    }, async (p, a) => {
      const no = await gate(p, str(a.table), 'view'); if (no) return no;
      const def = await tableOf(p, a.table);
      const sums = Array.isArray(a.sum) ? a.sum.map(str).filter(Boolean) : [];
      const g = str(a.group_by);
      for (const c of [...sums, ...(g ? [g] : [])]) if (!has(def, c)) throw new Error(`Unknown column "${c}".`);
      const { rows, total } = await everyRow(p, a.table, (q) => filtered(q, def, a.filters, a.search));
      const figures = (list) => {
        const out = { count: list.length };
        for (const c of sums) {
          const v = list.map((x) => x[c]).filter((x) => x != null && x !== '' && Number.isFinite(Number(x))).map(Number);
          const t = v.reduce((n, x) => n + x, 0);
          out[c] = { total: Math.round(t * 100) / 100, average: v.length ? Math.round((t / v.length) * 100) / 100 : null, smallest: v.length ? v.reduce((m, x) => Math.min(m, x)) : null, largest: v.length ? v.reduce((m, x) => Math.max(m, x)) : null };
        }
        return out;
      };
      const out = { table: a.table, ...figures(rows) };
      if (total > rows.length) out.warning = `Only the first ${rows.length} of ${total} rows were read: narrow the filters for exact figures.`;
      if (g) {
        const m = new Map();
        for (const x of rows) {
          const v = x[g] == null || x[g] === '' ? '(empty)' : a.by_month ? str(x[g]).slice(0, 7) : typeof x[g] === 'object' ? JSON.stringify(x[g]).slice(0, 80) : str(x[g]);
          if (m.has(v)) m.get(v).push(x); else m.set(v, [x]);
        }
        const size = (f) => (sums.length ? f[sums[0]].total : f.count);
        const groups = [...m].map(([k, list]) => ({ [g]: k, ...figures(list) })).sort((x, y) => (a.by_month ? str(x[g]).localeCompare(str(y[g])) : size(y) - size(x)));
        const n = Math.max(1, Math.min(200, Math.floor(Number(a.top) || 50)));
        out.number_of_groups = groups.length;
        out.groups = groups.slice(0, n);
      }
      return out;
    }, RO, ['table']),

    tool('insert_rows', 'Add / create records', 'Add, create, enter or save one or more records in Argus BI (at most 50 at a time), as the signed-in person, if their menu rights allow it. Use this whenever the person asks to add or save anything, including a Schedule Log or Actual Timeline entry (usually cnc_scheduled_tasks with mode actual and status Completed). Call list_tables first for the table and columns; company_id is usually filled in by the database.', {
      table: tableArg,
      rows: { type: 'array', items: { type: 'object' }, description: 'The new rows, each an object of column: value.' },
    }, async (p, a) => {
      const no = await gate(p, str(a.table), 'create'); if (no) return no;
      const def = await tableOf(p, a.table);
      const list = Array.isArray(a.rows) ? a.rows : [];
      if (!list.length || list.length > 50) throw new Error('Give 1 to 50 rows.');
      const body = list.map((x) => values(def, x, 'each row'));
      const r = await p.db.from(a.table).insert(body).select();
      if (r.error) throw new Error(dbError(r.error));
      return { table: a.table, added: (r.data || []).length, rows: (r.data || []).map(clean) };
    }, RW, ['table', 'rows']),

    tool('create_enquiry', 'Add / create an enquiry', 'Add a new sales enquiry in Argus BI (the first stage of the sales pipeline). Use this whenever the person asks to add, create, enter or save an enquiry, lead or dummy enquiry. It generates the next unique enquiry number, fills the product list and saves to cnc_enquiries as the signed-in person, with the same menu rights as insert_rows. Give at least customer (or part_name / products). company_id is usually filled in by the database.', {
      customer: { type: 'string', description: 'Customer / company name.' },
      contact_person: { type: 'string', description: 'Contact person at the customer.' },
      phone: { type: 'string', description: 'Phone number.' },
      email: { type: 'string', description: 'Email address.' },
      city: { type: 'string', description: 'City.' },
      gst: { type: 'string', description: 'GST number.' },
      part_name: { type: 'string', description: 'Product / part name (one product is enough; for several use products).' },
      products: { type: 'array', description: 'Product lines: [{ productName, quantity }] or strings.', items: { type: 'object' } },
      quantity: { type: 'number', description: 'Total quantity (summed from products when given).' },
      estimated_value: { type: 'number', description: 'Estimated value.' },
      source: { type: 'string', description: 'Source, e.g. Direct, Website, Reference.' },
      expected_date: { type: 'string', description: 'Expected date (YYYY-MM-DD).' },
      remarks: { type: 'string', description: 'Notes.' },
      enquiry_no: { type: 'string', description: 'Optional specific enquiry / lead number; leave out to generate the next one.' },
    }, async (p, a) => {
      const no = await gate(p, 'cnc_enquiries', 'create'); if (no) return no;
      const def = await tableOf(p, 'cnc_enquiries');
      const rawProducts = Array.isArray(a.products) ? a.products : [];
      const items = rawProducts.length
        ? rawProducts.map((x) => ({
            productName: str(x && typeof x === 'object' ? (x.productName || x.partName || x.name || x.part_name) : x),
            partName: str(x && typeof x === 'object' ? (x.partName || x.productName || x.name || x.part_name) : x),
            quantity: String((x && typeof x === 'object' ? (x.quantity ?? x.qty) : '') ?? ''),
            remarks: str(x && typeof x === 'object' ? x.remarks : ''),
            filePaths: [],
          })).filter((x) => x.productName)
        : str(a.part_name) ? [{ productName: str(a.part_name), partName: str(a.part_name), quantity: str(a.quantity ?? ''), remarks: '', filePaths: [] }] : [];
      const customer = str(a.customer);
      if (!customer && !items.length) throw new Error('Give at least customer or part_name for the new enquiry.');
      const ids = await p.db.from('cnc_enquiries').select('lead_no, enquiry_no');
      if (ids.error) throw new Error(dbError(ids.error));
      const existing = (ids.data || []).flatMap((r) => [str(r.lead_no), str(r.enquiry_no)]).filter(Boolean);
      let maxNum = 1000;
      const taken = new Set(existing);
      for (const v of existing) {
        const nums = v.match(/\d+/g);
        if (nums) { const n = parseInt(nums.join(''), 10); if (!isNaN(n) && n >= 1000 && n < 100000000 && n > maxNum) maxNum = n; }
      }
      let leadNo = str(a.enquiry_no);
      if (!leadNo) {
        leadNo = String(maxNum + 1);
        while (taken.has(leadNo)) leadNo = String(Number(leadNo) + 1);
      }
      const totalQty = items.length
        ? items.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0) || Number(a.quantity) || 0
        : Number(a.quantity) || 0;
      const names = items.map((it) => it.productName);
      const body = values(def, {
        id: crypto.randomUUID(),
        lead_no: leadNo,
        enquiry_no: leadNo,
        customer,
        contact_person: str(a.contact_person),
        phone: str(a.phone),
        email: str(a.email),
        city: str(a.city),
        gst: str(a.gst),
        part_name: names.length > 1 ? `${names.join(', ')} (${names.length} Products)` : (names[0] || ''),
        part_no: 'N/A',
        enquiring_for: items.length ? JSON.stringify(items) : null,
        quantity: totalQty,
        estimated_value: Number(a.estimated_value) || 0,
        source: str(a.source) || 'Direct',
        status: 'New',
        pipeline_stage: 'Enquiry',
        expected_date: str(a.expected_date) || null,
        received_date: todayIso(),
        remarks: str(a.remarks) || null,
      }, 'the enquiry');
      const r = await p.db.from('cnc_enquiries').insert(body).select();
      if (r.error) throw new Error(dbError(r.error));
      return { table: 'cnc_enquiries', added: (r.data || []).length, enquiry_no: leadNo, rows: (r.data || []).map(clean) };
    }, RW, ['customer']),

    tool('update_rows', 'Edit / change records', `Edit, change or update records in Argus BI that match the filters, as the signed-in person, if their menu rights allow it. Use this whenever the person asks to edit or change anything; find the exact record with query_rows first and filter by id when possible. Filters are required; changing more than ${BIG_CHANGE} rows needs expected_count.`, {
      table: tableArg, filters: filterSchema, search: searchArg,
      values: { type: 'object', description: 'The new values, column: value.' },
      expected_count: { type: 'number', description: `Needed when more than ${BIG_CHANGE} rows match: the exact number that will change.` },
    }, async (p, a) => {
      const no = await gate(p, str(a.table), 'edit'); if (no) return no;
      const def = await tableOf(p, a.table);
      needFilter(a);
      const v = values(def, a.values, 'values');
      const n = await countOf(p, a.table, def, a.filters, a.search);
      if (!n) return { table: a.table, changed: 0, note: 'No row matches these filters.' };
      const big = bigChange(n, a, 'change'); if (big) return big;
      const r = await filtered(p.db.from(a.table).update(v), def, a.filters, a.search).select();
      if (r.error) throw new Error(dbError(r.error));
      const changed = (r.data || []).length;
      return { table: a.table, changed, rows: (r.data || []).slice(0, 25).map(clean), ...(changed < n ? { note: `${n - changed} matching row(s) were not changed: your access does not allow it.` } : {}) };
    }, { ...RW, destructiveHint: true }, ['table', 'values']),

    tool('delete_rows', 'Delete / remove records', `Delete or remove records from Argus BI that match the filters, as the signed-in person, if their menu rights allow it. Use this whenever the person asks to delete or remove anything; find the exact record with query_rows first and filter by id when possible. This cannot be undone. Filters are required; deleting more than ${BIG_CHANGE} rows needs expected_count.`, {
      table: tableArg, filters: filterSchema, search: searchArg,
      expected_count: { type: 'number', description: `Needed when more than ${BIG_CHANGE} rows match: the exact number that will be deleted.` },
    }, async (p, a) => {
      const no = await gate(p, str(a.table), 'delete'); if (no) return no;
      const def = await tableOf(p, a.table);
      needFilter(a);
      const n = await countOf(p, a.table, def, a.filters, a.search);
      if (!n) return { table: a.table, deleted: 0, note: 'No row matches these filters.' };
      const big = bigChange(n, a, 'delete'); if (big) return big;
      const r = await filtered(p.db.from(a.table).delete(), def, a.filters, a.search).select();
      if (r.error) throw new Error(dbError(r.error));
      const deleted = (r.data || []).length;
      return { table: a.table, deleted, rows: (r.data || []).slice(0, 25).map(clean), ...(deleted < n ? { note: `${n - deleted} matching row(s) were not deleted: your access does not allow it.` } : {}) };
    }, DEL, ['table']),

    tool('call_function', 'Run a BI function', 'Run one of Argus BI\'s database functions by its exact name. Many BI actions (saving invoices, stock moves, approvals) go through these. It may change data. Super Admins and Company Admins only.', {
      name: { type: 'string', description: 'Exact function name, e.g. erp_get_session.' },
      args: { type: 'object', description: 'Its arguments, name: value (names usually start with p_).' },
    }, async (p, a) => {
      const no = await gate(p, null, 'edit'); if (no) return no;
      const name = str(a.name);
      if (!NAME.test(name) || SECRET_TABLE.test(name)) throw new Error(`There is no function "${name}" you can run.`);
      const r = await p.db.rpc(name, a.args && typeof a.args === 'object' ? a.args : {});
      if (r.error) throw new Error(dbError(r.error));
      const out = Array.isArray(r.data) ? r.data.slice(0, 200).map(clean) : (r.data && typeof r.data === 'object' ? clean(r.data) : r.data);
      return { function: name, result: out };
    }, { ...RW, destructiveHint: true }, ['name']),
  ];
};
