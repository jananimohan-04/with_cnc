import type { ErpRole } from '@/contexts/AuthContext';

// Central permission registry: ONE system driving sidebar, top KPI menu,
// Kanban/list/calendar views and route guards. Module keys MUST match the
// database (erp_table_modules / user_module_permissions.module_key).

export type PermAction = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export';

export interface ModuleDef {
  key: string;
  label: string;
  category: string;
  /** Actions the UI offers for this module (subset — only what the app supports). */
  actions: PermAction[];
  /** App route pages (without leading slash) belonging to this module. */
  pages: string[];
  /** A menu entry that shares its data with another module: until it is saved on its own it follows that module's rights. */
  parent?: string;
  /** No row of its own in Access Management (it has no menu entry): it always follows `parent`. */
  hidden?: boolean;
  /** On for everyone until an administrator switches it off (the AI assistants): a missing row means "on". */
  defaultOn?: boolean;
  /** An app of its own (Retail Store, AI Attendance). A company gets it with the platform switch in Company Management,
   *  so it is not repeated in the company form or the saved packages; here it is given or taken per user. */
  platform?: 'retail' | 'attendance';
  /** A menu inside its `parent` (the parent is the heading): shown under it, off whenever the heading is off. */
  sub?: boolean;
}

/** The menus inside a heading. `path` is where the menu opens (with a leading slash). */
export interface SubMenu { key: string; label: string; path: string }

/** AI Attendance: its own left menu (src/modules/ai-attendance/components/layout/AttendanceSidebar.tsx). */
export const ATTENDANCE_MENUS: SubMenu[] = [
  { key: 'att-dashboard', label: 'Dashboard', path: '/attendance' },
  { key: 'att-employees', label: 'Employee Details', path: '/attendance/employees' },
  { key: 'att-leaves', label: 'Leave & Permission', path: '/attendance/leaves' },
  { key: 'att-live-report', label: 'Live Report', path: '/attendance/live-report' },
  { key: 'att-attendance-report', label: 'Attendance Report', path: '/attendance/attendance-report' },
  { key: 'att-manual-entry', label: 'Manual Entry', path: '/attendance/manual-entry' },
  { key: 'att-payment-entry', label: 'Payment Entry (and advances, balances)', path: '/attendance/payment-entry' },
  { key: 'att-payslip', label: 'Payslip Preview', path: '/attendance/monthly-payslip' },
  { key: 'att-salary-report', label: 'Salary Report', path: '/attendance/salary-report' },
  { key: 'att-company-profile', label: 'Company Profile (shifts, branches, geofence)', path: '/attendance/settings' },
  { key: 'att-support', label: 'Support & Help', path: '/attendance/support' },
];

/** The CRM's own left menu (src/crm/components/layout/Shell.tsx). What a person may do inside still follows their CRM role. */
export const CRM_MENUS: SubMenu[] = [
  { key: 'crm-dashboard', label: 'Dashboard', path: '/crm' },
  { key: 'crm-my-day', label: 'My Day', path: '/crm/my-day' },
  { key: 'crm-leads', label: 'Leads', path: '/crm/leads' },
  { key: 'crm-pipeline', label: 'Sales Pipeline', path: '/crm/pipeline' },
  { key: 'crm-campaigns', label: 'Campaign Manager', path: '/crm/campaigns' },
  { key: 'crm-posts', label: 'Create Post', path: '/crm/posts' },
  { key: 'crm-web-forms', label: 'Web Forms', path: '/crm/web-forms' },
  { key: 'crm-inbox', label: 'Inbox', path: '/crm/inbox' },
  { key: 'crm-customer-portal', label: 'Customer Portal', path: '/crm/customer-portal' },
  { key: 'crm-automations', label: 'Automations', path: '/crm/automations' },
  { key: 'crm-follow-ups', label: 'Follow-ups', path: '/crm/follow-ups' },
  { key: 'crm-calendar', label: 'Calendar', path: '/crm/calendar' },
  { key: 'crm-analytics', label: 'Analytics & Reports', path: '/crm/analytics' },
  { key: 'crm-call-reports', label: 'Call Reports', path: '/crm/call-reports' },
  { key: 'crm-team', label: 'Team Management', path: '/crm/team' },
  { key: 'crm-integrations', label: 'Integrations', path: '/crm/integrations' },
  { key: 'crm-conversions', label: 'Conversion Tracking', path: '/crm/conversions' },
  { key: 'crm-notifications', label: 'Notifications', path: '/crm/notifications' },
  { key: 'crm-settings', label: 'Settings', path: '/crm/settings' },
  { key: 'crm-audit-log', label: 'Audit Log', path: '/crm/audit-log' },
];

/** The report pages (the tabs of Reports). */
export const REPORT_MENUS: SubMenu[] = [
  { key: 'report-production', label: 'Overview & Production', path: '/reports/production' },
  { key: 'report-sales', label: 'Sales', path: '/reports/sales' },
  { key: 'report-inventory', label: 'Inventory', path: '/reports/inventory' },
  { key: 'report-machine', label: 'Machine Utilization', path: '/reports/machine-utilization' },
  { key: 'report-cost', label: 'Profitability (cost analysis)', path: '/reports/cost-analysis' },
  { key: 'report-quality', label: 'Custom Reports (quality)', path: '/reports/quality' },
  { key: 'report-order-tracking', label: 'Order Quantity Tracking', path: '/reports/order-tracking' },
  { key: 'report-pipeline', label: 'Pipeline Report', path: '/reports/pipeline-report' },
];

/** CRM pages that come with a menu already given: open to anyone who has one of these CRM menus. */
export const CRM_SHARED_PAGES: Record<string, string[]> = {
  '/crm/products': ['crm-pipeline', 'crm-leads'],
  '/crm/quotations': ['crm-pipeline', 'crm-leads'],
};

/** The menu inside a heading that a path belongs to (the longest matching path wins; "/crm" only matches itself). */
export function subMenuForPath(menus: SubMenu[], pathname: string): SubMenu | undefined {
  const clean = pathname.replace(/\/+$/, '') || '/';
  let best: SubMenu | undefined;
  for (const m of menus) {
    const hit = clean === m.path || (clean.startsWith(m.path + '/') && m.path.split('/').length > 2);
    if (hit && (!best || m.path.length > best.path.length)) best = m;
  }
  return best;
}

/** The 7 segments of the menu (src/config/navigation.ts), plus what is not a menu of one segment. */
export const PERM_CATEGORIES = [
  'Marketing',
  'Sales',
  'Sales Pipeline Columns',
  'Operations',
  'Finance',
  'HR',
  'Legal',
  'Management',
  'Chat & Support',
  'AI Assistants',
] as const;

const V: PermAction[] = ['view'];
const VCED: PermAction[] = ['view', 'create', 'edit', 'delete'];
const VCEDX: PermAction[] = ['view', 'create', 'edit', 'delete', 'export'];

export const MODULE_CATALOG: ModuleDef[] = [
  { key: 'dashboard', label: 'Dashboard', category: 'Management', actions: [...V], pages: ['dashboard'] },
  { key: 'bi-chat', label: 'BI Chat', category: 'Chat & Support', actions: [...VCED], pages: ['bi-chat'], defaultOn: true },
  { key: 'clarity', label: 'Clarity (Vision, Mission, Goals, To Do)', category: 'Management', actions: [...VCED], pages: ['clarity'], defaultOn: true },
  { key: 'customer-journey', label: 'Customer Roadmap (history of a customer)', category: 'Sales', actions: [...V], pages: ['customer-journey'], defaultOn: true },
  { key: 'product-roadmap', label: 'Product Roadmap (how a product was made, per company)', category: 'Operations', actions: [...V], pages: ['product-roadmap'], defaultOn: true },
  { key: 'product-blueprint', label: 'Product Routing (the plan for making each product)', category: 'Operations', actions: [...VCED], pages: ['product-blueprint'], defaultOn: true },
  { key: 'mind-map', label: 'Mind Map', category: 'Management', actions: [...VCEDX], pages: ['mind-map', 'mind-map/workspace', 'mind-map/create', 'mind-map/editor', 'mind-map/bi'], defaultOn: true },
  { key: 'library', label: 'Library (every image and video, and contents)', category: 'Marketing', actions: [...VCED], pages: ['library'] },
  { key: 'reports', label: 'Reports', category: 'Management', actions: ['view', 'export'], pages: [] },

  { key: 'sales-pipeline', label: 'Sales Pipelines', category: 'Sales', actions: [...VCED], pages: ['sales/pipeline', 'sales/in-house'] },
  { key: 'site-visit-sales', label: 'Site Visit Sales', category: 'Sales', actions: [...VCED], pages: ['sales/site-visits'], parent: 'sales-pipeline' },
  { key: 'partner-online-sales', label: 'Partner & Online Sales', category: 'Sales', actions: [...VCED], pages: ['sales/partner-orders'], parent: 'sales-pipeline' },
  { key: 'menu-quotations', label: 'Quotations', category: 'Sales', actions: [...VCEDX], pages: ['sales/quotations', 'quotation/metal-calculator', 'quotation/create', 'quotation/client-library', 'quotation/product-library', 'quotation/terms-library', 'quotation/library', 'quotation/company-profile'], parent: 'quotations' },
  { key: 'menu-sales-orders', label: 'Sales Orders', category: 'Sales', actions: [...VCEDX], pages: ['sales/orders'], parent: 'sales-orders' },
  { key: 'quotations', label: 'Quotation column', category: 'Sales Pipeline Columns', actions: [...VCEDX], pages: [] },
  { key: 'sales-orders', label: 'Sales Order column', category: 'Sales Pipeline Columns', actions: [...VCEDX], pages: [] },
  { key: 'companies', label: 'All Company Library', category: 'Sales', actions: [...VCEDX], pages: ['sales/leads', 'sales/customers'] },
  { key: 'tele-crm', label: 'Tele CRM (calls, contacts, recordings, follow-ups)', category: 'Sales', actions: [...VCEDX], pages: ['telecrm'] },
  { key: 'sim-calls', label: "Calls in CRM > Call Reports (company SIM call history from the mobile app; Approve = see everyone's calls)", category: 'Sales', actions: ['view', 'approve', 'export'], pages: [] },
  { key: 'whatsapp', label: 'WhatsApp (View = read chats, Create = send messages and documents, Edit = templates, Approve = link the number and bulk send)', category: 'Sales', actions: ['view', 'create', 'edit', 'approve'], pages: ['whatsapp'] },
  { key: 'leads-crm', label: 'CRM (leads, pipeline, follow-ups; roles are set on the CRM Team page)', category: 'Marketing', actions: ['view'], pages: ['crm'] },
  { key: 'enquiries', label: 'Enquiry column', category: 'Sales Pipeline Columns', actions: [...VCEDX], pages: [] },

  { key: 'production', label: 'Production', category: 'Operations', actions: [...VCED], pages: ['production/planning', 'production/work-orders', 'production/job-cards'] },
  { key: 'scheduling', label: 'Scheduling', category: 'Operations', actions: [...VCED], pages: ['production/scheduling'] },
  { key: 'machine-log', label: 'Machine Log', category: 'Operations', actions: [...VCED], pages: ['production/cnc-operations', 'production/shop-floor', 'production/tracking'] },
  { key: 'process-master', label: 'Process Master', category: 'Operations', actions: [...VCED], pages: ['production/process-master'] },
  { key: 'menu-finished-goods', label: 'Finished Goods', category: 'Operations', actions: ['view', 'create', 'edit', 'delete', 'approve'], pages: ['production/finished-goods'], parent: 'finished-goods' },
  { key: 'finished-goods', label: 'Finished Goods column', category: 'Sales Pipeline Columns', actions: ['view', 'create', 'edit', 'delete', 'approve'], pages: [] },
  { key: 'rejected', label: 'Rejected column', category: 'Sales Pipeline Columns', actions: [...VCED], pages: [] },
  { key: 'menu-invoices', label: 'Commercial Invoices', category: 'Finance', actions: [...VCEDX], pages: ['finance/invoices'], parent: 'invoices' },
  { key: 'menu-delivery', label: 'Delivery Challan', category: 'Operations', actions: [...VCEDX], pages: ['operations/delivery', 'operations/challan'], parent: 'delivery' },

  { key: 'inward', label: 'Inward column', category: 'Sales Pipeline Columns', actions: [...VCEDX], pages: [] },
  { key: 'delivery', label: 'DC column', category: 'Sales Pipeline Columns', actions: [...VCEDX], pages: [] },

  { key: 'invoices', label: 'Invoice column', category: 'Sales Pipeline Columns', actions: [...VCEDX], pages: [] },
  { key: 'bank-entry', label: 'Bank Entry', category: 'Finance', actions: [...VCEDX], pages: ['finance/bank-entries', 'finance/bank-entry'] },
  { key: 'petty-cash', label: 'Petty Cash', category: 'Finance', actions: [...VCEDX], pages: ['finance/petty-cash'] },
  { key: 'ledger', label: 'Ledger Statement', category: 'Finance', actions: [...VCEDX], pages: ['accounts/ledger', 'finance/ledger-dashboard'] },
  { key: 'trial-balance', label: 'Trial Balance', category: 'Finance', actions: [...VCEDX], pages: ['accounts/trial-balance'], parent: 'ledger' },
  { key: 'money-flow', label: 'Money Flow', category: 'Finance', actions: [...VCEDX], pages: ['accounts/money-flow'], parent: 'ledger' },
  { key: 'profit-loss', label: 'Profit & Loss', category: 'Finance', actions: [...VCEDX], pages: ['accounts/profit-loss'], parent: 'ledger' },
  { key: 'balance-sheet', label: 'Balance Sheet', category: 'Finance', actions: [...VCEDX], pages: ['accounts/balance-sheet'], parent: 'ledger' },
  { key: 'opening-balances', label: 'Opening Balances', category: 'Finance', actions: [...VCEDX], pages: ['accounts/opening-balances'] },
  { key: 'budget-planning', label: 'Budget Planning', category: 'Finance', actions: ['view', 'edit', 'export'], pages: ['finance/budget', 'finance/budget-compare'] },
  { key: 'project-costing', label: 'Product Costing', category: 'Finance', actions: ['view', 'create', 'edit', 'delete', 'approve', 'export'], pages: ['costing/job-costing', 'costing/job_costing'] },
  { key: 'product-costing', label: 'Material Cost', category: 'Finance', actions: ['view', 'create', 'edit', 'delete', 'approve', 'export'], pages: ['costing/material', 'costing/machine', 'costing/labour', 'costing/tooling', 'costing/overhead', 'costing/quote-costing'] },

  { key: 'inventory', label: 'Inventory', category: 'Operations', actions: [...VCEDX], pages: ['inventory/raw-materials', 'inventory/components', 'inventory/stock', 'inventory/movements', 'inventory/requests', 'inventory/warehouse', 'inventory/alerts'] },
  { key: 'stock-adjustment', label: 'Stock Adjustment', category: 'Operations', actions: ['view', 'edit', 'export'], pages: ['inventory/stock-adjustment'] },
  { key: 'digital-store', label: 'Digital Store', category: 'Sales', actions: ['view'], pages: ['inventory/digital-store'] },
  { key: 'retail-orders', label: 'Retail Orders', category: 'Sales', actions: ['view'], pages: ['inventory/retail-orders'] },
  { key: 'suppliers', label: 'Suppliers', category: 'Operations', actions: [...VCEDX], pages: ['purchasing/suppliers', 'purchasing/supplier-performance'] },
  { key: 'purchase-requisitions', label: 'Purchase Requisitions', category: 'Operations', actions: [...VCEDX], pages: ['purchasing/requisitions'] },
  { key: 'purchase-orders', label: 'Purchase Orders', category: 'Operations', actions: ['view', 'create', 'edit', 'delete', 'approve', 'export'], pages: ['purchasing/orders'] },
  { key: 'grn', label: 'Goods Receipt / GRN', category: 'Operations', actions: [...VCEDX], pages: ['purchasing/goods-receipt'] },
  { key: 'engineering', label: 'Products and Drawings', category: 'Operations', actions: [...VCED], pages: ['engineering/parts', 'engineering/drawings', 'engineering/bom', 'engineering/work-instructions', 'engineering/cnc-vault'] },
  { key: 'quality', label: 'Quality', category: 'Operations', actions: [...VCED], pages: ['quality/inspection-plans', 'quality/incoming', 'quality/in-process', 'quality/final', 'quality/ncr', 'quality/corrective-actions'] },
  { key: 'maintenance', label: 'Maintenance', category: 'Operations', actions: [...VCED], pages: ['maintenance/machines', 'maintenance/preventive', 'maintenance/breakdown', 'maintenance/history', 'maintenance/downtime'] },

  { key: 'legal-agreements', label: 'Agreements and Contracts', category: 'Legal', actions: [...VCED], pages: ['legal/agreements'] },
  { key: 'legal-documents', label: 'Documents and Licences (GST, Udyam, ISO ...)', category: 'Legal', actions: [...VCED], pages: ['legal/documents'] },
  { key: 'legal-due-dates', label: 'Due Dates (renewals and filings)', category: 'Legal', actions: [...VCED], pages: ['legal/due-dates'] },
  { key: 'legal-cases', label: 'Cases and Notices', category: 'Legal', actions: [...VCED], pages: ['legal/cases'] },

  { key: 'admin-users', label: 'Employee and User Management · Users', category: 'HR', actions: [...V], pages: ['admin/users'] },
  { key: 'admin-user-admin', label: 'Employee and User Management · Employees (Directory & Biometrics)', category: 'HR', actions: ['view', 'create', 'edit', 'delete', 'export'], pages: ['admin/user-admin'] },
  { key: 'jd-build', label: 'JD Build', category: 'HR', actions: [...VCEDX], pages: ['admin/jd-build'] },
  { key: 'admin-access', label: 'Access Management', category: 'Management', actions: [...V], pages: ['admin/access', 'admin/roles', 'admin/permissions'] },
  { key: 'admin-companies', label: 'Company Management', category: 'HR', actions: [...V], pages: ['admin/companies'] },
  { key: 'settings', label: 'Settings', category: 'Management', actions: [...V], pages: ['admin/settings'] },
  { key: 'audit-logs', label: 'Audit Logs', category: 'Management', actions: [...V], pages: ['admin/audit-logs'] },
  { key: 'email-integration', label: 'Mail Integration', category: 'Management', actions: [...VCEDX], pages: ['admin/email-integration'] },

  { key: 'support', label: 'Support Raiser (send queries & track yours)', category: 'Chat & Support', actions: ['view', 'create', 'edit', 'delete', 'approve', 'export'], pages: ['support/center', 'support/raise', 'support/technical'] },
  { key: 'retail-store', label: 'Retail Store', category: 'Sales', actions: [...V], pages: ['store/home'], defaultOn: true, platform: 'retail' },
  { key: 'ai-attendance', label: 'AI Attendance', category: 'HR', actions: [...V], pages: ['attendance/dashboard'], defaultOn: true, platform: 'attendance' },
  { key: 'ai-teaching', label: 'Teaching (AI)', category: 'AI Assistants', actions: [...V], pages: [], defaultOn: true },
  { key: 'ai-guide', label: 'Guide (AI)', category: 'AI Assistants', actions: [...V], pages: [], defaultOn: true },
  { key: 'ai-coworker', label: 'Co-worker (AI)', category: 'AI Assistants', actions: [...V], pages: [], defaultOn: true },
  { key: 'ai-adviser', label: 'Assistant (AI)', category: 'AI Assistants', actions: [...V], pages: [], defaultOn: true },
  { key: 'onsite-support', label: 'Support Receiver (view all raised queries & resolve)', category: 'Management', actions: ['view', 'create', 'edit', 'delete', 'approve', 'export'], pages: ['support/receive', 'support/onsite'], parent: 'support' },
];

// the menus inside AI Attendance, CRM and Reports: a row each, under their heading
const subRows = (parent: string, category: string, menus: SubMenu[], actions: PermAction[], pageOf: (m: SubMenu) => string[]): ModuleDef[] =>
  menus.map((m) => ({ key: m.key, label: m.label, category, actions: [...actions], pages: pageOf(m), parent, sub: true }));
MODULE_CATALOG.push(
  ...subRows('reports', 'Management', REPORT_MENUS, ['view', 'export'], (m) => [m.path.slice(1)]),
  ...subRows('leads-crm', 'Marketing', CRM_MENUS, ['view'], () => []),
  ...subRows('ai-attendance', 'HR', ATTENDANCE_MENUS, ['view'], () => []),
);

/** The menus inside a heading, in their order. */
export const subModulesOf = (parent: string): ModuleDef[] => MODULE_CATALOG.filter((m) => m.sub && m.parent === parent);

/**
 * A saved menu list (a package made before the inside menus existed) with the inside menus filled in: a heading that has
 * none of its inside menus in the list gets all of them, so applying an old package gives what it gave before.
 */
export function withSubMenus(keys: Iterable<string>): string[] {
  const set = new Set(keys);
  for (const heading of new Set(MODULE_CATALOG.filter((m) => m.sub && m.parent).map((m) => m.parent as string))) {
    const subs = subModulesOf(heading).map((m) => m.key);
    const platformHeading = MODULE_CATALOG.find((m) => m.key === heading)?.platform;
    // AI Attendance is given by its platform switch, so its inside menus follow nothing in the list
    if ((set.has(heading) || platformHeading) && !subs.some((k) => set.has(k))) subs.forEach((k) => set.add(k));
  }
  return [...set];
}

/** Every module in catalogue order with the inside menus right after their heading (for lists and forms). */
export function withSubsAfterHeading(list: ModuleDef[]): ModuleDef[] {
  const subs = list.filter((m) => m.sub);
  const out: ModuleDef[] = [];
  const placed = new Set<string>();
  for (const m of list) {
    if (m.sub) continue;
    out.push(m);
    for (const c of subs) if (c.parent === m.key) { out.push(c); placed.add(c.key); }
  }
  for (const c of subs) if (!placed.has(c.key)) out.push(c); // heading not in the list (AI Attendance in the company form)
  return out;
}

/** The label of a module's heading (for inside menus). */
export const headingLabel = (m: ModuleDef): string | null =>
  m.sub && m.parent ? (MODULE_CATALOG.find((d) => d.key === m.parent)?.label.replace(/\s*\(.*$/, '') ?? null) : null;

/** The rows shown in Access Management: one per menu entry. */
export const VISIBLE_MODULES = MODULE_CATALOG.filter((m) => !m.hidden);

/** The rows of the company form and the saved packages: the two platforms have their own switch there. */
export const COMPANY_MODULES = VISIBLE_MODULES.filter((m) => !m.platform);

/** The keys of the two platforms (Retail Store, AI Attendance). */
export const PLATFORM_MODULE_KEYS: readonly string[] = MODULE_CATALOG.filter((m) => m.platform).map((m) => m.key);

export const MODULE_KEYS = MODULE_CATALOG.map((m) => m.key);

/** Route page (no leading slash) -> owning module. Unmapped pages stay open (current behaviour). */
export const PAGE_MODULE: Record<string, string> = Object.fromEntries(
  MODULE_CATALOG.flatMap((m) => m.pages.map((p) => [p, m.key])),
);

/** Kanban stage -> module owning that column and its records. Every column of the Sales Pipeline is controlled by the Sales Pipelines row, so switching a menu entry (Quotations, Invoices...) off only removes that menu entry. */
export const STAGE_MODULE: Record<string, string> = {
  Enquiry: 'enquiries',
  Quotation: 'quotations',
  'Sales Order': 'sales-orders',
  Inward: 'inward',
  'Finished Goods': 'finished-goods',
  DC: 'delivery',
  Invoice: 'invoices',
  Rejected: 'rejected',
  'Qty Tracking': 'sales-orders',
  'Pipeline Report': 'reports',
};

/** Modules a Company Admin may never grant (reserved for Super Admin). Mirrors erp_save_permissions. */
export const ADMIN_RESERVED_MODULES = ['admin-companies', 'admin-access', 'settings', 'audit-logs'];

/** Modules the support team never gets (mirrors erp_support_blocked_modules in 20261205000000_support_team.sql). */
export const SUPPORT_BLOCKED_MODULES = ['admin-users', 'admin-access', 'admin-companies', 'settings', 'audit-logs', 'email-integration'];

export type ActionFlags = Record<PermAction, boolean>;
export type PermMatrix = Record<string, ActionFlags>;

const limitTo = (f: ActionFlags, actions: PermAction[]): ActionFlags =>
  ({ view: f.view, create: f.create && actions.includes('create'), edit: f.edit && actions.includes('edit'), delete: f.delete && actions.includes('delete'), approve: f.approve && actions.includes('approve'), export: f.export && actions.includes('export') });

const emptyFlags = (): ActionFlags => ({ view: false, create: false, edit: false, delete: false, approve: false, export: false });
const fullFlags = (): ActionFlags => ({ view: true, create: true, edit: true, delete: true, approve: true, export: true });

export const emptyMatrix = (): PermMatrix =>
  Object.fromEntries(MODULE_KEYS.map((k) => [k, emptyFlags()]));

export const fullMatrix = (): PermMatrix =>
  Object.fromEntries(MODULE_KEYS.map((k) => [k, fullFlags()]));

/** Rows from erp_get_permissions() -> matrix (missing modules default to no access). */
export function rowsToMatrix(rows: { module_key: string; can_view: boolean; can_create: boolean; can_edit: boolean; can_delete: boolean; can_approve: boolean; can_export: boolean }[] | null | undefined): PermMatrix {
  const m = emptyMatrix();
  (rows ?? []).forEach((r) => {
    if (!m[r.module_key]) return;
    m[r.module_key] = {
      view: !!r.can_view, create: !!r.can_create, edit: !!r.can_edit,
      delete: !!r.can_delete, approve: !!r.can_approve, export: !!r.can_export,
    };
  });
  const have = new Set((rows ?? []).map((r) => r.module_key));
  // The AI assistants (and the other "on until switched off" menus) are on until they are switched off for this user.
  MODULE_CATALOG.forEach((d) => { if (d.defaultOn && !have.has(d.key)) m[d.key] = { ...emptyFlags(), view: true }; });
  // A menu entry that was never saved on its own follows the module it shares data with (so nobody loses access on upgrade);
  // a menu inside a heading follows the heading the same way, limited to the actions it has.
  MODULE_CATALOG.forEach((d) => {
    if (!d.parent || !(d.hidden || !have.has(d.key)) || !m[d.parent]) return;
    m[d.key] = d.sub ? limitTo(m[d.parent], d.actions) : { ...m[d.parent] };
  });
  // a menu inside a heading is off whenever its heading is off
  MODULE_CATALOG.forEach((d) => { if (d.sub && d.parent && !m[d.parent]?.view) m[d.key] = emptyFlags(); });
  return m;
}

/** Effective matrix: admins get everything (authority comes from the role, as before). */
export function effectiveMatrix(role: ErpRole | null | undefined, rows: Parameters<typeof rowsToMatrix>[0], opts?: { readOnly?: boolean; demo?: { readOnly: boolean; modules: string[] | null } | null }): PermMatrix {
  if (opts?.demo && (role === 'COMPANY_ADMIN' || role === 'USER')) {
    // looking at a demo company (same rules as erp_has_perm): their own menus, or the demo menus the Super Admin picked;
    // never the administration pages; View only unless "Can make changes"
    const own = effectiveMatrix(role, rows);
    const pick = opts.demo.modules ? new Set(opts.demo.modules) : null;
    const m: PermMatrix = {};
    for (const k of Object.keys(own)) {
      let f = own[k];
      if (SUPPORT_BLOCKED_MODULES.includes(k)) f = emptyFlags();
      else if (pick) f = pick.has(k) ? (f.view ? f : { ...emptyFlags(), view: true, export: true }) : emptyFlags();
      if (opts.demo.readOnly) f = { ...emptyFlags(), view: f.view, export: f.export };
      m[k] = f;
    }
    return m;
  }
  if (role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN') return fullMatrix();
  if (role === 'SUPPORT') {
    // support: everything except the administration pages; View only = look and export, nothing else
    const m = fullMatrix();
    for (const k of SUPPORT_BLOCKED_MODULES) if (m[k]) m[k] = emptyFlags();
    if (opts?.readOnly) for (const k of Object.keys(m)) m[k] = { ...emptyFlags(), view: m[k].view, export: m[k].export };
    return m;
  }
  return rowsToMatrix(rows);
}

/**
 * "Full off": the modules switched off for the whole company lose every right, for every role (administrators included),
 * so the menu, pages, pipeline columns and KPI tiles of that module all disappear from one place.
 * Dashboard, Access Management and Settings can never be switched off (they are how the rest is switched back on).
 */
export function applyDisabledModules(matrix: PermMatrix, off: readonly string[] | null | undefined): PermMatrix {
  if (!off || !off.length) return matrix;
  const never = ['dashboard', 'admin-access', 'settings'];
  const next: PermMatrix = { ...matrix };
  const gone = new Set(off);
  MODULE_CATALOG.forEach((d) => { if (d.parent && gone.has(d.parent)) gone.add(d.key); });
  for (const k of gone) {
    if (never.includes(k) || !next[k]) continue;
    next[k] = emptyFlags();
  }
  return next;
}

/** Matrix -> RPC payload shape {module: {view,create,...}} (only modules with any grant). */
export function matrixToPayload(matrix: PermMatrix): Record<string, Record<string, boolean>> {
  const out: Record<string, Record<string, boolean>> = {};
  const parentOf = Object.fromEntries(MODULE_CATALOG.filter((d) => d.parent).map((d) => [d.key, d.parent as string]));
  const hiddenKeys = new Set(MODULE_CATALOG.filter((d) => d.hidden).map((d) => d.key));
  const defaultOnKeys = new Set(MODULE_CATALOG.filter((d) => d.defaultOn).map((d) => d.key));
  const any = (f: ActionFlags | undefined) => !!f && (f.view || f.create || f.edit || f.delete || f.approve || f.export);
  for (const [k, f] of Object.entries(matrix)) {
    if (hiddenKeys.has(k)) continue;
    // always saved (even when off), so "off" is remembered instead of falling back to the default "on"
    if (defaultOnKeys.has(k)) { out[k] = { view: f.view, create: f.create, edit: f.edit, delete: f.delete, approve: f.approve, export: f.export }; continue; }
    // A separate menu entry is always sent once its parent has rights, so switching it off stays off.
    if (any(f) || (parentOf[k] && any(matrix[parentOf[k]]))) {
      out[k] = { view: f.view, create: f.create, edit: f.edit, delete: f.delete, approve: f.approve, export: f.export };
    }
  }
  return out;
}

/** The four AI assistants and their Access Management switches. */
export const AI_MODULES = { teaching: 'ai-teaching', guide: 'ai-guide', coworker: 'ai-coworker', adviser: 'ai-adviser' } as const;
