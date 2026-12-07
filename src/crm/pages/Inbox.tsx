// Social Inbox: conversations the platforms deliver, with the customer, the linked lead, the salesperson and internal
// notes. Only platforms whose official API allows it can deliver messages; the panel on the right says which.
import { PageGuide } from "../components/ui/PageGuide";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { MessagesSquare, RefreshCw, Send, StickyNote } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { PageHeader } from "../components/ui/pagebits";
import { Badge, Button, Card, CardHeader, EmptyState, Select, Textarea } from "../components/ui/primitives";
import { NotReadyNotice, PlatformBadge } from "../components/socialhub";
import { formatDateTime, formatRelative } from "../lib/format";

interface Conversation {
  id: string;
  provider: string;
  external_id: string;
  customer_name: string | null;
  customer_handle: string | null;
  lead_id: string | null;
  assigned_to: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  unread_count: number;
  internal_notes: string | null;
}
interface Message { id: string; direction: "in" | "out"; body: string | null; sent_at: string }
interface Member { user_id: string; role: string; profile?: { full_name?: string | null; email?: string | null } | null }

const SUPPORT: { platform: string; state: "planned" | "unsupported"; text: string }[] = [
  { platform: "facebook", state: "planned", text: "Page Messenger chats arrive by the Meta webhook and can be answered here within 24 hours of the customer's last message. Needs pages_messaging (Meta app review)." },
  { platform: "instagram", state: "planned", text: "Instagram Direct for a Professional account linked to the Page, same 24-hour rule. Needs instagram_manage_messages (Meta app review) and the app's Instagram webhook \"messages\" field." },
  { platform: "linkedin", state: "unsupported", text: "LinkedIn has no public API for member messages, so LinkedIn chats cannot be shown here." },
  { platform: "google_ads", state: "unsupported", text: "Google Ads and YouTube have no customer messaging API. Their leads arrive as leads, not chats." },
];

export default function Inbox() {
  const { currentCompany, role } = useAuth();
  const toast = useToast();
  const canReply = can(role, PERMISSIONS.INBOX_REPLY);
  const [provider, setProvider] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);

  const list = useAsync<{ ready: boolean; data: Conversation[] }>(
    (signal) => api.get("/inbox/conversations", { ...(provider ? { provider } : {}), ...(unreadOnly ? { unread: "true" } : {}) }, { signal }),
    [currentCompany?.id, provider, unreadOnly],
  );
  const open = useMemo(() => list.data?.data.find((c) => c.id === openId) ?? null, [list.data, openId]);
  const msgs = useAsync<{ data: Message[] }>(
    (signal) => api.get(`/inbox/conversations/${openId}/messages`, undefined, { signal }),
    [openId],
    { enabled: !!openId },
  );
  const members = useAsync<{ data: Member[] }>((signal) => api.get("/members", undefined, { signal }), [currentCompany?.id], { enabled: canReply });

  useEffect(() => { setNotes(open?.internal_notes ?? ""); }, [open?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = async (body: Partial<Conversation>, done?: string) => {
    if (!open) return;
    try { await api.patch(`/inbox/conversations/${open.id}`, body); if (done) toast.success(done); await list.refetch(); }
    catch (e) { toast.fromError(e, "Could not save"); }
  };

  // load the existing Messenger / Instagram chats (the webhook only brings new ones); once per visit, and on request
  const canSync = can(role, PERMISSIONS.INTEGRATION_READ);
  const [syncing, setSyncing] = useState(false);
  const syncChats = async (quiet: boolean) => {
    setSyncing(true);
    try {
      const r = await api.post<{ facebook: { conversations?: number; new_messages?: number; error?: boolean } | null; instagram: { conversations?: number; new_messages?: number; error?: boolean } | null; notes: string[] }>("/inbox/sync");
      const part = (label: string, x: { conversations?: number; new_messages?: number; error?: boolean } | null) => (x && !x.error ? `${label}: ${x.conversations ?? 0} chats, ${x.new_messages ?? 0} new messages` : null);
      const text = [part("Facebook", r?.facebook ?? null), part("Instagram", r?.instagram ?? null)].filter(Boolean).join(" · ");
      if (r?.notes?.length) toast.info(text ? `Chats synced: ${text}` : "Chats could not be loaded", r.notes.join(" "));
      else if (!quiet) toast.success("Chats synced", text || "No chats found.");
      await list.refetch();
    } catch (e) { if (!quiet) toast.fromError(e, "Could not sync the chats"); }
    finally { setSyncing(false); }
  };
  useEffect(() => {
    if (!canSync || !currentCompany?.id) return;
    const key = `crm-inbox-synced:${currentCompany.id}`;
    try { if (Date.now() - Number(sessionStorage.getItem(key) || 0) < 10 * 60000) return; sessionStorage.setItem(key, String(Date.now())); } catch { /* private mode */ }
    void syncChats(true);
  }, [canSync, currentCompany?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = list.data?.data ?? [];
  const lastIn = [...(msgs.data?.data ?? [])].reverse().find((m) => m.direction === "in");
  const windowOpen = !!lastIn && Date.now() - new Date(lastIn.sent_at).getTime() < 24 * 3600 * 1000;
  const canAnswer = canReply && !!open && ["facebook", "instagram"].includes(open.provider);

  const sendReply = async () => {
    if (!open || !reply.trim()) return;
    setSending(true);
    try {
      await api.post(`/inbox/conversations/${open.id}/reply`, { text: reply.trim() });
      setReply("");
      toast.success("Sent — Meta confirmed the message");
      await Promise.all([msgs.refetch(), list.refetch()]);
    } catch (e) { toast.fromError(e, "Not sent"); }
    finally { setSending(false); }
  };

  return (
    <div className="w-full space-y-5 animate-in">
      <PageHeader title="Social Inbox" subtitle="Customer conversations from the connected platforms, linked to their leads."
        actions={canSync ? <Button variant="secondary" icon={<RefreshCw className={`size-4 ${syncing ? "animate-spin" : ""}`} />} loading={syncing} onClick={() => void syncChats(false)}>Sync chats</Button> : null} />
      <PageGuide id="social-inbox"
        intro="Customer chats from your Facebook Page (Messenger) and Instagram account, next to their leads."
        steps={[
          { text: "Connect Facebook and Instagram on the Integrations page (the cards at the top).", to: "/crm/integrations", action: "Open Integrations" },
          { text: "Meta must approve messaging for your app first. Until then this page stays empty: see \"What each platform allows\" on the right." },
          { text: "Press Sync chats (top right) to load your existing chats. After that, new messages to your Page or Instagram arrive here by themselves." },
          { text: "Click a chat to read it, reply within 24 hours of their last message, and open the linked lead." },
        ]}
        tip="WhatsApp, Telegram, Arattai, X, Threads, Bluesky and Mastodon conversations are in Channel Inbox." />
      {list.data && !list.data.ready ? <NotReadyNotice /> : null}

      <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)_280px]">
        <Card className="flex max-h-[70vh] flex-col">
          <div className="flex gap-2 border-b border-line/70 p-3">
            <Select value={provider} onChange={(e) => setProvider(e.target.value)} className="h-9" aria-label="Platform">
              <option value="">All platforms</option>
              <option value="facebook">Facebook</option>
              <option value="instagram">Instagram</option>
            </Select>
            <Button size="sm" variant={unreadOnly ? "primary" : "secondary"} onClick={() => setUnreadOnly((v) => !v)}>Unread</Button>
          </div>
          <div className="flex-1 overflow-y-auto">
            {rows.length ? rows.map((c) => (
              <button key={c.id} type="button" onClick={() => setOpenId(c.id)}
                className={`flex w-full items-start gap-3 border-b border-line/60 px-4 py-3 text-left hover:bg-slate-50 ${openId === c.id ? "bg-brand-50/60" : ""}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-semibold text-ink">{c.customer_name || c.customer_handle || "Customer"}</p>
                    <span className="shrink-0 text-[10px] text-ink-3">{formatRelative(c.last_message_at)}</span>
                  </div>
                  <p className="truncate text-xs text-ink-3">{c.last_message_preview}</p>
                  <div className="mt-1 flex items-center gap-1.5"><PlatformBadge platform={c.provider} />{c.lead_id ? <Badge tone="info">Lead</Badge> : null}</div>
                </div>
                {c.unread_count > 0 ? <span className="mt-1 flex size-5 items-center justify-center rounded-full bg-brand-600 text-[10px] font-bold text-white">{c.unread_count}</span> : null}
              </button>
            )) : (
              <EmptyState icon={<MessagesSquare className="size-6" />} title="No conversations"
                description="Press Sync chats to load your Facebook Page and Instagram chats. New messages then arrive by themselves." className="py-10"
                action={canSync ? <Button size="sm" loading={syncing} onClick={() => void syncChats(false)}>Sync chats</Button> : undefined} />
            )}
          </div>
        </Card>

        <Card className="flex max-h-[70vh] flex-col">
          {open ? (
            <>
              <CardHeader title={open.customer_name || open.customer_handle || "Customer"} subtitle={<PlatformBadge platform={open.provider} />}
                actions={open.lead_id ? <Link to={`/crm/leads/${open.lead_id}`} className="text-xs font-semibold text-brand-600 hover:underline">Open lead</Link> : null} />
              <div className="flex-1 space-y-2 overflow-y-auto bg-slate-50/60 p-4">
                {(msgs.data?.data ?? []).map((m) => (
                  <div key={m.id} className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[75%] rounded-2xl px-3 py-2 text-sm shadow-sm ${m.direction === "out" ? "bg-brand-600 text-white" : "bg-white text-ink"}`}>
                      <p className="whitespace-pre-wrap">{m.body}</p>
                      <p className={`mt-1 text-[10px] ${m.direction === "out" ? "text-white/70" : "text-ink-3"}`}>{formatDateTime(m.sent_at)}</p>
                    </div>
                  </div>
                ))}
                {msgs.data && !msgs.data.data.length ? <p className="text-center text-xs text-ink-3">No messages stored for this conversation.</p> : null}
              </div>
              {canAnswer ? (
                <div className="border-t border-line/70 p-3">
                  {windowOpen ? (
                    <div className="flex items-end gap-2">
                      <Textarea rows={2} value={reply} maxLength={2000} placeholder="Write a reply…" onChange={(e) => setReply(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void sendReply(); }} />
                      <Button variant="primary" icon={<Send className="size-4" />} loading={sending} disabled={!reply.trim()} onClick={() => void sendReply()}>Send</Button>
                    </div>
                  ) : (
                    <p className="text-xs text-ink-3">Meta allows a reply only within 24 hours of the customer's last message. Answer in Meta Business Suite, or wait for the customer to write again.</p>
                  )}
                </div>
              ) : (
                <div className="border-t border-line/70 p-3 text-xs text-ink-3">
                  {canReply ? "This platform does not allow replies through its API." : "Viewers can read conversations but not reply."}
                </div>
              )}
            </>
          ) : <EmptyState icon={<MessagesSquare className="size-6" />} title="Choose a conversation" className="my-auto" />}
        </Card>

        <div className="space-y-5">
          {open ? (
            <Card>
              <CardHeader title="Details" />
              <div className="space-y-3 p-4 text-sm">
                <div><p className="text-[11px] text-ink-3">Customer</p><p className="font-semibold">{open.customer_name || "—"}</p>{open.customer_handle ? <p className="text-xs text-ink-3">{open.customer_handle}</p> : null}</div>
                {canReply ? (
                  <div>
                    <p className="mb-1 text-[11px] text-ink-3">Salesperson</p>
                    <Select value={open.assigned_to ?? ""} onChange={(e) => void patch({ assigned_to: e.target.value || null }, "Salesperson saved")} className="h-9">
                      <option value="">Nobody</option>
                      {(members.data?.data ?? []).filter((m) => m.role !== "viewer").map((m) => <option key={m.user_id} value={m.user_id}>{m.profile?.full_name || m.profile?.email}</option>)}
                    </Select>
                  </div>
                ) : null}
                <div>
                  <p className="mb-1 flex items-center gap-1 text-[11px] text-ink-3"><StickyNote className="size-3" /> Internal notes (not sent to the customer)</p>
                  <Textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!canReply} />
                  {canReply ? <Button size="sm" className="mt-2" onClick={() => void patch({ internal_notes: notes }, "Notes saved")}>Save notes</Button> : null}
                </div>
                {open.unread_count > 0 && canReply ? <Button size="sm" variant="ghost" onClick={() => void patch({ unread_count: 0 })}>Mark as read</Button> : null}
              </div>
            </Card>
          ) : null}
          <Card>
            <CardHeader title="What each platform allows" />
            <ul className="space-y-3 p-4">
              {SUPPORT.map((s) => (
                <li key={s.platform} className="text-xs text-ink-2">
                  <div className="mb-1 flex items-center gap-2">
                    <PlatformBadge platform={s.platform} />
                    <Badge tone={s.state === "planned" ? "warning" : "neutral"}>{s.state === "planned" ? "Needs approval" : "Not offered"}</Badge>
                  </div>
                  {s.text}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
