import type { FollowUp, FollowUpType } from "./types";
import { toLocalInputValue } from "./format";

export const FOLLOW_UP_TYPE_LABELS: Record<FollowUpType, string> = {
  call: "Call",
  email: "E-mail",
  meeting: "Meeting",
  demo: "Demo",
  task: "Task",
  other: "Other",
};

/** Calendar chip colours per type. */
export const FOLLOW_UP_TYPE_COLORS: Record<FollowUpType, string> = {
  call: "bg-blue-500",
  email: "bg-cyan-500",
  meeting: "bg-violet-500",
  demo: "bg-fuchsia-500",
  task: "bg-amber-500",
  other: "bg-slate-500",
};

export interface FollowUpDraft {
  id?: string;
  lead_id: string;
  type: FollowUpType;
  title: string;
  description: string;
  scheduled_at: string;
  duration_min: string;
  assigned_to: string;
}

/** A new draft, due in an hour (or at `at`, a datetime-local value). */
export function emptyFollowUpDraft(at?: string, leadId?: string): FollowUpDraft {
  return {
    lead_id: leadId ?? "",
    type: "call",
    title: "",
    description: "",
    scheduled_at: at ?? toLocalInputValue(new Date(Date.now() + 3_600_000).toISOString()),
    duration_min: "30",
    assigned_to: "",
  };
}

export function draftFromFollowUp(followUp: FollowUp): FollowUpDraft {
  return {
    id: followUp.id,
    lead_id: followUp.lead_id,
    type: followUp.type,
    title: followUp.title,
    description: followUp.description ?? "",
    scheduled_at: toLocalInputValue(followUp.scheduled_at),
    duration_min: followUp.duration_min ? String(followUp.duration_min) : "",
    assigned_to: followUp.assigned_to ?? "",
  };
}

