// The "Schedule a follow-up" / "Edit follow-up" form, shared by Follow-ups and Calendar.
import { useState, type FormEvent } from "react";
import { api, listOf } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useToast } from "../providers/ToastProvider";
import { useAuth } from "../providers/AuthProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { FOLLOW_UP_TYPES, type FollowUp, type FollowUpType } from "../lib/types";
import { Button, Field, Input, Select, Textarea } from "./ui/primitives";
import { Modal } from "./ui/Modal";
import { displayName, formatDateTime, fromLocalInputValue } from "../lib/format";
import { FOLLOW_UP_TYPE_LABELS, type FollowUpDraft } from "../lib/followUpTypes";

/** Rendered only while open (the parent keys it), so each opening starts from `initial`. */
export function FollowUpEditor({
  initial,
  onClose,
  onSaved,
}: {
  initial: FollowUpDraft;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { role } = useAuth();
  const toast = useToast();
  const [draft, setDraft] = useState<FollowUpDraft>(initial);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const leads = useAsync<{ data: { id: string; full_name: string; organization: string | null }[] }>(
    (signal) =>
      api.get("/leads", { page: 1, page_size: 200, sort: "full_name", order: "asc", view: "active" }, { signal }),
    [],
    { enabled: can(role, PERMISSIONS.FOLLOW_UP_CREATE) },
  );
  const members = useAsync<{ data: { user_id: string; profile?: { full_name?: string | null; email?: string | null } | null; role: string }[] }>(
    (signal) => api.get("/members", undefined, { signal }),
    [],
    { enabled: can(role, PERMISSIONS.FOLLOW_UP_CREATE) },
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!draft.lead_id) next.lead_id = "Pick the lead this belongs to.";
    if (!draft.title.trim()) next.title = "Give the follow-up a title.";
    if (!draft.scheduled_at) next.scheduled_at = "Choose when it is due.";
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    const payload = {
      lead_id: draft.lead_id,
      type: draft.type,
      title: draft.title.trim(),
      description: draft.description.trim() || null,
      scheduled_at: fromLocalInputValue(draft.scheduled_at),
      duration_min: draft.duration_min ? Number(draft.duration_min) : null,
      assigned_to: draft.assigned_to || null,
    };

    setBusy(true);
    try {
      if (draft.id) {
        await api.patch<FollowUp>(`/follow-ups/${draft.id}`, payload);
        toast.success("Follow-up updated");
      } else {
        await api.post<FollowUp>("/follow-ups", payload);
        toast.success("Follow-up scheduled", formatDateTime(payload.scheduled_at));
      }
      onClose();
      await onSaved();
    } catch (error) {
      const fieldErrors = (error as { fieldErrors?: Record<string, string> }).fieldErrors;
      if (fieldErrors) setErrors(fieldErrors);
      toast.fromError(error, "Could not save the follow-up.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={draft.id ? "Edit follow-up" : "Schedule a follow-up"}
      description="It is linked to the lead, so it shows on that lead's timeline too."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={(event) => void save(event as unknown as FormEvent)}>
            {draft.id ? "Save changes" : "Schedule"}
          </Button>
        </>
      }
    >
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <Field label="Lead" htmlFor="fu-lead" required error={errors.lead_id} className="sm:col-span-2">
          <Select
            id="fu-lead"
            data-autofocus
            value={draft.lead_id}
            invalid={Boolean(errors.lead_id)}
            onChange={(event) => setDraft({ ...draft, lead_id: event.target.value })}
          >
            <option value="">Choose a lead…</option>
            {(leads.data?.data ?? []).map((lead) => (
              <option key={lead.id} value={lead.id}>
                {lead.full_name}
                {lead.organization ? ` — ${lead.organization}` : ""}
              </option>
            ))}
            {draft.lead_id && !(leads.data?.data ?? []).some((l) => l.id === draft.lead_id) ? (
              <option value={draft.lead_id}>Current lead</option>
            ) : null}
          </Select>
          {leads.error ? <p className="mt-1 text-sm text-danger">The lead list could not be loaded.</p> : null}
        </Field>

        <Field label="Title" htmlFor="fu-title" required error={errors.title}>
          <Input
            id="fu-title"
            value={draft.title}
            invalid={Boolean(errors.title)}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            placeholder="Call about the renewal"
            maxLength={300}
          />
        </Field>

        <Field label="Type" htmlFor="fu-type">
          <Select
            id="fu-type"
            value={draft.type}
            onChange={(event) => setDraft({ ...draft, type: event.target.value as FollowUpType })}
          >
            {FOLLOW_UP_TYPES.map((type) => (
              <option key={type} value={type}>
                {FOLLOW_UP_TYPE_LABELS[type]}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Due" htmlFor="fu-due" required error={errors.scheduled_at}>
          <Input
            id="fu-due"
            type="datetime-local"
            value={draft.scheduled_at}
            invalid={Boolean(errors.scheduled_at)}
            onChange={(event) => setDraft({ ...draft, scheduled_at: event.target.value })}
          />
        </Field>

        <Field label="Duration (minutes)" htmlFor="fu-duration" hint="1 – 1440">
          <Input
            id="fu-duration"
            type="number"
            min={1}
            max={1440}
            value={draft.duration_min}
            onChange={(event) => setDraft({ ...draft, duration_min: event.target.value })}
            placeholder="30"
          />
        </Field>

        <Field label="Assigned to" htmlFor="fu-assignee" hint="Defaults to you when left empty." className="sm:col-span-2">
          <Select
            id="fu-assignee"
            value={draft.assigned_to}
            onChange={(event) => setDraft({ ...draft, assigned_to: event.target.value })}
          >
            <option value="">Me</option>
            {(listOf(members.data)).map((member) => (
              <option key={member.user_id} value={member.user_id}>
                {displayName(member.profile ?? null)} — {member.role}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Notes" htmlFor="fu-desc" className="sm:col-span-2">
          <Textarea
            id="fu-desc"
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            placeholder="What should happen on this call?"
            maxLength={5000}
          />
        </Field>
      </form>
    </Modal>
  );
}
