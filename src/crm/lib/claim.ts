import { api } from "./api";
import { mayTouchLead } from "./permissions";
import type { Lead, Role } from "./types";

/**
 * A tele-caller (Sales Executive) who calls a lead nobody owns takes it: from then on only they (and managers)
 * see it. Fire-and-forget, so the call itself is never held up; resolves true when the lead became theirs.
 */
export async function claimOnCall(role: Role | null | undefined, lead: Pick<Lead, "id" | "assigned_to">): Promise<boolean> {
  if (role !== "salesperson" || lead.assigned_to) return false;
  try {
    const res = await api.post<{ claimed?: boolean }>(`/leads/${lead.id}/claim`);
    return Boolean(res?.claimed);
  } catch {
    return false;
  }
}

/**
 * Before a tele-caller moves a lead nobody owns: it becomes theirs, so the move is allowed and other callers no
 * longer work on it. Does nothing when they may already change the lead. Throws when someone else took it first.
 */
export async function takeLead(role: Role | null | undefined, lead: Lead, userId: string | null): Promise<void> {
  if (role !== "salesperson" || lead.assigned_to || mayTouchLead(role, lead, userId)) return;
  const res = await api.post<{ claimed?: boolean; assigned_to?: string | null }>(`/leads/${lead.id}/claim`);
  if (res?.claimed) return;
  throw new Error(res?.assigned_to ? "Someone else has just taken this lead." : "This lead could not be assigned to you. Ask your manager to assign it.");
}
