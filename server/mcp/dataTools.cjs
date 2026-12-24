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
const SECRET_TABLE = /token|secret|oauth|credential|api_key|apikey|password|webhook_key|_keys?$|vault/i;
const SECRET_COL = /token|secret|password|passwd|api_key|apikey|private_key|refresh|access_key|client_secret|(^|_)otp(_|$)|pin_hash|password_hash|token_hash/i;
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
  [/^crm_leads$|^crm_lead_notes$|^crm_lead_activities$|^crm_csv_imports$/, ['crm-leads', 'crm-pipeline'], 'leads-crm'],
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

module.exports = function dataTools({ rightsFor, SB_URL, SB_PUB }) {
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

  /** The tables, views and functions the person's sign-in can reach, with columns (from the database's own API description). */
  async function schema(p) {
    if (p.schema) return p.schema;
    const r = await fetch(`${SB_URL}/rest/v1/`, { headers: { apikey: SB_PUB, Authorization: `Bearer ${p.token}`, Accept: 'application/openapi+json' } });
    if (!r.ok) throw new Error(`Could not read the list of tables (${r.status}).`);
    const j = await r.json();
    const tables = {};
    for (const [name, def] of Object.entries(j.definitions || {})) {
      if (SECRET_TABLE.test(name)) continue;
      const cols = {};
      for (const [c, d] of Object.entries((def && def.properties) || {})) {
        if (SECRET_COL.test(c)) continue;
        cols[c] = { type: d.format || d.type, ...(d.description && /primary key/i.test(d.description) ? { key: true } : {}) };
      }
      tables[name] = { columns: cols, required: ((def && def.required) || []).filter((c) => cols[c]) };
    }
    const functions = Object.keys(j.paths || {}).filter((x) => x.startsWith('/rpc/')).map((x) => x.slice(5)).filter((x) => !SECRET_TABLE.test(x)).sort();
    p.schema = { tables, functions };
    return p.schema;
  }
  async function tableOf(p, table) {
    const t = str(table);
    if (!NAME.test(t)) throw new Error('Give a table name, as list_tables shows it.');
    const s = await schema(p);
    if (!s.tables[t]) throw new Error(`There is no table "${t}" you can reach. Use list_tables to see the names.`);
    return s.tables[t];
  }
  const plainCols = (def, wanted) => {
    const cols = Object.keys(def.columns);
    if (!wanted || !wanted.length) return cols;
    const bad = wanted.filter((c) => !def.columns[c]);
    if (bad.length) throw new Error(`Unknown column(s): ${bad.join(', ')}.`);
    return wanted;
  };
  /** Applies [{column, op, value}] filters (all must match) and an optional text search over the text columns. */
  function filtered(q, def, filters, search) {
    for (const f of filters || []) {
      const c = str(f && f.column);
      const op = str(f && f.op) || 'eq';
      if (!def.columns[c]) throw new Error(`Unknown column "${c}".`);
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
      if (!text.length) throw new Error('This table has no text columns to search.');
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
      if (!def.columns[k]) throw new Error(`Unknown column "${k}".`);
      out[k] = v;
    }
    if (!Object.keys(out).length) throw new Error(`Give at least one column in ${what}.`);
    return out;
  }
  const dbError = (e) => {
    const m = str(e && e.message);
    if (/row-level security|permission denied/i.test(m)) return `Argus BI did not allow this: ${m}. Some tables are changed only through BI's own functions (see list_tables → functions, and call_function).`;
    return m || 'The database refused this.';
  };
  /** How many rows a filter reaches; change and delete check it first. */
  async function countOf(p, table, def, filters, search) {
    const r = await filtered(p.db.from(table).select('*', { count: 'exact', head: true }), def, filters, search);
    if (r.error) throw new Error(dbError(r.error));
    return r.count || 0;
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
      contains: { type: 'string', description: 'Only tables whose name contains this, e.g. "customer", "invoice", "contact", "supplier".' },
    }, async (p, a) => {
      const r = await rightsFor(p);
      if (!r.active) return { error: 'This sign-in has no access to Argus BI. Ask your administrator.' };
      const s = await schema(p);
      const want = str(a.contains).toLowerCase();
      const names = Object.keys(s.tables).filter((t) => (!want || t.toLowerCase().includes(want)) && allowed(r, t, 'view')).sort();
      return {
        tables: names.map((t) => ({ table: t, columns: Object.entries(s.tables[t].columns).map(([c, d]) => `${c}${d.key ? ' (key)' : ''}: ${d.type}`), required: s.tables[t].required,
          you_may: ['view', 'create', 'edit', 'delete'].filter((x) => allowed(r, t, x)).map((x) => ACTION_WORD[x]) })),
        functions: isAdmin(r) ? (want ? s.functions.filter((f) => f.toLowerCase().includes(want)) : s.functions) : [],
        note: 'Only the tables of your switched-on menus are listed; rows are limited to your company. Columns holding secrets are not listed.',
      };
    }, RO),

    tool('query_rows', 'Find rows', 'Read rows from an Argus BI table of the person\'s menus, with filters and/or a text search across its text columns (e.g. find a contact person\'s e-mail). To add, edit or delete records, use insert_rows, update_rows or delete_rows.', {
      table: tableArg, filters: filterSchema, search: searchArg,
      columns: { type: 'array', items: { type: 'string' }, description: 'Only these columns (default all).' },
      order_by: { type: 'string', description: 'Column to sort by.' }, ascending: { type: 'boolean' },
      limit: { type: 'number', description: 'At most this many rows (default 25, at most 200).' },
    }, async (p, a) => {
      const def = await tableOf(p, a.table);
      const no = await gate(p, a.table, 'view'); if (no) return no;
      const cols = plainCols(def, a.columns);
      let q = p.db.from(a.table).select(cols.join(','), { count: 'exact' });
      q = filtered(q, def, a.filters, a.search);
      if (a.order_by) { if (!def.columns[a.order_by]) throw new Error(`Unknown column "${a.order_by}".`); q = q.order(a.order_by, { ascending: !!a.ascending }); }
      const n = Math.max(1, Math.min(200, Math.floor(Number(a.limit) || 25)));
      const r = await q.limit(n);
      if (r.error) throw new Error(dbError(r.error));
      return { table: a.table, total_matching: r.count ?? (r.data || []).length, showing: (r.data || []).length, rows: (r.data || []).map(clean) };
    }, RO, ['table']),

    tool('insert_rows', 'Add / create records', 'Add, create, enter or save one or more records in Argus BI (at most 50 at a time), as the signed-in person, if their menu rights allow it. Use this whenever the person asks to add or save anything, including a Schedule Log or Actual Timeline entry (usually cnc_scheduled_tasks with mode actual and status Completed). Call list_tables first for the table and columns; company_id is usually filled in by the database.', {
      table: tableArg,
      rows: { type: 'array', items: { type: 'object' }, description: 'The new rows, each an object of column: value.' },
    }, async (p, a) => {
      const def = await tableOf(p, a.table);
      const no = await gate(p, a.table, 'create'); if (no) return no;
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
      const def = await tableOf(p, a.table);
      const no = await gate(p, a.table, 'edit'); if (no) return no;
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
      const def = await tableOf(p, a.table);
      const no = await gate(p, a.table, 'delete'); if (no) return no;
      needFilter(a);
      const n = await countOf(p, a.table, def, a.filters, a.search);
      if (!n) return { table: a.table, deleted: 0, note: 'No row matches these filters.' };
      const big = bigChange(n, a, 'delete'); if (big) return big;
      const r = await filtered(p.db.from(a.table).delete(), def, a.filters, a.search).select();
      if (r.error) throw new Error(dbError(r.error));
      const deleted = (r.data || []).length;
      return { table: a.table, deleted, rows: (r.data || []).slice(0, 25).map(clean), ...(deleted < n ? { note: `${n - deleted} matching row(s) were not deleted: your access does not allow it.` } : {}) };
    }, DEL, ['table']),

    tool('call_function', 'Run a BI function', 'Run one of Argus BI\'s database functions (list_tables → functions). Many BI actions (saving invoices, stock moves, approvals) go through these. It may change data. Super Admins and Company Admins only.', {
      name: { type: 'string', description: 'Function name, as list_tables shows it.' },
      args: { type: 'object', description: 'Its arguments, name: value (names usually start with p_).' },
    }, async (p, a) => {
      const no = await gate(p, null, 'edit'); if (no) return no;
      const name = str(a.name);
      const s = await schema(p);
      if (!NAME.test(name) || !s.functions.includes(name)) throw new Error(`There is no function "${name}" you can run. Use list_tables to see the names.`);
      const r = await p.db.rpc(name, a.args && typeof a.args === 'object' ? a.args : {});
      if (r.error) throw new Error(dbError(r.error));
      const out = Array.isArray(r.data) ? r.data.slice(0, 200).map(clean) : (r.data && typeof r.data === 'object' ? clean(r.data) : r.data);
      return { function: name, result: out };
    }, { ...RW, destructiveHint: true }, ['name']),
  ];
};
