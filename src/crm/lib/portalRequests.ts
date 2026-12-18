// What customers send through their private portal link (server/crm/customerPortal.cjs).
export type PortalKind = "message" | "callback" | "service" | "feedback" | "referral";

export const PORTAL_KIND_LABELS: Record<PortalKind, string> = {
  message: "Message",
  callback: "Call back",
  service: "Service request",
  feedback: "Feedback",
  referral: "Referral",
};

export const PORTAL_KIND_STYLES: Record<PortalKind, string> = {
  message: "bg-sky-50 text-sky-700 ring-sky-200",
  callback: "bg-violet-50 text-violet-700 ring-violet-200",
  service: "bg-rose-50 text-rose-700 ring-rose-200",
  feedback: "bg-amber-50 text-amber-800 ring-amber-200",
  referral: "bg-emerald-50 text-emerald-700 ring-emerald-200",
};

export interface PortalRequest {
  id: string;
  lead_id: string;
  kind: PortalKind;
  body: string | null;
  rating: number | null;
  payload: { subject?: string; name?: string; phone?: string; email?: string };
  status: "open" | "done";
  referral_lead_id: string | null;
  handled_at: string | null;
  created_at: string;
  lead?: { id: string; full_name: string; phone: string | null; status: string; assigned_to: string | null } | null;
  referral_lead?: { id: string; full_name: string; status: string } | null;
}

/** One line for a request: the subject, the stars, the referred person, or the text. */
export function requestSummary(r: PortalRequest): string {
  if (r.kind === "feedback") return `${"★".repeat(r.rating ?? 0)}${"☆".repeat(5 - (r.rating ?? 0))}${r.body ? `  ${r.body}` : ""}`;
  if (r.kind === "referral") return [r.payload?.name, r.payload?.phone, r.payload?.email].filter(Boolean).join(", ") + (r.body ? ` · ${r.body}` : "");
  if (r.kind === "service") return [r.payload?.subject, r.body].filter(Boolean).join(": ");
  if (r.kind === "callback") return r.body ? `Call back: ${r.body}` : "Asked for a call back";
  return r.body ?? "";
}
