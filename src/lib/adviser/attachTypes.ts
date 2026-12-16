// Invoices / quotations an Assistant e-mail carries as PDFs (the light part, shared by the chat parser and the card).

export type AttachKind = 'invoice' | 'quotation';
export interface MailAttach { kind: AttachKind; no: string }

/** The kinds a block may name ("Quotation", "quote", "proforma"…) brought to the two we can build. */
export function attachKindOf(v: unknown): AttachKind | null {
  const k = String(v ?? '').toLowerCase();
  if (/quot|estimate/.test(k)) return 'quotation';
  if (/inv|bill|proforma/.test(k)) return 'invoice';
  return null;
}

export const attachLabel = (a: MailAttach) => `${a.kind === 'invoice' ? 'Invoice' : 'Quotation'} ${a.no}.pdf`;
