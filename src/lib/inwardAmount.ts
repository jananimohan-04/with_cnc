// What an inward line costs, WITHOUT GST: quantity × unit price, less the discount.
// GST is left out because it is claimed back as input credit, so it is not part of a product's cost.
// When an inward has no unit price, its total (which includes GST) is brought back to the amount before GST.

const n = (v: unknown) => { const x = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(x) ? x : 0; };

export function inwardNetAmount(inv: Record<string, any> | null | undefined): number {
  if (!inv) return 0;
  const qty = n(inv.quantity);
  const price = n(inv.price);
  const disc = n(inv.discount_percent ?? inv.discount);
  if (price > 0) return Math.round(qty * price * (1 - disc / 100) * 100) / 100;
  const total = n(inv.total_amount ?? inv.total ?? inv.amount);
  if (!(total > 0)) return 0;
  const gst = n(inv.gst_percent ?? inv.gst);
  return Math.round((total / (1 + gst / 100)) * 100) / 100;
}

/** The unit cost without GST (net amount ÷ quantity). */
export function inwardNetRate(inv: Record<string, any> | null | undefined): number {
  const qty = n(inv?.quantity);
  return qty > 0 ? Math.round((inwardNetAmount(inv) / qty) * 10000) / 10000 : 0;
}
