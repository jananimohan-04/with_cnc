// Leads › Google Sheets: connect a sheet by its link; its rows come in as leads (now, and every 5 minutes after).
import { useEffect, useState } from "react";
import { ExternalLink, RefreshCw, Sheet, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { describeError } from "../lib/hooks";
import { can, PERMISSIONS } from "../lib/permissions";
import { formatRelative } from "../lib/format";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { Modal } from "./ui/Modal";
import { Button, Input } from "./ui/primitives";

interface SyncResult { created: number; came_again?: number; skipped: number; failed: number; total: number; error?: string }
interface SheetLink {
  id: string;
  name: string;
  url: string;
  auto: boolean;
  last_synced_at: string | null;
  last_result: SyncResult | null;
}

function resultText(r: SyncResult | null | undefined): string {
  if (!r) return "Not synced yet";
  if (r.error) return r.error;
  const parts = [`${r.created} new lead${r.created === 1 ? "" : "s"}`];
  if (r.came_again) parts.push(`${r.came_again} came again (marked, not added twice)`);
  parts.push(`${r.skipped} already in / skipped`);
  if (r.failed) parts.push(`${r.failed} could not be saved`);
  return `${parts.join(" · ")} (of ${r.total} rows)`;
}

export function GoogleSheetsModal({ open, onClose, onSynced }: { open: boolean; onClose: () => void; onSynced: () => void }) {
  const { role } = useAuth();
  const toast = useToast();
  const isAdmin = !!role && can(role, PERMISSIONS.SETTINGS_MANAGE);
  const [links, setLinks] = useState<SheetLink[]>([]);
  const [loading, setLoading] = useState(false);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null); // 'connect' | link id | 'all'
  const [error, setError] = useState("");
  // the result of a sync made in this window (people who cannot write settings do not get last_result saved)
  const [local, setLocal] = useState<Record<string, SyncResult & { at: string }>>({});

  const load = async () => {
    setLoading(true);
    try {
      const out = await api.get<{ data: SheetLink[] }>("/google-sheets");
      setLinks(out.data ?? []);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setError("");
    void load();
  }, [open]);

  const announce = (r: SyncResult, label: string) => {
    if (r.error) toast.error(`${label}: could not sync`, r.error);
    else toast.success(
      `${label}: ${r.created} new lead${r.created === 1 ? "" : "s"}`,
      `${r.came_again ? `${r.came_again} came again (shown in amber). ` : ""}${r.skipped} row${r.skipped === 1 ? "" : "s"} already in or skipped.`,
    );
    if (r.created > 0 || r.came_again) onSynced();
  };

  const connect = async () => {
    setError("");
    if (!url.trim()) { setError("Paste the Google Sheet link first."); return; }
    setBusy("connect");
    try {
      const out = await api.post<{ link: SheetLink; result: SyncResult }>("/google-sheets", { url: url.trim(), name: name.trim(), auto: true });
      setUrl("");
      setName("");
      setLocal((m) => ({ ...m, [out.link.id]: { ...out.result, at: new Date().toISOString() } }));
      announce(out.result, out.link.name);
      await load();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  };

  const syncOne = async (l: SheetLink) => {
    setBusy(l.id);
    try {
      const out = await api.post<{ result: SyncResult }>(`/google-sheets/${l.id}/sync`);
      setLocal((m) => ({ ...m, [l.id]: { ...out.result, at: new Date().toISOString() } }));
      announce(out.result, l.name);
      await load();
    } catch (e) {
      toast.fromError(e, "Could not sync the sheet.");
    } finally {
      setBusy(null);
    }
  };

  const toggleAuto = async (l: SheetLink) => {
    try {
      await api.patch(`/google-sheets/${l.id}`, { auto: !l.auto });
      setLinks((all) => all.map((x) => (x.id === l.id ? { ...x, auto: !l.auto } : x)));
    } catch (e) {
      toast.fromError(e, "Could not change the sheet.");
    }
  };

  const disconnect = async (l: SheetLink) => {
    if (!window.confirm(`Disconnect "${l.name}"? Leads already brought in from it stay.`)) return;
    try {
      await api.delete(`/google-sheets/${l.id}`);
      setLinks((all) => all.filter((x) => x.id !== l.id));
    } catch (e) {
      toast.fromError(e, "Could not disconnect the sheet.");
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Google Sheets"
      description="Link a Google Sheet: its rows come in as leads now and every 5 minutes after (while the CRM is open). A person already in is never added twice: their lead is marked 'Came again' (amber) with a note."
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}
    >
      <div className="space-y-4 text-sm">
        {isAdmin ? (
          <div className="rounded-lg border border-line bg-surface-2/60 p-3 space-y-2">
            <div className="font-semibold">Connect a sheet</div>
            <ol className="list-decimal pl-5 text-xs text-ink-3 space-y-0.5">
              <li>In the sheet click <b>Share</b> → General access → <b>Anyone with the link</b> (Viewer).</li>
              <li>Open the tab that holds the leads and copy the link from the address bar.</li>
              <li>The first row must be headings, e.g. Name, Phone, Email, City, Source (Facebook / Instagram lead sheets work as they are).</li>
            </ol>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input placeholder="Name (e.g. Facebook leads)" value={name} onChange={(e) => setName(e.target.value)} className="sm:w-56" />
              <Input placeholder="https://docs.google.com/spreadsheets/d/…" value={url} onChange={(e) => setUrl(e.target.value)} className="flex-1"
                onKeyDown={(e) => { if (e.key === "Enter") void connect(); }} />
              <Button variant="primary" loading={busy === "connect"} onClick={() => void connect()} icon={<Sheet className="size-4" aria-hidden />}>
                Connect &amp; sync
              </Button>
            </div>
            {error ? <div className="rounded-md bg-rose-50 px-2 py-1.5 text-xs font-medium text-rose-700">{error}</div> : null}
          </div>
        ) : (
          <>
            <p className="text-xs text-ink-3">Only a CRM admin can connect or disconnect sheets. You can sync the connected ones.</p>
            {error ? <div className="rounded-md bg-rose-50 px-2 py-1.5 text-xs font-medium text-rose-700">{error}</div> : null}
          </>
        )}

        <div>
          <div className="mb-1.5 font-semibold">Connected sheets</div>
          {loading && !links.length ? (
            <div className="text-xs text-ink-3">Loading…</div>
          ) : !links.length ? (
            <div className="rounded-lg border border-dashed border-line p-4 text-center text-xs text-ink-3">No sheet connected yet.</div>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {links.map((l) => {
                const shown = local[l.id] && (!l.last_synced_at || local[l.id].at > l.last_synced_at)
                  ? { r: local[l.id] as SyncResult, at: local[l.id].at }
                  : { r: l.last_result, at: l.last_synced_at };
                return (
                  <li key={l.id} className="flex flex-col gap-2 p-2.5 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <Sheet className="size-4 text-emerald-600" aria-hidden />
                        <span className="truncate">{l.name}</span>
                        <a href={l.url} target="_blank" rel="noreferrer" className="text-ink-3 hover:text-ink" title="Open the sheet">
                          <ExternalLink className="size-3.5" aria-hidden />
                        </a>
                      </div>
                      <div className={`text-xs ${shown.r?.error ? "text-rose-700" : "text-ink-3"}`}>
                        {shown.at ? `Synced ${formatRelative(shown.at)}: ` : ""}{resultText(shown.r)}
                      </div>
                    </div>
                    <label className={`flex items-center gap-1.5 text-xs ${isAdmin ? "cursor-pointer" : "opacity-60"}`} title="Bring new rows in every 5 minutes">
                      <input type="checkbox" checked={l.auto} disabled={!isAdmin} onChange={() => void toggleAuto(l)} />
                      Auto sync
                    </label>
                    <Button size="sm" variant="secondary" loading={busy === l.id} onClick={() => void syncOne(l)} icon={<RefreshCw className="size-3.5" aria-hidden />}>
                      Sync now
                    </Button>
                    {isAdmin ? (
                      <Button size="sm" variant="ghost" onClick={() => void disconnect(l)} title="Disconnect" icon={<Trash2 className="size-3.5 text-rose-600" aria-hidden />}>
                        <span className="sr-only">Disconnect</span>
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
