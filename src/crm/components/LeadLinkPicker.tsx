import { useEffect, useState } from "react";
import { Link2, Search } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { SOURCE_LABELS, type Lead } from "../lib/types";
import { Input, StatusBadge } from "./ui/primitives";
import { Modal } from "./ui/Modal";

/**
 * Inbox: pick an existing lead for a conversation. Starts with a search for the customer's name or number,
 * so the likely match is usually on top.
 */
export function LeadLinkPicker({
  open,
  initialSearch,
  onClose,
  onPick,
}: {
  open: boolean;
  initialSearch: string;
  onClose: () => void;
  onPick: (lead: Lead) => void | Promise<void>;
}) {
  const [term, setTerm] = useState(initialSearch);
  const [query, setQuery] = useState(initialSearch);
  useEffect(() => {
    if (open) {
      setTerm(initialSearch);
      setQuery(initialSearch);
    }
  }, [open, initialSearch]);
  useEffect(() => {
    const t = window.setTimeout(() => setQuery(term.trim()), 300);
    return () => window.clearTimeout(t);
  }, [term]);

  const leads = useAsync<{ data: Lead[] }>(
    (signal) => api.get("/leads", { search: query || undefined, page_size: 10, view: "active", sort: "updated_at", order: "desc" }, { signal }),
    [query, open],
    { enabled: open },
  );
  const rows = leads.data?.data ?? [];

  return (
    <Modal open={open} onClose={onClose} title="Link to a lead" description="Choose the lead this conversation belongs to.">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-4" aria-hidden />
        <Input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search name, phone, e-mail or company" className="pl-9" />
      </div>
      <ul className="mt-3 max-h-80 divide-y divide-line overflow-y-auto rounded-lg border border-line">
        {rows.map((l) => (
          <li key={l.id}>
            <button
              type="button"
              onClick={() => void onPick(l)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-brand-50"
            >
              <Link2 className="size-3.5 shrink-0 text-brand-600" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-ink">{l.full_name}</span>
                <span className="block truncate text-ink-3">
                  {[l.phone, l.email, l.organization, SOURCE_LABELS[l.source] ?? l.source].filter(Boolean).join(" · ")}
                </span>
              </span>
              <StatusBadge status={l.status} />
            </button>
          </li>
        ))}
        {!rows.length ? (
          <li className="px-3 py-4 text-center text-xs text-ink-3">
            {leads.loading ? "Searching…" : query ? "No lead matches. Try part of the name or the last digits of the number." : "Type to search."}
          </li>
        ) : null}
      </ul>
    </Modal>
  );
}
