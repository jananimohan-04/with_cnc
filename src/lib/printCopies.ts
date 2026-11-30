// Printing with copies, used by every Print button in the app.
//
// The person picks how many copies (1, 2, 3 or any number up to 10) in a small dialog
// (PrintCopiesHost). With more than one copy every copy is labelled in its top-right
// corner: ORIGINAL / DUPLICATE / TRIPLICATE (for invoices and challans with whom each
// copy is for), and all copies go to the printer in one job.
//
//   printBuilt(kind, build)   documents we build as PDF (invoice, DC, quotation): each copy is
//                             rebuilt with its label, so the text stays sharp
//   printPdfSource(src, kind) any other PDF (blob / URL): copies are made from page images
//   printHtmlCopies(html)     HTML print pages (reports, work orders, job descriptions)
//   printPageCopies()         the page on screen (pages that used window.print())

export type CopyKind = 'invoice' | 'dc' | 'document';

const LABELS: Record<CopyKind, string[]> = {
  invoice: ['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR TRANSPORTER', 'TRIPLICATE FOR SUPPLIER'],
  dc: ['ORIGINAL FOR CONSIGNEE', 'DUPLICATE FOR TRANSPORTER', 'TRIPLICATE FOR CONSIGNOR'],
  document: ['ORIGINAL', 'DUPLICATE', 'TRIPLICATE'],
};

export const MAX_COPIES = 10;

/** The label printed on each copy, in order. */
export function copyLabels(kind: CopyKind, n: number): string[] {
  return Array.from({ length: n }, (_, i) => LABELS[kind][i] || `EXTRA COPY ${i + 1}`);
}

// ---------------------------------------------------------------- the copies dialog
type Ask = { kind: CopyKind; title?: string; resolve: (n: number | null) => void };
let listener: ((a: Ask) => void) | null = null;

/** PrintCopiesHost registers itself here. */
export function registerCopiesDialog(fn: ((a: Ask) => void) | null) { listener = fn; }

const lastKey = (kind: CopyKind) => `print-copies-${kind}`;
export function lastCopies(kind: CopyKind): number {
  try { const n = Number(localStorage.getItem(lastKey(kind))); return n >= 1 && n <= MAX_COPIES ? n : 1; } catch { return 1; }
}
export function rememberCopies(kind: CopyKind, n: number) {
  try { localStorage.setItem(lastKey(kind), String(n)); } catch { /* not kept */ }
}

/** Asks how many copies; null = cancelled. */
export function askCopies(kind: CopyKind = 'document', title?: string): Promise<number | null> {
  return new Promise((resolve) => {
    if (listener) { listener({ kind, title, resolve }); return; }
    const v = window.prompt('How many copies?', String(lastCopies(kind)));
    const n = Math.floor(Number(v));
    resolve(v == null ? null : n >= 1 ? Math.min(n, MAX_COPIES) : 1);
  });
}

// ---------------------------------------------------------------- sending to the printer
function printInFrame(setup: (frame: HTMLIFrameElement) => void, cleanupUrl?: string) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  frame.onload = () => {
    window.setTimeout(() => {
      try { frame.contentWindow?.focus(); frame.contentWindow?.print(); }
      catch { if (cleanupUrl) window.open(cleanupUrl, '_blank'); }
    }, 250);
  };
  setup(frame);
  document.body.appendChild(frame);
  window.setTimeout(() => { frame.remove(); if (cleanupUrl) URL.revokeObjectURL(cleanupUrl); }, 120_000);
}

/** Sends a PDF straight to the print dialog. */
export function printPdfBlob(blob: Blob) {
  const url = URL.createObjectURL(blob);
  printInFrame((f) => { f.src = url; }, url);
}

/**
 * A document we build ourselves. `build(label, into)` makes one copy: with `into` it
 * appends that copy's pages to the given PDF. `label` is '' when only one copy prints.
 */
export async function printBuilt(
  kind: CopyKind,
  build: (label: string, into?: any) => Promise<any>,
  title?: string,
): Promise<void> {
  const n = await askCopies(kind, title);
  if (!n) return;
  const labels = n > 1 ? copyLabels(kind, n) : [''];
  let doc = await build(labels[0]);
  for (let c = 1; c < labels.length; c++) doc = (await build(labels[c], doc)) || doc;
  printPdfBlob(doc.output('blob'));
}

/** Any PDF (blob or URL). More than one copy is made from page images with the label drawn on. */
export async function printPdfSource(src: Blob | string, kind: CopyKind = 'document', title?: string): Promise<void> {
  const n = await askCopies(kind, title);
  if (!n) return;
  const blob = typeof src === 'string' ? await (await fetch(src)).blob() : src;
  if (n === 1) { printPdfBlob(blob); return; }
  const [pdfjs, { jsPDF }, { default: workerUrl }] = await Promise.all([
    import('pdfjs-dist'),
    import('jspdf'),
    import('pdfjs-dist/build/pdf.worker.min.js?url'),
  ]);
  (pdfjs as any).GlobalWorkerOptions.workerSrc = workerUrl;
  const pdf = await (pdfjs as any).getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const pages: { img: string; w: number; h: number }[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 2.5 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
    pages.push({ img: canvas.toDataURL('image/jpeg', 0.92), w: vp1.width, h: vp1.height });
  }
  const labels = copyLabels(kind, n);
  let out: any = null;
  labels.forEach((label) => {
    pages.forEach((pg, i) => {
      const orient = pg.w > pg.h ? 'landscape' : 'portrait';
      if (!out) out = new jsPDF({ unit: 'pt', format: [pg.w, pg.h], orientation: orient });
      else out.addPage([pg.w, pg.h], orient);
      out.addImage(pg.img, 'JPEG', 0, 0, pg.w, pg.h);
      if (i === 0) {
        out.setFillColor(255, 255, 255);
        out.rect(pg.w - 190, 6, 176, 13, 'F');
        out.setFont('helvetica', 'bold');
        out.setFontSize(8);
        out.setTextColor(71, 85, 105);
        out.text(label, pg.w - 16, 15.5, { align: 'right' });
      }
    });
  });
  if (out) printPdfBlob(out.output('blob'));
}

/** A full HTML page (with its own <style>): each copy follows on a new page, labelled. */
export async function printHtmlCopies(html: string, kind: CopyKind = 'document', title?: string): Promise<void> {
  const n = await askCopies(kind, title);
  if (!n) return;
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  parsed.querySelectorAll('script').forEach((s) => s.remove());
  const head = parsed.head.innerHTML;
  const body = parsed.body.innerHTML;
  const labels = n > 1 ? copyLabels(kind, n) : [''];
  const copies = labels.map((label, i) => `<div class="__print-copy"${i < labels.length - 1 ? ' style="break-after:page;page-break-after:always"' : ''}>${
    label ? `<div style="text-align:right;font:700 9px Arial,sans-serif;letter-spacing:.06em;color:#64748b;margin-bottom:4px">${label}</div>` : ''
  }${body}</div>`).join('');
  const doc = `<!doctype html><html><head>${head}</head><body>${copies}</body></html>`;
  printInFrame((f) => { f.srcdoc = doc; });
}

/** The page on screen. More than one copy: the page is repeated, each copy labelled. */
export async function printPageCopies(kind: CopyKind = 'document', title?: string): Promise<void> {
  const n = await askCopies(kind, title);
  if (!n) return;
  if (n === 1) { window.print(); return; }
  const root = document.getElementById('root');
  if (!root) { window.print(); return; }
  const holder = document.createElement('div');
  holder.id = '__print-copies';
  copyLabels(kind, n).forEach((label, i) => {
    const sec = document.createElement('section');
    if (i < n - 1) sec.style.cssText = 'break-after:page;page-break-after:always';
    const tag = document.createElement('div');
    tag.textContent = label;
    tag.style.cssText = 'text-align:right;font:700 9px Arial,sans-serif;letter-spacing:.06em;color:#64748b;margin:0 0 4px';
    const clone = root.cloneNode(true) as HTMLElement;
    clone.removeAttribute('id');
    // charts drawn on <canvas> do not copy with the page, so copy their pixels
    const from = root.querySelectorAll('canvas');
    clone.querySelectorAll('canvas').forEach((c, k) => {
      try { (c as HTMLCanvasElement).getContext('2d')?.drawImage(from[k] as HTMLCanvasElement, 0, 0); } catch { /* blank chart */ }
    });
    sec.append(tag, clone);
    holder.appendChild(sec);
  });
  const style = document.createElement('style');
  style.textContent = '#__print-copies{display:none}@media print{#root{display:none!important}#__print-copies{display:block!important}}';
  document.head.appendChild(style);
  document.body.appendChild(holder);
  const done = () => { holder.remove(); style.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  window.setTimeout(done, 1500);
}
