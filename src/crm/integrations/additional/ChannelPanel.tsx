// One Additional Channel opened from its card: publish (with an explicit confirmation), recent posts, mentions and
// replies (each can become a CRM lead through the existing lead service), reviews with replies, daily numbers, and the
// location / board in use. Everything is read from and sent through the BI server.
import { useState } from "react";
import { Copy, ExternalLink, Pause, Play, Reply, Send, Star, UserPlus, Wallet } from "lucide-react";
import { api } from "../../lib/api";
import { useAsync } from "../../lib/hooks";
import { useToast } from "../../providers/ToastProvider";
import { formatDateTime } from "../../lib/format";
import { Modal } from "../../components/ui/Modal";
import { Button, Field, Input, Select, Textarea } from "../../components/ui/primitives";
import type { ChannelState } from "./registry";

interface PublishFields { title?: boolean; text?: boolean; link?: boolean; image_url?: boolean; image_required?: boolean; schedule?: boolean; max_text?: number; account_kind?: string; account_label?: string }
interface Account { id: string; kind: string; external_id: string; name: string | null; is_selected: boolean }
interface Post { id: string; body: string; url: string | null; status: string; published_at: string | null; error: string | null; created_at: string }
interface Message { id: string; conversation_id: string; channel_kind: string; direction: "in" | "out"; status: string; author_name: string | null; author_handle: string | null; contact_phone: string | null; body: string; sent_at: string; lead_id: string | null }
interface Review { id: string; reviewer_name: string | null; rating: number | null; comment: string | null; reply: string | null; review_time: string | null }
interface Metric { object_type: string; object_id: string; metric_date: string; metrics: Record<string, number> }
interface Detail {
  publish_fields: PublishFields | null; accounts: Account[]; posts: Post[]; messages: Message[]; reviews: Review[]; metrics: Metric[];
  reply: { window_hours: number | null; templates: boolean } | null;
  webhook: { url: string; note: string | null } | null;
}
interface Template { name: string; language: string; category: string }

type Tab = "publish" | "posts" | "messages" | "reviews" | "numbers" | "ads";
interface Campaign { id: string; account_id: string; account_name: string; name: string; status: string; objective: string | null; daily_budget: number | null; currency: string | null; last_30_days: Record<string, number> | null }
interface AdsSignIn { connected: boolean; name: string | null; keys_missing: string[] }
interface AdsData { accounts: { id: string; name: string; currency: string | null }[]; campaigns: Campaign[]; manage: string; sign_in?: AdsSignIn | null }
const usable = (s: string | undefined) => s === "connected" || s === "supported";
const label = (k: string) => k.replace(/^business_/, "").replace(/_/g, " ").toLowerCase();

export function ChannelPanel({ channel, canManage, onClose, onChanged }: { channel: ChannelState; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const q = useAsync<Detail>((signal) => api.get(`/additional/channels/${channel.provider}/detail`, undefined, { signal }), [channel.provider]);
  const d = q.data;
  const caps = channel.capabilities;
  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: "publish", label: "Publish", show: canManage && usable(caps.publish) },
    { key: "posts", label: "Posts", show: caps.publish !== "not_supported" },
    { key: "messages", label: usable(caps.messaging) ? "Messages" : "Mentions & replies", show: usable(caps.interactions) || usable(caps.messaging) },
    { key: "reviews", label: "Reviews", show: usable(caps.reviews) },
    { key: "numbers", label: "Numbers", show: usable(caps.analytics) },
    { key: "ads", label: "Ads", show: usable(caps.ads_report) },
  ];
  const visible = tabs.filter((t) => t.show);
  const [tab, setTab] = useState<Tab>(visible[0]?.key ?? "posts");
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(key);
    try { await fn(); toast.success(ok); await q.refetch(); onChanged(); }
    catch (e) { toast.fromError(e, "That did not work"); }
    finally { setBusy(null); }
  }

  const fields = d?.publish_fields ?? null;
  const kindAccounts = fields?.account_kind ? (d?.accounts ?? []).filter((a) => a.kind === fields.account_kind) : [];

  return (
    <Modal open onClose={onClose} size="lg" title={channel.name} description={channel.account_name ? `Connected as ${channel.account_name}` : undefined}>
      <div className="space-y-4">
        {kindAccounts.length > 0 ? (
          <Field label={`${fields?.account_label ?? "Account"} in use`}>
            <Select className="w-auto" value={kindAccounts.find((a) => a.is_selected)?.id ?? ""} disabled={!canManage || busy === "select"}
              onChange={(e) => void run("select", () => api.post(`/additional/channels/${channel.provider}/accounts/${e.target.value}/select`), "Saved")}>
              {kindAccounts.map((a) => <option key={a.id} value={a.id}>{a.name ?? a.external_id}</option>)}
            </Select>
          </Field>
        ) : null}

        <div className="flex flex-wrap gap-1 border-b border-line">
          {visible.map((t) => (
            <button key={t.key} type="button" onClick={() => setTab(t.key)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === t.key ? "border-brand-600 text-ink" : "border-transparent text-ink-3 hover:text-ink"}`}>
              {t.label}
            </button>
          ))}
        </div>

        {d?.webhook && canManage ? (
          <div className="rounded-xl bg-slate-50 p-3 text-xs text-ink-2 ring-1 ring-line">
            <p className="font-semibold text-ink">Webhook address</p>
            <p className="mt-1 flex items-center gap-2 break-all font-mono">{d.webhook.url}
              <button type="button" className="shrink-0 text-ink-3 hover:text-ink" title="Copy" onClick={() => { void navigator.clipboard?.writeText(d.webhook?.url ?? ""); toast.success("Copied"); }}><Copy className="size-3.5" /></button>
            </p>
            {d.webhook.note ? <p className="mt-1">{d.webhook.note}</p> : null}
          </div>
        ) : null}

        {q.loading && !d ? <p className="text-sm text-ink-3">Loading…</p> : null}
        {q.errorMessage && !d ? <p className="text-sm text-danger">{q.errorMessage}</p> : null}

        {d && tab === "publish" && fields ? <PublishForm channel={channel} fields={fields} accounts={kindAccounts} onDone={() => { void q.refetch(); onChanged(); }} /> : null}

        {d && tab === "posts" ? (
          d.posts.length ? (
            <ul className="divide-y divide-line">
              {d.posts.map((p) => (
                <li key={p.id} className="py-2 text-sm">
                  <p className="whitespace-pre-wrap text-ink">{p.body || <span className="text-ink-3">(no text)</span>}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-3">
                    <span>{formatDateTime(p.published_at ?? p.created_at)}</span>
                    <span className={p.status === "failed" ? "text-danger" : ""}>{p.status}</span>
                    {p.error ? <span className="text-danger">{p.error}</span> : null}
                    {p.url ? <a href={p.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-ink">Open <ExternalLink className="size-3" /></a> : null}
                  </p>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-ink-3">No posts yet. Press Sync on the card to load recent ones.</p>
        ) : null}

        {d && tab === "messages" ? (
          d.messages.length ? (
            <ul className="divide-y divide-line">
              {d.messages.map((m) => m.direction === "out" ? (
                <li key={m.id} className="py-2 pl-10 text-sm">
                  <div className="rounded-xl bg-brand-50 px-3 py-2 ring-1 ring-brand-100">
                    <p className="text-xs text-ink-3"><span className="font-semibold text-ink">You</span> · {formatDateTime(m.sent_at)} · {m.status}</p>
                    <p className="mt-0.5 whitespace-pre-wrap text-ink">{m.body}</p>
                  </div>
                </li>
              ) : (
                <li key={m.id} className="flex items-start gap-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-ink-3">
                      <span className="font-semibold text-ink">{m.author_name ?? (m.author_handle ? `@${m.author_handle}` : m.contact_phone ?? "Someone")}</span>
                      {m.author_name && m.author_handle ? ` @${m.author_handle}` : ""}{m.contact_phone && m.author_name ? ` · ${m.contact_phone}` : ""} · {m.channel_kind} · {formatDateTime(m.sent_at)}
                    </p>
                    <p className="mt-0.5 whitespace-pre-wrap text-ink">{m.body}</p>
                    {d.reply && canManage ? <ReplyBox channel={channel} message={m} messages={d.messages} reply={d.reply} onDone={() => { void q.refetch(); onChanged(); }} /> : null}
                  </div>
                  {m.lead_id ? <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">Lead</span>
                    : usable(caps.leads) ? (
                      <Button size="sm" variant="secondary" icon={<UserPlus className="size-4" />} loading={busy === m.id}
                        onClick={() => void run(m.id, () => api.post(`/additional/messages/${m.id}/lead`), "Lead created")}>Make lead</Button>
                    ) : null}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-ink-3">{usable(caps.messaging) ? "No messages yet. They appear here as customers write to you." : "No mentions or replies yet. Press Sync on the card to check."}</p>
        ) : null}

        {d && tab === "reviews" ? (
          d.reviews.length ? (
            <ul className="divide-y divide-line">
              {d.reviews.map((r) => <ReviewRow key={r.id} review={r} channel={channel} canManage={canManage} onDone={() => void q.refetch()} />)}
            </ul>
          ) : <p className="text-sm text-ink-3">No reviews loaded. Press Sync on the card.</p>
        ) : null}

        {d && tab === "numbers" ? <Numbers metrics={d.metrics} /> : null}
        {tab === "ads" ? <AdsTab channel={channel} canManage={canManage} /> : null}
      </div>
    </Modal>
  );
}

function AdsTab({ channel, canManage }: { channel: ChannelState; canManage: boolean }) {
  const toast = useToast();
  const q = useAsync<AdsData>((signal) => api.get(`/additional/channels/${channel.provider}/ads`, undefined, { signal }), [channel.provider]);
  const [busy, setBusy] = useState<string | null>(null);
  const [budgetFor, setBudgetFor] = useState<Campaign | null>(null);
  const [budget, setBudget] = useState("");
  const manage = q.data?.manage;
  const mayChange = canManage && usable(manage);
  const money = (v: number | null | undefined, cur: string | null) => (v === null || v === undefined ? "—" : `${cur ?? ""} ${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`.trim());

  async function change(c: Campaign, action: "pause" | "activate" | "budget", daily?: number) {
    const what = action === "pause" ? `PAUSE "${c.name}"` : action === "activate" ? `START "${c.name}" (it will begin spending)` : `change the daily budget of "${c.name}" from ${money(c.daily_budget, c.currency)} to ${money(daily ?? null, c.currency)}`;
    if (!window.confirm(`${channel.name}: ${what}? This takes effect on the ad platform at once.`)) return;
    setBusy(c.id);
    try {
      await api.post(`/additional/channels/${channel.provider}/ads/campaigns/${c.id}`, {
        action, daily_budget: daily, account_id: c.account_id, campaign_name: c.name, previous: action === "budget" ? c.daily_budget : c.status, confirm: true,
      });
      toast.success("Changed on the ad platform"); setBudgetFor(null); await q.refetch();
    } catch (e) { toast.fromError(e, "The change was not made"); }
    finally { setBusy(null); }
  }

  // X Ads: a separate sign-in, because X only offers its Ads API through OAuth 1.0a
  async function adsSignIn() {
    setBusy("sign-in");
    try {
      const r = await api.post<{ authorize_url: string }>(`/additional/channels/${channel.provider}/ads/sign-in`, { return_origin: window.location.origin });
      if (!r?.authorize_url) throw new Error("The server did not return a sign-in address.");
      window.location.assign(r.authorize_url);
    } catch (e) { toast.fromError(e, `Could not sign in to ${channel.name} Ads`); setBusy(null); }
  }
  async function adsSignOut() {
    if (!window.confirm(`Sign out of ${channel.name} Ads? The stored ads sign-in is removed; the ${channel.name} connection itself stays.`)) return;
    setBusy("sign-out");
    try { await api.post(`/additional/channels/${channel.provider}/ads/sign-out`); toast.success("Signed out of ads"); await q.refetch(); }
    catch (e) { toast.fromError(e, "Could not sign out"); }
    finally { setBusy(null); }
  }

  if (q.loading && !q.data) return <p className="text-sm text-ink-3">Loading campaigns…</p>;
  if (q.errorMessage && !q.data) return <p className="text-sm text-danger">{q.errorMessage}</p>;
  const signIn = q.data?.sign_in;
  if (signIn && !signIn.connected) {
    return (
      <div className="space-y-2 rounded-xl bg-slate-50 p-4 ring-1 ring-line">
        <p className="text-sm font-medium text-ink">Sign in to {channel.name} Ads</p>
        <p className="text-xs text-ink-3">{channel.name} only opens its Ads API through a separate sign-in. Sign in with an account that has access to your ad accounts; the {channel.name} connection used for posts and mentions is not changed.</p>
        {signIn.keys_missing.length ? <p className="text-xs text-amber-800">A BI Super Admin must first add the ads app keys: {signIn.keys_missing.join(", ")}.</p> : null}
        {canManage
          ? <Button size="sm" loading={busy === "sign-in"} disabled={signIn.keys_missing.length > 0} onClick={() => void adsSignIn()}>Sign in to {channel.name} Ads</Button>
          : <p className="text-xs text-ink-3">Owners, admins and Marketing Managers can sign in.</p>}
      </div>
    );
  }
  const list = q.data?.campaigns ?? [];
  return (
    <div className="space-y-3">
      {signIn ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
          <span>Signed in to {channel.name} Ads{signIn.name ? ` as @${signIn.name}` : ""}.</span>
          {canManage ? <Button size="sm" variant="ghost" loading={busy === "sign-out"} onClick={() => void adsSignOut()}>Sign out of ads</Button> : null}
        </div>
      ) : null}
      {!mayChange ? (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200">
          {manage === "approval_required" ? `Read only: ${channel.name} must approve ads management for this app before campaigns can be paused, started or re-budgeted here.`
            : manage === "permission_missing" ? "Read only: reconnect and allow ads management to change campaigns."
            : !canManage ? "Read only: campaigns are changed by owners, admins and Marketing Managers."
            : "Read only."}
        </p>
      ) : null}
      {list.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-ink-3">
              <tr><th className="py-2 pr-3">Campaign</th><th className="pr-3">Status</th><th className="pr-3">Daily budget</th><th className="pr-3">Spend (30 d)</th><th className="pr-3">Impressions</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.map((c) => (
                <tr key={c.id}>
                  <td className="py-2 pr-3"><p className="font-medium text-ink">{c.name}</p><p className="text-xs text-ink-3">{c.account_name}{c.objective ? ` · ${c.objective.toLowerCase().replace(/_/g, " ")}` : ""}</p></td>
                  <td className="pr-3 text-xs">{c.status.toLowerCase()}</td>
                  <td className="pr-3 tabular-nums">{money(c.daily_budget, c.currency)}</td>
                  <td className="pr-3 tabular-nums">{money(c.last_30_days?.spend ?? null, c.currency)}</td>
                  <td className="pr-3 tabular-nums">{c.last_30_days?.impressions?.toLocaleString() ?? "—"}</td>
                  <td className="whitespace-nowrap text-right">
                    {mayChange ? (
                      <span className="inline-flex gap-1">
                        {c.status === "ACTIVE"
                          ? <Button size="sm" variant="secondary" icon={<Pause className="size-4" />} loading={busy === c.id} onClick={() => void change(c, "pause")}>Pause</Button>
                          : c.status === "PAUSED" ? <Button size="sm" variant="secondary" icon={<Play className="size-4" />} loading={busy === c.id} onClick={() => void change(c, "activate")}>Start</Button> : null}
                        <Button size="sm" variant="ghost" icon={<Wallet className="size-4" />} onClick={() => { setBudgetFor(c); setBudget(c.daily_budget ? String(c.daily_budget) : ""); }}>Budget</Button>
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="text-sm text-ink-3">No campaigns found in the connected ad accounts.</p>}
      {budgetFor ? (
        <div className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3 ring-1 ring-line">
          <Field label={`Daily budget for "${budgetFor.name}" (${budgetFor.currency ?? ""})`}>
            <Input type="number" min="1" step="0.01" className="w-40" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </Field>
          <Button size="sm" variant="ghost" onClick={() => setBudgetFor(null)}>Cancel</Button>
          <Button size="sm" loading={busy === budgetFor.id} disabled={!(Number(budget) > 0)} onClick={() => void change(budgetFor, "budget", Number(budget))}>Save budget…</Button>
        </div>
      ) : null}
      <p className="text-[11px] text-ink-3">Spend and impressions come from the last Sync. New campaigns are created on the ad platform itself.</p>
    </div>
  );
}

function ReplyBox({ channel, message, messages, reply, onDone }: {
  channel: ChannelState; message: Message; messages: Message[]; reply: { window_hours: number | null; templates: boolean }; onDone: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [template, setTemplate] = useState("");
  const [busy, setBusy] = useState(false);
  const lastIn = messages.filter((m) => m.conversation_id === message.conversation_id && m.direction === "in")
    .reduce((t, m) => Math.max(t, new Date(m.sent_at).getTime()), 0);
  const windowOpen = !reply.window_hours || Date.now() - lastIn < reply.window_hours * 3600000;
  const hoursLeft = reply.window_hours ? Math.max(0, Math.floor((lastIn + reply.window_hours * 3600000 - Date.now()) / 3600000)) : null;

  async function start() {
    setOpen(true);
    if (!windowOpen && reply.templates && templates === null) {
      try { const r = await api.get<{ templates: Template[] }>(`/additional/channels/${channel.provider}/templates`); setTemplates(r?.templates ?? []); }
      catch (e) { toast.fromError(e, "Could not load templates"); setTemplates([]); }
    }
  }
  async function send() {
    const t = templates?.find((x) => `${x.name}|${x.language}` === template);
    const who = message.author_name ?? message.contact_phone ?? "this customer";
    if (!window.confirm(`Send this ${t ? `template (${t.name})` : "message"} to ${who} on ${channel.name}?`)) return;
    setBusy(true);
    try {
      await api.post(`/additional/messages/${message.id}/reply`, t ? { template: { name: t.name, language: t.language }, confirm: true } : { text, confirm: true });
      toast.success("Sent"); setOpen(false); setText(""); setTemplate(""); onDone();
    } catch (e) { toast.fromError(e, "Could not send"); }
    finally { setBusy(false); }
  }

  if (!open) {
    return (
      <button type="button" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline" onClick={() => void start()}>
        <Reply className="size-3" /> Reply{windowOpen && hoursLeft !== null ? ` (${hoursLeft} h left to reply freely)` : ""}
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      {windowOpen ? (
        <Textarea rows={3} value={text} maxLength={4096} onChange={(e) => setText(e.target.value)} placeholder="Write a reply…" />
      ) : reply.templates ? (
        <>
          <p className="text-xs text-amber-700">The {reply.window_hours}-hour reply window has closed. Only an approved template can be sent now.</p>
          {templates === null ? <p className="text-xs text-ink-3">Loading templates…</p> : templates.length ? (
            <Select value={template} onChange={(e) => setTemplate(e.target.value)}>
              <option value="">Choose an approved template…</option>
              {templates.map((t) => <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>{t.name} ({t.language}, {t.category.toLowerCase()})</option>)}
            </Select>
          ) : <p className="text-xs text-ink-3">No approved templates without fill-in fields were found.</p>}
        </>
      ) : (
        <p className="text-xs text-amber-700">The {reply.window_hours}-hour reply window has closed. The customer has to message again first.</p>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        {windowOpen || reply.templates ? (
          <Button size="sm" icon={<Send className="size-4" />} loading={busy} disabled={windowOpen ? !text.trim() : !template} onClick={() => void send()}>Send…</Button>
        ) : null}
      </div>
    </div>
  );
}

function PublishForm({ channel, fields, accounts, onDone }: { channel: ChannelState; fields: PublishFields; accounts: Account[]; onDone: () => void }) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [image, setImage] = useState("");
  const [title, setTitle] = useState("");
  const [account, setAccount] = useState(accounts.find((a) => a.is_selected)?.id ?? accounts[0]?.id ?? "");
  const [when, setWhen] = useState("");
  const [track, setTrack] = useState(true);
  const [utmCampaign, setUtmCampaign] = useState("");
  const [busy, setBusy] = useState(false);
  const length = text.length + (link && (channel.provider === "x" || channel.provider === "threads") ? link.length + 1 : 0);
  const over = fields.max_text ? length > fields.max_text : false;

  async function publish() {
    const where = accounts.find((a) => a.id === account)?.name;
    const at = when ? new Date(when) : null;
    if (!window.confirm(at
      ? `Schedule this on ${channel.name} for ${at.toLocaleString()}? ${channel.name} will publish it publicly then.`
      : `Publish this to ${channel.name}${where ? ` (${where})` : ""} now? It will be public on the platform.`)) return;
    setBusy(true);
    try {
      const r = await api.post<{ url: string | null }>(`/additional/channels/${channel.provider}/publish`, {
        text, link: link || undefined, image_url: image || undefined, title: title || undefined, account_id: account || undefined, scheduled_at: at ? at.toISOString() : undefined,
        track_link: link ? track : undefined, utm_campaign: link && track && utmCampaign ? utmCampaign : undefined, confirm: true,
      });
      toast.success(at ? `Scheduled on ${channel.name}` : `Published to ${channel.name}`, r?.url ?? undefined);
      setText(""); setLink(""); setImage(""); setTitle(""); setWhen("");
      onDone();
    } catch (e) { toast.fromError(e, "Could not publish"); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-3">
      {fields.account_kind ? (
        <Field label={fields.account_label ?? "Account"} required>
          {accounts.length ? (
            <Select value={account} onChange={(e) => setAccount(e.target.value)}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name ?? a.external_id}</option>)}
            </Select>
          ) : <p className="text-sm text-ink-3">None loaded yet. Press Sync on the card first.</p>}
        </Field>
      ) : null}
      {fields.title ? <Field label="Title"><Input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} /></Field> : null}
      <Field label="Text" hint={fields.max_text ? `${length} / ${fields.max_text}` : undefined} error={over ? `At most ${fields.max_text} characters.` : null}>
        <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} invalid={over} />
      </Field>
      {fields.link ? <Field label="Link (optional)"><Input value={link} placeholder="https://" onChange={(e) => setLink(e.target.value)} /></Field> : null}
      {fields.link && link ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="inline-flex items-center gap-2 text-ink-2">
            <input type="checkbox" checked={track} onChange={(e) => setTrack(e.target.checked)} /> Track leads from this link
          </label>
          {track ? <Input className="w-56" placeholder="Campaign name (optional)" value={utmCampaign} maxLength={60} onChange={(e) => setUtmCampaign(e.target.value)} /> : null}
          {track ? <span className="w-full text-xs text-ink-3">Adds utm tags to the link, so website-form leads that come through it are counted for this post in Channel analytics.</span> : null}
        </div>
      ) : null}
      {fields.image_url ? (
        <Field label={fields.image_required ? "Image address" : "Image address (optional)"} required={fields.image_required} hint="A public https:// link to a JPG or PNG.">
          <Input value={image} placeholder="https://" onChange={(e) => setImage(e.target.value)} />
        </Field>
      ) : null}
      {fields.schedule ? (
        <Field label="Publish at (optional)" hint="Leave empty to publish now. At least a few minutes ahead.">
          <Input type="datetime-local" className="w-auto" value={when} onChange={(e) => setWhen(e.target.value)} />
        </Field>
      ) : null}
      <div className="flex justify-end">
        <Button icon={<Send className="size-4" />} loading={busy} onClick={() => void publish()}
          disabled={over || (!text.trim() && !image.trim()) || (fields.image_required && !image.trim()) || (!!fields.account_kind && !account)}>
          {when ? "Schedule…" : "Publish…"}
        </Button>
      </div>
    </div>
  );
}

function ReviewRow({ review, channel, canManage, onDone }: { review: Review; channel: ChannelState; canManage: boolean; onDone: () => void }) {
  const toast = useToast();
  const [reply, setReply] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  async function send() {
    if (!window.confirm("Post this reply publicly on Google?")) return;
    setBusy(true);
    try {
      await api.post(`/additional/channels/${channel.provider}/reviews/${review.id}/reply`, { comment: reply, confirm: true });
      toast.success("Reply posted"); setOpen(false); setReply(""); onDone();
    } catch (e) { toast.fromError(e, "Could not post the reply"); }
    finally { setBusy(false); }
  }
  return (
    <li className="py-3 text-sm">
      <p className="flex items-center gap-2 text-xs text-ink-3">
        <span className="font-semibold text-ink">{review.reviewer_name ?? "A customer"}</span>
        {review.rating ? <span className="inline-flex items-center gap-0.5 text-amber-600">{review.rating}<Star className="size-3 fill-current" /></span> : null}
        <span>{formatDateTime(review.review_time)}</span>
      </p>
      {review.comment ? <p className="mt-1 whitespace-pre-wrap text-ink">{review.comment}</p> : null}
      {review.reply ? <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-ink-2"><span className="font-semibold">Your reply: </span>{review.reply}</p> : null}
      {canManage && usable(channel.capabilities.reviews) ? (
        open ? (
          <div className="mt-2 space-y-2">
            <Textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} maxLength={4000} />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button size="sm" loading={busy} disabled={!reply.trim()} onClick={() => void send()}>Post reply…</Button>
            </div>
          </div>
        ) : <button type="button" className="mt-1 text-xs font-semibold text-brand-700 hover:underline" onClick={() => { setReply(review.reply ?? ""); setOpen(true); }}>{review.reply ? "Edit reply" : "Reply"}</button>
      ) : null}
    </li>
  );
}

/** Account / location figures: the latest day and the 30-day total for each number the platform reported. */
function Numbers({ metrics }: { metrics: Metric[] }) {
  const own = metrics.filter((m) => m.object_type === "account" || m.object_type === "location");
  if (!own.length) return <p className="text-sm text-ink-3">No numbers yet. Press Sync on the card.</p>;
  const latest = own[own.length - 1];
  const totals: Record<string, number> = {};
  for (const m of own) for (const [k, v] of Object.entries(m.metrics || {})) if (typeof v === "number") totals[k] = (totals[k] ?? 0) + v;
  const cumulative = new Set(["followers_count", "following_count", "tweet_count", "listed_count", "like_count", "media_count"]);
  const keys = Object.keys(totals);
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {keys.map((k) => (
        <div key={k} className="rounded-xl bg-slate-50 p-3 ring-1 ring-line">
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-3">{label(k)}</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-ink">{(cumulative.has(k) ? Number(latest.metrics[k] ?? 0) : totals[k]).toLocaleString()}</p>
          <p className="text-[11px] text-ink-3">{cumulative.has(k) ? `as of ${latest.metric_date}` : "last 30 days"}</p>
        </div>
      ))}
    </div>
  );
}
