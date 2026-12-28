import {
  PenLine,
  FolderTree,
  Megaphone,
  SquarePen,
  Workflow,
  Target,
  Plug,
  ScrollText,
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
  Receipt,
  ShieldCheck,
  MapPin,
  Wrench,
  Briefcase,
  MessageSquare,
  Camera,
  Network,
  Images,
  Layers,
  PhoneCall,
  Handshake,
  FileBadge,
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
  /** Only shown to these roles (visibility only — the database enforces access). */
  roles?: ErpRole[];
  /** Permission module owning this entry (the menu hides it without view access). Required: every menu entry must have its row in Access Management. */
  module: string;
  /** Hidden when the entry for this page is shown too: two permission rows, one menu. */
  mergedInto?: string;
  /** Retail Store page: its id in src/retail/menuCatalog.js. Its rights come from the person's Retail Store role. */
  retailMenu?: string;
}

export type SegmentKey = 'marketing' | 'sales' | 'operations' | 'finance' | 'hr' | 'legal' | 'management' | 'chat';

export interface NavSection {
  label: string;
  /** The segment's colours: [data-segment="<key>"] in src/segments.css. */
  key: SegmentKey;
  items: NavItem[];
}

// The menu is 7 segments (and Chat & Support for everybody), each in its own colour. Every menu sits in one segment.
// Access Management uses the same segments (src/config/permissions.ts).
export const navSections: NavSection[] = [
  {
    label: 'Marketing',
    key: 'marketing',
    items: [
      { label: 'Library', icon: Images, page: 'library', module: 'library' },
      // these open in the CRM and Retail Store screens; they stay in those menus too
      { label: 'Content Writer', icon: PenLine, page: 'content', module: 'retail-store', retailMenu: 'content_writer' },
      { label: 'Product Media', icon: Camera, page: 'admin/media', module: 'retail-store', retailMenu: 'admin_media' },
      { label: 'Categories', icon: FolderTree, page: 'admin/categories', module: 'retail-store', retailMenu: 'admin_categories' },
      { label: 'Campaign Manager', icon: Megaphone, page: 'crm/campaigns', module: 'crm-campaigns' },
      { label: 'Create Post', icon: SquarePen, page: 'crm/posts', module: 'crm-posts' },
      { label: 'Web Forms', icon: FileText, page: 'crm/web-forms', module: 'crm-web-forms' },
      { label: 'Automations', icon: Workflow, page: 'crm/automations', module: 'crm-automations' },
      { label: 'Conversion Tracking', icon: Target, page: 'crm/conversions', module: 'crm-conversions' },
      { label: 'Integrations', icon: Plug, page: 'crm/integrations', module: 'crm-integrations' },
    ],
  },
  {
    label: 'Sales',
    key: 'sales',
    items: [
      { label: 'Dashboard', icon: TrendingUp, page: 'sales/in-house', module: 'sales-pipeline' },
      { label: 'Quotations', icon: FileText, page: 'sales/quotations', module: 'menu-quotations' },
      { label: 'Sales Orders', icon: ClipboardList, page: 'sales/orders', module: 'menu-sales-orders' },
      { label: 'All Company Library', icon: Building2, page: 'sales/leads', module: 'companies' },
      { label: 'Customer Roadmap', icon: Route, page: 'customer-journey', module: 'customer-journey' },
      { label: 'CRM', icon: Contact, page: 'crm', module: 'leads-crm' },
      { label: 'Tele CRM', icon: PhoneCall, page: 'telecrm', module: 'tele-crm' },
      { label: 'WhatsApp', icon: MessageCircle, page: 'whatsapp', module: 'whatsapp' },
      { label: 'Site Visit Sales', icon: MapPin, page: 'sales/site-visits', module: 'site-visit-sales' },
      { label: 'Partner & Online Sales', icon: ShoppingCart, page: 'sales/partner-orders', module: 'partner-online-sales' },
      { label: 'Retail Store', icon: Store, page: 'store/home', module: 'retail-store' },
      { label: 'Retail Orders', icon: ShoppingCart, page: 'inventory/retail-orders', module: 'retail-orders' },
      { label: 'Digital Store', icon: Boxes, page: 'inventory/digital-store', module: 'digital-store' },
    ],
  },
  {
    label: 'Operations',
    key: 'operations',
    items: [
      { label: 'Products and Drawings', icon: FileText, page: 'engineering/cnc-vault', module: 'engineering' },
      { label: 'Product Routing', icon: ClipboardList, page: 'product-blueprint', module: 'product-blueprint' },
      { label: 'Product Roadmap', icon: Milestone, page: 'product-roadmap', module: 'product-roadmap' },
      { label: 'Production', icon: Cog, page: 'production/planning', module: 'production' },
      { label: 'Scheduling Logs', icon: ClipboardList, page: 'production/scheduling', module: 'scheduling' },
      { label: 'Machine Log', icon: Cog, page: 'production/tracking', module: 'machine-log' },
      { label: 'Process Master', icon: Factory, page: 'production/process-master', module: 'process-master' },
      { label: 'Finished Goods', icon: Package, page: 'production/finished-goods', module: 'menu-finished-goods' },
      { label: 'Suppliers', icon: Users, page: 'purchasing/suppliers', module: 'suppliers' },
      { label: 'Purchase Requisitions', icon: ClipboardList, page: 'purchasing/requisitions', module: 'purchase-requisitions' },
      { label: 'Purchase Orders', icon: ShoppingCart, page: 'purchasing/orders', module: 'purchase-orders' },
      { label: 'Goods Receipt / GRN', icon: Archive, page: 'purchasing/goods-receipt', module: 'grn' },
      { label: 'Inventory', icon: Boxes, page: 'inventory/stock', module: 'inventory' },
      { label: 'Stock Adjustment', icon: SlidersHorizontal, page: 'inventory/stock-adjustment', module: 'stock-adjustment' },
      { label: 'Delivery Challan', icon: Package, page: 'operations/delivery', module: 'menu-delivery' },
      { label: 'Quality', icon: ShieldCheck, page: 'quality/inspection-plans', module: 'quality' },
      { label: 'Maintenance', icon: Wrench, page: 'maintenance/machines', module: 'maintenance' },
    ],
  },
  {
    label: 'Finance',
    key: 'finance',
    items: [
      { label: 'Commercial Invoices', icon: Receipt, page: 'finance/invoices', module: 'menu-invoices' },
      { label: 'Bank Entry', icon: Landmark, page: 'finance/bank-entry', module: 'bank-entry' },
      { label: 'Petty Cash', icon: Wallet, page: 'finance/petty-cash', module: 'petty-cash' },
      { label: 'Money Flow', icon: Banknote, page: 'accounts/money-flow', module: 'money-flow' },
      { label: 'Ledger Statement', icon: BookOpen, page: 'accounts/ledger', module: 'ledger' },
      { label: 'Trial Balance', icon: Scale, page: 'accounts/trial-balance', module: 'trial-balance' },
      { label: 'Profit & Loss', icon: BarChart3, page: 'accounts/profit-loss', module: 'profit-loss' },
      { label: 'Balance Sheet', icon: Landmark, page: 'accounts/balance-sheet', module: 'balance-sheet' },
      { label: 'Opening Balances', icon: Archive, page: 'accounts/opening-balances', module: 'opening-balances' },
      { label: 'Product Costing', icon: Calculator, page: 'costing/job-costing', module: 'project-costing' },
      { label: 'Material Cost', icon: Calculator, page: 'costing/material', module: 'product-costing' },
    ],
  },
  {
    label: 'HR',
    key: 'hr',
    items: [
      { label: 'Employee and User Management', icon: Users, page: 'admin/user-admin', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN'], module: 'admin-user-admin' },
      // the same menu for someone who may see only the Users tab (it hides itself when the one above shows)
      { label: 'Employee and User Management', icon: Users, page: 'admin/users', roles: ['COMPANY_ADMIN'], module: 'admin-users', mergedInto: 'admin/user-admin' },
      { label: 'JD Build', icon: Briefcase, page: 'admin/jd-build', module: 'jd-build' },
      { label: 'AI Attendance', icon: Camera, page: 'attendance/dashboard', module: 'ai-attendance' },
    ],
  },
  {
    label: 'Legal',
    key: 'legal',
    items: [
      { label: 'Agreements and Contracts', icon: Handshake, page: 'legal/agreements', module: 'legal-agreements' },
      { label: 'Documents and Licences', icon: FileBadge, page: 'legal/documents', module: 'legal-documents' },
      { label: 'Terms Library', icon: ScrollText, page: 'quotation/terms-library', module: 'menu-quotations' },
      { label: 'Due Dates', icon: CalendarClock, page: 'legal/due-dates', module: 'legal-due-dates' },
      { label: 'Cases and Notices', icon: Gavel, page: 'legal/cases', module: 'legal-cases' },
    ],
  },
  {
    label: 'Management',
    key: 'management',
    items: [
      { label: 'Report', icon: LayoutDashboard, page: 'dashboard', module: 'dashboard' },
      { label: 'Reports', icon: BarChart3, page: 'reports/production', module: 'reports' },
      { label: 'Clarity', icon: Layers, page: 'clarity', module: 'clarity' },
      { label: 'Mind Map', icon: Network, page: 'mind-map/workspace', module: 'mind-map' },
      { label: 'Access Management', icon: Users, page: 'admin/access', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN'], module: 'admin-access' },
      { label: 'Audit Logs', icon: ShieldCheck, page: 'admin/audit-logs', module: 'audit-logs' },
      { label: 'Settings', icon: Settings, page: 'admin/settings', module: 'settings' },
      { label: 'Mail Integration', icon: Mail, page: 'admin/email-integration', module: 'email-integration' },
      { label: 'Support Receiver', icon: Inbox, page: 'support/receive', module: 'onsite-support' },
    ],
  },
  {
    label: 'Chat & Support',
    key: 'chat',
    items: [
      { label: 'BI Chat', icon: MessageSquare, page: 'bi-chat', module: 'bi-chat' },
      { label: 'Support Raiser', icon: Send, page: 'support/raise', module: 'support' },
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

/** The segment a page belongs to: its own menu, else the menu with the same rights, else the nearest page beside it. */
export function segmentOfPage(page: string): NavSection | undefined {
  const clean = page.split('?')[0].replace(/^\/+|\/+$/g, '');
  const find = (hit: (i: NavItem) => boolean) => navSections.find((s) => s.items.some(hit));
  // the page itself, then the pages above it: sales/quotations/12 -> sales/quotations
  for (let p = clean; p; p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') {
    const mod = PAGE_MODULE[p];
    const s = find((i) => i.page === p) ?? (mod ? find((i) => i.module === mod) : undefined);
    if (s) return s;
  }
  const folder = `${clean.split('/')[0]}/`;
  // the CRM and Retail Store links share their first word with BI pages (admin/...), so they do not count here
  return find((i) => i.page.startsWith(folder) && !i.retailMenu && !i.page.startsWith('crm/'));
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
