// Invoice document types that are not sales: saved with the invoices, but never counted as
// sales, never posted to the ledger, and they never bill a delivery challan.
export const NON_SALES_DOC_TYPES = ['Proforma Invoice', 'Quotation'] as const;

/** True for a Proforma Invoice or a Quotation (a missing type is a Sales Invoice). */
export const isNonSalesDoc = (type: unknown): boolean =>
  (NON_SALES_DOC_TYPES as readonly string[]).includes(String(type ?? '').trim());

/** Sales documents: a Sales Invoice, and an "Estimated" invoice, which works exactly like one
 *  (counted as sales, posted to the ledger, bills the delivery challan, can get a credit note). */
export const SALES_DOC_TYPES = ['Sales Invoice', 'Estimated'] as const;
export const isSalesInvoiceType = (type: unknown): boolean =>
  (SALES_DOC_TYPES as readonly string[]).includes(String(type ?? 'Sales Invoice').trim() || 'Sales Invoice');

/** Heading printed on the PDF for each document type. */
export const invoiceDocTitle = (type: unknown): string => {
  const t = String(type ?? '').trim() || 'Sales Invoice';
  return t === 'Estimated' ? 'Estimated Invoice' : t;
};

/** PostgREST value for `.not('invoice_type', 'in', NON_SALES_IN)`. */
export const NON_SALES_IN = '("Proforma Invoice","Quotation")';
