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

interface SyncResult { created: number; came_again?: number; skipped: number; failed: number; total: number; error?: string; tabs?: { name: string; rows: number }[]; left_out?: string[]; only_linked?: boolean }
interface SheetLink {
  id: string;
  name: string;
  url: string;
  auto: boolean;
  all_tabs?: boolean;
  off?: boolean;
  off_leads?: number;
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

  // what a running sync is doing now (also one the automatic sync started)
  const [progress, setProgress] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<{ id: string; text: string }>).detail; setProgress(d.text ? d : null); };
    window.addEventListener("crm:sheet-progress", on);
    return () => window.removeEventListener("crm:sheet-progress", on);
  }, []);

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

  const toggleTabs = async (l: SheetLink) => {
    setBusy(l.id);
    try {
      await api.patch(`/google-sheets/${l.id}`, { all_tabs: !l.all_tabs });
      setLinks((all) => all.map((x) => (x.id === l.id ? { ...x, all_tabs: !l.all_tabs } : x)));
    } catch (e) {
      toast.fromError(e, "Could not change the sheet.");
      setBusy(null);
      return;
    }
    if (!l.all_tabs) await syncOne(l); // bring the other tabs in now
    else setBusy(null);
  };

  const toggleOff = async (l: SheetLink) => {
    const off = !l.off;
    if (off && !window.confirm(`Turn off "${l.name}"? Everyone in this sheet (old and new leads, matched by phone or e-mail) will not show anywhere in BI until you turn it on again. Nothing is deleted.`)) return;
    setBusy(`off:${l.id}`);
    try {
      const out = await api.patch<{ leads: number; unread: boolean }>(`/google-sheets/${l.id}`, { off });
      const count = `${out.leads} lead${out.leads === 1 ? "" : "s"}`;
      if (out.unread) toast.error(`${l.name} is off: ${count} hidden`, "Google did not give the sheet out, so some older leads of it may still show. Share the sheet again, then turn it on and off once.");
      else toast.success(off ? `${l.name} is off: ${count} hidden` : `${l.name} is on: ${count} shown again`);
      onSynced();
      await load();
    } catch (e) {
      toast.fromError(e, "Could not switch the sheet.");
    } finally {
      setBusy(null);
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
              <li>Copy the link from the address bar. All tabs of the sheet come in; each lead gets its tab's name as the campaign.</li>
              <li>The first row of each tab must be headings, e.g. Name or Company name, Mobile, Email (Facebook / Instagram lead sheets and company lists work as they are).</li>
            </ol>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input placeholder="Name (e.g. Facebook leads)" value={name} onChange={(e) => setName(e.target.value)} className="sm:w-56" />
              <Input placeholder="https://docs.google.com/spreadsheets/d/…" value={url} onChange={(e) => setUrl(e.target.value)} className="flex-1"
                onKeyDown={(e) => { if (e.key === "Enter") void connect(); }} />
              <Button variant="primary" loading={busy === "connect"} onClick={() => void connect()} icon={<Sheet className="size-4" aria-hidden />}>
                Connect &amp; sync
              </Button>
            </div>
            {busy === "connect" ? (
              <div className="text-xs text-ink-2" role="status"><b>{progress?.text || "Connecting…"}</b> You can close this window and go on working; keep BI open until it is done.</div>
            ) : null}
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
                        <Sheet className={`size-4 ${l.off ? "text-ink-3" : "text-emerald-600"}`} aria-hidden />
                        <span className={`truncate ${l.off ? "text-ink-3" : ""}`}>{l.name}</span>
                        <a href={l.url} target="_blank" rel="noreferrer" className="text-ink-3 hover:text-ink" title="Open the sheet">
                          <ExternalLink className="size-3.5" aria-hidden />
                        </a>
                      </div>
                      {l.off ? (
                        <div className="text-xs font-medium text-amber-700">Off: {l.off_leads ? `its ${l.off_leads} lead${l.off_leads === 1 ? "" : "s"} do${l.off_leads === 1 ? "es" : ""} not show anywhere` : "none of its people was found in the leads"}</div>
                      ) : <div className={`text-xs ${shown.r?.error ? "text-rose-700" : "text-ink-3"}`}>
                        {progress?.id === l.id ? <b className="block text-ink-2" role="status">{progress.text}</b> : null}
                        {shown.at ? `Synced ${formatRelative(shown.at)}: ` : ""}{progress?.id === l.id && !shown.r ? "" : resultText(shown.r)}
                        {shown.r?.tabs ? <span className="block">Tabs: {shown.r.tabs.map((t) => `${t.name} (${t.rows})`).join(", ")}{shown.r.left_out?.length ? ` · left out, no leads found: ${shown.r.left_out.join(", ")}` : ""}</span> : null}
                        {shown.r?.only_linked ? <span className="block text-amber-700">Google did not give the other tabs this time; only the linked tab was read.</span> : null}
                      </div>}
                    </div>
                    <label className={`flex items-center gap-1.5 text-xs ${isAdmin && !l.off ? "cursor-pointer" : "opacity-60"}`} title="Bring new rows in every 5 minutes">
                      <input type="checkbox" checked={l.auto && !l.off} disabled={!isAdmin || l.off} onChange={() => void toggleAuto(l)} />
                      Auto sync
                    </label>
                    <label className={`flex items-center gap-1.5 whitespace-nowrap text-xs ${isAdmin && !l.off ? "cursor-pointer" : "opacity-60"}`} title="Bring in the leads of every tab, not only the linked one">
                      <input type="checkbox" checked={!!l.all_tabs} disabled={!isAdmin || l.off || busy === l.id} onChange={() => void toggleTabs(l)} />
                      All tabs
                    </label>
                    <Button size="sm" variant="secondary" loading={busy === l.id} disabled={l.off} onClick={() => void syncOne(l)} icon={<RefreshCw className="size-3.5" aria-hidden />}>
                      Sync now
                    </Button>
                    {isAdmin ? (
                      <Button size="sm" variant="ghost" onClick={() => void disconnect(l)} title="Disconnect" icon={<Trash2 className="size-3.5 text-rose-600" aria-hidden />}>
                        <span className="sr-only">Disconnect</span>
                      </Button>
                    ) : null}
                    {isAdmin ? (
                      <button type="button" role="switch" aria-checked={!l.off} aria-label={`${l.name}: show its leads`} disabled={busy === `off:${l.id}`} onClick={() => void toggleOff(l)}
                        title={l.off ? "Turn on: its leads show again" : "Turn off: its leads show nowhere in BI"}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-2 disabled:opacity-50">
                        <span className={`relative h-5 w-9 rounded-full transition-colors ${l.off ? "bg-slate-300" : "bg-emerald-500"}`}>
                          <span className={`absolute left-0.5 top-0.5 size-4 rounded-full bg-white shadow transition-transform ${l.off ? "" : "translate-x-4"}`} />
                        </span>
                        <span className="w-6 text-left">{busy === `off:${l.id}` ? "…" : l.off ? "Off" : "On"}</span>
                      </button>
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
