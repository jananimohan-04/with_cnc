// BI finance pages that share the /finance prefix with the Retail Store's Finance Review (/finance, /finance/<product id>).
// A new BI page under /finance must be added here, or the Retail Store opens instead (tests/crm/menuAndLegal.test.mjs checks it).
const ERP_FINANCE_PAGES = ['/finance/invoices', '/finance/bank-entries', '/finance/bank-entry', '/finance/petty-cash', '/finance/ledger-dashboard',
  '/finance/budget', '/finance/budget-compare'];

/** Whether a web address opens the Retail Store instead of BI. */
export const isRetailRoute = (path: string) =>
  path === '/finance' ||
  (path.startsWith('/finance/') && !ERP_FINANCE_PAGES.some((p) => path === p || path.startsWith(p + '/'))) ||
  path.startsWith('/admin/dashboard') ||
  path.startsWith('/admin/invoices') ||
  path.startsWith('/store') ||
  path.startsWith('/retail') ||
  path.startsWith('/super') ||
  path.startsWith('/content') ||
  path.startsWith('/admin/products') ||
  path.startsWith('/admin/media') ||
  path.startsWith('/admin/categories') ||
  path.startsWith('/admin/orders') ||
  path.startsWith('/admin/quotes') ||
  path.startsWith('/admin/invoice-profile') ||
  path.startsWith('/admin/settings-retail');
