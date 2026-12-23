// Inbox: one list for every customer conversation. Facebook Messenger and Instagram Direct (crm_conversations, read in
// the browser) sit next to WhatsApp, Telegram, Arattai, X, Threads, Bluesky and Mastodon (Additional Channels, read
// through the BI server). Each conversation can become a lead or be linked to an existing one. Replying keeps each
// platform's own rules (Meta's 24-hour window, WhatsApp templates…). Channel analytics stays on /crm/channel-inbox.
import { PageGuide } from "../components/ui/PageGuide";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, BarChart3, Link2, MessagesSquare, RefreshCw, Send, StickyNote, Unlink, UserPlus } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { Badge, Button, Card, CardHeader, EmptyState, Input, Select, Textarea } from "../components/ui/primitives";
import { NotReadyNotice, PlatformBadge } from "../components/socialhub";
import { LeadLinkPicker } from "../components/LeadLinkPicker";
import { formatDateTime, formatRelative } from "../lib/format";
import type { CompanyMember, Lead } from "../lib/types";
import { Mark, ThreadView, type ChannelConversation } from "../integrations/additional/ChannelInboxPage";
import { CHANNELS, NAMES, type ChannelKey } from "../integrations/additional/registry";

interface SocialConversation {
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

/** One row of the merged list. */
type Item =
  | { source: "social"; key: string; provider: string; name: string; preview: string; at: string | null; unread: number; lead_id: string | null; assigned_to: string | null; conv: SocialConversation }
  | { source: "channel"; key: string; provider: string; name: string; preview: string; at: string | null; unread: number; lead_id: string | null; assigned_to: string | null; conv: ChannelConversation };

const SOCIAL = ["facebook", "instagram"];
const INBOX_CHANNELS = CHANNELS.filter((c) => c !== "snapchat" && c !== "pinterest" && c !== "google_business");

const SUPPORT: { platform: string; state: "planned" | "unsupported"; text: string }[] = [
  { platform: "facebook", state: "planned", text: "Page Messenger chats arrive by the Meta webhook and can be answered here within 24 hours of the customer's last message. Needs pages_messaging (Meta app review)." },
  { platform: "instagram", state: "planned", text: "Instagram Direct for a Professional account linked to the Page, same 24-hour rule. Needs instagram_manage_messages (Meta app review) and the app's Instagram webhook \"messages\" field." },
  { platform: "linkedin", state: "unsupported", text: "LinkedIn has no public API for member messages, so LinkedIn chats cannot be shown here." },
  { platform: "google_ads", state: "unsupported", text: "Google Ads and YouTube have no customer messaging API. Their leads arrive as leads, not chats." },
];

export default function Inbox() {
  const { currentCompany, role, user } = useAuth();
  const toast = useToast();
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setTopbarSlot(document.getElementById("crm-topbar-slot")); }, []);
  const canReply = can(role, PERMISSIONS.INBOX_REPLY);
  const canSync = can(role, PERMISSIONS.INTEGRATION_READ);
  const [platform, setPlatform] = useState("");
  const [show, setShow] = useState<"all" | "unread" | "mine" | "unassigned">("all");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const wantSocial = !platform || SOCIAL.includes(platform);
  const wantChannel = !platform || !SOCIAL.includes(platform);

  const social = useAsync<{ ready: boolean; data: SocialConversation[] }>(
    (signal) => api.get("/inbox/conversations", { ...(platform && SOCIAL.includes(platform) ? { provider: platform } : {}), ...(show === "unread" ? { unread: "true" } : {}) }, { signal }),
    [currentCompany?.id, platform, show],
    { enabled: wantSocial },
  );
  // Additional Channels may not be set up yet (their SQL not run): then this part of the list is simply empty
  const channel = useAsync<{ conversations: ChannelConversation[]; unread: number }>(
    (signal) => api.get("/additional/inbox", { provider: platform && !SOCIAL.includes(platform) ? platform : undefined, filter: show, q: q || undefined }, { signal }),
    [currentCompany?.id, platform, show, q],
    { enabled: wantChannel },
  );
  const members = useAsync<CompanyMember[] | { data: CompanyMember[] }>((signal) => api.get("/members", undefined, { signal }), [currentCompany?.id]);
  const memberList = useMemo<CompanyMember[]>(() => {
    const m = members.data;
    return Array.isArray(m) ? m : m?.data ?? [];
  }, [members.data]);
  const people = useMemo(() => new Map(memberList.map((m) => [m.user_id, m.profile?.full_name || m.profile?.email || "Team member"])), [memberList]);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const text = q.toLowerCase();
    if (wantSocial) {
      for (const c of social.data?.data ?? []) {
        if (show === "mine" && c.assigned_to !== user?.id) continue;
        if (show === "unassigned" && c.assigned_to) continue;
        const name = c.customer_name || c.customer_handle || "Customer";
        if (text && ![c.customer_name, c.customer_handle, c.last_message_preview].some((v) => v && v.toLowerCase().includes(text))) continue;
        out.push({ source: "social", key: `s:${c.id}`, provider: c.provider, name, preview: c.last_message_preview ?? "", at: c.last_message_at, unread: c.unread_count, lead_id: c.lead_id, assigned_to: c.assigned_to, conv: c });
      }
    }
    if (wantChannel) {
      for (const c of channel.data?.conversations ?? []) {
        const name = c.name ?? (c.handle ? `@${c.handle}` : c.phone ?? "Customer");
        out.push({ source: "channel", key: `c:${c.provider}|${c.conversation_id}`, provider: c.provider, name, preview: `${c.last_direction === "out" ? "You: " : ""}${c.last_body}`, at: c.last_at, unread: c.unread, lead_id: c.lead_id, assigned_to: c.assigned_to, conv: c });
      }
    }
    return out.sort((a, b) => Date.parse(b.at ?? "0") - Date.parse(a.at ?? "0"));
  }, [social.data, channel.data, wantSocial, wantChannel, show, q, user?.id]);

  const open = items.find((i) => i.key === openKey) ?? null;
  const unreadTotal = items.reduce((s, i) => s + (i.unread ? 1 : 0), 0);
  const refetchAll = () => {
    if (wantSocial) void social.refetch();
    if (wantChannel) void channel.refetch();
  };

  // load the existing Messenger / Instagram chats (the webhook only brings new ones); once per visit, and on request
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<{ page: string | null; text: string; notes: string[] } | null>(null);
  const syncChats = async (quiet: boolean) => {
    setSyncing(true);
    try {
      const r = await api.post<{ facebook: { conversations?: number; new_messages?: number; error?: boolean } | null; instagram: { conversations?: number; new_messages?: number; error?: boolean } | null; page?: { id: string; name: string | null } | null; notes: string[] }>("/inbox/sync");
      const part = (label: string, x: { conversations?: number; new_messages?: number; error?: boolean } | null) => (x && !x.error ? `${label}: ${x.conversations ?? 0} chats, ${x.new_messages ?? 0} new messages` : null);
      const text = [part("Facebook", r?.facebook ?? null), part("Instagram", r?.instagram ?? null)].filter(Boolean).join(" · ");
      setLastSync({ page: r?.page ? r.page.name || r.page.id : null, text, notes: r?.notes ?? [] });
      if (r?.notes?.length) toast.info(text ? `Chats synced: ${text}` : "Chats could not be loaded", r.notes.join(" "));
      else if (!quiet) toast.success("Chats synced", text || "No chats found.");
      refetchAll();
    } catch (e) {
      setLastSync({ page: null, text: "", notes: [e instanceof Error ? e.message : String(e)] });
      if (!quiet) toast.fromError(e, "Could not sync the chats");
    }
    finally { setSyncing(false); }
  };
  useEffect(() => {
    if (!canSync || !currentCompany?.id) return;
    const key = `crm-inbox-synced:${currentCompany.id}`;
    try { if (Date.now() - Number(sessionStorage.getItem(key) || 0) < 10 * 60000) return; sessionStorage.setItem(key, String(Date.now())); } catch { /* private mode */ }
    void syncChats(true);
  }, [canSync, currentCompany?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const loading = (wantSocial && social.loading && !social.data) || (wantChannel && channel.loading && !channel.data);
  const canAssignOthers = role === "owner" || role === "admin" || role === "manager" || role === "marketing";

  return (
    <div className="w-full space-y-4 animate-in">
      {(() => {
        // title, guide link and buttons on one line in the top bar, before the bell (like Leads and the Dashboard)
        const titleLine = (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <h1 className="shrink-0 whitespace-nowrap font-display text-lg font-extrabold text-ink"
              title="Every customer conversation in one list: Facebook, Instagram, WhatsApp, Telegram, Arattai, X, Threads, Bluesky and Mastodon.">Inbox</h1>
            {unreadTotal ? <Badge tone="info">{unreadTotal} unread</Badge> : null}
            <span id="crm-guide-slot" className="flex min-w-0 items-center" />
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              {canSync ? (
                <Link to="/crm/channel-inbox">
                  <Button size="sm" variant="secondary" icon={<BarChart3 className="size-4" />}>Channel analytics</Button>
                </Link>
              ) : null}
              {canSync ? <Button size="sm" variant="secondary" icon={<RefreshCw className={`size-4 ${syncing ? "animate-spin" : ""}`} />} loading={syncing} onClick={() => void syncChats(false)}>Sync Facebook & Instagram</Button> : null}
            </div>
          </div>
        );
        return topbarSlot ? createPortal(titleLine, topbarSlot) : titleLine;
      })()}
      <PageGuide id="social-inbox"
        intro="All customer chats in one place, each one next to its lead."
        steps={[
          { text: "Connect the platforms on the Integrations page: Facebook and Instagram at the top, WhatsApp, Telegram and the others under Additional Channels.", to: "/crm/integrations", action: "Open Integrations" },
          { text: "New messages arrive by themselves. Press Sync Facebook & Instagram once to bring in older Messenger and Instagram chats." },
          { text: "Open a conversation to reply, assign it, and press Make lead or Link to lead so the chat sits on the customer's lead." },
        ]}
        tip="Meta needs to approve messaging for Facebook and Instagram before those chats appear: see “What each platform allows”." />
      {social.data && !social.data.ready ? <NotReadyNotice /> : null}
      {lastSync && (lastSync.notes.length || lastSync.page) ? (
        <div className={`rounded-xl px-3 py-2 text-xs ring-1 ring-inset ${lastSync.notes.length ? "bg-amber-50 text-amber-900 ring-amber-200" : "bg-slate-50 text-ink-2 ring-line"}`}>
          <p>
            <b>Last chat sync</b>
            {lastSync.page ? <> · reads the Facebook Page <b>{lastSync.page}</b></> : null}
            {lastSync.text ? <> · {lastSync.text}</> : null}
          </p>
          {lastSync.notes.map((n, i) => <p key={i} className="mt-1">{n}</p>)}
        </div>
      ) : null}

      <div className={`grid grid-cols-1 gap-4 ${open?.source === "social" ? "lg:grid-cols-[340px_minmax(0,1fr)_280px]" : "lg:grid-cols-[340px_minmax(0,1fr)]"}`}>
        {/* ---------------------------------------------------------------- list */}
        {/* phones: the list, or the open chat with a way back; side by side from lg up */}
        <Card className={`max-h-[75vh] min-h-[540px] flex-col p-3 ${open ? "hidden lg:flex" : "flex"}`}>
          <div className="space-y-2">
            <div className="flex gap-2">
              <Select className="h-9 min-w-0 flex-1 text-xs" value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="Platform">
                <option value="">All platforms</option>
                <option value="facebook">Facebook</option>
                <option value="instagram">Instagram</option>
                {INBOX_CHANNELS.map((c) => <option key={c} value={c}>{NAMES[c]}</option>)}
              </Select>
              <Select className="h-9 w-auto text-xs" value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Show">
                <option value="all">All</option>
                <option value="unread">Unread</option>
                <option value="mine">Assigned to me</option>
                <option value="unassigned">Unassigned</option>
              </Select>
              <Button variant="ghost" size="sm" icon={<RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />} onClick={refetchAll} aria-label="Refresh" />
            </div>
            <Input placeholder="Search name, number or text" value={search} onChange={(e) => setSearch(e.target.value)} className="h-9 text-xs" />
          </div>
          <div className="mt-2 flex-1 overflow-y-auto">
            {items.length ? (
              <ul className="divide-y divide-line">
                {items.map((i) => (
                  <li key={i.key}>
                    <button type="button" onClick={() => setOpenKey(i.key)}
                      className={`flex w-full items-start gap-2.5 rounded-lg px-2 py-2.5 text-left ${openKey === i.key ? "bg-brand-50" : "hover:bg-slate-50"}`}>
                      {i.source === "channel" ? <Mark provider={i.provider as ChannelKey} /> : null}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className={`truncate text-sm ${i.unread ? "font-bold text-ink" : "font-medium text-ink-2"}`}>{i.name}</span>
                          <span className="ml-auto shrink-0 text-[11px] text-ink-3">{formatRelative(i.at)}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-ink-3">{i.preview}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-1">
                          {i.source === "social" ? <PlatformBadge platform={i.provider} /> : <Badge tone="neutral">{NAMES[i.provider as ChannelKey] ?? i.provider}</Badge>}
                          {i.unread ? <Badge tone="info">{i.unread} new</Badge> : null}
                          {i.lead_id ? <Badge tone="success">Lead</Badge> : <Badge tone="warning">No lead</Badge>}
                          {i.assigned_to ? <Badge tone="neutral">{i.assigned_to === user?.id ? "Mine" : people.get(i.assigned_to) ?? "Assigned"}</Badge> : null}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : loading ? <p className="p-3 text-sm text-ink-3">Loading…</p> : (
              <EmptyState icon={<MessagesSquare className="size-6" />} title="No conversations"
                description="Messages from the connected platforms arrive here by themselves. Press Sync Facebook & Instagram to load older Messenger and Instagram chats."
                className="py-10" />
            )}
            {wantChannel && channel.errorMessage && !channel.data ? (
              <p className="px-2 pt-2 text-[11px] text-ink-3">WhatsApp, Telegram and the other channels: {channel.errorMessage}</p>
            ) : null}
          </div>
        </Card>

        {/* ---------------------------------------------------------------- conversation */}
        <Card className={`max-h-[75vh] min-h-[540px] flex-col p-0 ${open ? "flex" : "hidden lg:flex"}`}>
          {open ? (
            <button type="button" onClick={() => setOpenKey(null)}
              className="flex items-center gap-1.5 border-b border-line px-3 py-2 text-left text-sm font-semibold text-brand-700 lg:hidden">
              <ArrowLeft className="size-4" aria-hidden /> All chats
            </button>
          ) : null}
          {open?.source === "channel" ? (
            <ThreadView key={open.key} conv={open.conv} people={people} members={memberList} canAssignOthers={canAssignOthers}
              onChanged={refetchAll} toastError={(e, m) => toast.fromError(e, m)} />
          ) : open?.source === "social" ? (
            <SocialThread key={open.key} conv={open.conv} canReply={canReply} onChanged={refetchAll} />
          ) : <EmptyState icon={<MessagesSquare className="size-6" />} title="Choose a conversation" className="my-auto" />}
        </Card>

        {open?.source === "social" ? (
          <SocialDetails conv={open.conv} canReply={canReply} members={memberList} onChanged={() => void social.refetch()} />
        ) : null}
      </div>

      <Card>
        <CardHeader title="What each platform allows" />
        <ul className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-4">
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
  );
}

/** Messenger / Instagram chat with the reply box (Meta's 24-hour rule). */
function SocialThread({ conv, canReply, onChanged }: { conv: SocialConversation; canReply: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const msgs = useAsync<{ data: Message[] }>((signal) => api.get(`/inbox/conversations/${conv.id}/messages`, undefined, { signal }), [conv.id]);

  // opening a chat marks it read
  useEffect(() => {
    if (conv.unread_count > 0 && canReply) void api.patch(`/inbox/conversations/${conv.id}`, { unread_count: 0 }).then(onChanged).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv.id]);

  const lastIn = [...(msgs.data?.data ?? [])].reverse().find((m) => m.direction === "in");
  const windowOpen = !!lastIn && Date.now() - new Date(lastIn.sent_at).getTime() < 24 * 3600 * 1000;
  const canAnswer = canReply && SOCIAL.includes(conv.provider);

  const sendReply = async () => {
    if (!reply.trim()) return;
    setSending(true);
    try {
      await api.post(`/inbox/conversations/${conv.id}/reply`, { text: reply.trim() });
      setReply("");
      toast.success("Sent — Meta confirmed the message");
      await msgs.refetch();
      onChanged();
    } catch (e) { toast.fromError(e, "Not sent"); }
    finally { setSending(false); }
  };

  return (
    <>
      <CardHeader title={conv.customer_name || conv.customer_handle || "Customer"} subtitle={<PlatformBadge platform={conv.provider} />}
        actions={conv.lead_id ? <Link to={`/crm/leads/${conv.lead_id}`} className="text-xs font-semibold text-brand-600 hover:underline">Open lead</Link> : null} />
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
  );
}

/** Right-hand panel of a Messenger / Instagram chat: lead (make / link / unlink), salesperson, internal notes. */
function SocialDetails({ conv, canReply, members, onChanged }: { conv: SocialConversation; canReply: boolean; members: CompanyMember[]; onChanged: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [notes, setNotes] = useState(conv.internal_notes ?? "");
  const [linking, setLinking] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setNotes(conv.internal_notes ?? ""); }, [conv.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const lead = useAsync<Lead>((signal) => api.get(`/leads/${conv.lead_id}`, undefined, { signal }), [conv.lead_id], { enabled: !!conv.lead_id });

  const patch = async (body: Partial<SocialConversation>, done?: string) => {
    try { await api.patch(`/inbox/conversations/${conv.id}`, body); if (done) toast.success(done); onChanged(); }
    catch (e) { toast.fromError(e, "Could not save"); }
  };

  async function makeLead() {
    setBusy(true);
    try {
      const name = conv.customer_name || conv.customer_handle || `${conv.provider === "instagram" ? "Instagram" : "Facebook"} contact`;
      const created = await api.post<Lead>("/leads", {
        full_name: name.slice(0, 200),
        source: conv.provider === "instagram" ? "instagram" : "facebook",
        ...(conv.assigned_to ? { assigned_to: conv.assigned_to } : {}),
        notes: `From a ${conv.provider === "instagram" ? "Instagram Direct" : "Messenger"} chat${conv.customer_handle ? ` (${conv.customer_handle})` : ""}.${conv.last_message_preview ? `\nLast message: ${conv.last_message_preview}` : ""}`,
      });
      await api.patch(`/inbox/conversations/${conv.id}`, { lead_id: created.id });
      toast.success("Lead created", "Add the phone number on the lead when the customer shares it.");
      onChanged();
    } catch (e) { toast.fromError(e, "Could not create the lead"); }
    finally { setBusy(false); }
  }

  const assignable = members.filter((m) => m.role !== "viewer" && (m.status ?? "active") === "active");

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Lead" />
        <div className="space-y-2 p-4 text-sm">
          {conv.lead_id ? (
            <>
              <Link to={`/crm/leads/${conv.lead_id}`} className="block rounded-lg bg-emerald-50 px-3 py-2 ring-1 ring-emerald-200 hover:bg-emerald-100">
                <p className="font-semibold text-emerald-800">{lead.data?.full_name ?? "Open lead"}</p>
                {lead.data ? <p className="text-xs text-emerald-700">{[lead.data.phone, lead.data.email].filter(Boolean).join(" · ") || "No contact details yet"}</p> : null}
              </Link>
              {canReply ? (
                <Button size="sm" variant="ghost" icon={<Unlink className="size-3.5" />}
                  onClick={() => { if (window.confirm("Unlink this chat from the lead? The lead itself stays.")) void patch({ lead_id: null }, "Unlinked"); }}>
                  Unlink
                </Button>
              ) : null}
            </>
          ) : canReply ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" loading={busy} icon={<UserPlus className="size-3.5" />} onClick={() => void makeLead()}>Make lead</Button>
              <Button size="sm" variant="secondary" icon={<Link2 className="size-3.5" />} onClick={() => setLinking(true)}>Link to lead</Button>
            </div>
          ) : <p className="text-xs text-ink-3">Not linked to a lead.</p>}
        </div>
      </Card>
      <LeadLinkPicker open={linking} initialSearch={conv.customer_name ?? ""} onClose={() => setLinking(false)}
        onPick={async (l) => { setLinking(false); await patch({ lead_id: l.id }, `Linked to ${l.full_name}`); }} />

      <Card>
        <CardHeader title="Details" />
        <div className="space-y-3 p-4 text-sm">
          <div><p className="text-[11px] text-ink-3">Customer</p><p className="font-semibold">{conv.customer_name || "—"}</p>{conv.customer_handle ? <p className="text-xs text-ink-3">{conv.customer_handle}</p> : null}</div>
          {canReply ? (
            <div>
              <p className="mb-1 text-[11px] text-ink-3">Salesperson</p>
              <Select value={conv.assigned_to ?? ""} onChange={(e) => void patch({ assigned_to: e.target.value || null }, "Salesperson saved")} className="h-9">
                <option value="">Nobody</option>
                {assignable.map((m) => <option key={m.user_id} value={m.user_id}>{m.profile?.full_name || m.profile?.email}</option>)}
              </Select>
            </div>
          ) : null}
          <div>
            <p className="mb-1 flex items-center gap-1 text-[11px] text-ink-3"><StickyNote className="size-3" /> Internal notes (not sent to the customer)</p>
            <Textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!canReply} />
            {canReply ? <Button size="sm" className="mt-2" onClick={() => void patch({ internal_notes: notes }, "Notes saved")}>Save notes</Button> : null}
          </div>
          {conv.lead_id ? (
            <Button size="sm" variant="ghost" onClick={() => navigate(`/crm/leads/${conv.lead_id}`)}>Go to the lead page</Button>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
