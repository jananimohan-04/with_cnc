import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { SOURCE_LABELS, type Lead } from "../lib/types";
import { EmptyState, Skeleton, StatusBadge } from "./ui/primitives";
import { Modal } from "./ui/Modal";
import { formatDateTime } from "../lib/format";

interface Group {
  match_on: string;
  value: string;
  leads: Lead[];
}

const MATCH_LABEL: Record<string, string> = { email: "Same e-mail", phone: "Same phone", "email+phone": "Same e-mail and phone" };

/** Leads page: every group of leads that share an e-mail or phone. "Keep" opens that lead's Duplicates tab to merge. */
export function DuplicatesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const report = useAsync<{ groups: Group[]; duplicate_leads: number }>(
    (signal) => api.get("/leads/duplicates", undefined, { signal }),
    [open],
    { enabled: open },
  );
  const groups = report.data?.groups ?? [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Duplicate leads"
      description="Leads that share an e-mail or phone. Pick the one to keep (usually the oldest, listed first) and merge the others into it."
    >
      {report.loading && !report.data ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : report.error ? (
        <p className="text-sm text-rose-600">{report.errorMessage ?? "Could not load duplicates."}</p>
      ) : groups.length === 0 ? (
        <EmptyState title="No duplicates" description="No two active leads share an e-mail or phone." />
      ) : (
        <ul className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
          {groups.map((g) => (
            <li key={g.leads.map((l) => l.id).join()} className="rounded-lg border border-line">
              <div className="flex items-center justify-between border-b border-line bg-surface-2/60 px-3 py-1.5 text-[11px]">
                <span className="font-semibold text-ink-2">
                  {MATCH_LABEL[g.match_on] ?? g.match_on}: <span className="font-normal">{g.value}</span>
                </span>
                <span className="text-ink-3">{g.leads.length} leads</span>
              </div>
              <ul className="divide-y divide-line">
                {g.leads.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs">
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-semibold text-ink">{l.full_name}</span>
                      <span className="text-ink-3">
                        {" "}
                        · {l.phone || l.email || "—"} · {SOURCE_LABELS[l.source] ?? l.source} · {formatDateTime(l.created_at)}
                      </span>
                    </span>
                    <StatusBadge status={l.status} />
                    <Link
                      to={`/crm/leads/${l.id}?tab=duplicates`}
                      onClick={onClose}
                      className="rounded-md border border-line px-2 py-0.5 text-[11px] font-semibold text-brand-700 hover:bg-surface-2"
                    >
                      Keep this one
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
