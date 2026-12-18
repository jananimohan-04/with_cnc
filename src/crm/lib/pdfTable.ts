// A landscape A4 PDF with a title, a few lines of details and one table (for CRM reports).
// jsPDF is loaded only when someone exports.

export async function downloadPdfTable(input: {
  filename: string;
  title: string;
  lines: string[];
  head: string[];
  body: (string | number)[][];
  /** a last row printed bold (totals) */
  foot?: (string | number)[];
}): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text(input.title, 12, 14);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(90);
  input.lines.forEach((l, i) => doc.text(l, 12, 20 + i * 4.5));
  doc.setTextColor(0);
  autoTable(doc, {
    startY: 22 + input.lines.length * 4.5,
    head: [input.head],
    body: input.body.map((r) => r.map((c) => String(c))),
    foot: input.foot ? [input.foot.map((c) => String(c))] : undefined,
    styles: { fontSize: 7.5, cellPadding: 1.4 },
    headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold" },
    footStyles: { fillColor: [241, 245, 249], textColor: 20, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 12, right: 12 },
    didDrawPage: () => {
      const n = doc.getNumberOfPages();
      doc.setFontSize(8);
      doc.setTextColor(140);
      doc.text(`Page ${n}`, doc.internal.pageSize.getWidth() - 24, doc.internal.pageSize.getHeight() - 6);
      doc.setTextColor(0);
    },
  });
  doc.save(input.filename.endsWith(".pdf") ? input.filename : `${input.filename}.pdf`);
}
