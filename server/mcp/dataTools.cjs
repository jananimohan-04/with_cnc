/* Argus BI app in ChatGPT / Claude: full data tools for Super Admins and Company Admins.
   - Every call runs AS THE SIGNED-IN PERSON (their own token and the publishable key, never the secret key), so the
     database's row-level security and company separation apply exactly as in BI. A Company Admin reaches only their
     own company's rows; nothing here can reach another company.
   - Only SUPER_ADMIN and COMPANY_ADMIN get these tools: they can already see and change everything of their company
     in BI. Other users keep the menu-checked tools in routes.cjs, so a user never sees a menu they do not have.
   - Adding, changing and deleting are marked as such (readOnlyHint false, destructiveHint), so ChatGPT asks the person to
     confirm before it runs them. Change and delete need a filter, and touching more than 25 rows needs the exact count.
   - Secrets are never shown or written: tables and columns that hold tokens, keys or passwords are left out.
   - Writes go through the database like a write from BI, so the Audit Log triggers record who changed what. */

const NAME = /^[a-z_][a-z0-9_]{0,62}$/i;
const SECRET_TABLE = /token|secret|oauth|credential|api_key|apikey|password|webhook_key|_keys?$|vault/i;
const SECRET_COL = /token|secret|password|passwd|api_key|apikey|private_key|refresh|access_key|client_secret|(^|_)otp(_|$)|pin_hash|password_hash|token_hash/i;
const BIG_CHANGE = 25;
const OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in', 'contains'];

const str = (v) => (v == null ? '' : String(v).trim());

module.exports = function dataTools({ rightsFor, SB_URL, SB_PUB }) {
  const RW = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
  const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const DEL = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
  const tool = (name, title, description, properties, run, annotations, required) => ({
    name, title, description, inputSchema: { type: 'object', properties, additionalProperties: false, ...(required ? { required } : {}) },
    annotations: { title, ...annotations }, run,
  });

  /** Only Super Admins and Company Admins; returns an error object for anyone else. */
  async function admin(p) {
    const r = await rightsFor(p);
    if (!r.active) return { error: 'This sign-in has no access to Argus BI. Ask your administrator.' };
    if (r.role !== 'SUPER_ADMIN' && r.role !== 'COMPANY_ADMIN') {
      return { error: 'Direct data access is for Super Admins and Company Admins. Use the other Argus BI tools (enquiries, invoices, leads, ...), which follow your menu rights.' };
    }
    return null;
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
    tool('list_tables', 'List data tables', 'Every Argus BI table and database function the signed-in admin can reach, with their columns. Call this before the other data tools to find the right table and column names. Super Admins and Company Admins only.', {
      contains: { type: 'string', description: 'Only tables whose name contains this, e.g. "customer", "invoice", "contact", "supplier".' },
    }, async (p, a) => {
      const no = await admin(p); if (no) return no;
      const s = await schema(p);
      const want = str(a.contains).toLowerCase();
      const names = Object.keys(s.tables).filter((t) => !want || t.toLowerCase().includes(want)).sort();
      return {
        tables: names.map((t) => ({ table: t, columns: Object.entries(s.tables[t].columns).map(([c, d]) => `${c}${d.key ? ' (key)' : ''}: ${d.type}`), required: s.tables[t].required })),
        functions: want ? s.functions.filter((f) => f.toLowerCase().includes(want)) : s.functions,
        note: 'Rows are limited to what your sign-in may see (your company). Columns holding secrets are not listed.',
      };
    }, RO),

    tool('query_rows', 'Find rows', 'Read rows from any Argus BI table with filters and/or a text search across its text columns (e.g. find a contact person\'s e-mail). Read-only. Super Admins and Company Admins only.', {
      table: tableArg, filters: filterSchema, search: searchArg,
      columns: { type: 'array', items: { type: 'string' }, description: 'Only these columns (default all).' },
      order_by: { type: 'string', description: 'Column to sort by.' }, ascending: { type: 'boolean' },
      limit: { type: 'number', description: 'At most this many rows (default 25, at most 200).' },
    }, async (p, a) => {
      const no = await admin(p); if (no) return no;
      const def = await tableOf(p, a.table);
      const cols = plainCols(def, a.columns);
      let q = p.db.from(a.table).select(cols.join(','), { count: 'exact' });
      q = filtered(q, def, a.filters, a.search);
      if (a.order_by) { if (!def.columns[a.order_by]) throw new Error(`Unknown column "${a.order_by}".`); q = q.order(a.order_by, { ascending: !!a.ascending }); }
      const n = Math.max(1, Math.min(200, Math.floor(Number(a.limit) || 25)));
      const r = await q.limit(n);
      if (r.error) throw new Error(dbError(r.error));
      return { table: a.table, total_matching: r.count ?? (r.data || []).length, showing: (r.data || []).length, rows: (r.data || []).map(clean) };
    }, RO, ['table']),

    tool('insert_rows', 'Add rows', 'Add one or more rows to an Argus BI table (at most 50 at a time), as the signed-in admin. Use list_tables for the columns; company_id is usually filled in by the database. Super Admins and Company Admins only.', {
      table: tableArg,
      rows: { type: 'array', items: { type: 'object' }, description: 'The new rows, each an object of column: value.' },
    }, async (p, a) => {
      const no = await admin(p); if (no) return no;
      const def = await tableOf(p, a.table);
      const list = Array.isArray(a.rows) ? a.rows : [];
      if (!list.length || list.length > 50) throw new Error('Give 1 to 50 rows.');
      const body = list.map((x) => values(def, x, 'each row'));
      const r = await p.db.from(a.table).insert(body).select();
      if (r.error) throw new Error(dbError(r.error));
      return { table: a.table, added: (r.data || []).length, rows: (r.data || []).map(clean) };
    }, RW, ['table', 'rows']),

    tool('update_rows', 'Change rows', `Change rows of an Argus BI table that match the filters, as the signed-in admin. Filters are required; changing more than ${BIG_CHANGE} rows needs expected_count. Super Admins and Company Admins only.`, {
      table: tableArg, filters: filterSchema, search: searchArg,
      values: { type: 'object', description: 'The new values, column: value.' },
      expected_count: { type: 'number', description: `Needed when more than ${BIG_CHANGE} rows match: the exact number that will change.` },
    }, async (p, a) => {
      const no = await admin(p); if (no) return no;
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

    tool('delete_rows', 'Delete rows', `Delete rows of an Argus BI table that match the filters, as the signed-in admin. This cannot be undone. Filters are required; deleting more than ${BIG_CHANGE} rows needs expected_count. Super Admins and Company Admins only.`, {
      table: tableArg, filters: filterSchema, search: searchArg,
      expected_count: { type: 'number', description: `Needed when more than ${BIG_CHANGE} rows match: the exact number that will be deleted.` },
    }, async (p, a) => {
      const no = await admin(p); if (no) return no;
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

    tool('call_function', 'Run a BI function', 'Run one of Argus BI\'s database functions (list_tables → functions), as the signed-in admin. Many BI actions (saving invoices, stock moves, approvals) go through these. It may change data. Super Admins and Company Admins only.', {
      name: { type: 'string', description: 'Function name, as list_tables shows it.' },
      args: { type: 'object', description: 'Its arguments, name: value (names usually start with p_).' },
    }, async (p, a) => {
      const no = await admin(p); if (no) return no;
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
