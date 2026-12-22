import type { BulkChannel, BulkPerson } from "@/components/BulkSendModal";
import { api } from "./api";
import type { Lead } from "./types";

/** Ticked leads as people for the bulk WhatsApp / e-mail window. */
export const leadPeople = (leads: Lead[]): BulkPerson[] =>
  leads.map((l) => ({ key: l.id, name: l.full_name || l.organization || "", phone: l.phone ?? undefined, emails: l.email ? [l.email] : [] }));

/** Notes the bulk message on each lead's timeline (as a WhatsApp / e-mail contact), one after another. */
export async function logBulkOnLeads(sentTo: BulkPerson[], channel: BulkChannel, text: string): Promise<void> {
  const note = `Bulk ${channel === "whatsapp" ? "WhatsApp" : "e-mail"}: ${text.trim().slice(0, 300)}`;
  for (const p of sentTo) {
    try { await api.post(`/leads/${p.key}/contact`, { channel, outcome: null, note, next_follow_up_at: null }); } catch { /* the message itself went out */ }
  }
}
