// Which layout and colour the Sales Invoice PDF uses. 'classic' is the original
// full-detail invoice; 'template-1'…'template-10' are the same layouts the
// quotation offers (see PdfTemplateSelectorModal). Kept in this browser, like
// the quotation choice.

const TEMPLATE_KEY = 'invoice-pdf-template';
const COLOR_KEY = 'invoice-pdf-color';

export const CLASSIC_INVOICE_TEMPLATE = 'classic';

export function getInvoiceTemplate(): { templateId: string; colorId: string } {
  let templateId = CLASSIC_INVOICE_TEMPLATE;
  let colorId = 'orange';
  try {
    templateId = localStorage.getItem(TEMPLATE_KEY) || CLASSIC_INVOICE_TEMPLATE;
    colorId = localStorage.getItem(COLOR_KEY) || 'orange';
  } catch { /* storage blocked: classic */ }
  return { templateId, colorId };
}

export function setInvoiceTemplate(templateId: string) {
  try { localStorage.setItem(TEMPLATE_KEY, templateId); } catch { /* not saved */ }
}

export function setInvoiceColor(colorId: string) {
  try { localStorage.setItem(COLOR_KEY, colorId); } catch { /* not saved */ }
}
