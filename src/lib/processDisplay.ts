// Process Master "Display Amount": the hourly rate that is SHOWN for a process instead of its real Cost Per Hour.
// The cost itself never changes (still hours run x Cost Per Hour); only the line is shown as
//   (cost / display amount) hours @ display amount / h = the same cost.
// e.g. 2.50 h @ ₹600/h = ₹1,500 with a Display Amount of ₹500 is shown as 3.00 h @ ₹500/h = ₹1,500.

/** The process's Display Amount per hour, or null when none is set. */
export function displayAmountOf(p: { display_amount?: unknown } | null | undefined): number | null {
  const v = p?.display_amount;
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Hours and rate to show for a machine line; the cost stays as it is. Without a Display Amount (or a cost) nothing changes. */
export function shownHoursRate(cost: unknown, hours: unknown, rate: unknown, display: number | null | undefined): { hours: number; rate: number } {
  const c = Number(cost) || 0;
  if (display && display > 0 && c > 0) return { hours: Math.round((c / display) * 100) / 100, rate: display };
  return { hours: Number(hours) || 0, rate: Number(rate) || 0 };
}
