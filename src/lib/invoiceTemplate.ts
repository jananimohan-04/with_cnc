// Which layout and colour the Sales Invoice / Delivery Challan PDF uses. 'classic' is the
// original full-detail document; 'template-1'…'template-10' are the same layouts the
// quotation offers (see PdfTemplateSelectorModal). Kept in this browser, like the
// quotation choice. Invoices and challans each keep their own choice.

export type PrintDocKind = 'invoice' | 'dc';

export const CLASSIC_INVOICE_TEMPLATE = 'classic';

const keys = (kind: PrintDocKind) => (kind === 'dc'
  ? { template: 'dc-pdf-template', color: 'dc-pdf-color' }
  : { template: 'invoice-pdf-template', color: 'invoice-pdf-color' });

export function getDocTemplate(kind: PrintDocKind): { templateId: string; colorId: string } {
  let templateId = CLASSIC_INVOICE_TEMPLATE;
  let colorId = 'orange';
  try {
    templateId = localStorage.getItem(keys(kind).template) || CLASSIC_INVOICE_TEMPLATE;
    colorId = localStorage.getItem(keys(kind).color) || 'orange';
  } catch { /* storage blocked: classic */ }
  return { templateId, colorId };
}

export function setDocTemplate(kind: PrintDocKind, templateId: string) {
  try { localStorage.setItem(keys(kind).template, templateId); } catch { /* not saved */ }
}

export function setDocColor(kind: PrintDocKind, colorId: string) {
  try { localStorage.setItem(keys(kind).color, colorId); } catch { /* not saved */ }
}

export const getInvoiceTemplate = () => getDocTemplate('invoice');
export const setInvoiceTemplate = (id: string) => setDocTemplate('invoice', id);
export const setInvoiceColor = (id: string) => setDocColor('invoice', id);
export const getDcTemplate = () => getDocTemplate('dc');
