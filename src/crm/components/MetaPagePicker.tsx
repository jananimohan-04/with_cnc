// Integrations, Facebook / Instagram card: which Facebook Page the CRM works with (leads, lead forms and the Inbox).
import { useState } from "react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useToast } from "../providers/ToastProvider";
import { Button, Field, Select } from "./ui/primitives";

interface Pages { page_id: string | null; pages: { id: string; name: string; instagram: string | null }[] }

export function MetaPagePicker({ provider, onChanged }: { provider: "facebook" | "instagram"; onChanged: () => void }) {
  const toast = useToast();
  const q = useAsync<Pages>((signal) => api.get(`/integrations/${provider}/pages`, undefined, { signal }), [provider]);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);

  if (q.error) return <p className="mt-3 text-xs text-ink-3">The Pages could not be read from Facebook: {q.errorMessage}</p>;
  const pages = q.data?.pages ?? [];
  const current = q.data?.page_id ?? "";
  const value = picked ?? current;
  const page = pages.find((p) => p.id === value);

  async function save() {
    if (!page) return;
    setBusy(true);
    try {
      const r = await api.post<{ page: { name: string }; warnings: string[] }>(`/integrations/${provider}/page`, { page_id: page.id });
      toast.success(`The CRM now uses the Page ${r.page.name}.`, "Press Sync now to bring in its leads.");
      setWarnings(r.warnings ?? []);
      setPicked(null);
      await q.refetch();
      if (!r.warnings?.length) onChanged();
    } catch (e) {
      toast.fromError(e, "Could not change the Page.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      <Field label="Page" htmlFor={`page-${provider}`}
        hint={page ? (page.instagram ? `Instagram: @${page.instagram}` : "No Instagram professional account is linked to this Page.") : q.loading ? "Reading your Pages…" : "Page not in this list? Press Reconnect and tick it in Facebook."}>
        <div className="flex gap-2">
          <Select id={`page-${provider}`} value={page ? value : ""} disabled={busy || !pages.length} onChange={(e) => setPicked(e.target.value)}>
            {!page ? <option value="">{q.loading ? "Loading…" : "Choose a Page"}</option> : null}
            {pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
          {page && value !== current ? <Button variant="primary" className="shrink-0 whitespace-nowrap" loading={busy} onClick={() => void save()}>Use this Page</Button> : null}
        </div>
      </Field>
      {page && value !== current ? <p className="mt-1 text-[11px] text-ink-2">Leads and Inbox chats are then read from this Page. New leads from ads on the earlier Page still come in.</p> : null}
      {warnings.map((w) => <p key={w} className="mt-1 text-[11px] text-amber-800">{w}</p>)}
    </div>
  );
}
