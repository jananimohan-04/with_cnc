import { api } from "./api";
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
