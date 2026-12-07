// Channel Inbox (phase E of Additional Channels): one place for the conversations, mentions and replies that arrive
// through X, Threads, Bluesky, Mastodon, WhatsApp Business, Telegram and Arattai, plus Channel Analytics (leads,
// replies, posts, ad spend and cost per lead per channel). Separate from the original Social Inbox (/crm/inbox),
// which is not changed. Everything is read through the BI server.
import { PageGuide } from "../../components/ui/PageGuide";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BarChart3, Inbox as InboxIcon, Mail, MailOpen, RefreshCw, Send, UserCheck, UserPlus } from "lucide-react";
import { api } from "../../lib/api";
import { useAsync } from "../../lib/hooks";
import { useAuth } from "../../providers/AuthProvider";
import { useToast } from "../../providers/ToastProvider";
import { can, PERMISSIONS } from "../../lib/permissions";
import { formatDateTime, formatRelative } from "../../lib/format";
import { STATUS_LABELS, type CompanyMember, type LeadStatus } from "../../lib/types";
import { PageHeader } from "../../components/ui/pagebits";
import { Badge, Button, Card, EmptyState, Input, Select, Textarea } from "../../components/ui/primitives";
import { CHANNEL_LOOK, type ChannelKey } from "./registry";

interface Conversation {
  provider: ChannelKey; conversation_id: string; last_at: string; last_body: string; last_direction: "in" | "out"; kind: string;
  name: string | null; handle: string | null; phone: string | null; unread: number; count: number; lead_id: string | null; assigned_to: string | null;
}
interface ThreadMessage { id: string; channel_kind: string; direction: "in" | "out"; status: string; author_name: string | null; author_handle: string | null; contact_phone: string | null; body: string; sent_at: string }
interface Thread {
  provider: ChannelKey; name: string; conversation_id: string; messages: ThreadMessage[];
  lead: { id: string; full_name: string; status: LeadStatus; phone: string | null; email: string | null } | null;
  assigned_to: string | null;
  reply: { window_hours: number | null; templates: boolean; last_in_at: string | null } | null;
  can_make_lead: boolean; reply_note: string | null;
}
interface Template { name: string; language: string; category: string }

const CHANNELS = Object.keys(CHANNEL_LOOK) as ChannelKey[];
const NAMES: Record<ChannelKey, string> = {
  x: "X", google_business: "Google Business", pinterest: "Pinterest", threads: "Threads", bluesky: "Bluesky", mastodon: "Mastodon",
  whatsapp: "WhatsApp", telegram: "Telegram", arattai: "Arattai", snapchat: "Snapchat",
};

const SIZE = { 7: "size-7", 8: "size-8", 9: "size-9" } as const;
function Mark({ provider, size = 8 }: { provider: ChannelKey; size?: 7 | 8 | 9 }) {
  const l = CHANNEL_LOOK[provider];
  return <span className={`grid ${SIZE[size]} shrink-0 place-items-center rounded-lg text-xs font-black`} style={{ background: l.bg, color: l.fg }} aria-hidden>{l.mark}</span>;
}

export default function ChannelInboxPage() {
  const { role } = useAuth();
  const [tab, setTab] = useState<"inbox" | "analytics">("inbox");
  const showAnalytics = can(role, PERMISSIONS.INTEGRATION_READ);
  return (
    <div className="space-y-5">
      <PageHeader title="Channel Inbox" subtitle="Messages, mentions and replies from the Additional Channels, linked to their leads." />
      <PageGuide id="channel-inbox"
        intro="Messages, mentions and replies from the Additional Channels (WhatsApp, Telegram, Arattai, X, Threads, Bluesky, Mastodon) in one list."
        steps={[
          { text: "Connect a channel: Integrations, Additional Channels, press Set up and then Connect.", to: "/crm/integrations", action: "Open Integrations" },
          { text: "WhatsApp, Telegram and Arattai messages arrive here by themselves when a customer writes to you." },
          { text: "For X, Threads, Bluesky and Mastodon, press Sync on the channel's card to bring in new mentions and replies." },
          { text: "Open a conversation to reply, assign it to a teammate or press Make lead. Channel analytics shows the results per channel." },
        ]} />
      {showAnalytics ? (
        <div className="flex gap-1 border-b border-line">
          {([["inbox", "Inbox", InboxIcon], ["analytics", "Channel analytics", BarChart3]] as const).map(([k, label, Icon]) => (
            <button key={k} type="button" onClick={() => setTab(k)}
              className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-semibold ${tab === k ? "border-brand-600 text-ink" : "border-transparent text-ink-3 hover:text-ink"}`}>
              <Icon className="size-4" /> {label}
            </button>
          ))}
        </div>
      ) : null}
      {tab === "inbox" ? <InboxView /> : <AnalyticsView />}
    </div>
  );
}

// ============================================================================ inbox
function InboxView() {
  const { role, user } = useAuth();
  const toast = useToast();
  const [provider, setProvider] = useState("");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Conversation | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(t); }, [search]);

  const list = useAsync<{ conversations: Conversation[]; unread: number }>(
    (signal) => api.get("/additional/inbox", { provider: provider || undefined, filter, q: q || undefined }, { signal }), [provider, filter, q]);
  const members = useAsync<CompanyMember[]>((signal) => api.get("/members", undefined, { signal }), []);
  const people = useMemo(() => new Map((members.data ?? []).map((m) => [m.user_id, m.profile?.full_name || m.profile?.email || "Team member"])), [members.data]);
  const canAssignOthers = role === "owner" || role === "admin" || role === "manager" || role === "marketing";

  const convs = list.data?.conversations ?? [];
  return (
    <div className="grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
      <Card className="flex min-h-[540px] flex-col p-3">
        <div className="space-y-2">
          <div className="flex gap-2">
            <Select className="w-auto" value={provider} onChange={(e) => setProvider(e.target.value)} aria-label="Channel">
              <option value="">All channels</option>
              {CHANNELS.filter((c) => c !== "snapchat" && c !== "pinterest" && c !== "google_business").map((c) => <option key={c} value={c}>{NAMES[c]}</option>)}
            </Select>
            <Select className="w-auto" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Show">
              <option value="all">All</option>
              <option value="unread">Unread{list.data?.unread ? ` (${list.data.unread})` : ""}</option>
              <option value="mine">Assigned to me</option>
              <option value="unassigned">Unassigned</option>
            </Select>
            <Button variant="ghost" size="sm" icon={<RefreshCw className={`size-4 ${list.loading ? "animate-spin" : ""}`} />} onClick={() => void list.refetch()} aria-label="Refresh" />
          </div>
          <Input placeholder="Search name, number or text" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="mt-2 flex-1 overflow-y-auto">
          {list.errorMessage && !list.data ? <p className="p-3 text-sm text-danger">{list.errorMessage}</p> : null}
          {convs.length ? (
            <ul className="divide-y divide-line">
              {convs.map((c) => {
                const active = open && open.provider === c.provider && open.conversation_id === c.conversation_id;
                return (
                  <li key={`${c.provider}|${c.conversation_id}`}>
                    <button type="button" onClick={() => setOpen(c)} className={`flex w-full items-start gap-2.5 rounded-lg px-2 py-2.5 text-left ${active ? "bg-brand-50" : "hover:bg-slate-50"}`}>
                      <Mark provider={c.provider} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className={`truncate text-sm ${c.unread ? "font-bold text-ink" : "font-medium text-ink-2"}`}>{c.name ?? (c.handle ? `@${c.handle}` : c.phone ?? "Customer")}</span>
                          <span className="ml-auto shrink-0 text-[11px] text-ink-3">{formatRelative(c.last_at)}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-ink-3">{c.last_direction === "out" ? "You: " : ""}{c.last_body}</span>
                        <span className="mt-1 flex flex-wrap gap-1">
                          {c.unread ? <Badge tone="info">{c.unread} new</Badge> : null}
                          {c.kind !== "message" ? <Badge tone="neutral">{c.kind}</Badge> : null}
                          {c.lead_id ? <Badge tone="success">Lead</Badge> : null}
                          {c.assigned_to ? <Badge tone="neutral">{c.assigned_to === user?.id ? "Mine" : people.get(c.assigned_to) ?? "Assigned"}</Badge> : null}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : list.loading ? <p className="p-3 text-sm text-ink-3">Loading…</p> : (
            <EmptyState icon={<InboxIcon className="size-6" />} title="No conversations"
              description="Customer messages from WhatsApp, Telegram and Arattai arrive here by themselves; mentions and replies from X, Threads, Bluesky and Mastodon after a Sync on the Integrations page." className="py-10" />
          )}
        </div>
      </Card>

      <Card className="flex min-h-[540px] flex-col p-0">
        {open ? (
          <ThreadView key={`${open.provider}|${open.conversation_id}`} conv={open} people={people} members={members.data ?? []} canAssignOthers={canAssignOthers}
            onChanged={() => void list.refetch()} toastError={(e, m) => toast.fromError(e, m)} />
        ) : <EmptyState icon={<InboxIcon className="size-6" />} title="Choose a conversation" className="my-auto" />}
      </Card>
    </div>
  );
}

function ThreadView({ conv, people, members, canAssignOthers, onChanged, toastError }: {
  conv: Conversation; people: Map<string, string>; members: CompanyMember[]; canAssignOthers: boolean;
  onChanged: () => void; toastError: (e: unknown, m: string) => void;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const t = useAsync<Thread>((signal) => api.get("/additional/inbox/thread", { provider: conv.provider, conversation: conv.conversation_id }, { signal }), [conv.provider, conv.conversation_id]);
  const [text, setText] = useState("");
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [template, setTemplate] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const d = t.data;

  // opening a conversation marks it read
  useEffect(() => {
    if (!conv.unread) return;
    void api.post("/additional/inbox/thread/read", { provider: conv.provider, conversation_id: conv.conversation_id, read: true }).then(onChanged).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv.provider, conv.conversation_id]);

  const lastIn = d?.reply?.last_in_at ? new Date(d.reply.last_in_at).getTime() : 0;
  const windowOpen = !d?.reply?.window_hours || Date.now() - lastIn < d.reply.window_hours * 3600000;
  const hoursLeft = d?.reply?.window_hours ? Math.max(0, Math.floor((lastIn + d.reply.window_hours * 3600000 - Date.now()) / 3600000)) : null;
  useEffect(() => {
    if (d?.reply && !windowOpen && d.reply.templates && templates === null) {
      api.get<{ templates: Template[] }>(`/additional/channels/${conv.provider}/templates`).then((r) => setTemplates(r?.templates ?? [])).catch(() => setTemplates([]));
    }
  }, [d, windowOpen, templates, conv.provider]);

  async function run(key: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(key);
    try { await fn(); toast.success(ok); await t.refetch(); onChanged(); }
    catch (e) { toastError(e, "That did not work"); }
    finally { setBusy(null); }
  }

  const lastInMessage = d ? [...d.messages].reverse().find((m) => m.direction === "in") : undefined;
  async function send() {
    if (!lastInMessage) return;
    const tp = templates?.find((x) => `${x.name}|${x.language}` === template);
    const who = d?.lead?.full_name ?? conv.name ?? conv.phone ?? "this customer";
    if (!window.confirm(`Send this ${tp ? `template (${tp.name})` : "message"} to ${who} on ${d?.name}?`)) return;
    await run("send", () => api.post(`/additional/messages/${lastInMessage.id}/reply`, tp ? { template: { name: tp.name, language: tp.language }, confirm: true } : { text, confirm: true }), "Sent");
    setText(""); setTemplate("");
  }

  if (t.loading && !d) return <p className="p-5 text-sm text-ink-3">Loading…</p>;
  if (!d) return <p className="p-5 text-sm text-danger">{t.errorMessage ?? "Could not load the conversation."}</p>;
  const title = d.lead?.full_name ?? conv.name ?? (conv.handle ? `@${conv.handle}` : conv.phone ?? "Customer");
  const assignable = members.filter((m) => m.status === "active" && ["owner", "admin", "manager", "marketing", "salesperson"].includes(m.role));

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <Mark provider={d.provider} size={9} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-ink">{title}</p>
          <p className="text-xs text-ink-3">{d.name}{conv.handle ? ` · @${conv.handle}` : ""}{conv.phone ? ` · ${conv.phone}` : ""}</p>
        </div>
        {d.lead ? (
          <Link to={`/crm/leads/${d.lead.id}`} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100">
            Lead · {STATUS_LABELS[d.lead.status] ?? d.lead.status}
          </Link>
        ) : d.can_make_lead && lastInMessage ? (
          <Button size="sm" variant="secondary" icon={<UserPlus className="size-4" />} loading={busy === "lead"}
            onClick={() => void run("lead", () => api.post(`/additional/messages/${lastInMessage.id}/lead`), "Lead created")}>Make lead</Button>
        ) : null}
        {canAssignOthers ? (
          <Select className="w-auto" value={d.assigned_to ?? ""} aria-label="Assigned to" disabled={busy === "assign"}
            onChange={(e) => void run("assign", () => api.post("/additional/inbox/thread/assign", { provider: d.provider, conversation_id: d.conversation_id, user_id: e.target.value || null }), "Assignment saved")}>
            <option value="">Unassigned</option>
            {assignable.map((m) => <option key={m.user_id} value={m.user_id}>{m.profile?.full_name || m.profile?.email || "Team member"}</option>)}
          </Select>
        ) : !d.assigned_to ? (
          <Button size="sm" variant="secondary" icon={<UserCheck className="size-4" />} loading={busy === "assign"}
            onClick={() => void run("assign", () => api.post("/additional/inbox/thread/assign", { provider: d.provider, conversation_id: d.conversation_id, user_id: user?.id }), "Assigned to you")}>Take it</Button>
        ) : <Badge tone="neutral">{d.assigned_to === user?.id ? "Assigned to you" : people.get(d.assigned_to) ?? "Assigned"}</Badge>}
        <Button size="sm" variant="ghost" icon={<Mail className="size-4" />} title="Mark unread" aria-label="Mark unread"
          onClick={() => void run("unread", () => api.post("/additional/inbox/thread/read", { provider: d.provider, conversation_id: d.conversation_id, read: false }), "Marked unread")} />
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto bg-slate-50/60 px-4 py-4">
        {d.messages.map((m) => (
          <div key={m.id} className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow-xs ${m.direction === "out" ? "bg-brand-600 text-white" : "bg-white text-ink ring-1 ring-line"}`}>
              {m.channel_kind !== "message" ? <p className={`mb-0.5 text-[10px] font-bold uppercase tracking-wider ${m.direction === "out" ? "text-white/70" : "text-ink-3"}`}>{m.channel_kind}</p> : null}
              <p className="whitespace-pre-wrap break-words">{m.body}</p>
              <p className={`mt-1 text-[10px] ${m.direction === "out" ? "text-white/70" : "text-ink-3"}`}>{formatDateTime(m.sent_at)}{m.direction === "out" ? ` · ${m.status}` : ""}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-line p-3">
        {d.reply ? (
          windowOpen ? (
            <div className="space-y-2">
              <Textarea rows={3} value={text} maxLength={4096} placeholder="Write a reply…" onChange={(e) => setText(e.target.value)} />
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-ink-3">{hoursLeft !== null ? `${hoursLeft} h left in the ${d.reply.window_hours}-hour reply window.` : "Replies go out as the connected account."}</p>
                <Button size="sm" icon={<Send className="size-4" />} loading={busy === "send"} disabled={!text.trim()} onClick={() => void send()}>Send…</Button>
              </div>
            </div>
          ) : d.reply.templates ? (
            <div className="space-y-2">
              <p className="text-xs text-amber-700">The {d.reply.window_hours}-hour reply window has closed. Only an approved template can be sent now.</p>
              <div className="flex gap-2">
                <Select value={template} onChange={(e) => setTemplate(e.target.value)} disabled={!templates?.length}>
                  <option value="">{templates === null ? "Loading templates…" : templates.length ? "Choose an approved template…" : "No approved templates without fill-in fields"}</option>
                  {(templates ?? []).map((x) => <option key={`${x.name}|${x.language}`} value={`${x.name}|${x.language}`}>{x.name} ({x.language})</option>)}
                </Select>
                <Button size="sm" icon={<Send className="size-4" />} loading={busy === "send"} disabled={!template} onClick={() => void send()}>Send…</Button>
              </div>
            </div>
          ) : <p className="text-xs text-amber-700">The {d.reply.window_hours}-hour reply window has closed. The customer has to message again first.</p>
        ) : <p className="flex items-center gap-1.5 text-xs text-ink-3"><MailOpen className="size-3.5" /> {d.reply_note}</p>}
      </div>
    </>
  );
}

// ============================================================================ analytics
interface ChannelRow {
  provider: ChannelKey; name: string; connected: boolean; account: string | null; leads: number; leads_converted: number; leads_from_links: number;
  conversations: number; messages_in: number; messages_out: number; median_first_reply_minutes: number | null; posts_published: number;
  followers: number | null; ad_spend: number; ad_impressions: number; cost_per_lead: number | null;
}
interface AnalyticsData {
  days: number; channels: ChannelRow[];
  totals: { leads: number; leads_from_links: number; conversations: number; messages_in: number };
  daily: { date: string; count: number }[];
  top_posts: { id: string; provider: ChannelKey; body: string; url: string | null; leads: number }[];
}

const minutes = (m: number | null) => (m === null ? "—" : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`);

function AnalyticsView() {
  const [days, setDays] = useState(30);
  const q = useAsync<AnalyticsData>((signal) => api.get("/additional/analytics", { days }, { signal }), [days]);
  const d = q.data;
  const max = Math.max(1, ...(d?.daily ?? []).map((x) => x.count));
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <Select className="w-auto" value={String(days)} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          {[7, 30, 90, 180, 365].map((n) => <option key={n} value={n}>Last {n} days</option>)}
        </Select>
        <Button variant="ghost" size="sm" icon={<RefreshCw className={`size-4 ${q.loading ? "animate-spin" : ""}`} />} onClick={() => void q.refetch()}>Refresh</Button>
      </div>
      {q.errorMessage && !d ? <p className="text-sm text-danger">{q.errorMessage}</p> : null}
      {d ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[["Leads from these channels", d.totals.leads], ["Website leads via tracked links", d.totals.leads_from_links], ["Conversations started", d.totals.conversations], ["Customer messages", d.totals.messages_in]].map(([label, v]) => (
              <Card key={String(label)} className="p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-ink-3">{label}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{Number(v).toLocaleString()}</p>
              </Card>
            ))}
          </div>

          {d.daily.length ? (
            <Card className="p-4">
              <p className="mb-3 text-sm font-semibold text-ink">New leads per day</p>
              <div className="flex h-32 items-end gap-[3px]" role="img" aria-label="New leads per day">
                {d.daily.map((x) => (
                  <div key={x.date} className="group relative flex-1">
                    <div className="w-full rounded-t bg-brand-500" style={{ height: `${Math.max(4, (x.count / max) * 120)}px` }} />
                    <span className="pointer-events-none absolute -top-6 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-white group-hover:block">{x.date}: {x.count}</span>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}

          <Card className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-ink-3">
                <tr>
                  <th className="px-4 py-2">Channel</th><th className="px-3">Leads</th><th className="px-3">Converted</th><th className="px-3">Via links</th>
                  <th className="px-3">Conversations</th><th className="px-3">First reply (median)</th><th className="px-3">Posts</th><th className="px-3">Followers</th>
                  <th className="px-3">Ad spend</th><th className="px-3">Cost / lead</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {d.channels.length ? d.channels.map((r) => (
                  <tr key={r.provider}>
                    <td className="px-4 py-2"><span className="flex items-center gap-2"><Mark provider={r.provider} size={7} /><span><span className="font-medium text-ink">{r.name}</span>{r.account ? <span className="block text-xs text-ink-3">{r.account}</span> : null}</span></span></td>
                    <td className="px-3 tabular-nums">{r.leads}</td>
                    <td className="px-3 tabular-nums">{r.leads_converted}{r.leads ? <span className="text-xs text-ink-3"> ({Math.round((r.leads_converted / r.leads) * 100)}%)</span> : null}</td>
                    <td className="px-3 tabular-nums">{r.leads_from_links}</td>
                    <td className="px-3 tabular-nums">{r.conversations}</td>
                    <td className="px-3 tabular-nums">{minutes(r.median_first_reply_minutes)}</td>
                    <td className="px-3 tabular-nums">{r.posts_published}</td>
                    <td className="px-3 tabular-nums">{r.followers?.toLocaleString() ?? "—"}</td>
                    <td className="px-3 tabular-nums">{r.ad_spend ? r.ad_spend.toLocaleString() : "—"}</td>
                    <td className="px-3 tabular-nums">{r.cost_per_lead?.toLocaleString() ?? "—"}</td>
                  </tr>
                )) : <tr><td colSpan={10} className="px-4 py-6 text-center text-ink-3">Nothing yet for this period.</td></tr>}
              </tbody>
            </table>
            <p className="px-4 py-2 text-[11px] text-ink-3">Ad spend is in each ad account's own currency, from the last Sync. "Via links" counts website-form leads that arrived through a tracked link in a post. Cost / lead = ad spend ÷ leads from that channel.</p>
          </Card>

          {d.top_posts.length ? (
            <Card className="p-4">
              <p className="mb-2 text-sm font-semibold text-ink">Posts that brought website leads</p>
              <ul className="divide-y divide-line">
                {d.top_posts.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 py-2 text-sm">
                    <Mark provider={p.provider} size={7} />
                    <span className="min-w-0 flex-1 truncate text-ink-2">{p.body || "(no text)"}</span>
                    <Badge tone="success">{p.leads} lead{p.leads === 1 ? "" : "s"}</Badge>
                    {p.url ? <a href={p.url} target="_blank" rel="noreferrer" className="text-xs text-ink-3 hover:text-ink">Open</a> : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      ) : q.loading ? <p className="text-sm text-ink-3">Loading…</p> : null}
    </div>
  );
}
