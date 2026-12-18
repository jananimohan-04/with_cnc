import { useEffect, useMemo, useState } from "react";
import { GitMerge } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useToast } from "../providers/ToastProvider";
import { PRIORITY_LABELS, SOURCE_LABELS, STATUS_LABELS, type Lead } from "../lib/types";
import { Button, Skeleton } from "./ui/primitives";
import { Modal } from "./ui/Modal";
import { formatDateTime } from "../lib/format";

/**
 * Merge a duplicate into the lead being viewed. Row by row you choose whose value to keep; an empty value on
 * this lead is filled from the duplicate. The duplicate is hidden afterwards, never erased: its source,
 * campaign and ad / form ids stay on it, so campaign reports do not change.
 */

const FIELDS: { key: keyof Lead; label: string }[] = [
  { key: "full_name", label: "Name" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "E-mail" },
  { key: "organization", label: "Company" },
  { key: "interested_in", label: "Interested in" },
  { key: "job_title", label: "Job title" },
  { key: "website", label: "Website" },
  { key: "status", label: "Status" },
  { key: "priority", label: "Priority" },
  { key: "assigned_to", label: "Assigned to" },
  { key: "location", label: "Location" },
  { key: "expected_value", label: "Expected value" },
  { key: "next_follow_up_at", label: "Next follow-up" },
];

const blank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && !v.trim());

function show(lead: Lead, key: keyof Lead): string {
  const v = lead[key];
  if (blank(v)) return "—";
  switch (key) {
    case "status":
      return STATUS_LABELS[v as keyof typeof STATUS_LABELS] ?? String(v);
    case "priority":
      return PRIORITY_LABELS[v as keyof typeof PRIORITY_LABELS] ?? String(v);
    case "assigned_to":
      return lead.assignee?.full_name || lead.assignee?.email || "Someone";
    case "next_follow_up_at":
      return formatDateTime(String(v));
    case "expected_value":
      return `₹${Number(v).toLocaleString("en-IN")}`;
    default:
      return String(v);
  }
}

export function MergeLeadModal({
  lead,
  duplicateId,
  onClose,
  onMerged,
}: {
  lead: Lead;
  duplicateId: string | null;
  onClose: () => void;
  onMerged: (lead: Lead) => void;
}) {
  const toast = useToast();
  const [take, setTake] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const dup = useAsync<Lead>(
    (signal) => api.get<Lead>(`/leads/${duplicateId}`, undefined, { signal }),
    [duplicateId],
    { enabled: !!duplicateId },
  );
  const other = dup.data && dup.data.id === duplicateId ? dup.data : null;

  useEffect(() => setTake(new Set()), [duplicateId]);

  // only the fields both leads have (some need their database update first) and where the values differ
  const rows = useMemo(
    () =>
      other
        ? FIELDS.filter((f) => f.key in lead && f.key in other && String(lead[f.key] ?? "") !== String(other[f.key] ?? ""))
        : [],
    [lead, other],
  );

  async function merge() {
    if (!other) return;
    setBusy(true);
    try {
      const res = await api.post<{ lead: Lead; moved: { notes: number; follow_ups: number; conversations: number } }>(
        `/leads/${lead.id}/merge`,
        { duplicate_id: other.id, take: [...take] },
      );
      const m = res.moved;
      toast.success(
        "Leads merged",
        `${m.notes} note(s) and ${m.follow_ups} follow-up(s) moved here${m.conversations ? `, ${m.conversations} conversation(s)` : ""}.`,
      );
      onMerged(res.lead);
    } catch (error) {
      toast.fromError(error, "Could not merge the leads.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={!!duplicateId}
      onClose={onClose}
      size="lg"
      title="Merge duplicate into this lead"
      description={
        other ? (
          <>
            <strong>{lead.full_name}</strong> stays. <strong>{other.full_name}</strong>'s notes, follow-ups and inbox
            conversations move here, and it is then hidden from every list. It is not erased: its source (
            {SOURCE_LABELS[other.source] ?? other.source}
            {other.campaign ? `, campaign ${other.campaign}` : ""}) and ad details stay on it for reports.
          </>
        ) : undefined
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!other} onClick={() => void merge()} icon={<GitMerge className="size-4" aria-hidden />}>
            Merge leads
          </Button>
        </>
      }
    >
      {!other ? (
        dup.error ? (
          <p className="text-sm text-rose-600">{dup.errorMessage ?? "Could not load the other lead."}</p>
        ) : (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        )
      ) : rows.length === 0 ? (
        <p className="text-sm text-ink-2">Both leads hold the same details, so nothing needs choosing. Tags and notes are joined.</p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-line">
          <table className="w-full text-xs">
            <thead className="bg-surface-2 text-left text-ink-3">
              <tr>
                <th className="px-3 py-2 font-semibold">Field</th>
                <th className="px-3 py-2 font-semibold">This lead (kept)</th>
                <th className="px-3 py-2 font-semibold">Duplicate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((f) => {
                const mineBlank = blank(lead[f.key]);
                const theirsBlank = blank(other[f.key]);
                // an empty value here is filled from the duplicate anyway (not status / priority)
                const auto = mineBlank && !theirsBlank;
                const useTheirs = auto || take.has(f.key);
                const pick = (theirs: boolean) =>
                  setTake((current) => {
                    const next = new Set(current);
                    if (theirs) next.add(f.key);
                    else next.delete(f.key);
                    return next;
                  });
                const cell = (theirs: boolean) => {
                  const chosen = theirs ? useTheirs : !useTheirs;
                  const disabled = (theirs && theirsBlank) || (!theirs && auto);
                  return (
                    <label
                      className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 ${
                        chosen ? "bg-brand-50 font-semibold text-ink ring-1 ring-brand-200" : "text-ink-2"
                      } ${disabled ? "cursor-default opacity-60" : ""}`}
                    >
                      <input
                        type="radio"
                        name={`merge-${f.key}`}
                        checked={chosen}
                        disabled={disabled}
                        onChange={() => pick(theirs)}
                        className="text-brand-600"
                      />
                      <span className="break-all">{show(theirs ? other : lead, f.key)}</span>
                    </label>
                  );
                };
                return (
                  <tr key={f.key}>
                    <td className="px-3 py-1.5 font-semibold text-ink-2">
                      {f.label}
                      {auto ? <span className="block text-[10px] font-normal text-ink-4">filled from duplicate</span> : null}
                    </td>
                    <td className="px-2 py-1">{cell(false)}</td>
                    <td className="px-2 py-1">{cell(true)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {other ? (
        <p className="mt-3 text-[11px] text-ink-3">
          Tags from both leads are kept. The duplicate's notes text is added under this lead's. A note on this lead
          records the merge.
        </p>
      ) : null}
    </Modal>
  );
}
