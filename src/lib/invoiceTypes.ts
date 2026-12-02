// Invoice document types that are not sales: saved with the invoices, but never counted as
// sales, never posted to the ledger, and they never bill a delivery challan.
export const NON_SALES_DOC_TYPES = ['Proforma Invoice', 'Quotation'] as const;

/** True for a Proforma Invoice or a Quotation (a missing type is a Sales Invoice). */
export const isNonSalesDoc = (type: unknown): boolean =>
  (NON_SALES_DOC_TYPES as readonly string[]).includes(String(type ?? '').trim());

/** PostgREST value for `.not('invoice_type', 'in', NON_SALES_IN)`. */
export const NON_SALES_IN = '("Proforma Invoice","Quotation")';
