import { formatDate } from '@/lib/format';
import { productOnly } from '@/lib/productLabel';
import type { QuoteSeller } from './companyProfile';

export interface BrandedDocumentInput {
  companyName: string;
  title: string;
  documentNo: string;
  date: string | null | undefined;
  details: [string, string | number | null | undefined][];
  columns: string[];
  rows: (string | number)[][];
  totals?: [string, string][];
  /** Right-hand info block rendered next to `details` (premium layout only). */
  details2?: [string, string | number | null | undefined][];
  /** Remarks / notes section (premium layout only). */
  remarks?: string | null | undefined;
  /** Signature labels rendered as a footer row (premium layout only). */
  signatures?: string[];
  /** Premium industrial styling (navy + orange, header/footer, signatures). Omit for the classic look. */
  premium?: boolean;
}

/** Logo on a curved (rounded-corner) white badge so it never looks pasted as a sharp rectangle. */
export async function addRoundedLogo(doc: any, x: number, y: number, w: number, h: number) {
  try {
    const response = await fetch('/arguscnc-logo.jpg');
    if (!response.ok) return;
    const blob = await response.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y, w, h, 3, 3, 'F');
    const pad = 1.2;
    doc.addImage(dataUrl, 'JPEG', x + pad, y + pad, w - pad * 2, h - pad * 2);
  } catch {
    // The document stays printable without the logo.
  }
}

async function buildBrandedDocument(input: BrandedDocumentInput) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  if (input.premium) {
    return buildPremiumDocument(doc, autoTable, input, pageWidth);
  }
  let y = 15;

  await addRoundedLogo(doc, 14, 12, 42, 18);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(input.companyName || 'ARGUS CNC', 62, 20);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(input.title, 62, 27);
  doc.text(`Document No: ${input.documentNo || '—'}`, 62, 33);
  doc.text(`Date: ${formatDate(input.date) || '—'}`, pageWidth - 14, 33, { align: 'right' });
  doc.setDrawColor(220, 226, 235);
  doc.line(14, 38, pageWidth - 14, 38);

  autoTable(doc, {
    startY: 43,
    body: input.details.map(([label, value]) => [label, String(value ?? '—')]),
    theme: 'plain',
    styles: { fontSize: 9, cellPadding: 2.2 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 42 } },
    margin: { left: 14, right: 14 },
  });
  const afterDetails = (doc as any).lastAutoTable?.finalY ?? 60;
  autoTable(doc, {
    startY: afterDetails + 5,
    head: [input.columns],
    body: input.rows,
    theme: 'grid',
    headStyles: { fillColor: [31, 52, 77], textColor: 255, fontSize: 9 },
    styles: { fontSize: 9, cellPadding: 2.5 },
    margin: { left: 14, right: 14 },
  });

  let bottom = (doc as any).lastAutoTable?.finalY ?? afterDetails + 10;
  for (const [label, value] of input.totals ?? []) {
    bottom += 7;
    doc.setFont('helvetica', label === 'Total' ? 'bold' : 'normal');
    doc.text(label, pageWidth - 68, bottom);
    doc.text(value, pageWidth - 14, bottom, { align: 'right' });
  }
  return doc;
}

async function buildPremiumDocument(
  doc: any,
  autoTable: any,
  input: BrandedDocumentInput,
  pageWidth: number,
) {
  const NAVY: [number, number, number] = [30, 58, 95];
  const ORANGE: [number, number, number] = [234, 88, 12];
  const GREY: [number, number, number] = [100, 116, 139];
  const LIGHT: [number, number, number] = [248, 250, 252];
  const ML = 14;
  const MR = 14;
  const contentW = pageWidth - ML - MR;
  const val = (v: string | number | null | undefined) => String(v ?? '').trim() || '—';

  // Header band
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, pageWidth, 36, 'F');
  await addRoundedLogo(doc, ML, 8, 40, 17);
  const tx = 60;
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(input.companyName || 'ARGUS CNC', tx, 15);
  doc.setTextColor(251, 146, 60);
  doc.setFontSize(12);
  doc.text(String(input.title || '').toUpperCase(), tx, 23);
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Document No: ${input.documentNo || '—'}`, tx, 29.5);
  doc.text(`Date: ${formatDate(input.date) || '—'}`, pageWidth - MR, 29.5, { align: 'right' });

  let y = 42;
  // Info blocks side by side
  const colW = (contentW - 6) / 2;
  const infoOpts = {
    theme: 'plain' as const,
    styles: { fontSize: 9, cellPadding: 2 },
    columnStyles: { 0: { fontStyle: 'bold' as const, textColor: GREY, cellWidth: 34 } },
  };
  autoTable(doc, {
    startY: y,
    body: input.details.map(([label, value]) => [label, val(value)]),
    tableWidth: colW,
    margin: { left: ML },
    ...infoOpts,
  });
  const leftEnd = (doc as any).lastAutoTable?.finalY ?? y;
  if (input.details2?.length) {
    autoTable(doc, {
      startY: y,
      body: input.details2.map(([label, value]) => [label, val(value)]),
      tableWidth: colW,
      margin: { left: ML + colW + 6 },
      ...infoOpts,
    });
  }
  const rightEnd = (doc as any).lastAutoTable?.finalY ?? y;
  y = Math.max(leftEnd, rightEnd) + 4;

  // Items table (autoTable paginates automatically)
  autoTable(doc, {
    startY: y,
    head: [input.columns],
    body: input.rows,
    theme: 'grid',
    headStyles: { fillColor: NAVY, textColor: 255, fontSize: 9, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: LIGHT },
    styles: { fontSize: 9, cellPadding: 2.5, textColor: [30, 41, 59] },
    columnStyles: {
      0: { cellWidth: 14, halign: 'center' },
      2: { cellWidth: 22, halign: 'right' },
      3: { cellWidth: 20, halign: 'center' },
    },
    margin: { left: ML, right: MR },
  });
  y = (doc as any).lastAutoTable?.finalY ?? y + 10;

  const ensureSpace = (needed: number) => {
    if (y + needed > 258) {
      doc.addPage();
      y = 20;
    }
  };

  // Delivery summary box
  if (input.totals?.length) {
    ensureSpace(30);
    const boxW = 82;
    autoTable(doc, {
      startY: y + 2,
      head: [['DELIVERY SUMMARY', '']],
      body: input.totals.map(([label, value]) => [label, value]),
      tableWidth: boxW,
      margin: { left: pageWidth - MR - boxW },
      theme: 'grid',
      headStyles: { fillColor: NAVY, textColor: 255, fontSize: 9, fontStyle: 'bold', halign: 'center' },
      styles: { fontSize: 9, cellPadding: 2.5 },
      columnStyles: {
        0: { textColor: GREY },
        1: { halign: 'right', fontStyle: 'bold', textColor: NAVY },
      },
    });
    y = (doc as any).lastAutoTable?.finalY ?? y + 20;
  }

  // Declaration
  ensureSpace(24);
  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...NAVY);
  doc.text('Declaration:', ML, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  const declLines: string[] = doc.splitTextToSize('Goods mentioned above have been delivered in good condition.', contentW);
  doc.text(declLines, ML, y);
  y += declLines.length * 5 + 6;

  // Signatures
  ensureSpace(56);
  const sigW = (contentW - 12) / 3;
  doc.setFontSize(9);
  (input.signatures?.length ? input.signatures : ['Prepared By', 'Checked By', 'Received By']).forEach((label, i) => {
    const x = ML + i * (sigW + 6);
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.4);
    doc.line(x, y + 12, x + sigW, y + 12);
    doc.setTextColor(...GREY);
    doc.setFont('helvetica', 'normal');
    doc.text(label, x, y + 18);
  });
  y += 30;
  const sigW2 = (contentW - 6) / 2;
  const sigRow2: Array<[string, number]> = [
    ['Customer Signature', ML],
    [`For ${input.companyName || 'the Company'} — Authorized Signatory`, ML + sigW2 + 6],
  ];
  sigRow2.forEach(([label, x]) => {
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.4);
    doc.line(x, y + 12, x + sigW2, y + 12);
    doc.setTextColor(...GREY);
    doc.setFont('helvetica', 'normal');
    doc.text(label, x, y + 18);
  });

  // Footer on every page
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...GREY);
    doc.text(`Generated by ${input.companyName || 'Argus BI'}`, ML, 288);
    doc.text(`Page ${i} of ${pages}`, pageWidth - MR, 288, { align: 'right' });
  }
  return doc;
}

export async function downloadBrandedDocument(input: BrandedDocumentInput) {
  const doc = await buildBrandedDocument(input);
  doc.save(`${input.documentNo || input.title.replace(/\s+/g, '_')}.pdf`);
}

export async function viewBrandedDocument(input: BrandedDocumentInput) {
  const tab = window.open('', '_blank');
  if (!tab) throw new Error('Allow pop-ups to preview the PDF.');
  try {
    const doc = await buildBrandedDocument(input);
    const url = URL.createObjectURL(doc.output('blob'));
    tab.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    tab.close();
    throw error;
  }
}

// -------------------------------------------------------------------------------------
// Product costing / final pricing document (multi-section premium A4).
// Same navy/orange theme and logo handling as the premium builder above.
// Amounts arrive pre-formatted as strings (core PDF fonts lack the ₹ glyph).
// -------------------------------------------------------------------------------------

export interface CostingDocumentInput {
  companyName: string;
  documentNo: string;
  date: string | null | undefined;
  infoLeft: [string, string][];
  infoRight: [string, string][];
  /** Single quotation detail row: [no, customer, product, qty, unit price, discount, tax, total]. */
  quotationRow: string[];
  materials: { code: string; name: string; qty: string; unit: string; rate: string; total: string }[];
  ops: { op: string; machine: string; mHours: string; mRate: string; mCost: string; operator: string; lHours: string; lRate: string; lCost: string }[];
  processes: { seq: string; process: string; machine: string; cycle: string; setup: string; rate: string; comp: string; cost: string }[];
  summary: [string, string][];
  approval: [string, string][];
  signatures?: string[];
}

async function loadLogo(doc: any, x: number, y: number, w: number, h: number) {
  await addRoundedLogo(doc, x, y, w, h);
}

async function buildCostingDocument(input: CostingDocumentInput) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const NAVY: [number, number, number] = [30, 58, 95];
  const GREY: [number, number, number] = [100, 116, 139];
  const LIGHT: [number, number, number] = [248, 250, 252];
  const INK: [number, number, number] = [30, 41, 59];
  const ML = 14;
  const MR = 14;
  const contentW = pageWidth - ML - MR;
  const val = (v: string | number | null | undefined) => String(v ?? '').trim() || '—';

  doc.setFillColor(...NAVY);
  doc.rect(0, 0, pageWidth, 36, 'F');
  await loadLogo(doc, ML, 8, 40, 17);
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(input.companyName || 'ARGUS CNC', 60, 15);
  doc.setTextColor(251, 146, 60);
  doc.setFontSize(12);
  doc.text('PRODUCT COSTING / FINAL PRICING', 60, 23);
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Document No: ${input.documentNo || '—'}`, 60, 29.5);
  doc.text(`Date: ${input.date ? formatDate(input.date) : '—'}`, pageWidth - MR, 29.5, { align: 'right' });

  let y = 42;
  const colW = (contentW - 6) / 2;
  const infoOpts = {
    theme: 'plain' as const,
    styles: { fontSize: 9, cellPadding: 2 },
    columnStyles: { 0: { fontStyle: 'bold' as const, textColor: GREY, cellWidth: 34 } },
  };
  autoTable(doc, {
    startY: y, body: input.infoLeft.map(([l, v]) => [l, val(v)]),
    tableWidth: colW, margin: { left: ML }, ...infoOpts,
  });
  const leftEnd = (doc as any).lastAutoTable?.finalY ?? y;
  autoTable(doc, {
    startY: y, body: input.infoRight.map(([l, v]) => [l, val(v)]),
    tableWidth: colW, margin: { left: ML + colW + 6 }, ...infoOpts,
  });
  y = Math.max(leftEnd, (doc as any).lastAutoTable?.finalY ?? y) + 4;

  const ensureSpace = (needed: number) => {
    if (y + needed > 258) {
      doc.addPage();
      y = 20;
    }
  };
  const section = (title: string, head: string[], body: string[][], columnStyles?: Record<number, any>) => {
    ensureSpace(30);
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...NAVY);
    doc.text(title, ML, y);
    y += 2;
    autoTable(doc, {
      startY: y, head: [head], body,
      theme: 'grid',
      headStyles: { fillColor: NAVY, textColor: 255, fontSize: 8, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: LIGHT },
      styles: { fontSize: 8, cellPadding: 2, textColor: INK },
      columnStyles,
      margin: { left: ML, right: MR },
    });
    y = (doc as any).lastAutoTable?.finalY ?? y + 10;
  };
  const R = { halign: 'right' as const };
  const C = { halign: 'center' as const };

  section('1. Quotation Details', ['Quotation No', 'Company', 'Product', 'Qty', 'Unit Price', 'Discount', 'Tax', 'Quoted Total'],
    [input.quotationRow.map(val)], { 0: C, 3: R, 4: R, 5: R, 6: R, 7: R });
  section('2. Material Cost',
    ['Code', 'Material', 'Req. Qty', 'Unit', 'Unit Cost', 'Total'],
    input.materials.map(m => [m.code, m.name, m.qty, m.unit, m.rate, m.total]),
    { 2: R, 4: R, 5: R });
  section('3. Machine & Labour Cost',
    ['Operation', 'Machine', 'Mc Hrs', 'Mc Rate', 'Mc Cost', 'Operator', 'Lab Hrs', 'Lab Rate', 'Lab Cost'],
    input.ops.map(o => [o.op, o.machine, o.mHours, o.mRate, o.mCost, o.operator, o.lHours, o.lRate, o.lCost]),
    { 2: R, 3: R, 4: R, 6: R, 7: R, 8: R });
  section('4. Process Costing',
    ['Seq', 'Process', 'Machine', 'Cycle', 'Setup', 'Cost/Hour', 'Comp. Cost', 'Process Cost'],
    input.processes.map(p => [p.seq, p.process, p.machine, p.cycle, p.setup, p.rate, p.comp, p.cost]),
    { 0: C, 3: R, 4: R, 5: R, 6: R, 7: R });
  section('5. Final Price Summary', ['Component', 'Amount'],
    input.summary.map(([l, v]) => [l, v]), { 1: R });

  if (input.approval.length) {
    section('6. Approval Details', ['Field', 'Value'],
      input.approval.map(([l, v]) => [l, val(v)]), {});
  }

  ensureSpace(56);
  const sigW = (contentW - 12) / 3;
  doc.setFontSize(9);
  (input.signatures?.length ? input.signatures : ['Prepared By', 'Checked By', 'Approved By']).forEach((label, i) => {
    const x = ML + i * (sigW + 6);
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.4);
    doc.line(x, y + 12, x + sigW, y + 12);
    doc.setTextColor(...GREY);
    doc.setFont('helvetica', 'normal');
    doc.text(`${label} / Date / Signature`, x, y + 18);
  });

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...GREY);
    doc.text(`Generated by ${input.companyName || 'Argus BI'}`, ML, 288);
    doc.text(`Page ${i} of ${pages}`, pageWidth - MR, 288, { align: 'right' });
  }
  return doc;
}

export async function downloadCostingDocument(input: CostingDocumentInput) {
  const doc = await buildCostingDocument(input);
  doc.save(`${input.documentNo || 'costing'}.pdf`);
}

export async function viewCostingDocument(input: CostingDocumentInput) {
  const tab = window.open('', '_blank');
  if (!tab) throw new Error('Allow pop-ups to preview the PDF.');
  try {
    const doc = await buildCostingDocument(input);
    const url = URL.createObjectURL(doc.output('blob'));
    tab.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    tab.close();
    throw error;
  }
}

// -------------------------------------------------------------------------------------
// Delivery Challan print (classic full-detail format): letterhead, customer/DC
// box, item table (S.No / Part Name / HSN / Qty / Unit / Price / Amount),
// category/process box, signature boxes with captured signatures, footer.
// Amounts arrive pre-formatted as strings (core PDF fonts lack the ₹ glyph).
// -------------------------------------------------------------------------------------

/** An image data URL as jsPDF wants it: its format, and its size scaled down to fit a box (aspect ratio kept). */
function fitImage(doc: any, dataUrl: string, maxW: number, maxH: number): { fmt: 'PNG' | 'JPEG'; w: number; h: number } | null {
  try {
    const props = doc.getImageProperties(dataUrl);
    const k = Math.min(maxW / props.width, maxH / props.height);
    if (!(k > 0) || !Number.isFinite(k)) return null;
    return { fmt: /^data:image\/png/i.test(dataUrl) ? 'PNG' : 'JPEG', w: props.width * k, h: props.height * k };
  } catch { return null; }
}

/** The issuing company for an invoice / challan: the one passed in, else the profile saved in Settings (null = plain letterhead). */
async function sellerFor(input: { seller?: QuoteSeller | null }, kind: 'invoice' | 'dc'): Promise<QuoteSeller | null> {
  if (input.seller !== undefined) return input.seller;
  try {
    const m = await import('@/lib/documentProfile');
    return await m.fetchDocumentSeller(kind);
  } catch { return null; }
}

/** The lines printed under the company name: address, GSTIN, phones, e-mails, website. */
function sellerLetterhead(seller: QuoteSeller | null, gstin: string): string[] {
  const out: string[] = [];
  const addr = String(seller?.address || '').replace(/\s*\n\s*/g, ', ').trim();
  if (addr) out.push(addr);
  const contact = [
    gstin && `GSTIN: ${gstin}`,
    seller?.phones?.length ? `Ph: ${seller.phones.join(', ')}` : '',
    seller?.emails?.length ? `Email: ${seller.emails.join(', ')}` : '',
    seller?.website ? `Web: ${seller.website.replace(/^https?:\/\//i, '')}` : '',
  ].filter(Boolean).join('  |  ');
  if (contact) out.push(contact);
  return out;
}

export interface DeliveryChallanItem {
  partName: string;
  hsn: string;
  qty: string;
  unit: string;
  price: string;
  amount: string;
}

export interface DeliveryChallanInput {
  companyName: string;
  letterheadLine1?: string;
  letterheadLine2?: string;
  letterheadContact?: string;
  dcNo: string;
  dcDate: string | null | undefined;
  ewayBill: string;
  poNumber: string;
  placeOfSupply: string;
  customerName: string;
  customerAddress: string;
  customerGstin: string;
  customerCode: string;
  category: string;
  packaging: string;
  enquiryNo: string;
  process: string;
  transportNo: string;
  phoneNo: string;
  receiverName: string;
  senderName?: string;
  items: DeliveryChallanItem[];
  customerSignature?: string | null;
  authorizedSignature?: string | null;
  /** The issuing company (logo, address, GSTIN, contacts, signature). Left out = the profile saved in Settings > Delivery Challan Profile. */
  seller?: QuoteSeller | null;
  /** Layout to print; left out = the choice saved in the DC template picker (classic by default). */
  template?: { templateId: string; colorId: string };
  /** Printed copies: the label in the top-right corner ("DUPLICATE FOR TRANSPORTER"…). */
  copyLabel?: string;
  /** Internal: rows the item table is padded to (set by buildDeliveryChallanDocument so the challan stays on one page). */
  minRows?: number;
}

function challanDate(iso: string | null | undefined): string {
  const s = String(iso || '').slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return s || '—';
}

/** The challan in one of the quotation layouts (Template 1-10) and colours. */
async function buildTemplatedDeliveryChallan(input: DeliveryChallanInput, templateId: string, colorId: string, docInstance?: any) {
  const { buildQuotePdf } = await import('./quotationDocument');
  const seller = await sellerFor(input, 'dc');
  const sellerOut: QuoteSeller = {
    name: seller?.name || input.companyName || '',
    gstin: seller?.gstin || '',
    address: seller?.address || [input.letterheadLine1, input.letterheadLine2].filter(Boolean).join(', '),
    website: seller?.website || '',
    phones: seller?.phones || [],
    emails: seller?.emails || [],
    bankLines: [],
    logo: seller?.logo || '',
    signature: input.authorizedSignature || seller?.signature || '',
    qrCode: undefined,
  };
  const num = (v: string | number | null | undefined) => Number(String(v ?? '').replace(/,/g, '')) || 0;
  const lines = (input.items || []).filter((it) => String(it.partName || '').trim() || num(it.qty)).map((it, i) => {
    const qty = num(it.qty);
    const amount = num(it.amount);
    const price = num(it.price) || (qty && amount ? amount / qty : 0);
    return {
      id: String(i + 1), hsn: it.hsn || '', description: productOnly(it.partName || '') || it.partName || '',
      qty: String(qty || it.qty || 1), unit: it.unit || 'Nos', unitPrice: String(price), discount: '',
      printAmount: amount || (price && qty ? Math.round(price * qty * 100) / 100 : 0),
    };
  });
  const value = Math.round(lines.reduce((a, l) => a + (l.printAmount || 0), 0) * 100) / 100;
  const code = input.customerCode && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(input.customerCode) ? `Customer Code: ${input.customerCode}` : '';
  return buildQuotePdf({
    kind: 'dc',
    docTitle: 'Delivery Challan',
    quoteNo: String(input.dcNo || ''),
    date: String(input.dcDate || '').slice(0, 10),
    sellerName: sellerOut.name,
    clients: [{ key: 'party', name: input.customerName || '', email: '', phone: input.phoneNo || '', address: input.customerAddress || '', gstin: input.customerGstin || '' }],
    lines,
    tax: { cgst: '0', sgst: '0', igst: '0' },
    terms: 'Received the above goods in good condition and in the quantities stated.',
    notes: '',
    extraInfo: code,
    refs: [
      { label: 'PO No', value: String(input.poNumber || '') },
      { label: 'E-Way Bill', value: String(input.ewayBill || '') },
      { label: 'Transport No', value: String(input.transportNo || '') },
      { label: 'Place of Supply', value: String(input.placeOfSupply || '') },
    ].filter((r) => r.value.trim() && r.value.trim() !== '—'),
    dispatchRows: [
      { label: 'Process', value: String(input.process || '') },
      { label: 'Category', value: String(input.category || '') },
      { label: 'Packaging', value: String(input.packaging || '') },
      { label: 'Enquiry No', value: String(input.enquiryNo || '') },
      { label: 'Sent by', value: String(input.senderName || '') },
    ],
    receiverName: String(input.receiverName || ''),
    appendTo: docInstance,
    copyLabel: input.copyLabel,
    minRows: input.minRows ?? 10,
    totalsOverride: { subtotal: value, cgst: 0, sgst: 0, igst: 0, taxTotal: 0, roundOff: 0, total: value },
  }, false, colorId, sellerOut, templateId);
}

const realDcItems = (items: DeliveryChallanItem[]) => (items || []).filter((it) => String(it.partName || '').trim() || String(it.qty || '').trim());

/**
 * The Delivery Challan PDF. The item table is padded to 10 numbered rows; when that would push the
 * challan onto a second page, blank rows are dropped one at a time until it fits on one page.
 */
export async function buildDeliveryChallanDocument(input: DeliveryChallanInput, docInstance?: any) {
  const pick = input.template || (await import('./invoiceTemplate')).getDcTemplate();
  const base: DeliveryChallanInput = { ...input, template: pick, seller: await sellerFor(input, 'dc') };
  const items = realDcItems(input.items).length;
  if (input.minRows != null || items >= 10) return buildDeliveryChallanOnce({ ...base, minRows: input.minRows ?? 0 }, docInstance);
  for (let rows = 10; ; rows--) {
    const trial = await buildDeliveryChallanOnce({ ...base, minRows: rows });
    if (trial.getNumberOfPages() <= 1 || rows <= items) {
      return docInstance ? buildDeliveryChallanOnce({ ...base, minRows: rows }, docInstance) : trial;
    }
  }
}

async function buildDeliveryChallanOnce(input: DeliveryChallanInput, docInstance?: any) {
  const pick = input.template || (await import('./invoiceTemplate')).getDcTemplate();
  if (pick.templateId && pick.templateId !== 'classic') return buildTemplatedDeliveryChallan(input, pick.templateId, pick.colorId, docInstance);
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = docInstance || new jsPDF({ unit: 'mm', format: 'a4' });
  const startPage = docInstance ? doc.getNumberOfPages() + 1 : 1;
  if (docInstance) {
    doc.addPage();
  }
  const pageWidth = doc.internal.pageSize.getWidth();
  const NAVY: [number, number, number] = [30, 58, 95];
  const ORANGE: [number, number, number] = [234, 88, 12];
  const GREY: [number, number, number] = [100, 116, 139];
  const INK: [number, number, number] = [30, 41, 59];
  const TINT: [number, number, number] = [248, 250, 252];
  const LINE: [number, number, number] = [226, 232, 240];
  const ML = 14;
  const MR = 14;
  const contentW = pageWidth - ML - MR;
  const cx = pageWidth / 2;
  const seller = await sellerFor(input, 'dc');
  const compName = String(seller?.name || input.companyName || 'ARGUS TECHNOLOGIES').toUpperCase();
  const val = (v: string | number | null | undefined) => String(v ?? '').trim() || '—';

  // ---- Premium header: logo left, company centre, document meta right ----
  let logoDrawn = false;
  if (seller?.logo) {
    const f = fitImage(doc, seller.logo, 34, 14);
    if (f) { try { doc.addImage(seller.logo, f.fmt, ML, 9 + (14 - f.h) / 2, f.w, f.h); logoDrawn = true; } catch { /* default logo below */ } }
  }
  if (!logoDrawn) {
    try {
      const response = await fetch('/arguscnc-logo.jpg');
      if (response.ok) {
        const blob = await response.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        doc.addImage(dataUrl, 'JPEG', ML, 9, 34, 14);
      }
    } catch { /* printable without the logo */ }
  }
  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(compName, cx, 16, { align: 'center' });
  // address / GSTIN / phones / e-mails of the company, between the logo and the document number
  const dcLetter = sellerLetterhead(seller, String(seller?.gstin || ''));
  if (dcLetter.length) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...GREY);
    const lines = (doc.splitTextToSize(dcLetter.join('  |  '), contentW - 34 - 46) as string[]).slice(0, 3);
    lines.forEach((l, i) => doc.text(l, cx - 6, 20.4 + i * 3.1, { align: 'center' }));
    doc.setTextColor(...NAVY);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...GREY);
  doc.text('DOCUMENT NO.', pageWidth - MR, 11, { align: 'right' });
  doc.setFontSize(10.5);
  doc.setTextColor(...NAVY);
  doc.text(val(input.dcNo), pageWidth - MR, 15.5, { align: 'right' });
  doc.setFontSize(8);
  doc.setTextColor(...GREY);
  doc.text('DATE', pageWidth - MR, 20, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...INK);
  doc.text(challanDate(input.dcDate), pageWidth - MR, 24.5, { align: 'right' });

  let y = 29;
  doc.setDrawColor(...ORANGE);
  doc.setLineWidth(0.8);
  doc.line(ML, y, pageWidth - MR, y);
  y += 6;

  // ---- Title band: subtle tint, orange accent bar, navy text ----
  doc.setFillColor(...TINT);
  doc.rect(ML, y, contentW, 10, 'F');
  doc.setFillColor(...ORANGE);
  doc.rect(ML, y, 1.6, 10, 'F');
  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('DELIVERY CHALLAN', ML + 5.5, y + 7);
  y += 13;

  const sectionTitle = (t: string) => {
    doc.setTextColor(...NAVY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(t, ML, y);
    y += 2;
    doc.setDrawColor(...ORANGE);
    doc.setLineWidth(0.7);
    doc.line(ML, y, ML + 14, y);
    y += 5;
  };

  // ---- Top row: customer card left, DC card right, items below ----
  const halfW = (contentW - 5) / 2;
  // A value that wraps onto a second line (a long address) gets a taller row, so it never runs into the next label.
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const custValues = [val(input.customerName), val(input.customerAddress), val(input.customerGstin), val(input.customerCode), val(input.phoneNo)];
  const custLines = custValues.map((v) => (doc.splitTextToSize(v || '—', halfW - 10) as string[]).slice(0, 2));
  const custRowH = custLines.map((l) => 10 + (l.length - 1) * 4.4);
  const custOff = custRowH.map((_, i) => custRowH.slice(0, i).reduce((a, b) => a + b, 0));
  const topCardH = Math.max(5 * 10, custRowH.reduce((a, b) => a + b, 0)) + 5;
  if (y + 12 + topCardH > 278) {
    doc.addPage();
    y = 15;
  }
  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('CUSTOMER & DELIVERY DETAILS', ML, y);
  doc.text('DC DETAILS', ML + halfW + 5, y);
  y += 2;
  doc.setDrawColor(...ORANGE);
  doc.setLineWidth(0.7);
  doc.line(ML, y, ML + 14, y);
  doc.line(ML + halfW + 5, y, ML + halfW + 19, y);
  y += 5;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.roundedRect(ML, y, halfW, topCardH, 1.5, 1.5, 'FD');
  doc.roundedRect(ML + halfW + 5, y, halfW, topCardH, 1.5, 1.5, 'FD');
  const custRows: [string, string][] = [
    ['Customer Name', val(input.customerName)],
    ['Customer Address', val(input.customerAddress)],
    ['Customer GSTIN', val(input.customerGstin)],
    ['Customer Code', val(input.customerCode)],
    ['Phone Number', val(input.phoneNo)],
  ];
  // Right card pairs a DC field with a DC-detail field per row so both
  // cards stay the same height and every required field is kept.
  const dcRows: [string, string, string, string][] = [
    ['DC Number', val(input.dcNo), 'Category', val(input.category)],
    ['E-Way Bill No', val(input.ewayBill), 'Process of DC', val(input.process)],
    ['PO Number', val(input.poNumber), 'Packaging Details', val(input.packaging)],
    ['Place of Supply', val(input.placeOfSupply), 'Transport Number', val(input.transportNo)],
    ['DC Date', challanDate(input.dcDate), 'Enquiry Number', val(input.enquiryNo)],
  ];
  custRows.forEach(([label], i) => {
    const ry = y + 4.5 + custOff[i];
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...GREY);
    doc.text(label.toUpperCase(), ML + 4.5, ry);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...INK);
    doc.text(custLines[i], ML + 4.5, ry + 4.4);
    if (i < custRows.length - 1) {
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.2);
      const sepY = y + custOff[i] + custRowH[i] + 2.5;
      doc.line(ML + 4.5, sepY, ML + halfW - 4.5, sepY);
    }
  });
  const miniW = (halfW - 9) / 2;
  dcRows.forEach(([ll, lv, rl, rv], i) => {
    const ry = y + 4.5 + i * 10;
    const mini = (x: number, label: string, value: string) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...GREY);
      doc.text(label.toUpperCase(), x, ry);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...INK);
      const wrapped: string[] = doc.splitTextToSize(value || '—', miniW - 1);
      doc.text(wrapped.slice(0, 2), x, ry + 4.2);
    };
    const rx = ML + halfW + 5;
    mini(rx + 4.5, ll, lv);
    mini(rx + 4.5 + miniW + 1, rl, rv);
    if (i < dcRows.length - 1) {
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.2);
      doc.line(rx + 4.5, y + (i + 1) * 10 + 2.5, rx + halfW - 4.5, y + (i + 1) * 10 + 2.5);
    }
  });
  y += topCardH + 4;

  const ensureSpace = (needed: number) => {
    if (y + needed > 278) {
      doc.addPage();
      y = 15;
    }
  };

  // ---- Item table: navy header, light separators, repeating head ----
  sectionTitle('ITEM DETAILS');
  autoTable(doc, {
    startY: y,
    head: [['S.No', 'Part Name / Description', 'HSN', 'Quantity', 'Unit', 'Price', 'Amount']],
    // At least 10 numbered rows (fewer only when 10 would not fit on one page)
    body: [
      ...realDcItems(input.items).map((it, i) => [String(i + 1).padStart(2, '0'), productOnly(it.partName || ''), it.hsn || '', it.qty || '', it.unit || '', it.price || '', it.amount || '']),
      ...Array.from({ length: Math.max(0, (input.minRows ?? 10) - realDcItems(input.items).length) }, (_, k) => [String(realDcItems(input.items).length + k + 1).padStart(2, '0'), '', '', '', '', '', '']),
    ],
    theme: 'grid',
    headStyles: { fillColor: NAVY, textColor: 255, fontSize: 9, fontStyle: 'bold', halign: 'center' },
    alternateRowStyles: { fillColor: TINT },
    styles: { fontSize: 9, cellPadding: 2.6, textColor: INK, lineColor: LINE, lineWidth: 0.25 },
    // the blank filler rows are a little shorter than item rows, so all 10 fit on the page
    didParseCell: (d: any) => {
      if (d.section === 'body' && d.row.index >= realDcItems(input.items).length) d.cell.styles.cellPadding = { top: 1.2, bottom: 1.2, left: 2.6, right: 2.6 };
    },
    columnStyles: {
      0: { cellWidth: 13, halign: 'center' },
      2: { cellWidth: 20, halign: 'center' },
      3: { cellWidth: 19, halign: 'right' },
      4: { cellWidth: 16, halign: 'center' },
      5: { cellWidth: 26, halign: 'right' },
      6: { cellWidth: 28, halign: 'right' },
    },
    margin: { left: ML, right: MR },
  });
  y = (doc as any).lastAutoTable?.finalY ?? y + 10;
  y += 4;

  // ---- Signature section (title + boxes stay together) ----
  const sigBoxW = (contentW - 5) / 2;
  const sigBoxH = 42;
  ensureSpace(7 + sigBoxH + 4);
  sectionTitle('SIGNATURES');
  const drawSigBox = (
    x: number, title: string, roleLabel: string, nameLabel: string, nameValue: string,
    sig: string | null | undefined,
    qr?: string | null,
  ) => {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, sigBoxW, sigBoxH, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...NAVY);
    doc.text(title, x + sigBoxW / 2, y + 6, { align: 'center' });

    if (qr) {
      try {
        const qrf = fitImage(doc, qr, 18, 18);
        if (qrf) {
          const qrX = x + 5;
          const qrY = y + 10;
          doc.addImage(qr, qrf.fmt, qrX, qrY, qrf.w, qrf.h);
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.5);
          doc.setTextColor(...GREY);
          doc.text('Official QR', qrX + qrf.w / 2, qrY + qrf.h + 2.8, { align: 'center' });
        }
      } catch { /* unreadable qr */ }
    }

    const sigAreaX = qr ? x + 26 : x;
    const sigAreaW = qr ? sigBoxW - 28 : sigBoxW;

    let drawn = false;
    if (sig) {
      try {
        const maxW = Math.min(sigAreaW - 12, 54);
        const f = fitImage(doc, sig, maxW, 14);
        const sigX = sigAreaX + (sigAreaW - (f ? f.w : maxW)) / 2;
        if (f) doc.addImage(sig, f.fmt, sigX, y + 9.5 + (14 - f.h) / 2, f.w, f.h);
        else doc.addImage(sig, 'PNG', sigX, y + 9.5, maxW, maxW / 4);
        drawn = true;
      } catch { /* blank area below */ }
    }
    if (!drawn) {
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.25);
      doc.line(sigAreaX + 10, y + 25, sigAreaX + sigAreaW - 10, y + 25);
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...GREY);
    doc.text(roleLabel, sigAreaX + sigAreaW / 2, y + 30, { align: 'center' });
    doc.setFontSize(9);
    doc.setTextColor(...INK);
    doc.text(`${nameLabel}: ${nameValue || '__________________'}`, sigAreaX + sigAreaW / 2, y + 36, { align: 'center' });
  };
  drawSigBox(ML, 'RECEIVED BY CUSTOMER', 'Customer Signature', 'Receiver Name', String(input.receiverName || ''), input.customerSignature);
  drawSigBox(ML + sigBoxW + 5, `FOR ${compName}`, 'Authorized Signatory', 'Authorized Name', String(input.senderName || ''), input.authorizedSignature || seller?.signature, seller?.qrCode);
  y += sigBoxH + 6;

  // ---- Subtle footer on every page ----
  const endPage = doc.getNumberOfPages();
  for (let i = startPage; i <= endPage; i++) {
    doc.setPage(i);
    if (input.copyLabel && i === startPage) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...GREY);
      doc.text(input.copyLabel, pageWidth - MR, 5.5, { align: 'right' });
    }
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.25);
    doc.line(ML, 284, pageWidth - MR, 284);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...GREY);
    doc.text(compName, ML, 289);
    doc.setFont('helvetica', 'normal');
    const totalDcPages = endPage - startPage + 1;
    const pageNum = i - startPage + 1;
    doc.text(`Page ${pageNum} of ${totalDcPages}`, pageWidth - MR, 289, { align: 'right' });
  }
  return doc;
}

export async function downloadDeliveryChallan(input: DeliveryChallanInput) {
  const doc = await buildDeliveryChallanDocument(input);
  doc.save(`${input.dcNo || 'Delivery_Challan'}.pdf`);
}

/** The challan as a PDF blob URL, for showing inside a popup. The caller revokes it. */
export async function deliveryChallanPreviewUrl(input: DeliveryChallanInput): Promise<string> {
  const doc = await buildDeliveryChallanDocument(input);
  return URL.createObjectURL(doc.output('blob'));
}

export async function viewDeliveryChallan(input: DeliveryChallanInput) {
  const tab = window.open('', '_blank');
  if (!tab) throw new Error('Allow pop-ups to preview the PDF.');
  try {
    const doc = await buildDeliveryChallanDocument(input);
    const url = URL.createObjectURL(doc.output('blob'));
    tab.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    tab.close();
    throw error;
  }
}

// -------------------------------------------------------------------------------------
// Sales Invoice print (classic full-detail format): title bar, letterhead,
// party/DC box, item table (SI No / HSN / Description / Qty / Unit / Price /
// Amount), totals with amount-in-words, declaration + bank boxes, signatures,
// computer-generated note, outer page border.
// Numbers arrive raw and are formatted here without a currency symbol (core
// PDF fonts lack the ₹ glyph, which is why the old PDF showed corrupted text).
// -------------------------------------------------------------------------------------

export interface SalesInvoiceItem {
  description: string;
  hsn: string;
  qty: number;
  unit: string;
  price: number;
  amount: number;
}

export interface SalesInvoiceInput {
  companyName: string;
  companyGstin?: string;
  title?: string;
  docType?: string;
  docNo: string;
  invDate: string | null | undefined;
  partyName: string;
  partyAddress?: string;
  partyCode?: string;
  partyGstin?: string;
  dcNo?: string;
  dcDate?: string | null | undefined;
  poNo?: string;
  /** Place of supply saved on the invoice, e.g. "Tamil Nadu (33)"; left out = read from the party's GSTIN. */
  placeOfSupply?: string;
  items: SalesInvoiceItem[];
  subtotal?: number;
  discountAmount?: number;
  basicValue: number;
  cgstRate?: number | null;
  cgstAmt: number;
  sgstRate?: number | null;
  sgstAmt: number;
  igstRate?: number | null;
  igstAmt: number;
  roundOff: number;
  grandTotal: number;
  bankLines?: string[];
  /** Terms printed on the invoice (the company's default terms from the Terms library). */
  terms?: string;
  /** @deprecated old name for the box text; `terms` wins. */
  declaration?: string;
  /** The issuing company (logo, address, GSTIN, contacts, bank, signature). Left out = the profile saved in Settings > Invoice Profile. */
  seller?: QuoteSeller | null;
  /** Layout to print; left out = the choice saved in the invoice template picker (classic by default). */
  template?: { templateId: string; colorId: string };
  /** Printed copies: the label in the top-right corner ("DUPLICATE FOR TRANSPORTER"…). */
  copyLabel?: string;
  /** Internal: rows the item table is padded to (set by buildSalesInvoiceDocument so the invoice stays on one page). */
  minRows?: number;
  /** The customer's own DC number(s). Left out = the numbers entered on the inwards, looked up once per print. */
  partyDcNos?: string;
  partyDcDate?: string | null;
  processCode?: string;
}

/** Company printables already stored on the companies row (read-only). */
export async function fetchCompanyPrintDetails(companyId: string | null | undefined): Promise<{ gstin: string; bankLines: string[] }> {
  if (!companyId) return { gstin: '', bankLines: [] };
  try {
    const { supabase } = await import('@/lib/supabase');
    const r = await supabase.from('companies').select('gstin,bank_details').eq('id', companyId).limit(1).maybeSingle();
    const row: any = !r.error ? r.data : null;
    return {
      gstin: String(row?.gstin || ''),
      bankLines: String(row?.bank_details || '').split('\n').map((s: string) => s.trim()).filter(Boolean),
    };
  } catch {
    return { gstin: '', bankLines: [] };
  }
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function wordsTwo(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
}

function wordsThree(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return (h ? ONES[h] + ' Hundred' + (r ? ' ' : '') : '') + (r ? wordsTwo(r) : '');
}

/** Indian-system number to words: 13865 → "Thirteen Thousand Eight Hundred Sixty Five". */
export function inWordsIndian(n: number): string {
  const v = Math.floor(Math.abs(n) || 0);
  if (!v) return 'Zero';
  const parts: string[] = [];
  let rest = v;
  const cr = Math.floor(rest / 1e7);
  rest %= 1e7;
  const lakh = Math.floor(rest / 1e5);
  rest %= 1e5;
  const th = Math.floor(rest / 1000);
  rest %= 1000;
  if (cr) parts.push(wordsThree(cr) + ' Crore');
  if (lakh) parts.push(wordsTwo(lakh) + ' Lakh');
  if (th) parts.push(wordsTwo(th) + ' Thousand');
  if (rest) parts.push(wordsThree(rest));
  return parts.join(' ');
}

/** "Thirteen Thousand Eight Hundred Sixty Five Rupees Only" (paise appended when present). */
export function amountInWords(total: number): string {
  const t = Number(total) || 0;
  const rupees = Math.floor(t + 1e-9);
  const paise = Math.round((t - rupees) * 100);
  return `${inWordsIndian(rupees)} Rupees${paise ? ' and ' + wordsTwo(paise) + ' Paise' : ''} Only`;
}

/**
 * Lines saved without an HSN / SAC code take the code recorded for the same product elsewhere, so a known HSN
 * always prints: first the delivery challan(s) of this invoice (same part), then the parts master (by part name or
 * part number). A code already on the line is never changed; a product with no code anywhere stays blank.
 */
export async function fillMissingHsn<T extends { description: string; hsn: string }>(items: T[], dcNos: string | undefined): Promise<T[]> {
  const key = (v: unknown) => String(v ?? '').replace(/\s*\(edited\)\s*$/i, '').trim().toLowerCase();
  const missing = items.filter((i) => !String(i.hsn ?? '').trim() && key(i.description));
  if (!missing.length) return items;
  const found = new Map<string, string>();
  try {
    const { supabase } = await import('@/lib/supabase');
    const list = String(dcNos ?? '').split(/[,;/]+/).map((x) => x.trim()).filter(Boolean);
    if (list.length) {
      const d = await supabase.from('cnc_deliveries').select('part_name,hsn').in('delivery_no', list);
      for (const r of (d.data ?? []) as { part_name: string | null; hsn: string | null }[]) {
        const h = String(r.hsn ?? '').trim();
        if (h && !found.has(key(r.part_name))) found.set(key(r.part_name), h);
      }
    }
    if (missing.some((i) => !found.has(key(i.description)))) {
      const p = await supabase.from('cnc_parts').select('part_name,part_no,hsn').not('hsn', 'is', null);
      for (const r of (p.data ?? []) as { part_name: string | null; part_no: string | null; hsn: string | null }[]) {
        const h = String(r.hsn ?? '').trim();
        if (!h) continue;
        for (const k of [key(r.part_name), key(r.part_no)]) if (k && !found.has(k)) found.set(k, h);
      }
    }
  } catch { /* print with what the lines have */ }
  if (!found.size) return items;
  return items.map((i) => (String(i.hsn ?? '').trim() ? i : { ...i, hsn: found.get(key(i.description)) || found.get(key(productOnly(i.description))) || i.hsn }));
}

/** The "Party DC No." entered on the inward(s) of the sales order(s) these delivery challans belong to. Empty when none was entered. */
async function fetchPartyDcNos(dcNos: string | undefined): Promise<string> {
  return (await fetchPartyDcInwards(dcNos)).value;
}

/** The same numbers with the inward rows they are saved on, for editing them. `mixed` = the inwards carry different numbers. */
export async function fetchPartyDcInwards(dcNos: string | undefined): Promise<{ value: string; ids: string[]; mixed: boolean }> {
  const none = { value: '', ids: [], mixed: false };
  try {
    const list = String(dcNos ?? '').split(/[,;/]+/).map((x) => x.trim()).filter(Boolean);
    if (!list.length) return none;
    const { supabase } = await import('@/lib/supabase');
    const d = await supabase.from('cnc_deliveries').select('sales_order_no').in('delivery_no', list);
    const orders = Array.from(new Set(((d.data ?? []) as { sales_order_no: string | null }[]).map((r) => r.sales_order_no).filter((x): x is string => !!x)));
    if (!orders.length) return none;
    const i = await supabase.from('cnc_inwards').select('id,party_dc_no').in('sales_order_ref', orders);
    if (i.error) return none;   // the party DC column is not in the database yet
    const rows = (i.data ?? []) as { id: string; party_dc_no: string | null }[];
    const numbers = Array.from(new Set(rows.map((r) => String(r.party_dc_no ?? '').trim()).filter(Boolean)));
    return { value: numbers.join(', '), ids: rows.map((r) => r.id), mixed: numbers.length > 1 };
  } catch { return none; }
}

/** The invoice in one of the quotation layouts (Template 1-10) and colours. */
async function buildTemplatedSalesInvoice(input: SalesInvoiceInput, templateId: string, colorId: string, docInstance?: any) {
  const { buildQuotePdf } = await import('./quotationDocument');
  const seller = await sellerFor(input, 'invoice');
  const sellerOut: QuoteSeller = {
    name: seller?.name || input.companyName || '',
    gstin: seller?.gstin || input.companyGstin || '',
    address: seller?.address || '',
    website: seller?.website || '',
    phones: seller?.phones || [],
    emails: seller?.emails || [],
    bankLines: seller?.bankLines?.length ? seller.bankLines : (input.bankLines || []),
    logo: seller?.logo || '',
    signature: seller?.signature || '',
    qrCode: seller?.qrCode,
  };
  const n2 = (v: number | null | undefined) => Math.round((Number(v) || 0) * 100) / 100;
  const lines = (input.items || []).map((it, i) => {
    const qty = Number(it.qty) || 0;
    const amount = Number(it.amount) || 0;
    const price = Number(it.price) || (qty ? amount / qty : 0);
    return {
      id: String(i + 1), hsn: it.hsn || '', description: productOnly(it.description) || it.description || '',
      qty: String(qty || 1), unit: it.unit || 'Nos', unitPrice: String(price), discount: '', printAmount: amount,
    };
  });
  const tax = Number(input.cgstAmt || 0) + Number(input.sgstAmt || 0) + Number(input.igstAmt || 0);
  const partyDcNos = input.partyDcNos ?? await fetchPartyDcNos(input.dcNo);
  // the internal record id is not a customer code
  const extra = input.partyCode && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(input.partyCode) ? `Customer Code: ${input.partyCode}` : '';
  const refs = [
    { label: 'PO No', value: String(input.poNo || '') },
    { label: 'DC No', value: String(input.dcNo || '') },
    { label: 'DC Date', value: input.dcDate ? challanDate(input.dcDate) : '' },
    { label: 'Party DC No', value: partyDcNos },
    { label: 'Party DC Date', value: input.partyDcDate ? challanDate(input.partyDcDate) : '' },
    { label: 'Process Code', value: String(input.processCode || '') },
    ...(input.placeOfSupply ? [{ label: 'Place of Supply', value: input.placeOfSupply }] : []),
  ];
  const title = String(input.docType || input.title || 'Tax Invoice').trim();
  return buildQuotePdf({
    kind: 'invoice',
    docTitle: title, // same heading as the classic invoice
    quoteNo: String(input.docNo || ''),
    date: String(input.invDate || '').slice(0, 10),
    sellerName: sellerOut.name,
    clients: [{ key: 'party', name: input.partyName || '', email: '', phone: '', address: input.partyAddress || '', gstin: input.partyGstin || '' }],
    lines,
    tax: {
      cgst: String(input.cgstRate ?? (input.cgstAmt ? 9 : 0)),
      sgst: String(input.sgstRate ?? (input.sgstAmt ? 9 : 0)),
      igst: String(input.igstRate ?? (input.igstAmt ? 18 : 0)),
    },
    terms: String(input.terms || input.declaration || ''),
    notes: '',
    extraInfo: extra,
    refs,
    appendTo: docInstance,
    copyLabel: input.copyLabel,
    minRows: input.minRows ?? 10,
    totalsOverride: {
      subtotal: n2(input.basicValue),
      cgst: n2(input.cgstAmt), sgst: n2(input.sgstAmt), igst: n2(input.igstAmt),
      taxTotal: n2(tax),
      roundOff: n2(input.roundOff),
      total: n2(input.grandTotal),
    },
  }, false, colorId, sellerOut, templateId);
}

/**
 * The Sales Invoice PDF. The item table is padded to 10 numbered rows; when that would push the
 * invoice onto a second page, blank rows are dropped one at a time until it fits on one page.
 */
export async function buildSalesInvoiceDocument(input: SalesInvoiceInput, docInstance?: any) {
  const pick = input.template || (await import('./invoiceTemplate')).getInvoiceTemplate();
  // look the company and party DC numbers up once, not on every try
  const base: SalesInvoiceInput = {
    ...input,
    template: pick,
    seller: await sellerFor(input, 'invoice'),
    partyDcNos: input.partyDcNos ?? await fetchPartyDcNos(input.dcNo),
    items: await fillMissingHsn(input.items || [], input.dcNo),
  };
  const items = (input.items || []).length;
  if (input.minRows != null || items >= 10) return buildSalesInvoiceOnce({ ...base, minRows: input.minRows ?? 0 }, docInstance);
  for (let rows = 10; ; rows--) {
    const trial = await buildSalesInvoiceOnce({ ...base, minRows: rows });
    if (trial.getNumberOfPages() <= 1 || rows <= items) {
      return docInstance ? buildSalesInvoiceOnce({ ...base, minRows: rows }, docInstance) : trial;
    }
  }
}

async function buildSalesInvoiceOnce(input: SalesInvoiceInput, docInstance?: any) {
  const pick = input.template || (await import('./invoiceTemplate')).getInvoiceTemplate();
  if (pick.templateId && pick.templateId !== 'classic') return buildTemplatedSalesInvoice(input, pick.templateId, pick.colorId, docInstance);
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = docInstance || new jsPDF({ unit: 'mm', format: 'a4' });
  const startPage = docInstance ? doc.getNumberOfPages() + 1 : 1;
  if (docInstance) doc.addPage();
  const seller = await sellerFor(input, 'invoice');
  const pageWidth = doc.internal.pageSize.getWidth();
  const INK: [number, number, number] = [0, 0, 0];
  const GREY: [number, number, number] = [110, 110, 110];
  const SHADING: [number, number, number] = [232, 232, 232];
  const GRID: [number, number, number] = [90, 90, 90];
  const OB = 8;
  const ML = 12;
  const MR = 12;
  const contentW = pageWidth - ML - MR;
  const cx = pageWidth / 2;
  const fmt = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const val = (v: string | number | null | undefined) => String(v ?? '').trim() || '—';
  const taxLabel = (name: string, rate: number | null | undefined) =>
    rate != null ? `${name} @ ${rate}%` : name;

  let y = 11;
  // Title bar
  doc.setFillColor(...SHADING);
  doc.rect(ML, y, contentW, 7.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...INK);
  doc.text(String(input.title || 'Sales Invoice'), cx, y + 5.2, { align: 'center' });
  y += 9.5;

  // Letterhead
  let logoDrawn = false;
  if (seller?.logo) {
    const f = fitImage(doc, seller.logo, 30, 13);
    if (f) { try { doc.addImage(seller.logo, f.fmt, ML + 2, y + (13 - f.h) / 2, f.w, f.h); logoDrawn = true; } catch { /* default logo below */ } }
  }
  if (!logoDrawn) {
    try {
      const response = await fetch('/arguscnc-logo.jpg');
      if (response.ok) {
        const blob = await response.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        doc.addImage(dataUrl, 'JPEG', ML + 2, y, 30, 13);
      }
    } catch { /* printable without the logo */ }
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(String(seller?.name || input.companyName || 'ARGUS TECHNOLOGIES').toUpperCase(), cx, y + 5.5, { align: 'center' });
  y += 9.5;
  // address, GSTIN, phones, e-mails, website
  const headGstin = String(seller?.gstin || input.companyGstin || '').trim();
  const headLines = sellerLetterhead(seller, headGstin);
  if (headLines.length) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...GREY);
    const wrapped = headLines.flatMap((l) => doc.splitTextToSize(l, contentW - 70) as string[]).slice(0, 3);
    for (const line of wrapped) { doc.text(line, cx, y, { align: 'center' }); y += 3.0; }
    doc.setTextColor(...INK);
    y += 1.5;
  } else {
    if (headGstin) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...GREY);
      doc.text(`GSTIN: ${headGstin}`, cx, y, { align: 'center' });
      doc.setTextColor(...INK);
      y += 3.5;
    }
    y += 4;
  }

  const gridOpts: any = {
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 1.8, textColor: INK, lineColor: GRID, lineWidth: 0.3 },
    margin: { left: ML, right: MR },
  };
  const labelCell = (w: number) => ({ fontStyle: 'bold' as const, cellWidth: w });

  // Party / document box
  const docTypeDisplay = String(input.docType || input.title || 'Sales Invoice').trim() || 'Sales Invoice';
  const invNoLabel = docTypeDisplay === 'Credit Note'
    ? 'Credit Note No.'
    : docTypeDisplay === 'Proforma Invoice'
    ? 'Proforma Inv No.'
    : docTypeDisplay === 'Quotation'
    ? 'Quotation No.'
    : 'Invoice No.';

  const partyDcNos = input.partyDcNos ?? await fetchPartyDcNos(input.dcNo);
  autoTable(doc, {
    startY: y,
    body: [
      ['Company Name', val(input.partyName), 'Document Type', val(docTypeDisplay)],
      ['Company Address', val(input.partyAddress), invNoLabel, val(input.docNo)],
      ['Company Code', val(input.partyCode), docTypeDisplay === 'Quotation' ? 'Quotation Date' : 'Invoice Date', challanDate(input.invDate)],
      ['Company GSTIN', val(input.partyGstin), 'DC Number', val(input.dcNo)],
      ['P.O. Number', val(input.poNo), 'DC Date', challanDate(input.dcDate)],
      ...(partyDcNos || input.partyDcDate ? [['Party DC No.', val(partyDcNos), 'Party DC Date', input.partyDcDate ? challanDate(input.partyDcDate) : '—']] : []),
      ...(input.processCode ? [['Process Code', input.processCode, '', '']] : []),
    ],
    columnStyles: { 0: labelCell(25), 1: {}, 2: labelCell(26), 3: {} },
    ...gridOpts,
  });
  y = (doc as any).lastAutoTable?.finalY ?? y + 10;
  y += 2.5;

  // Item table
  autoTable(doc, {
    startY: y,
    head: [['SI No', 'HSN CODE', 'DESCRIPTION', 'QTY', 'UNIT', 'PRICE', 'AMOUNT']],
    // At least 10 numbered rows, so a short invoice fills the table instead of leaving a gap below it.
    body: [
      ...input.items.map((it, i) => [String(i + 1), it.hsn || '', productOnly(it.description || ''), it.qty ? fmt(it.qty) : '', it.unit || '', it.price ? fmt(it.price) : '', it.amount ? fmt(it.amount) : '']),
      ...Array.from({ length: Math.max(0, (input.minRows ?? 10) - input.items.length) }, (_, k) => [String(input.items.length + k + 1), '', '', '', '', '', '']),
    ],
    theme: 'grid',
    headStyles: { fillColor: SHADING, textColor: 0, fontSize: 8.5, fontStyle: 'bold', halign: 'center', lineColor: GRID, lineWidth: 0.3 },
    styles: { fontSize: 8.5, cellPadding: 2.0, textColor: INK, lineColor: GRID, lineWidth: 0.3 },
    // the blank filler rows are a little shorter than item rows, so all 10 fit on the page
    didParseCell: (d: any) => {
      if (d.section === 'body' && d.row.index >= input.items.length) d.cell.styles.cellPadding = { top: 1.1, bottom: 1.1, left: 2, right: 2 };
    },
    columnStyles: {
      0: { cellWidth: 12, halign: 'center' },
      1: { cellWidth: 22, halign: 'center' },
      3: { cellWidth: 15, halign: 'center' },
      4: { cellWidth: 15, halign: 'center' },
      5: { cellWidth: 26, halign: 'right' },
      6: { cellWidth: 28, halign: 'right' },
    },
    margin: { left: ML, right: MR },
  });
  y = (doc as any).lastAutoTable?.finalY ?? y + 10;
  y += 2.5;

  const ensureSpace = (needed: number) => {
    if (y + needed > 278) {
      doc.addPage();
      y = 12;
    }
  };

  // Totals: amount-in-words left, tax stack right
  const rightW = 92;
  const leftW = contentW - rightW - 2;
  const discAmt = Number(input.discountAmount) || 0;
  const subtotalVal = input.subtotal != null && input.subtotal > 0 ? Number(input.subtotal) : (input.basicValue + discAmt);
  const computedGrandTotal = (input.grandTotal != null && Number(input.grandTotal) > 0)
    ? Number(input.grandTotal)
    : Math.round((Number(input.basicValue || 0) + Number(input.cgstAmt || 0) + Number(input.sgstAmt || 0) + Number(input.igstAmt || 0) + Number(input.roundOff || 0)) * 100) / 100;

  const totalRows: string[][] = [
    ['Subtotal', fmt(subtotalVal)],
    ['Less: Discount', fmt(discAmt)],
    ['Total Amount Before Tax', fmt(input.basicValue)],
    [`Add: ${taxLabel('CGST', input.cgstRate)}`, fmt(input.cgstAmt)],
    [`Add: ${taxLabel('SGST', input.sgstRate)}`, fmt(input.sgstAmt)],
    [`Add: ${taxLabel('IGST', input.igstRate)}`, fmt(input.igstAmt)],
    ['Round Off', fmt(input.roundOff)],
    ['Total', fmt(computedGrandTotal)],
  ];
  ensureSpace(45);
  autoTable(doc, {
    startY: y,
    body: [[`Rupees (in words):\n${amountInWords(computedGrandTotal)}`]],
    tableWidth: leftW,
    margin: { left: ML },
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2, textColor: INK, lineColor: GRID, lineWidth: 0.3, fontStyle: 'bold' },
  });
  const leftEnd = (doc as any).lastAutoTable?.finalY ?? y;
  autoTable(doc, {
    startY: y,
    body: totalRows,
    tableWidth: rightW,
    margin: { left: ML + leftW + 2 },
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 1.6, textColor: INK, lineColor: GRID, lineWidth: 0.3 },
    columnStyles: { 0: {}, 1: { cellWidth: 28, halign: 'right' } },
    didParseCell: (d: any) => {
      if (d.section === 'body' && d.row.index === totalRows.length - 1) d.cell.styles.fontStyle = 'bold';
    },
  });
  y = Math.max(leftEnd, (doc as any).lastAutoTable?.finalY ?? y) + 2.5;

  // Terms + Bank Details + Signatures block (Compact 2-column layout to fit on 1 page)
  const declTitle = 'Terms & Conditions';
  const declBody = String(input.terms || input.declaration ||
    '1. Prices are ex-works unless specifically agreed in writing.\n2. Delivery lead time will be confirmed upon receipt of formal purchase order.\n3. Taxes (GST) will be charged extra as applicable.\n4. Standard manufacturing defect warranty applies.');
  const bankSource = seller?.bankLines?.length ? seller.bankLines : input.bankLines;
  const bankBody = (bankSource && bankSource.length ? bankSource : ['—']).join('\n');
  const boxW = (contentW - 3) / 2;
  const declLines: string[] = doc.splitTextToSize(declBody, boxW - 8);
  const maxBankW = seller?.qrCode ? boxW - 24 : boxW - 8;
  const bankLines: string[] = doc.splitTextToSize(bankBody, maxBankW);

  const boxesH = Math.min(48, Math.max(38, Math.min(declLines.length * 3.2 + 9, 48)));
  ensureSpace(boxesH + 9);

  // Left Box (Terms & Conditions)
  doc.setDrawColor(...GRID);
  doc.setLineWidth(0.3);
  doc.rect(ML, y, boxW, boxesH);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...INK);
  doc.text(declTitle, ML + 3, y + 4.8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  const maxDeclLines = Math.floor((boxesH - 7) / 3.0);
  doc.text(declLines.slice(0, maxDeclLines), ML + 3, y + 8.5);

  // Right Box (Bank Details top, Authorised Signatory bottom)
  const rightX = ML + boxW + 3;
  doc.setDrawColor(...GRID);
  doc.setLineWidth(0.3);
  doc.rect(rightX, y, boxW, boxesH);

  // Bank Details (top portion)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...INK);
  doc.text('Bank Details', rightX + 3, y + 4.8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  const maxBankLines = Math.min(bankLines.length, 5);
  doc.text(bankLines.slice(0, maxBankLines), rightX + 3, y + 8.2);

  // Payment QR Code (top right of Bank Details box)
  if (seller?.qrCode) {
    const qrf = fitImage(doc, seller.qrCode, 16, 16);
    if (qrf) {
      try {
        const qrX = rightX + boxW - qrf.w - 3.5;
        const qrY = y + 2.2;
        doc.addImage(seller.qrCode, qrf.fmt, qrX, qrY, qrf.w, qrf.h);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.2);
        doc.setTextColor(...GREY);
        doc.text('Scan to Pay', qrX + qrf.w / 2, qrY + qrf.h + 2.5, { align: 'center' });
      } catch { /* unreadable qr */ }
    }
  }

  // Divider line
  const dividerY = y + 23;
  doc.setDrawColor(...GRID);
  doc.setLineWidth(0.2);
  doc.line(rightX, dividerY, rightX + boxW, dividerY);

  // Company Signature (bottom portion)
  const compHeader = `For ${String(seller?.name || input.companyName || 'ARGUS TECHNOLOGIES').toUpperCase()}`;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...INK);
  doc.text(compHeader, rightX + boxW - 3, dividerY + 4, { align: 'right' });

  if (seller?.signature) {
    const sigMaxW = Math.min(boxW - 10, 36);
    const sigMaxH = Math.min(boxesH - (dividerY - y) - 8, 10);
    const f = fitImage(doc, seller.signature, sigMaxW, sigMaxH);
    if (f) {
      try {
        doc.addImage(seller.signature, f.fmt, rightX + boxW - 3 - f.w, dividerY + 4.5, f.w, f.h);
      } catch { /* unsigned */ }
    }
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...INK);
  doc.text('Authorised Signatory', rightX + boxW - 3, y + boxesH - 2.5, { align: 'right' });

  y += boxesH + 3;

  // Computer-generated note
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...GREY);
  const note = '*** This invoice is digitally created and signed. If it carries a handwritten signature, it is not valid. ***';
  const noteW = Math.min(contentW, doc.getTextWidth(note) + 8);
  doc.setDrawColor(...GRID);
  doc.setLineWidth(0.25);
  doc.roundedRect(cx - noteW / 2, y, noteW, 6, 1, 1, 'D');
  doc.text(note, cx, y + 4.2, { align: 'center' });
  y += 8;

  // Outer border + page numbers (only numbered past one page)
  const lastPage = doc.getNumberOfPages();
  const pages = lastPage - startPage + 1;
  for (let pg = startPage; pg <= lastPage; pg++) {
    const i = pg - startPage + 1;
    doc.setPage(pg);
    doc.setDrawColor(...INK);
    doc.setLineWidth(0.5);
    doc.rect(OB, OB, pageWidth - OB * 2, 281);
    if (input.copyLabel && i === 1) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...GREY);
      doc.text(input.copyLabel, pageWidth - OB, 6, { align: 'right' });
    }
    if (pages > 1) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...GREY);
      doc.text(`Page ${i} of ${pages}`, pageWidth - MR, 286, { align: 'right' });
    }
  }
  return doc;
}

export async function downloadSalesInvoice(input: SalesInvoiceInput) {
  const doc = await buildSalesInvoiceDocument(input);
  doc.save(`${input.docNo || 'Sales_Invoice'}.pdf`);
}

/** The invoice as a PDF blob URL, for showing inside a popup. The caller revokes it. */
export async function salesInvoicePreviewUrl(input: SalesInvoiceInput): Promise<string> {
  const doc = await buildSalesInvoiceDocument(input);
  return URL.createObjectURL(doc.output('blob'));
}

export async function viewSalesInvoice(input: SalesInvoiceInput) {
  const tab = window.open('', '_blank');
  if (!tab) throw new Error('Allow pop-ups to preview the PDF.');
  try {
    const doc = await buildSalesInvoiceDocument(input);
    const url = URL.createObjectURL(doc.output('blob'));
    tab.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    tab.close();
    throw error;
  }
}

/** Combines Sales Invoice and Delivery Challan into a single multi-page PDF */
export async function buildCombinedInvoiceAndDcDocument(invoiceInput: SalesInvoiceInput, dcInput: DeliveryChallanInput) {
  const doc = await buildSalesInvoiceDocument(invoiceInput);
  await buildDeliveryChallanDocument(dcInput, doc);
  return doc;
}

/** The combined invoice and DC as a PDF blob URL, for showing inside a popup. The caller revokes it. */
export async function combinedInvoiceAndDcPreviewUrl(invoiceInput: SalesInvoiceInput, dcInput: DeliveryChallanInput): Promise<string> {
  const doc = await buildCombinedInvoiceAndDcDocument(invoiceInput, dcInput);
  return URL.createObjectURL(doc.output('blob'));
}

export async function downloadCombinedInvoiceAndDc(invoiceInput: SalesInvoiceInput, dcInput: DeliveryChallanInput) {
  const doc = await buildCombinedInvoiceAndDcDocument(invoiceInput, dcInput);
  const safeInv = (invoiceInput.docNo || 'Invoice').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeDc = (dcInput.dcNo || 'DC').replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`${safeInv}_with_DC_${safeDc}.pdf`);
}

export async function viewCombinedInvoiceAndDc(invoiceInput: SalesInvoiceInput, dcInput: DeliveryChallanInput) {
  const tab = window.open('', '_blank');
  if (!tab) throw new Error('Allow pop-ups to preview the PDF.');
  try {
    const doc = await buildCombinedInvoiceAndDcDocument(invoiceInput, dcInput);
    const url = URL.createObjectURL(doc.output('blob'));
    tab.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    tab.close();
    throw error;
  }
}
