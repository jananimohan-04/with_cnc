// "Additional Channels" on the Integrations page: X, Google Business Profile, Pinterest, Threads, Bluesky, Mastodon,
// WhatsApp Business, Telegram Business, Arattai Business Platform, Snapchat and TikTok. An independent section below the
// original Facebook / Instagram / LinkedIn / Google Ads cards, which it does not touch. Every status and capability
// comes from the BI server; nothing is shown as working unless the server says so.
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ExternalLink, FolderOpen, Plug, RefreshCw, Unplug } from "lucide-react";
import { api } from "../../lib/api";
import { useAsync } from "../../lib/hooks";
import { useAuth } from "../../providers/AuthProvider";
import { useToast } from "../../providers/ToastProvider";
import { can, PERMISSIONS } from "../../lib/permissions";
import { formatRelative } from "../../lib/format";
import { Badge, Button, Card } from "../../components/ui/primitives";
import { ChannelPanel } from "./ChannelPanel";
import { ConnectForm } from "./ConnectForm";
import { CAPABILITY_LABEL, CAPABILITY_STATE, CHANNEL_LOOK, GROUPS, STATUS_LOOK, type Capability, type ChannelState } from "./registry";

export function AdditionalChannels() {
  const { currentCompany, role } = useAuth();
  const toast = useToast();
  const canManage = can(role, PERMISSIONS.INTEGRATION_MANAGE);
  const [busy, setBusy] = useState<string | null>(null);
  const q = useAsync<{ country: string; channels: ChannelState[] }>((signal) => api.get("/additional/channels", undefined, { signal }), [currentCompany?.id]);
  const [open, setOpen] = useState<ChannelState | null>(null);
  const [form, setForm] = useState<ChannelState | null>(null);
  const [params, setParams] = useSearchParams();

  // back from a platform's sign-in page: ?channel=…&channel_status=…  (the original cards use ?provider=… and are untouched)
  const back = params.get("channel");
  useEffect(() => {
    if (!back) return;
    const name = q.data?.channels.find((c) => c.provider === back)?.name ?? back;
    if (params.get("channel_status") === "connected") toast.success(`${name} connected`, params.get("channel_account") ? `Connected as ${params.get("channel_account")}.` : undefined);
    else toast.error(`${name}: connection failed`, params.get("channel_message") || "The platform did not complete the sign-in.");
    const next = new URLSearchParams(params);
    for (const k of ["channel", "channel_status", "channel_message", "channel_account"]) next.delete(k);
    setParams(next, { replace: true });
    void q.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [back]);

  async function connect(ch: ChannelState) {
    if (ch.connect.mode === "form" || ch.connect.mode === "instance") { setForm(ch); return; }
    setBusy(ch.provider);
    try {
      const r = await api.post<{ authorize_url: string }>(`/additional/channels/${ch.provider}/connect`, { return_origin: window.location.origin });
      if (!r?.authorize_url) throw new Error("The server did not return a sign-in address.");
      window.location.assign(r.authorize_url);
    } catch (e) { toast.fromError(e, `Could not connect ${ch.name}`); setBusy(null); }
  }

  async function sync(ch: ChannelState) {
    setBusy(`sync:${ch.provider}`);
    try {
      const r = await api.post<{ counts: Record<string, number>; warnings: string[] }>(`/additional/channels/${ch.provider}/sync`);
      const c = r?.counts ?? {};
      const text = `${c.posts ?? 0} posts, ${c.messages ?? 0} new mentions/replies, ${c.reviews ?? 0} reviews`;
      if (r?.warnings?.length) toast.info(`${ch.name} partly synced`, `${text}. ${r.warnings.join(" ")}`);
      else toast.success(`${ch.name} synced`, text);
    } catch (e) { toast.fromError(e, `Could not sync ${ch.name}`); }
    finally { setBusy(null); await q.refetch(); }
  }

  async function disconnect(ch: ChannelState) {
    if (!window.confirm(`Disconnect ${ch.name}? Its stored sign-in is removed; leads and messages already in the CRM stay.`)) return;
    setBusy(ch.provider);
    try { await api.post(`/additional/channels/${ch.provider}/disconnect`); toast.success(`${ch.name} disconnected`); await q.refetch(); }
    catch (e) { toast.fromError(e, "Could not disconnect"); }
    finally { setBusy(null); }
  }

  const channels = q.data?.channels ?? [];
  return (
    <section className="mt-8 space-y-4" aria-labelledby="additional-channels">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="additional-channels" className="font-display text-xl font-bold text-ink">Additional Channels</h2>
          <p className="text-sm text-ink-2">More platforms, each with its own sign-in. What a channel can do depends on the platform's official API and the access it has granted.</p>
        </div>
        <Button variant="secondary" size="sm" icon={<RefreshCw className={`size-4 ${q.loading ? "animate-spin" : ""}`} />} onClick={() => void q.refetch()}>Refresh</Button>
      </div>

      {q.error && !q.data ? (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800 ring-1 ring-amber-200">{q.errorMessage}</p>
      ) : null}
      {q.loading && !q.data ? <p className="text-sm text-ink-3">Loading channels…</p> : null}

      {GROUPS.map((g) => {
        const list = channels.filter((c) => c.group === g.key);
        if (!list.length) return null;
        return (
          <div key={g.key}>
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-3">{g.label}</p>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {list.map((ch) => {
                const look = CHANNEL_LOOK[ch.provider];
                const st = STATUS_LOOK[ch.status] ?? STATUS_LOOK.not_connected;
                const connected = ch.status === "connected" || ch.status === "partially_supported" || ch.status === "sync_failed" || ch.status === "auth_expired";
                const caps = (Object.keys(CAPABILITY_LABEL) as Capability[]).filter((c) => ch.capabilities[c] !== "not_supported");
                return (
                  <Card key={ch.provider} className={`flex flex-col p-4 ${ch.restricted ? "opacity-80" : ""}`}>
                    <div className="flex items-start gap-3">
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl text-lg font-black shadow-sm" style={{ background: look.bg, color: look.fg }} aria-hidden>{look.mark}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-ink">{ch.name}</p>
                          <Badge tone={st.tone}>{st.label}</Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-ink-2">{look.description}</p>
                      </div>
                    </div>

                    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                      <dt className="text-ink-3">Account</dt><dd className="truncate font-medium text-ink">{ch.account_name ?? "—"}{ch.instance_url ? ` · ${ch.instance_url.replace(/^https?:\/\//, "")}` : ""}</dd>
                      <dt className="text-ink-3">Last sync</dt><dd className="text-ink-2">{ch.last_sync_at ? `${formatRelative(ch.last_sync_at)}${ch.last_sync_status ? ` · ${ch.last_sync_status}` : ""}` : "—"}</dd>
                    </dl>

                    <div className="mt-3">
                      <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-ink-3">Capabilities</p>
                      <ul className="flex flex-wrap gap-1">
                        {caps.map((c) => {
                          const s = CAPABILITY_STATE[ch.capabilities[c]];
                          return (
                            <li key={c} title={`${CAPABILITY_LABEL[c]}: ${s.label}`} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${s.cls}`}>
                              {CAPABILITY_LABEL[c]} · {s.label}
                            </li>
                          );
                        })}
                      </ul>
                    </div>

                    <p className="mt-3 text-[11px] leading-relaxed text-ink-3">{ch.note}</p>
                    {ch.last_error ? <p className="mt-2 rounded-lg bg-rose-50 px-2 py-1 text-xs text-rose-700">{ch.last_error}</p> : null}

                    <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                      {canManage ? (
                        <Button variant={connected ? "secondary" : "primary"} size="sm" icon={<Plug className="size-4" />} disabled={!ch.connect.enabled || busy !== null}
                          loading={busy === ch.provider} title={ch.connect.reason ?? undefined} onClick={() => void connect(ch)}>
                          {connected ? "Reconnect" : "Connect"}
                        </Button>
                      ) : null}
                      {connected ? (
                        <Button variant="secondary" size="sm" icon={<FolderOpen className="size-4" />} onClick={() => setOpen(ch)}>Open</Button>
                      ) : null}
                      {canManage && connected && ch.group !== "messaging" ? (
                        <Button variant="secondary" size="sm" icon={<RefreshCw className="size-4" />} loading={busy === `sync:${ch.provider}`} disabled={busy !== null} onClick={() => void sync(ch)}>Sync</Button>
                      ) : null}
                      {canManage && connected ? (
                        <Button variant="outline" size="sm" icon={<Unplug className="size-4" />} loading={busy === ch.provider} onClick={() => void disconnect(ch)}>Disconnect</Button>
                      ) : null}
                      <a href={ch.docs} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-ink-3 hover:text-ink">Developer docs <ExternalLink className="size-3" /></a>
                    </div>
                    {!ch.connect.enabled && ch.connect.reason ? <p className="mt-2 text-xs text-ink-3">{ch.connect.reason}</p> : null}
                  </Card>
                );
              })}
            </div>
          </div>
        );
      })}
      {form ? <ConnectForm channel={form} onClose={() => setForm(null)} onDone={() => void q.refetch()} /> : null}
      {open ? <ChannelPanel channel={open} canManage={canManage} onClose={() => setOpen(null)} onChanged={() => void q.refetch()} /> : null}
    </section>
  );
}
