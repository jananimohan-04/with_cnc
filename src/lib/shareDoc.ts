// What the "Send to WhatsApp" and "Send to Client" (e-mail) windows send: one document (a quotation, a delivery
// challan, an invoice), who it goes to, the ready-made texts and how its PDF is made. The two windows work from this
// alone, so a quotation, a DC and an invoice are sent the same way.

import { calcLine, calcTotals } from '@/lib/quotationCalc';
import { buildQuotePdf, getQuotePdfFilename, type PdfThemeId, type QuoteDoc } from '@/lib/quotationDocument';
import type { QuoteSeller } from '@/lib/companyProfile';
import { formatINR } from '@/lib/format';

export interface ShareRecipient { email: string; label: string; dept: string }

export interface ShareDoc {
  /** "Quotation", "Delivery Challan", "Invoice" ... used in titles and button texts. */
  kind: string;
  /** Document number ("" while a draft). */
  no: string;
  clientName: string;
  sellerName: string;
  phones: string[];
  emails: ShareRecipient[];
  /** The sender's own address, offered as CC. */
  ccEmail: string;
  waMessage: string;
  emailSubject: string;
  emailMessage: string;
  /** Offers "With / Without Workings" (quotations only). */
  workings?: boolean;
  /** The amount to pay. When set, the windows offer "With payment link" (the company's own Razorpay account). */
  payAmount?: number;
  getPdf: (withWorkings: boolean) => Promise<{ blob: Blob; filename: string }>;
}

const payLine = (link: string, amount: number) => `Pay ${formatINR(amount)} online here:\n${link}\n\n`;
/** The message with the payment link put just above the closing words (or at the end when they were removed). */
export function addPayLink(message: string, link: string, amount: number): string {
  const at = message.lastIndexOf('Best regards,');
  return at >= 0 ? message.slice(0, at) + payLine(link, amount) + message.slice(at) : `${message.trimEnd()}\n\n${payLine(link, amount).trimEnd()}`;
}
/** Takes the payment link out again; everything else the person typed stays. */
export function removePayLink(message: string, link: string): string {
  const esc = link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const line = `(?:Pay [^\\n]* online here:\\n)?${esc}`;
  return message.replace(new RegExp(`\\n*${line}\\s*$`), '').replace(new RegExp(`${line}(?:\\n\\n)?`, 'g'), '');
}

const dmy = (iso: string) => (iso ? iso.split('-').reverse().join('-') : new Date().toLocaleDateString('en-IN'));

/** A PDF as a data: URL (what the e-mail endpoint takes). */
export const blobToDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error ?? new Error('The PDF could not be read.'));
  r.readAsDataURL(blob);
});

/** Splits "a@x.com, b@y.com" / "98..., 97..." into clean parts. */
const parts = (raw: unknown, sep: RegExp) => String(raw ?? '').split(sep).map(s => s.trim()).filter(Boolean);

// ------------------------------------------------------------------------------------------------ quotation

function quoteWaMessage(doc: QuoteDoc, seller?: QuoteSeller): string {
  const activeLines = doc.lines.filter(l => calcLine(l).active);
  const totals = calcTotals(doc.lines, doc.tax);
  const orgDisplayName = seller?.name?.trim() || doc.sellerName?.trim() || 'Argus Technologies';
  const orgPhone = (seller?.phones || []).map(p => p.trim()).find(Boolean) || '';
  const primaryClient = doc.clients[0]?.name?.trim() || 'Valued Client';
  let itemsSummaryText = '';
  if (activeLines.length > 0) {
    activeLines.slice(0, 5).forEach((l, idx) => {
      const name = l.description.trim() || `Product ${idx + 1}`;
      const qty = l.qty.trim() || '1';
      itemsSummaryText += `${idx + 1}. *${name}* (Qty: ${qty}${l.unit ? ` ${l.unit}` : ''})\n`;
    });
    if (activeLines.length > 5) {
      const extra = activeLines.length - 5;
      itemsSummaryText += `... and ${extra} more item${extra > 1 ? 's' : ''}\n`;
    }
  } else {
    itemsSummaryText = 'Quotation for metal fabrication and processing requirements.\n';
  }
  const grandTotalFormatted = formatINR(totals.total, { decimals: 'always' }).replace(/^₹\s*/, '');
  return [
    `*QUOTATION: #${doc.quoteNo || 'DRAFT'}*`,
    `From: *${orgDisplayName}*`,
    `To: *${primaryClient}*`,
    `Date: *${dmy(doc.date)}*`,
    '',
    '*Items Summary:*',
    itemsSummaryText.trimEnd(),
    '',
    `*Total Amount (After Tax): ₹ ${grandTotalFormatted}*`,
    '',
    'Please find our official quotation attached. Kindly review and let us know if you require any adjustments or further clarification.',
    '',
    'Best regards,',
    `*${orgDisplayName}*${orgPhone ? `\nContact: ${orgPhone}` : ''}`,
  ].join('\n');
}

function quoteEmailMessage(doc: QuoteDoc, seller?: QuoteSeller): string {
  const activeLines = doc.lines.filter(l => calcLine(l).active);
  const totals = calcTotals(doc.lines, doc.tax);
  const orgDisplayName = seller?.name?.trim() || doc.sellerName?.trim() || 'Argus Technologies';
  const orgPhone = (seller?.phones || []).map(p => p.trim()).find(Boolean) || '';
  const orgEmail = (seller?.emails || []).map(p => p.trim()).find(Boolean) || '';
  const primaryClient = doc.clients[0]?.name?.trim() || 'Valued Client';
  let itemsSummary = '';
  if (activeLines.length > 0) {
    activeLines.slice(0, 6).forEach((l, idx) => {
      const name = l.description.trim() || `Product ${idx + 1}`;
      const qty = l.qty.trim() || '1';
      itemsSummary += `  • ${name} (Qty: ${qty}${l.unit ? ` ${l.unit}` : ''})\n`;
    });
    if (activeLines.length > 6) itemsSummary += `  • ... and ${activeLines.length - 6} more item(s)\n`;
  } else {
    itemsSummary = '  • Metal fabrication and machining components.\n';
  }
  const grandTotalFormatted = formatINR(totals.total, { decimals: 'always' });
  return [
    `Dear ${primaryClient},`,
    '',
    `Please find attached our official quotation #${doc.quoteNo || 'DRAFT'} dated ${dmy(doc.date)} for your kind review.`,
    '',
    'Items Summary:',
    itemsSummary.trimEnd(),
    '',
    `Total Amount (including applicable taxes): ${grandTotalFormatted}`,
    doc.terms ? `Payment & Delivery Terms: ${doc.terms}` : '',
    '',
    'Kindly review the attached PDF document for comprehensive itemized pricing and terms.',
    'Please feel free to reply directly to this email or reach us if you have any questions or require revisions.',
    '',
    'Best regards,',
    orgDisplayName,
    orgPhone ? `Contact: ${orgPhone}` : '',
    orgEmail ? `Email: ${orgEmail}` : '',
  ].join('\n');
}

/** A quotation as a ShareDoc: the same texts, recipients and PDF the quotation windows always used. */
export function quoteShareDoc(doc: QuoteDoc, seller: QuoteSeller | undefined, theme: PdfThemeId | string, templateId: string): ShareDoc {
  const sellerName = seller?.name?.trim() || doc.sellerName?.trim() || 'Argus Technologies';
  const phones: string[] = [];
  const emails: ShareRecipient[] = [];
  const seen = new Set<string>();
  const addMail = (raw: unknown, label: string, dept: string) => {
    for (const em of parts(raw, /[,;\s]+/)) {
      const k = em.toLowerCase();
      if (k.includes('@') && !seen.has(k)) { seen.add(k); emails.push({ email: em, label, dept }); }
    }
  };
  for (const cl of doc.clients || []) {
    const clientName = cl.name?.trim() || 'Client';
    for (const p of parts(cl.phone, /[,/;]+/)) if (!phones.includes(p)) phones.push(p);
    addMail(cl.email, clientName, 'Primary');
    // a client picked from the company library can carry its contact persons (not part of the QuoteClient type)
    const contacts = (cl as { contacts?: { person?: string; email?: string }[] }).contacts;
    for (const cnt of Array.isArray(contacts) ? contacts : []) addMail(cnt.email, cnt.person || clientName, 'Contact');
  }
  return {
    kind: 'Quotation',
    no: doc.quoteNo || '',
    clientName: doc.clients[0]?.name?.trim() || '',
    sellerName,
    phones,
    emails,
    ccEmail: (seller?.emails && seller.emails[0]) || '',
    waMessage: quoteWaMessage(doc, seller),
    emailSubject: `Quotation #${doc.quoteNo || 'DRAFT'} from ${sellerName}`,
    emailMessage: quoteEmailMessage(doc, seller),
    workings: true,
    payAmount: calcTotals(doc.lines, doc.tax).total,
    getPdf: async (withWorkings) => {
      const built = await buildQuotePdf(doc, withWorkings, (theme as PdfThemeId) || 'orange', seller, templateId || 'template-1');
      return { blob: built.output('blob'), filename: getQuotePdfFilename(doc, withWorkings) };
    },
  };
}

// ------------------------------------------------------------------------------------------------ DC / invoice

/** A delivery challan or invoice as a ShareDoc. The texts name the document, its date and the items sent. */
export function salesDocShareDoc(a: {
  kind: string; no: string; date: string; clientName: string; sellerName: string; sellerPhone?: string; sellerEmail?: string;
  phones: string[]; emails: (string | { email: string; person?: string })[]; items: { name: string; qty: string | number; unit?: string }[]; total?: number;
  /** The amount for "With payment link"; leave out for documents nobody pays on (a DC, a credit note). */
  payAmount?: number;
  getPdf: () => Promise<{ blob: Blob; filename: string }>;
}): ShareDoc {
  const kindLower = a.kind.toLowerCase();
  const client = a.clientName || 'Valued Client';
  const lines = a.items.filter(i => i.name);
  const more = lines.length > 5 ? `... and ${lines.length - 5} more item${lines.length - 5 > 1 ? 's' : ''}` : '';
  const total = a.total && a.total > 0 ? formatINR(a.total, { decimals: 'always' }) : '';
  const waMessage = [
    `*${a.kind.toUpperCase()}: #${a.no || '-'}*`,
    `From: *${a.sellerName}*`,
    `To: *${client}*`,
    `Date: *${dmy(a.date)}*`,
    ...(lines.length ? ['', '*Items:*', ...lines.slice(0, 5).map((i, n) => `${n + 1}. *${i.name}* (Qty: ${i.qty}${i.unit ? ` ${i.unit}` : ''})`), ...(more ? [more] : [])] : []),
    ...(total ? ['', `*Total Amount: ${total}*`] : []),
    '',
    `Please find the ${kindLower} attached.`,
    '',
    'Best regards,',
    `*${a.sellerName}*${a.sellerPhone ? `\nContact: ${a.sellerPhone}` : ''}`,
  ].join('\n');
  const emailMessage = [
    `Dear ${client},`,
    '',
    `Please find attached ${kindLower} #${a.no || '-'} dated ${dmy(a.date)}.`,
    ...(lines.length ? ['', 'Items:', ...lines.slice(0, 6).map(i => `  • ${i.name} (Qty: ${i.qty}${i.unit ? ` ${i.unit}` : ''})`), ...(lines.length > 6 ? [`  • ... and ${lines.length - 6} more item(s)`] : [])] : []),
    ...(total ? ['', `Total Amount: ${total}`] : []),
    '',
    'Please feel free to reply directly to this email if you have any questions.',
    '',
    'Best regards,',
    a.sellerName,
    a.sellerPhone ? `Contact: ${a.sellerPhone}` : '',
    a.sellerEmail ? `Email: ${a.sellerEmail}` : '',
  ].join('\n');
  const seen = new Set<string>();
  const emails: ShareRecipient[] = [];
  for (const e of a.emails) {
    const person = typeof e === 'string' ? '' : (e.person || '').trim();
    for (const em of parts(typeof e === 'string' ? e : e.email, /[,;\s]+/)) {
      const k = em.toLowerCase();
      if (k.includes('@') && !seen.has(k)) { seen.add(k); emails.push({ email: em, label: person || client, dept: emails.length ? 'Contact' : 'Primary' }); }
    }
  }
  const phones: string[] = [];
  for (const p of a.phones.flatMap(x => parts(x, /[,/;]+/))) if (p.replace(/\D/g, '').length >= 10 && !phones.includes(p)) phones.push(p);
  return {
    kind: a.kind, no: a.no, clientName: a.clientName, sellerName: a.sellerName, phones, emails, ccEmail: a.sellerEmail || '',
    waMessage, emailSubject: `${a.kind} #${a.no || '-'} from ${a.sellerName}`, emailMessage, payAmount: a.payAmount, getPdf: () => a.getPdf(),
  };
}
