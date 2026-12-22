// Automations: "when this happens (and it matches), do these things". The rules run inside the database the moment a
// lead arrives or changes stage, whichever way it came in (platform webhook, import, typed in); "not contacted for N
// hours" and "follow-up overdue" are checked every 15 minutes while someone has the CRM open, and once a day by the
// server. WhatsApp / e-mail actions queue a message that the server sends once per rule and lead (never twice).
// Every run is written to the history, including skips and failures.
import { PageGuide } from "../components/ui/PageGuide";
import { useMemo, useState } from "react";
import { History, Mail, Pencil, Plus, RotateCcw, Trash2, Workflow, X } from "lucide-react";
import { api, listOf } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { LEAD_PRIORITIES, PRIORITY_LABELS, STATUS_LABELS, statusOptions, type LeadStatus } from "../lib/types";
import { PageHeader } from "../components/ui/pagebits";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, Select, TableSkeleton, Textarea } from "../components/ui/primitives";
import { Modal, ConfirmDialog } from "../components/ui/Modal";
import { NotReadyNotice, PLATFORM_META } from "../components/socialhub";
import { formatDateTime, formatRelative } from "../lib/format";

type Trigger = "lead_created" | "status_changed" | "lead_uncontacted" | "duplicate_lead" | "follow_up_overdue";
type Action = "assign_to" | "assign_round_robin" | "create_follow_up" | "notify_assignee" | "notify_managers" | "set_priority" | "add_tag" | "record_revenue"
  | "send_whatsapp" | "send_email";
type ActionConfig = {
  user_id?: string; user_ids?: string[]; title?: string; type?: string; due_hours?: number; priority?: string; tag?: string; message?: string;
  template_name?: string; template_language?: string; subject?: string; body?: string;
};
interface ExtraAction { action_type: Action; action_config: ActionConfig }

interface Rule {
  id: string;
  name: string;
  trigger_type: Trigger;
  conditions: { sources?: string[]; to_status?: string; hours?: number };
  action_type: Action;
  action_config: ActionConfig;
  extra_actions?: ExtraAction[];
  is_active: boolean;
  run_count: number;
  last_run_at: string | null;
  created_at: string;
}
interface Log { id: string; rule_id: string | null; rule_name: string | null; lead_id: string | null; status: "success" | "skipped" | "failed"; message: string | null; created_at: string }
interface Member { user_id: string; role: string; profile?: { full_name?: string | null; email?: string | null } | null }
interface OutboxRow {
  id: string; rule_name: string | null; lead_id: string | null; channel: "whatsapp" | "email"; recipient: string; template_name: string | null;
  subject: string | null; status: "queued" | "sending" | "sent" | "failed" | "cancelled"; attempts: number; error: string | null; created_at: string; sent_at: string | null;
}
interface WaTemplate { name: string; language: string; category?: string }

const TRIGGERS: Record<Trigger, string> = {
  lead_created: "A new lead arrives",
  status_changed: "A lead moves to a stage",
  lead_uncontacted: "A lead is not contacted in time",
  duplicate_lead: "A duplicate lead arrives",
  follow_up_overdue: "A follow-up is overdue",
};
const ACTIONS: Record<Action, string> = {
  assign_to: "Assign it to a salesperson",
  assign_round_robin: "Assign in turn (round robin)",
  create_follow_up: "Create a follow-up task",
  notify_assignee: "Notify the salesperson",
  notify_managers: "Notify the sales managers",
  set_priority: "Set the priority",
  add_tag: "Add a tag",
  record_revenue: "Record the conversion revenue",
  send_whatsapp: "Send a WhatsApp template",
  send_email: "Send an e-mail",
};
const V2_TRIGGERS: Trigger[] = ["follow_up_overdue"];
const V2_ACTIONS: Action[] = ["send_whatsapp", "send_email"];
const MAX_EXTRA = 5;
const SOURCES = ["facebook", "instagram", "linkedin", "google_ads", "youtube", "website_form"];

const TEMPLATES: { label: string; rule: Partial<Rule> }[] = [
  { label: "Facebook lead → assign to a salesperson", rule: { name: "Assign Facebook leads", trigger_type: "lead_created", conditions: { sources: ["facebook"] }, action_type: "assign_round_robin", action_config: { user_ids: [] } } },
  { label: "Instagram lead → follow-up task", rule: { name: "Follow up Instagram leads", trigger_type: "lead_created", conditions: { sources: ["instagram"] }, action_type: "create_follow_up", action_config: { type: "call", due_hours: 4 } } },
  { label: "Not contacted in 24 h → notify salesperson", rule: { name: "Uncontacted for 24 hours", trigger_type: "lead_uncontacted", conditions: { hours: 24 }, action_type: "notify_assignee", action_config: {} } },
  { label: "Qualified → notify sales managers", rule: { name: "Lead qualified", trigger_type: "status_changed", conditions: { to_status: "qualified" }, action_type: "notify_managers", action_config: {} } },
  { label: "Won → record revenue", rule: { name: "Record revenue on won", trigger_type: "status_changed", conditions: { to_status: "converted" }, action_type: "record_revenue", action_config: {} } },
  { label: "New lead → assign + WhatsApp welcome", rule: { name: "Welcome new leads", trigger_type: "lead_created", conditions: {}, action_type: "assign_round_robin", action_config: { user_ids: [] }, extra_actions: [{ action_type: "send_whatsapp", action_config: { template_language: "en" } }] } },
  { label: "Follow-up overdue 2 h → remind + tell managers", rule: { name: "Overdue follow-ups", trigger_type: "follow_up_overdue", conditions: { hours: 2 }, action_type: "notify_assignee", action_config: { message: "Your follow-up with {name} is overdue." }, extra_actions: [{ action_type: "notify_managers", action_config: { message: "{name}: a follow-up is 2 hours overdue." } }] } },
  { label: "Duplicate → flag for review", rule: { name: "Flag duplicates", trigger_type: "duplicate_lead", conditions: {}, action_type: "add_tag", action_config: { tag: "duplicate-review" } } },
];

const blank = (): Partial<Rule> => ({ name: "", trigger_type: "lead_created", conditions: {}, action_type: "create_follow_up", action_config: {}, extra_actions: [], is_active: true });

const OUTBOX_TONE: Record<OutboxRow["status"], "success" | "danger" | "neutral" | "info" | "warning"> = {
  sent: "success", failed: "danger", queued: "info", sending: "info", cancelled: "neutral",
};

export default function Automations() {
  const { currentCompany, role } = useAuth();
  const toast = useToast();
  const canManage = can(role, PERMISSIONS.AUTOMATION_MANAGE);
  const [view, setView] = useState<"rules" | "history" | "messages">("rules");
  const [editing, setEditing] = useState<Partial<Rule> | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<Rule | null>(null);

  const rules = useAsync<{ ready: boolean; v2?: boolean; data: Rule[] }>((signal) => api.get("/automations", undefined, { signal }), [currentCompany?.id]);
  const logs = useAsync<{ ready: boolean; data: Log[] }>((signal) => api.get("/automations/logs", undefined, { signal }), [currentCompany?.id, view], { enabled: view === "history" });
  const outbox = useAsync<{ ready: boolean; data: OutboxRow[] }>((signal) => api.get("/automations/outbox", undefined, { signal }), [currentCompany?.id, view], { enabled: view === "messages" });
  const v2 = rules.data?.v2 === true;
  const usesWhatsapp = !!editing && [editing.action_type, ...(editing.extra_actions ?? []).map((x) => x.action_type)].includes("send_whatsapp");
  const templates = useAsync<{ templates: WaTemplate[] }>(
    (signal) => api.get("/additional/channels/whatsapp/templates", undefined, { signal }),
    [currentCompany?.id, usesWhatsapp],
    { enabled: usesWhatsapp && can(role, PERMISSIONS.INTEGRATION_MANAGE) },
  );
  const members = useAsync<{ data: Member[] }>((signal) => api.get("/members", undefined, { signal }), [currentCompany?.id], { enabled: canManage });
  const people = useMemo(() => (listOf(members.data)).filter((m) => m.role !== "viewer"), [members.data]);
  const nameOf = (id?: string) => { const p = people.find((m) => m.user_id === id); return p?.profile?.full_name || p?.profile?.email || "Someone"; };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const body = {
        name: editing.name, trigger_type: editing.trigger_type, conditions: editing.conditions ?? {}, action_type: editing.action_type,
        action_config: editing.action_config ?? {}, is_active: editing.is_active ?? true,
        // before the v2 SQL the column does not exist: only send it when there is something in it
        ...(v2 || (editing.extra_actions ?? []).length ? { extra_actions: editing.extra_actions ?? [] } : {}),
      };
      if (editing.id) await api.patch(`/automations/${editing.id}`, body); else await api.post("/automations", body);
      toast.success(editing.id ? "Rule saved" : "Rule created");
      setEditing(null);
      await rules.refetch();
    } catch (e) {
      toast.fromError(e, "Could not save the rule");
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (r: Rule) => {
    try { await api.patch(`/automations/${r.id}`, { is_active: !r.is_active }); await rules.refetch(); }
    catch (e) { toast.fromError(e, "Could not change the rule"); }
  };

  const remove = async () => {
    if (!deleting) return;
    try { await api.delete(`/automations/${deleting.id}`); toast.success("Rule deleted"); setDeleting(null); await rules.refetch(); }
    catch (e) { toast.fromError(e, "Could not delete the rule"); }
  };

  const describeAction = (type: Action | undefined, a: ActionConfig) =>
    type === "assign_to" ? `assign to ${nameOf(a.user_id)}`
      : type === "assign_round_robin" ? `assign in turn to ${(a.user_ids ?? []).length} people`
        : type === "create_follow_up" ? `create a ${a.type || "call"} follow-up due in ${a.due_hours ?? 24} h`
          : type === "set_priority" ? `set priority ${PRIORITY_LABELS[(a.priority || "high") as keyof typeof PRIORITY_LABELS]}`
            : type === "add_tag" ? `tag "${a.tag || "review"}"`
              : type === "send_whatsapp" ? `send the WhatsApp template "${a.template_name || "?"}"`
                : type === "send_email" ? `e-mail "${a.subject || "?"}"`
                  : (type ? ACTIONS[type]?.toLowerCase() : "") ?? "";
  const describe = (r: Partial<Rule>) => {
    const c = r.conditions ?? {};
    const from = c.sources?.length ? ` from ${c.sources.map((s) => PLATFORM_META[s]?.label ?? s).join(", ")}` : "";
    const when = r.trigger_type === "follow_up_overdue" ? `When a follow-up with a lead${from} is still not done ${c.hours ?? 1} h after it was due`
      : `When a lead${from} ${r.trigger_type === "status_changed" ? `moves to ${STATUS_LABELS[(c.to_status || "qualified") as LeadStatus] ?? c.to_status}`
        : r.trigger_type === "lead_uncontacted" ? `is still New / Assigned after ${c.hours ?? 24} h`
          : r.trigger_type === "duplicate_lead" ? "arrives with the same phone or e-mail as another lead" : "arrives"}`;
    const steps = [describeAction(r.action_type, r.action_config ?? {}), ...(r.extra_actions ?? []).map((x) => describeAction(x.action_type, x.action_config ?? {}))];
    const then = steps.length > 1 ? `${steps.slice(0, -1).join(", ")} and ${steps[steps.length - 1]}` : steps[0];
    return `${when}, ${then}.`;
  };

  const retry = async (o: OutboxRow, how: "retry" | "cancel") => {
    try {
      await api.post(`/automations/outbox/${o.id}/${how}`, {});
      toast.success(how === "retry" ? "Sending again" : "Cancelled");
      await outbox.refetch();
    } catch (e) { toast.fromError(e, how === "retry" ? "Could not send it again" : "Could not cancel it"); }
  };

  const set = (patch: Partial<Rule>) => setEditing((e) => ({ ...(e ?? {}), ...patch }));
  const setCond = (patch: Rule["conditions"]) => setEditing((e) => ({ ...(e ?? {}), conditions: { ...(e?.conditions ?? {}), ...patch } }));
  const setCfg = (patch: ActionConfig) => setEditing((e) => ({ ...(e ?? {}), action_config: { ...(e?.action_config ?? {}), ...patch } }));
  const setExtra = (i: number, next: ExtraAction | null) => setEditing((e) => {
    const list = [...(e?.extra_actions ?? [])];
    if (next) list[i] = next; else list.splice(i, 1);
    return { ...(e ?? {}), extra_actions: list };
  });
  const actionOptions = (current?: Action) => (Object.entries(ACTIONS) as [Action, string][])
    .filter(([k]) => v2 || !V2_ACTIONS.includes(k) || k === current);

  return (
    <div className="w-full space-y-5 animate-in">
      <PageHeader
        title="Automations"
        subtitle="Rules that act on leads by themselves: assign, create follow-ups, notify, tag, send a WhatsApp template or an e-mail. Every run is kept in the history."
        actions={canManage ? <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing(blank())} disabled={rules.data?.ready === false}>New rule</Button> : null}
      />
      <PageGuide id="automations"
        intro="Rules that do routine work on leads for you, for example give every new Facebook lead to a salesperson, or remind them when a lead waits too long."
        steps={[
          { text: "Press New rule (top right), or start from one of the ready examples." },
          { text: "Choose When it runs: a new lead arrives, a lead moves to a stage, a lead is not contacted in time, a duplicate arrives, or a follow-up is overdue." },
          { text: "Choose Then: assign the lead, create a follow-up, notify someone, set the priority, add a tag, or send a WhatsApp template / e-mail. Add another action to do several things. Save the rule." },
          { text: "WhatsApp and e-mail go out once per rule and lead, never twice. See them under Messages sent." },
          { text: "Keep the rule switched on. Every time it acts on a lead it is listed under Execution history." },
        ]} />
      {rules.data && !rules.data.ready ? <NotReadyNotice /> : null}
      {rules.data?.ready && !v2 ? (
        <Card className="bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          Several actions per rule, the "follow-up is overdue" trigger and WhatsApp / e-mail actions need the SQL file
          20261229000000_crm_automations_v2.sql. Ask your administrator to run it in Supabase; your existing rules keep working meanwhile.
        </Card>
      ) : null}

      <div className="flex gap-2">
        {(["rules", "history", "messages"] as const).map((v) => (
          <button key={v} type="button" onClick={() => setView(v)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold ring-1 ring-inset ${view === v ? "bg-ink text-white ring-ink" : "bg-surface text-ink-2 ring-line hover:bg-slate-50"}`}>
            {v === "rules" ? <Workflow className="size-4" /> : v === "history" ? <History className="size-4" /> : <Mail className="size-4" />}
            {v === "rules" ? "Rules" : v === "history" ? "Execution history" : "Messages sent"}
          </button>
        ))}
      </div>

      {view === "rules" ? (
        <Card>
          {rules.loading && !rules.data ? <TableSkeleton rows={4} columns={4} /> : rules.error && !rules.data ? (
            <ErrorState title="Couldn't load the rules" description={rules.errorMessage} onRetry={() => void rules.refetch()} />
          ) : rules.data?.data.length ? (
            <ul className="divide-y divide-line/70">
              {rules.data.data.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                  <button type="button" role="switch" aria-checked={r.is_active} disabled={!canManage} onClick={() => void toggle(r)}
                    title={r.is_active ? "On: click to switch off" : "Off: click to switch on"}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition ${r.is_active ? "bg-emerald-500" : "bg-slate-300"} disabled:opacity-60`}>
                    <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${r.is_active ? "left-[22px]" : "left-0.5"}`} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">{r.name}</p>
                    <p className="text-xs text-ink-2">{describe(r)}</p>
                    <p className="mt-0.5 text-[11px] text-ink-3">{r.run_count} run{r.run_count === 1 ? "" : "s"}{r.last_run_at ? ` · last ${formatRelative(r.last_run_at)}` : ""}</p>
                  </div>
                  {canManage ? (
                    <div className="flex gap-1.5">
                      <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(r)}>Edit</Button>
                      <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => setDeleting(r)}>Delete</Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Workflow className="size-6" />} title="No rules yet"
              description={canManage ? "Start from one of the examples below or make your own." : "A manager or admin can add rules."} />
          )}
          {canManage && rules.data?.ready ? (
            <div className="border-t border-line/70 px-5 py-4">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-3">Examples</p>
              <div className="flex flex-wrap gap-2">
                {TEMPLATES.map((t) => (
                  <button key={t.label} type="button" onClick={() => setEditing({ ...blank(), ...t.rule })}
                    className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-ink-2 hover:bg-brand-50 hover:text-brand-700">{t.label}</button>
                ))}
              </div>
            </div>
          ) : null}
        </Card>
      ) : view === "messages" ? (
        <Card>
          <CardHeader title="Messages sent by rules" subtitle="WhatsApp templates and e-mails, newest first. Each goes out once per rule and lead." />
          {outbox.loading && !outbox.data ? <TableSkeleton rows={6} columns={5} /> : outbox.data && !outbox.data.ready ? (
            <EmptyState icon={<Mail className="size-6" />} title="Not set up yet" description="Run the SQL file 20261229000000_crm_automations_v2.sql in Supabase to send WhatsApp and e-mail from rules." />
          ) : outbox.data?.data.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-ink-3">
                  <tr><th className="px-5 py-2.5">Queued</th><th className="px-3">Rule</th><th className="px-3">Message</th><th className="px-3">To</th><th className="px-3">Status</th><th className="px-5" /></tr>
                </thead>
                <tbody>
                  {outbox.data.data.map((o) => (
                    <tr key={o.id} className="border-t border-line/70 align-top">
                      <td className="whitespace-nowrap px-5 py-2.5 text-xs text-ink-2">{formatDateTime(o.created_at)}</td>
                      <td className="px-3 py-2.5 font-semibold">{o.rule_name ?? "—"}</td>
                      <td className="px-3 py-2.5 text-xs">{o.channel === "whatsapp" ? `WhatsApp: ${o.template_name}` : `E-mail: ${o.subject}`}</td>
                      <td className="px-3 py-2.5 text-xs">{o.channel === "whatsapp" ? `+${o.recipient}` : o.recipient}
                        {o.lead_id ? <a href={`/crm/leads/${o.lead_id}`} className="ml-2 font-semibold text-brand-600 hover:underline">Lead</a> : null}</td>
                      <td className="px-3 py-2.5">
                        <Badge tone={OUTBOX_TONE[o.status]}>{o.status}</Badge>
                        {o.sent_at ? <p className="mt-0.5 text-[11px] text-ink-3">{formatRelative(o.sent_at)}</p> : null}
                        {o.error ? <p className="mt-0.5 max-w-xs text-[11px] text-rose-600">{o.error}</p> : null}
                      </td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right">
                        {canManage && (o.status === "failed" || o.status === "cancelled") ? <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => void retry(o, "retry")}>Send again</Button> : null}
                        {canManage && o.status === "queued" ? <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => void retry(o, "cancel")}>Cancel</Button> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState icon={<Mail className="size-6" />} title="No messages yet" description="When a rule sends a WhatsApp template or an e-mail, it is listed here with whether it went out." />}
        </Card>
      ) : (
        <Card>
          <CardHeader title="Execution history" subtitle="The latest 200 runs, newest first" />
          {logs.loading && !logs.data ? <TableSkeleton rows={6} columns={4} /> : logs.data?.data.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-ink-3">
                  <tr><th className="px-5 py-2.5">When</th><th className="px-3">Rule</th><th className="px-3">Result</th><th className="px-3">Details</th><th className="px-5">Lead</th></tr>
                </thead>
                <tbody>
                  {logs.data.data.map((l) => (
                    <tr key={l.id} className="border-t border-line/70">
                      <td className="whitespace-nowrap px-5 py-2.5 text-xs text-ink-2">{formatDateTime(l.created_at)}</td>
                      <td className="px-3 font-semibold">{l.rule_name ?? "—"}</td>
                      <td className="px-3"><Badge tone={l.status === "success" ? "success" : l.status === "failed" ? "danger" : "neutral"}>{l.status}</Badge></td>
                      <td className={`px-3 text-xs ${l.status === "failed" ? "text-rose-600" : "text-ink-2"}`}>{l.message}</td>
                      <td className="px-5">{l.lead_id ? <a href={`/crm/leads/${l.lead_id}`} className="text-xs font-semibold text-brand-600 hover:underline">Open</a> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState icon={<History className="size-6" />} title="No runs yet" description="Runs appear here as soon as a rule acts on a lead." />}
        </Card>
      )}

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? "Edit rule" : "New rule"} size="lg"
        description={editing ? describe(editing) : undefined}
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" loading={saving} onClick={() => void save()}>Save rule</Button></>}>
        {editing ? (
          <div className="space-y-4">
            <Field label="Name"><Input value={editing.name ?? ""} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Assign Facebook leads" /></Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="When (trigger)">
                <Select value={editing.trigger_type} onChange={(e) => set({ trigger_type: e.target.value as Trigger })}>
                  {(Object.entries(TRIGGERS) as [Trigger, string][]).filter(([k]) => v2 || !V2_TRIGGERS.includes(k) || k === editing.trigger_type)
                    .map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              {editing.trigger_type === "status_changed" ? (
                <Field label="Stage">
                  <Select value={editing.conditions?.to_status ?? ""} onChange={(e) => setCond({ to_status: e.target.value })}>
                    <option value="">Any stage</option>
                    {statusOptions(editing.conditions?.to_status).filter((s) => s !== "new").map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                  </Select>
                </Field>
              ) : editing.trigger_type === "lead_uncontacted" ? (
                <Field label="Hours without contact" hint="Checked once a day">
                  <Input type="number" min={1} value={editing.conditions?.hours ?? 24} onChange={(e) => setCond({ hours: Math.max(1, Number(e.target.value) || 24) })} />
                </Field>
              ) : editing.trigger_type === "follow_up_overdue" ? (
                <Field label="Hours overdue" hint="0 = as soon as it is late. Checked every 15 minutes while the CRM is open">
                  <Input type="number" min={0} value={editing.conditions?.hours ?? 1} onChange={(e) => setCond({ hours: Math.max(0, Number(e.target.value) || 0) })} />
                </Field>
              ) : <div />}
            </div>

            <Field label="Only for leads from (condition)" hint="None ticked = every source">
              <div className="flex flex-wrap gap-2">
                {SOURCES.map((s) => {
                  const on = (editing.conditions?.sources ?? []).includes(s);
                  return (
                    <button key={s} type="button" onClick={() => setCond({ sources: on ? (editing.conditions?.sources ?? []).filter((x) => x !== s) : [...(editing.conditions?.sources ?? []), s] })}
                      className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${on ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-2 ring-line"}`}>
                      {PLATFORM_META[s]?.label ?? s}
                    </button>
                  );
                })}
              </div>
            </Field>

            <ActionEditor
              label="Then (action)"
              action={editing.action_type ?? "create_follow_up"}
              cfg={editing.action_config ?? {}}
              options={actionOptions(editing.action_type)}
              people={people}
              templates={templates.data?.templates ?? null}
              onAction={(a) => set({ action_type: a, action_config: a === "send_whatsapp" ? { template_language: "en" } : {} })}
              onCfg={setCfg}
            />
            {(editing.extra_actions ?? []).map((x, i) => (
              <div key={i} className="relative rounded-xl border border-line/80 bg-slate-50/60 p-3">
                <button type="button" aria-label="Remove this action" onClick={() => setExtra(i, null)}
                  className="absolute right-2 top-2 rounded-md p-1 text-ink-3 hover:bg-white hover:text-rose-600"><X className="size-4" /></button>
                <ActionEditor
                  label={`And then (action ${i + 2})`}
                  action={x.action_type}
                  cfg={x.action_config ?? {}}
                  options={actionOptions(x.action_type)}
                  people={people}
                  templates={templates.data?.templates ?? null}
                  onAction={(a) => setExtra(i, { action_type: a, action_config: a === "send_whatsapp" ? { template_language: "en" } : {} })}
                  onCfg={(patch) => setExtra(i, { ...x, action_config: { ...(x.action_config ?? {}), ...patch } })}
                />
              </div>
            ))}
            {v2 && (editing.extra_actions ?? []).length < MAX_EXTRA ? (
              <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />}
                onClick={() => setEditing((e) => ({ ...(e ?? {}), extra_actions: [...(e?.extra_actions ?? []), { action_type: "notify_assignee", action_config: {} }] }))}>
                Add another action
              </Button>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={() => void remove()}
        title="Delete this rule?" description={`"${deleting?.name}" stops running. Its history is kept.`} confirmLabel="Delete" tone="danger" />
    </div>
  );
}

/** The settings of one action (the rule's first action, or one of its extra actions). */
function ActionEditor({
  label, action, cfg, options, people, templates, onAction, onCfg,
}: {
  label: string;
  action: Action;
  cfg: ActionConfig;
  options: [Action, string][];
  people: Member[];
  /** approved WhatsApp templates, or null when they cannot be listed (then the name is typed) */
  templates: WaTemplate[] | null;
  onAction: (a: Action) => void;
  onCfg: (patch: ActionConfig) => void;
}) {
  return (
    <div className="space-y-3">
      <Field label={label}>
        <Select value={action} onChange={(e) => onAction(e.target.value as Action)}>
          {options.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
      </Field>
      {action === "assign_to" ? (
        <Field label="Salesperson">
          <Select value={cfg.user_id ?? ""} onChange={(e) => onCfg({ user_id: e.target.value })}>
            <option value="">Choose…</option>
            {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.profile?.full_name || p.profile?.email}</option>)}
          </Select>
        </Field>
      ) : action === "assign_round_robin" ? (
        <Field label="Salespeople (in turn)">
          <div className="flex flex-wrap gap-2">
            {people.map((p) => {
              const ids = cfg.user_ids ?? [];
              const on = ids.includes(p.user_id);
              return (
                <button key={p.user_id} type="button" onClick={() => onCfg({ user_ids: on ? ids.filter((x) => x !== p.user_id) : [...ids, p.user_id] })}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${on ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-2 ring-line"}`}>
                  {p.profile?.full_name || p.profile?.email}
                </button>
              );
            })}
          </div>
        </Field>
      ) : action === "create_follow_up" ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Task title" hint="Empty = Follow up with <name>"><Input value={cfg.title ?? ""} onChange={(e) => onCfg({ title: e.target.value })} /></Field>
          <Field label="Type">
            <Select value={cfg.type ?? "call"} onChange={(e) => onCfg({ type: e.target.value })}>
              {["call", "email", "meeting", "demo", "task", "other"].map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          </Field>
          <Field label="Due in (hours)"><Input type="number" min={0} value={cfg.due_hours ?? 24} onChange={(e) => onCfg({ due_hours: Math.max(0, Number(e.target.value) || 0) })} /></Field>
        </div>
      ) : action === "set_priority" ? (
        <Field label="Priority">
          <Select value={cfg.priority ?? "high"} onChange={(e) => onCfg({ priority: e.target.value })}>
            {LEAD_PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
          </Select>
        </Field>
      ) : action === "add_tag" ? (
        <Field label="Tag"><Input value={cfg.tag ?? ""} onChange={(e) => onCfg({ tag: e.target.value })} placeholder="duplicate-review" /></Field>
      ) : action === "notify_assignee" || action === "notify_managers" ? (
        <Field label="Message" hint="Empty = a standard message. {name}, {first_name}, {phone}, {company} are filled in">
          <Input value={cfg.message ?? ""} onChange={(e) => onCfg({ message: e.target.value })} />
        </Field>
      ) : action === "record_revenue" ? (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-ink-2">Records the lead's won value in its activity history. Revenue counts only when a won value is typed on the lead (or its expected value is filled in) — it is never estimated.</p>
      ) : action === "send_whatsapp" ? (
        <div className="space-y-2">
          {templates && templates.length ? (
            <Field label="Approved template">
              <Select
                value={cfg.template_name ? `${cfg.template_name}|${cfg.template_language ?? "en"}` : ""}
                onChange={(e) => { const [name, language] = e.target.value.split("|"); onCfg({ template_name: name, template_language: language }); }}
              >
                <option value="">Choose…</option>
                {templates.map((t) => <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>{t.name} ({t.language})</option>)}
              </Select>
            </Field>
          ) : (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Template name" className="sm:col-span-2" hint="As approved in WhatsApp Manager">
                <Input value={cfg.template_name ?? ""} onChange={(e) => onCfg({ template_name: e.target.value.trim() })} placeholder="welcome_message" />
              </Field>
              <Field label="Language"><Input value={cfg.template_language ?? "en"} onChange={(e) => onCfg({ template_language: e.target.value.trim() })} placeholder="en" /></Field>
            </div>
          )}
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-ink-2">
            Sent through the WhatsApp channel connected under Integrations, to the lead's phone number (with country code). WhatsApp lets a
            business start a chat only with an approved template; templates with fill-in fields are not supported yet. Each lead gets it once per rule.
          </p>
        </div>
      ) : action === "send_email" ? (
        <div className="space-y-2">
          <Field label="Subject"><Input value={cfg.subject ?? ""} maxLength={300} onChange={(e) => onCfg({ subject: e.target.value })} placeholder="Thanks for your interest, {first_name}" /></Field>
          <Field label="Text" hint="{name}, {first_name}, {phone}, {email}, {company}, {status} are filled in">
            <Textarea rows={5} value={cfg.body ?? ""} maxLength={20000} onChange={(e) => onCfg({ body: e.target.value })} placeholder={"Hello {first_name},\n\nThank you for contacting us…"} />
          </Field>
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-ink-2">
            Sent from the company e-mail account set up in BI (Digital Store mail setup), to the lead's e-mail address. Each lead gets it once per rule.
          </p>
        </div>
      ) : null}
    </div>
  );
}
