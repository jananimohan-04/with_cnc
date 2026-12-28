import {
  Banknote,
  Route,
  Milestone,
  ClipboardList,
  LayoutDashboard,
  Mail,
  TrendingUp,
  Users,
  FileText,
  Cog,
  Boxes,
  SlidersHorizontal,
  ShoppingCart,
  Factory,
  Calculator,
  BarChart3,
  Settings,
  Building2,
  BookOpen,
  Scale,
  Landmark,
  Wallet,
  Archive,
  Store,
  Package,
  FolderTree,
  Receipt,
  ShieldCheck,
  Tag,
  MapPin,
  Wrench,
  Briefcase,
  MessageSquare,
  Camera,
  Network,
  Images,
  Layers,
  PhoneCall,
  Megaphone,
  PenLine,
  SquarePen,
  Workflow,
  Target,
  Plug,
  IndianRupee,
  Handshake,
  FileBadge,
  ScrollText,
  CalendarClock,
  Gavel,
  type LucideIcon,
  MessageCircle,
  Contact,
  Send,
  Inbox,
} from 'lucide-react';
import type { ErpRole } from '@/contexts/AuthContext';
import { PAGE_MODULE } from '@/config/permissions';

export interface NavItem {
  label: string;
  icon: LucideIcon;
  page: string;
  /** Tailwind text color for the icon (unique per item, visible on dark navy). */
  iconClass?: string;
  /** Only shown to these roles (visibility only — the database enforces access). */
  roles?: ErpRole[];
  /** Permission module owning this entry (the menu hides it without view access). Required: every menu entry must have its row in Access Management. */
  module: string;
  /** Hidden when the entry for this page is shown too: two permission rows, one menu. */
  mergedInto?: string;
  /** Small heading inside the segment. */
  group?: string;
  /** Retail Store page: its id in src/retail/menuCatalog.js. Its rights come from the person's Retail Store role. */
  retailMenu?: string;
}

export interface NavSection {
  label: string;
  icon: LucideIcon;
  /** Not a segment of its own: for everybody, shown beside every segment. */
  common?: boolean;
  items: NavItem[];
}

// The menu follows the same groups and module names as Access Management (src/config/permissions.ts).
// The menu is 7 segments; Access Management uses the same names (src/config/permissions.ts).
// Every menu sits in one segment. BI Chat and Support Raiser are for everybody, so they show beside every segment.
export const navSections: NavSection[] = [
  // The CRM and Retail Store pages below open in their own screens; they stay in those menus too.
  {
    label: 'Marketing',
    icon: Megaphone,
    items: [
      { label: 'Library', icon: Images, page: 'library', iconClass: 'text-pink-400', module: 'library', group: 'Content' },
      { label: 'Content Writer', icon: PenLine, page: 'content', iconClass: 'text-amber-300', module: 'retail-store', group: 'Content', retailMenu: 'content_writer' },
      { label: 'Product Media', icon: Camera, page: 'admin/media', iconClass: 'text-sky-300', module: 'retail-store', group: 'Content', retailMenu: 'admin_media' },
      { label: 'Categories', icon: FolderTree, page: 'admin/categories', iconClass: 'text-lime-300', module: 'retail-store', group: 'Content', retailMenu: 'admin_categories' },
      { label: 'Campaign Manager', icon: Megaphone, page: 'crm/campaigns', iconClass: 'text-rose-400', module: 'crm-campaigns', group: 'Ads and posts' },
      { label: 'Create Post', icon: SquarePen, page: 'crm/posts', iconClass: 'text-violet-300', module: 'crm-posts', group: 'Ads and posts' },
      { label: 'Web Forms', icon: FileText, page: 'crm/web-forms', iconClass: 'text-teal-300', module: 'crm-web-forms', group: 'Getting leads' },
      { label: 'Automations', icon: Workflow, page: 'crm/automations', iconClass: 'text-indigo-300', module: 'crm-automations', group: 'Getting leads' },
      { label: 'Conversion Tracking', icon: Target, page: 'crm/conversions', iconClass: 'text-orange-300', module: 'crm-conversions', group: 'Getting leads' },
      { label: 'Integrations', icon: Plug, page: 'crm/integrations', iconClass: 'text-emerald-300', module: 'crm-integrations', group: 'Getting leads' },
    ],
  },
  {
    label: 'Sales',
    icon: TrendingUp,
    items: [
      { label: 'Dashboard', icon: TrendingUp, page: 'sales/in-house', iconClass: 'text-emerald-400', module: 'sales-pipeline', group: 'Orders' },
      { label: 'Quotations', icon: FileText, page: 'sales/quotations', iconClass: 'text-amber-300', module: 'menu-quotations', group: 'Orders' },
      { label: 'Sales Orders', icon: ClipboardList, page: 'sales/orders', iconClass: 'text-rose-300', module: 'menu-sales-orders', group: 'Orders' },
      { label: 'All Company Library', icon: Building2, page: 'sales/leads', iconClass: 'text-teal-300', module: 'companies', group: 'Customers' },
      { label: 'Customer Roadmap', icon: Route, page: 'customer-journey', iconClass: 'text-indigo-300', module: 'customer-journey', group: 'Customers' },
      { label: 'CRM', icon: Contact, page: 'crm', iconClass: 'text-indigo-300', module: 'leads-crm', group: 'Leads and calls' },
      { label: 'Tele CRM', icon: PhoneCall, page: 'telecrm', iconClass: 'text-emerald-400', module: 'tele-crm', group: 'Leads and calls' },
      { label: 'WhatsApp', icon: MessageCircle, page: 'whatsapp', iconClass: 'text-emerald-400', module: 'whatsapp', group: 'Leads and calls' },
      { label: 'Site Visit Sales', icon: MapPin, page: 'sales/site-visits', iconClass: 'text-sky-400', module: 'site-visit-sales', group: 'Field and partners' },
      { label: 'Partner & Online Sales', icon: ShoppingCart, page: 'sales/partner-orders', iconClass: 'text-indigo-400', module: 'partner-online-sales', group: 'Field and partners' },
      { label: 'Retail Store', icon: Store, page: 'store/home', iconClass: 'text-orange-400', module: 'retail-store', group: 'Online store' },
      { label: 'Retail Orders', icon: ShoppingCart, page: 'inventory/retail-orders', iconClass: 'text-emerald-300', module: 'retail-orders', group: 'Online store' },
      { label: 'Digital Store', icon: Boxes, page: 'inventory/digital-store', iconClass: 'text-sky-300', module: 'digital-store', group: 'Online store' },
    ],
  },
  {
    label: 'Operations',
    icon: Factory,
    items: [
      { label: 'Products and Drawings', icon: FileText, page: 'engineering/cnc-vault', iconClass: 'text-amber-400', module: 'engineering', group: 'Product plan' },
      { label: 'Product Routing', icon: ClipboardList, page: 'product-blueprint', iconClass: 'text-lime-300', module: 'product-blueprint', group: 'Product plan' },
      { label: 'Product Roadmap', icon: Milestone, page: 'product-roadmap', iconClass: 'text-teal-300', module: 'product-roadmap', group: 'Product plan' },
      { label: 'Production', icon: Cog, page: 'production/planning', iconClass: 'text-orange-400', module: 'production', group: 'Production' },
      { label: 'Scheduling Logs', icon: ClipboardList, page: 'production/scheduling', iconClass: 'text-violet-400', module: 'scheduling', group: 'Production' },
      { label: 'Machine Log', icon: Cog, page: 'production/tracking', iconClass: 'text-teal-300', module: 'machine-log', group: 'Production' },
      { label: 'Process Master', icon: Factory, page: 'production/process-master', iconClass: 'text-rose-400', module: 'process-master', group: 'Production' },
      { label: 'Finished Goods', icon: Package, page: 'production/finished-goods', iconClass: 'text-emerald-300', module: 'menu-finished-goods', group: 'Production' },
      { label: 'Suppliers', icon: Users, page: 'purchasing/suppliers', iconClass: 'text-lime-300', module: 'suppliers', group: 'Purchase' },
      { label: 'Purchase Requisitions', icon: ClipboardList, page: 'purchasing/requisitions', iconClass: 'text-violet-300', module: 'purchase-requisitions', group: 'Purchase' },
      { label: 'Purchase Orders', icon: ShoppingCart, page: 'purchasing/orders', iconClass: 'text-pink-400', module: 'purchase-orders', group: 'Purchase' },
      { label: 'Goods Receipt / GRN', icon: Archive, page: 'purchasing/goods-receipt', iconClass: 'text-teal-300', module: 'grn', group: 'Purchase' },
      { label: 'Inventory', icon: Boxes, page: 'inventory/stock', iconClass: 'text-orange-300', module: 'inventory', group: 'Stock and delivery' },
      { label: 'Stock Adjustment', icon: SlidersHorizontal, page: 'inventory/stock-adjustment', iconClass: 'text-amber-300', module: 'stock-adjustment', group: 'Stock and delivery' },
      { label: 'Delivery Challan', icon: Package, page: 'operations/delivery', iconClass: 'text-sky-300', module: 'menu-delivery', group: 'Stock and delivery' },
      { label: 'Quality', icon: ShieldCheck, page: 'quality/inspection-plans', iconClass: 'text-emerald-300', module: 'quality', group: 'Quality and machines' },
      { label: 'Maintenance', icon: Wrench, page: 'maintenance/machines', iconClass: 'text-orange-300', module: 'maintenance', group: 'Quality and machines' },
    ],
  },
  {
    label: 'Finance',
    icon: IndianRupee,
    items: [
      { label: 'Commercial Invoices', icon: Receipt, page: 'finance/invoices', iconClass: 'text-teal-400', module: 'menu-invoices', group: 'Daily entries' },
      { label: 'Bank Entry', icon: Landmark, page: 'finance/bank-entry', iconClass: 'text-lime-400', module: 'bank-entry', group: 'Daily entries' },
      { label: 'Petty Cash', icon: Wallet, page: 'finance/petty-cash', iconClass: 'text-amber-400', module: 'petty-cash', group: 'Daily entries' },
      { label: 'Money Flow', icon: Banknote, page: 'accounts/money-flow', iconClass: 'text-emerald-400', module: 'money-flow', group: 'Daily entries' },
      { label: 'Ledger Statement', icon: BookOpen, page: 'accounts/ledger', iconClass: 'text-amber-300', module: 'ledger', group: 'Accounts' },
      { label: 'Trial Balance', icon: Scale, page: 'accounts/trial-balance', iconClass: 'text-purple-300', module: 'trial-balance', group: 'Accounts' },
      { label: 'Profit & Loss', icon: BarChart3, page: 'accounts/profit-loss', iconClass: 'text-blue-400', module: 'profit-loss', group: 'Accounts' },
      { label: 'Balance Sheet', icon: Landmark, page: 'accounts/balance-sheet', iconClass: 'text-slate-300', module: 'balance-sheet', group: 'Accounts' },
      { label: 'Opening Balances', icon: Archive, page: 'accounts/opening-balances', iconClass: 'text-rose-300', module: 'opening-balances', group: 'Accounts' },
      { label: 'Product Costing', icon: Calculator, page: 'costing/job-costing', iconClass: 'text-fuchsia-400', module: 'project-costing', group: 'Costing' },
      { label: 'Material Cost', icon: Calculator, page: 'costing/material', iconClass: 'text-pink-300', module: 'product-costing', group: 'Costing' },
    ],
  },
  {
    label: 'HR',
    icon: Users,
    items: [
      { label: 'Employee and User Management', icon: Users, page: 'admin/user-admin', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN'], iconClass: 'text-sky-400', module: 'admin-user-admin', group: 'People' },
      // the same menu for someone who may see only the Users tab (it hides itself when the one above shows)
      { label: 'Employee and User Management', icon: Users, page: 'admin/users', roles: ['COMPANY_ADMIN'], iconClass: 'text-sky-400', module: 'admin-users', mergedInto: 'admin/user-admin', group: 'People' },
      { label: 'JD Build', icon: Briefcase, page: 'admin/jd-build', iconClass: 'text-purple-400', module: 'jd-build', group: 'People' },
      { label: 'AI Attendance', icon: Camera, page: 'attendance/dashboard', iconClass: 'text-orange-500', module: 'ai-attendance', group: 'Attendance and salary' },
    ],
  },
  {
    label: 'Legal',
    icon: Scale,
    items: [
      { label: 'Agreements and Contracts', icon: Handshake, page: 'legal/agreements', iconClass: 'text-amber-300', module: 'legal-agreements', group: 'Records' },
      { label: 'Documents and Licences', icon: FileBadge, page: 'legal/documents', iconClass: 'text-sky-300', module: 'legal-documents', group: 'Records' },
      { label: 'Terms Library', icon: ScrollText, page: 'quotation/terms-library', iconClass: 'text-lime-300', module: 'menu-quotations', group: 'Records' },
      { label: 'Due Dates', icon: CalendarClock, page: 'legal/due-dates', iconClass: 'text-rose-300', module: 'legal-due-dates', group: 'To follow' },
      { label: 'Cases and Notices', icon: Gavel, page: 'legal/cases', iconClass: 'text-violet-300', module: 'legal-cases', group: 'To follow' },
    ],
  },
  {
    label: 'Management',
    icon: LayoutDashboard,
    items: [
      { label: 'Report', icon: LayoutDashboard, page: 'dashboard', iconClass: 'text-sky-400', module: 'dashboard', group: 'Numbers' },
      { label: 'Reports', icon: BarChart3, page: 'reports/production', iconClass: 'text-red-400', module: 'reports', group: 'Numbers' },
      { label: 'Clarity', icon: Layers, page: 'clarity', iconClass: 'text-fuchsia-400', module: 'clarity', group: 'Planning' },
      { label: 'Mind Map', icon: Network, page: 'mind-map/workspace', iconClass: 'text-cyan-400', module: 'mind-map', group: 'Planning' },
      { label: 'Access Management', icon: Users, page: 'admin/access', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN'], iconClass: 'text-emerald-400', module: 'admin-access', group: 'Control' },
      { label: 'Audit Logs', icon: ShieldCheck, page: 'admin/audit-logs', iconClass: 'text-slate-300', module: 'audit-logs', group: 'Control' },
      { label: 'Settings', icon: Settings, page: 'admin/settings', iconClass: 'text-gray-400', module: 'settings', group: 'Control' },
      { label: 'Mail Integration', icon: Mail, page: 'admin/email-integration', iconClass: 'text-amber-400', module: 'email-integration', group: 'Control' },
      { label: 'Support Receiver', icon: Inbox, page: 'support/receive', iconClass: 'text-emerald-400', module: 'onsite-support', group: 'Control' },
    ],
  },
  {
    label: 'Chat & Support',
    icon: MessageSquare,
    common: true,
    items: [
      { label: 'BI Chat', icon: MessageSquare, page: 'bi-chat', iconClass: 'text-amber-400', module: 'bi-chat' },
      { label: 'Support Raiser', icon: Send, page: 'support/raise', iconClass: 'text-cyan-400', module: 'support' },
    ],
  },
];

export const pageTitles: Record<string, string> = {
  'customer-journey': 'Customer Roadmap',
  'product-roadmap': 'Product Roadmap',
  'product-blueprint': 'Product Routing',
  'dashboard': 'Report',
  'bi-chat': 'BI Chat',
  'sales/archived': 'Archived',
  'telecrm': 'Tele CRM',
  'whatsapp': 'WhatsApp',
  'crm': 'CRM',
  'mind-map': 'Project Mind Map',
  'library': 'Library',
  'mind-map/workspace': 'Mind Map',
  'mind-map/bi': 'BI Mind Map',
  'mind-map/create': 'Create Mind Map',
  'mind-map/editor': 'Mind Map Editor',
  'admin/jd-build': 'JD Build',
  'sales/pipeline': 'Dashboard',
  'sales/in-house': 'Dashboard',
  'sales/site-visits': 'Site Visit Sales',
  'sales/partner-orders': 'Partner & Online Sales',
  'sales/leads': 'All Company Library',
  'sales/customers': 'Companies',
  'sales/quotations': 'Quotations',
  'sales/orders': 'Sales Orders',
  'operations/delivery': 'Delivery Challan',
  'engineering/bom': 'Bill of Materials',
  'engineering/work-instructions': 'Work Instructions',
  'engineering/cnc-vault': 'Products and Drawings',
  'production/planning': 'Production Planning',
  'production/work-orders': 'Work Orders',
  'production/job-cards': 'Job Cards',
  'production/scheduling': 'Scheduling Logs',
  'production/cnc-operations': 'CNC Operations',
  'production/shop-floor': 'Shop Floor Live',
  'production/tracking': 'Production Tracking',
  'production/process-master': 'Process Master',
  'production/finished-goods': 'Finished Goods',
  'inventory/raw-materials': 'Raw Materials',
  'inventory/components': 'Components',
  'inventory/stock': 'Stock Overview',
  'inventory/stock-adjustment': 'Stock Adjustment',
  'inventory/digital-store': 'Digital Store',
  'inventory/retail-orders': 'Retail Orders',
  'inventory/movements': 'Stock Movements',
  'inventory/requests': 'Material Requests',
  'inventory/warehouse': 'Warehouse',
  'inventory/alerts': 'Low Stock Alerts',
  'purchasing/suppliers': 'Suppliers',
  'purchasing/requisitions': 'Purchase Requisitions',
  'purchasing/orders': 'Purchase Orders',
  'purchasing/goods-receipt': 'Goods Receipt',
  'purchasing/supplier-performance': 'Supplier Performance',
  'quality/inspection-plans': 'Inspection Plans',
  'quality/incoming': 'Incoming Inspection',
  'quality/in-process': 'In-Process Inspection',
  'quality/final': 'Final Inspection',
  'quality/ncr': 'Rejection / NCR',
  'quality/corrective-actions': 'Corrective Actions',
  'maintenance/machines': 'Machine Master',
  'maintenance/preventive': 'Preventive Maintenance',
  'maintenance/breakdown': 'Breakdown Maintenance',
  'maintenance/history': 'Maintenance History',
  'maintenance/downtime': 'Machine Downtime',
  'costing/material': 'Material Cost',
  'costing/machine': 'Machine Cost',
  'costing/labour': 'Labour Cost',
  'costing/tooling': 'Tooling Cost',
  'costing/overhead': 'Overhead Cost',
  'costing/job-costing': 'Product Costing',
  'costing/quote-costing': 'Quotation Costing',
  'legal/agreements': 'Agreements and Contracts',
  'legal/documents': 'Documents and Licences',
  'legal/due-dates': 'Due Dates',
  'legal/cases': 'Cases and Notices',
  'reports/production': 'Production Reports',
  'reports/order-tracking': 'Order Quantity Tracking',
  'reports/sales': 'Sales Reports',
  'reports/inventory': 'Inventory Reports',
  'reports/quality': 'Quality Reports',
  'reports/machine-utilization': 'Machine Utilization Reports',
  'reports/cost-analysis': 'Cost Analysis Reports',
  'quotation/metal-calculator': 'Metal Calculator',
  'quotation/create': 'Create Quotation',
  'quotation/client-library': 'Client Library',
  'quotation/product-library': 'Product Library',
  'quotation/terms-library': 'Terms Library',
  'quotation/library': 'Quotation Library',
  'quotation/company-profile': 'Company Profile',
  'accounts/ledger': 'Ledger Statement',
  'accounts/trial-balance': 'Trial Balance',
  'accounts/profit-loss': 'Profit & Loss',
  'accounts/money-flow': 'Money Flow',
  'accounts/balance-sheet': 'Balance Sheet',
  'finance/invoices': 'Commercial Invoices',
  'finance/bank-entries': 'Bank & Cash',
  'finance/bank-entry': 'Bank Entry',
  'finance/petty-cash': 'Petty Cash Entry',
  'finance/ledger-dashboard': 'Ledger Dashboard',
  'accounts/opening-balances': 'Opening Balances',
  'admin/user-admin': 'Employee and User Management',
  'admin/users': 'Employee and User Management',
  'admin/companies': 'Employee and User Management',
  'admin/roles': 'Roles',
  'admin/permissions': 'Permissions',
  'admin/settings': 'Company Settings',
  'updates': 'App Updates & Version History',
  'admin/audit-logs': 'Audit Logs',
  'admin/email-integration': 'Email & Mailbox Integration',
  'support/center': 'Support Raiser',
  'support/raise': 'Support Raiser',
  'support/receive': 'Support Receiver',
  'support/technical': 'Support Raiser',
  'support/onsite': 'Support Receiver',
  'store/home': 'Retail Store',
  'store/listing': 'Product Catalog',
  'store/cart': 'Shopping Cart',
  'store/orders': 'My Orders',
  'store/quotes': 'My Quotations',
  'store/invoices': 'Store Invoices',
  'admin/products': 'Stock Library',
  'admin/media': 'Product Media',
  'admin/categories': 'Store Categories',
  'admin/orders': 'Customer Orders',
  'admin/quotes': 'RFQ Inquiries',
  'admin/settings-retail': 'Store Settings',
  'super/catalog': 'Master Catalog',
  'super/companies': 'Retail Company Hub',
  'super/access': 'Menu Access Control',
  'attendance/dashboard': 'AI Attendance Dashboard',
  'attendance/enroll': 'Face Biometric Enrollment',
  'attendance/reports': 'Attendance & Payroll Reports',
  'attendance/settings': 'Shift & Attendance Settings',
  'attendance/kiosk': 'Attendance Kiosk Terminal',
};

/** The segment a page belongs to: the page's own menu, else the menu with the same rights, else the nearest page beside it. */
export function segmentOfPage(page: string, sections: NavSection[] = navSections): NavSection | undefined {
  const find = (hit: (i: NavItem) => boolean) => sections.find((s) => s.items.some(hit));
  const mod = PAGE_MODULE[page];
  const folder = `${page.split('/')[0]}/`;
  return find((i) => i.page === page)
    ?? find((i) => page.startsWith(`${i.page}/`))
    ?? (mod ? find((i) => i.module === mod) : undefined)
    // the CRM and Retail Store pages share their first word with BI pages (admin/...), so they do not count here
    ?? find((i) => i.page.startsWith(folder) && !i.retailMenu && !i.page.startsWith('crm/'));
}

/** The menus of a segment under their small headings, in order. */
export function navGroups(items: NavItem[]): { group: string; items: NavItem[] }[] {
  const out: { group: string; items: NavItem[] }[] = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (last && last.group === (item.group ?? '')) last.items.push(item);
    else out.push({ group: item.group ?? '', items: [item] });
  }
  return out;
}

export function getBreadcrumbs(page: string): { label: string; page?: string }[] {
  const title = pageTitles[page] || page;
  if (page === 'dashboard') return [{ label: 'Dashboard' }];
  const moduleLabel = segmentOfPage(page)?.label ?? page.split('/')[0];
  return [
    { label: 'Dashboard', page: 'dashboard' },
    { label: moduleLabel },
    { label: title },
  ];
}
