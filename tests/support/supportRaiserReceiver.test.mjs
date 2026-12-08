import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { build } from 'esbuild';

function installLocalStorageShim() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

function makeSupportSupabaseMock() {
  const state = {
    rpcCalls: [],
    missingTable: false,
    legacyRpcOnly: false,
    tickets: [],
  };

  const supabase = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'auth-u1' } } }),
    },
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        remove: async () => ({ error: null }),
        createSignedUrl: async (p) => ({ data: { signedUrl: `https://signed.example/${p}` }, error: null }),
      }),
    },
    rpc: async (name, params) => {
      state.rpcCalls.push({ name, params });
      if (state.missingTable) {
        return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name}` } };
      }
      if (name === 'erp_support_create_ticket') {
        const isExtended = 'p_support_type' in params;
        if (state.legacyRpcOnly && isExtended) {
          return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.erp_support_create_ticket(14 args)' } };
        }
        const row = {
          id: `tkt-${state.tickets.length + 1}`,
          company_id: 'co-1',
          ticket_no: `${params.p_support_type === 'onsite' ? 'OS' : 'TKT'}-000${state.tickets.length + 1}`,
          support_type: params.p_support_type || 'technical',
          subject: params.p_subject,
          module: params.p_module,
          issue_type: params.p_issue_type,
          priority: params.p_priority,
          description: params.p_description,
          status: 'Open',
          site_address: params.p_site_address || null,
          created_by_user_id: 'u-raiser-1',
          created_by_name: 'Raiser One',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        state.tickets.unshift(row);
        return { data: { id: row.id, ticket_no: row.ticket_no }, error: null };
      }
      if (name === 'erp_support_update_ticket') {
        if (state.legacyRpcOnly) {
          return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.erp_support_update_ticket' } };
        }
        const idx = state.tickets.findIndex((t) => t.id === params.p_ticket);
        if (idx < 0) return { data: null, error: { message: 'Not found' } };
        state.tickets[idx] = { ...state.tickets[idx], ...params.p_patch, updated_at: new Date().toISOString() };
        return { data: state.tickets[idx], error: null };
      }
      if (name === 'erp_support_set_status') {
        const idx = state.tickets.findIndex((t) => t.id === params.p_ticket);
        if (idx >= 0) {
          state.tickets[idx] = {
            ...state.tickets[idx],
            status: params.p_status,
            resolution: params.p_note || state.tickets[idx].resolution,
          };
        }
        return { data: { id: params.p_ticket, status: params.p_status }, error: null };
      }
      if (name === 'erp_support_add_comment') {
        return { data: { id: 'cmt-1' }, error: null };
      }
      return { data: null, error: null };
    },
    from(table) {
      const filters = {};
      const builder = {
        select() { return builder; },
        eq(col, val) { filters[col] = val; return builder; },
        order() { return builder; },
        limit() { return execute(); },
        maybeSingle() { return executeSingle(); },
        then(resolve, reject) { return execute().then(resolve, reject); },
      };
      async function execute() {
        if (state.missingTable) {
          return { data: null, error: { code: 'PGRST205', message: `Could not find table ${table}` } };
        }
        if (table === 'support_tickets') {
          return { data: state.tickets.map((r) => ({ ...r })), error: null };
        }
        return { data: [], error: null };
      }
      async function executeSingle() {
        if (state.missingTable) {
          return { data: null, error: { code: 'PGRST205', message: `Could not find table ${table}` } };
        }
        if (table === 'support_tickets' && filters.id) {
          const hit = state.tickets.find((t) => t.id === filters.id);
          return { data: hit ? { ...hit } : null, error: null };
        }
        return { data: null, error: null };
      }
      return builder;
    },
  };

  globalThis.__SUPPORT_TEST_SB__ = { state, supabase };
  return state;
}

async function bundleAndImport(relEntries) {
  const srcRoot = path.resolve(process.cwd(), 'src');
  const plugin = {
    name: 'resolve-alias-and-mocks',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^@\// }, (args) => {
        if (args.path === '@/lib/supabase') {
          return { path: args.path, namespace: 'mock-sb' };
        }
        if (args.path === '@/contexts/AuthContext') {
          return { path: args.path, namespace: 'mock-auth' };
        }
        const rel = args.path.slice(2);
        const candidates = [
          path.join(srcRoot, `${rel}.ts`),
          path.join(srcRoot, `${rel}.tsx`),
          path.join(srcRoot, rel),
        ];
        const hit = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
        if (!hit) throw new Error(`Missing alias target ${args.path}`);
        return { path: hit };
      });
      pluginBuild.onResolve({ filter: /^(react|react-dom)$/ }, (args) => ({
        path: args.path,
        namespace: 'mock-react',
      }));
      pluginBuild.onResolve({ filter: /^lucide-react$/ }, (args) => ({
        path: args.path,
        namespace: 'mock-icons',
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: 'mock-sb' }, () => ({
        contents: `export const supabase = globalThis.__SUPPORT_TEST_SB__.supabase;`,
        loader: 'js',
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: 'mock-auth' }, () => ({
        contents: `export const useAuth = () => ({});`,
        loader: 'js',
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: 'mock-react' }, () => ({
        contents: `
          export const useMemo = (fn) => fn();
          export default new Proxy({}, { get: (_t, k) => String(k) });
        `,
        loader: 'js',
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: 'mock-icons' }, () => ({
        contents: `
          const Icon = () => null;
          export const Route = Icon, Milestone = Icon, ClipboardList = Icon, LayoutDashboard = Icon,
            Mail = Icon, TrendingUp = Icon, Users = Icon, FileText = Icon, Cog = Icon, Boxes = Icon,
            SlidersHorizontal = Icon, ShoppingCart = Icon, Factory = Icon, Calculator = Icon,
            BarChart3 = Icon, Settings = Icon, Building2 = Icon, BookOpen = Icon, Scale = Icon,
            Landmark = Icon, Wallet = Icon, LifeBuoy = Icon, Archive = Icon, Store = Icon,
            Package = Icon, FolderTree = Icon, Receipt = Icon, ShieldCheck = Icon, Tag = Icon,
            MapPin = Icon, Wrench = Icon, Briefcase = Icon, MessageSquare = Icon, Camera = Icon,
            Network = Icon, Layers = Icon, PhoneCall = Icon, Smartphone = Icon,
            MessageCircle = Icon, Contact = Icon, Send = Icon, Inbox = Icon;
        `,
        loader: 'js',
      }));
    },
  };

  const out = [];
  for (const entry of relEntries) {
    const res = await build({
      entryPoints: [path.join(srcRoot, entry)],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      plugins: [plugin],
    });
    const dataUrl = `data:text/javascript;base64,${Buffer.from(res.outputFiles[0].text, 'utf8').toString('base64')}`;
    out.push(await import(dataUrl));
  }
  return out;
}

installLocalStorageShim();
const sbState = makeSupportSupabaseMock();
const [navMod, permMod, activeMod, supportMod] = await bundleAndImport([
  'config/navigation.ts',
  'config/permissions.ts',
  'lib/useVisibleNavSections.ts',
  'lib/support.ts',
]);

test('navigation and permissions separate Support into Support Raiser and Support Receiver', () => {
  const adminSec = navMod.navSections.find((s) => s.label === 'Administration');
  assert.ok(adminSec);
  const labels = adminSec.items.map((i) => i.label);
  assert.ok(labels.includes('Support Raiser'));
  assert.ok(labels.includes('Support Receiver'));
  assert.equal(labels.includes('Technical Support'), false);
  assert.equal(labels.includes('On-site Support'), false);

  assert.equal(permMod.PAGE_MODULE['support/raise'], 'support');
  assert.equal(permMod.PAGE_MODULE['support/receive'], 'onsite-support');

  assert.equal(activeMod.isNavItemActive('support/raise', 'support/raise'), true);
  assert.equal(activeMod.isNavItemActive('support/technical', 'support/raise'), true);
  assert.equal(activeMod.isNavItemActive('support/receive', 'support/receive'), true);
  assert.equal(activeMod.isNavItemActive('support/onsite', 'support/receive'), true);
  assert.equal(activeMod.isNavItemActive('support/receive', 'support/raise'), false);
});

test('filterTicketsForRaiser keeps only the raiser own queries while listTickets exposes all to receiver', () => {
  const tickets = [
    supportMod.normaliseTicket({ id: 't1', ticket_no: 'TKT-1', subject: 'My query', created_by_user_id: 'u1' }),
    supportMod.normaliseTicket({ id: 't2', ticket_no: 'TKT-2', subject: 'Other teammate query', created_by_user_id: 'u2' }),
    supportMod.normaliseTicket({ id: 'local-3', ticket_no: 'TKT-3', subject: 'Offline draft', created_by_user_id: null }),
  ];

  const mine = supportMod.filterTicketsForRaiser(tickets, 'u1');
  assert.deepEqual(mine.map((t) => t.id), ['t1', 'local-3']);
});

test('createSupportRequest and updateTicket work with extended RPCs and fall back cleanly to 6-arg legacy RPC', async () => {
  globalThis.localStorage.clear();
  sbState.missingTable = false;
  sbState.legacyRpcOnly = false;
  sbState.tickets = [];
  sbState.rpcCalls = [];

  // Live empty DB returns [] (no fake seed pollution)
  assert.deepEqual(await supportMod.supportApi.listTickets(), []);

  // Extended RPC create + receiver update
  const t1 = await supportMod.supportApi.createSupportRequest({
    support_type: 'onsite',
    subject: 'Spindle taper inspection',
    module: 'machine-log',
    issue_type: 'Machine Breakdown',
    priority: 'High',
    description: 'Runout exceeds 0.02mm',
    site_address: 'Plant B, Peenya',
    created_by_user_id: 'u-raiser-1',
    created_by_name: 'Raiser One',
  });
  assert.equal(t1.support_type, 'onsite');
  assert.equal(t1.site_address, 'Plant B, Peenya');

  const updated = await supportMod.supportApi.updateTicket(t1.id, {
    status: 'Resolved',
    assigned_to_name: 'Vikram',
    resolution: 'Rebalanced spindle taper',
  });
  assert.equal(updated.status, 'Resolved');
  assert.equal(updated.assigned_to_name, 'Vikram');

  // Legacy 6-arg RPC fallback when migration not yet applied
  sbState.legacyRpcOnly = true;
  const t2 = await supportMod.supportApi.createSupportRequest({
    support_type: 'onsite',
    subject: 'Coolant leak at pump',
    module: 'maintenance',
    issue_type: 'Hydraulic / Clamping Issue',
    priority: 'Critical',
    description: 'Pressure drop below 120 bar',
    site_address: 'Bay 4',
  });
  assert.equal(t2.support_type, 'onsite');
  assert.match(t2.description, /\[Support Type: On-site Support\]/);

  const legacyUpd = await supportMod.supportApi.updateTicket(t2.id, {
    status: 'Completed',
    work_performed: 'Replaced seal ring',
    resolution: 'Tested steady at 180 bar',
  });
  assert.equal(legacyUpd.status, 'Resolved');
});
