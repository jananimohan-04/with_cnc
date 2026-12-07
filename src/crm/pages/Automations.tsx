// Automations: "when this happens (and it matches), do that". The rules run inside the database the moment a lead
// arrives or changes stage, whichever way it came in (platform webhook, import, typed in); "not contacted for N
// hours" is checked once a day. Every run is written to the history, including skips and failures.
import { PageGuide } from "../components/ui/PageGuide";
import { useMemo, useState } from "react";
import { History, Pencil, Plus, Trash2, Workflow } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { LEAD_PRIORITIES, PRIORITY_LABELS, STATUS_LABELS, type LeadStatus } from "../lib/types";
import { PageHeader } from "../components/ui/pagebits";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, Select, TableSkeleton } from "../components/ui/primitives";
import { Modal, ConfirmDialog } from "../components/ui/Modal";
import { NotReadyNotice, PLATFORM_META } from "../components/socialhub";
import { formatDateTime, formatRelative } from "../lib/format";

type Trigger = "lead_created" | "status_changed" | "lead_uncontacted" | "duplicate_lead";
type Action = "assign_to" | "assign_round_robin" | "create_follow_up" | "notify_assignee" | "notify_managers" | "set_priority" | "add_tag" | "record_revenue";

interface Rule {
  id: string;
  name: string;
  trigger_type: Trigger;
  conditions: { sources?: string[]; to_status?: string; hours?: number };
  action_type: Action;
  action_config: { user_id?: string; user_ids?: string[]; title?: string; type?: string; due_hours?: number; priority?: string; tag?: string; message?: string };
  is_active: boolean;
  run_count: number;
  last_run_at: string | null;
  created_at: string;
}
interface Log { id: string; rule_id: string | null; rule_name: string | null; lead_id: string | null; status: "success" | "skipped" | "failed"; message: string | null; created_at: string }
interface Member { user_id: string; role: string; profile?: { full_name?: string | null; email?: string | null } | null }

const TRIGGERS: Record<Trigger, string> = {
  lead_created: "A new lead arrives",
  status_changed: "A lead moves to a stage",
  lead_uncontacted: "A lead is not contacted in time",
  duplicate_lead: "A duplicate lead arrives",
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
};
const SOURCES = ["facebook", "instagram", "linkedin", "google_ads", "youtube", "website_form"];

const TEMPLATES: { label: string; rule: Partial<Rule> }[] = [
  { label: "Facebook lead → assign to a salesperson", rule: { name: "Assign Facebook leads", trigger_type: "lead_created", conditions: { sources: ["facebook"] }, action_type: "assign_round_robin", action_config: { user_ids: [] } } },
  { label: "Instagram lead → follow-up task", rule: { name: "Follow up Instagram leads", trigger_type: "lead_created", conditions: { sources: ["instagram"] }, action_type: "create_follow_up", action_config: { type: "call", due_hours: 4 } } },
  { label: "Not contacted in 24 h → notify salesperson", rule: { name: "Uncontacted for 24 hours", trigger_type: "lead_uncontacted", conditions: { hours: 24 }, action_type: "notify_assignee", action_config: {} } },
  { label: "Qualified → notify sales managers", rule: { name: "Lead qualified", trigger_type: "status_changed", conditions: { to_status: "qualified" }, action_type: "notify_managers", action_config: {} } },
  { label: "Won → record revenue", rule: { name: "Record revenue on won", trigger_type: "status_changed", conditions: { to_status: "converted" }, action_type: "record_revenue", action_config: {} } },
  { label: "Duplicate → flag for review", rule: { name: "Flag duplicates", trigger_type: "duplicate_lead", conditions: {}, action_type: "add_tag", action_config: { tag: "duplicate-review" } } },
];

const blank = (): Partial<Rule> => ({ name: "", trigger_type: "lead_created", conditions: {}, action_type: "create_follow_up", action_config: {}, is_active: true });

export default function Automations() {
  const { currentCompany, role } = useAuth();
  const toast = useToast();
  const canManage = can(role, PERMISSIONS.AUTOMATION_MANAGE);
  const [view, setView] = useState<"rules" | "history">("rules");
  const [editing, setEditing] = useState<Partial<Rule> | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<Rule | null>(null);

  const rules = useAsync<{ ready: boolean; data: Rule[] }>((signal) => api.get("/automations", undefined, { signal }), [currentCompany?.id]);
  const logs = useAsync<{ ready: boolean; data: Log[] }>((signal) => api.get("/automations/logs", undefined, { signal }), [currentCompany?.id, view], { enabled: view === "history" });
  const members = useAsync<{ data: Member[] }>((signal) => api.get("/members", undefined, { signal }), [currentCompany?.id], { enabled: canManage });
  const people = useMemo(() => (members.data?.data ?? []).filter((m) => m.role !== "viewer"), [members.data]);
  const nameOf = (id?: string) => { const p = people.find((m) => m.user_id === id); return p?.profile?.full_name || p?.profile?.email || "Someone"; };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const body = { name: editing.name, trigger_type: editing.trigger_type, conditions: editing.conditions ?? {}, action_type: editing.action_type, action_config: editing.action_config ?? {}, is_active: editing.is_active ?? true };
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

  const describe = (r: Partial<Rule>) => {
    const c = r.conditions ?? {};
    const when = r.trigger_type === "status_changed" ? `moves to ${STATUS_LABELS[(c.to_status || "qualified") as LeadStatus] ?? c.to_status}`
      : r.trigger_type === "lead_uncontacted" ? `is still New / Assigned after ${c.hours ?? 24} h`
        : r.trigger_type === "duplicate_lead" ? "arrives with the same phone or e-mail as another lead" : "arrives";
    const from = c.sources?.length ? ` from ${c.sources.map((s) => PLATFORM_META[s]?.label ?? s).join(", ")}` : "";
    const a = r.action_config ?? {};
    const then = r.action_type === "assign_to" ? `assign to ${nameOf(a.user_id)}`
      : r.action_type === "assign_round_robin" ? `assign in turn to ${(a.user_ids ?? []).length} people`
        : r.action_type === "create_follow_up" ? `create a ${a.type || "call"} follow-up due in ${a.due_hours ?? 24} h`
          : r.action_type === "set_priority" ? `set priority ${PRIORITY_LABELS[(a.priority || "high") as keyof typeof PRIORITY_LABELS]}`
            : r.action_type === "add_tag" ? `tag "${a.tag || "review"}"` : ACTIONS[r.action_type as Action]?.toLowerCase();
    return `When a lead${from} ${when}, ${then}.`;
  };

  const set = (patch: Partial<Rule>) => setEditing((e) => ({ ...(e ?? {}), ...patch }));
  const setCond = (patch: Rule["conditions"]) => setEditing((e) => ({ ...(e ?? {}), conditions: { ...(e?.conditions ?? {}), ...patch } }));
  const setCfg = (patch: Rule["action_config"]) => setEditing((e) => ({ ...(e ?? {}), action_config: { ...(e?.action_config ?? {}), ...patch } }));

  return (
    <div className="w-full space-y-5 animate-in">
      <PageHeader
        title="Automations"
        subtitle="Rules that act on leads by themselves: assign, create follow-ups, notify, tag. Every run is kept in the history."
        actions={canManage ? <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing(blank())} disabled={rules.data?.ready === false}>New rule</Button> : null}
      />
      <PageGuide id="automations"
        intro="Rules that do routine work on leads for you, for example give every new Facebook lead to a salesperson, or remind them when a lead waits too long."
        steps={[
          { text: "Press New rule (top right), or start from one of the ready examples." },
          { text: "Choose When it runs: a new lead arrives, a lead moves to a stage, a lead is not contacted in time, or a duplicate arrives." },
          { text: "Choose Then: assign the lead, create a follow-up, notify someone, set the priority or add a tag. Save the rule." },
          { text: "Keep the rule switched on. Every time it acts on a lead it is listed under Execution history." },
        ]} />
      {rules.data && !rules.data.ready ? <NotReadyNotice /> : null}

      <div className="flex gap-2">
        {(["rules", "history"] as const).map((v) => (
          <button key={v} type="button" onClick={() => setView(v)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold ring-1 ring-inset ${view === v ? "bg-ink text-white ring-ink" : "bg-surface text-ink-2 ring-line hover:bg-slate-50"}`}>
            {v === "rules" ? <Workflow className="size-4" /> : <History className="size-4" />} {v === "rules" ? "Rules" : "Execution history"}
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
                  {Object.entries(TRIGGERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              {editing.trigger_type === "status_changed" ? (
                <Field label="Stage">
                  <Select value={editing.conditions?.to_status ?? ""} onChange={(e) => setCond({ to_status: e.target.value })}>
                    <option value="">Any stage</option>
                    {(["assigned", "contacted", "interested", "qualified", "proposal", "negotiation", "converted", "lost"] as LeadStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                  </Select>
                </Field>
              ) : editing.trigger_type === "lead_uncontacted" ? (
                <Field label="Hours without contact" hint="Checked once a day">
                  <Input type="number" min={1} value={editing.conditions?.hours ?? 24} onChange={(e) => setCond({ hours: Math.max(1, Number(e.target.value) || 24) })} />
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

            <Field label="Then (action)">
              <Select value={editing.action_type} onChange={(e) => set({ action_type: e.target.value as Action, action_config: {} })}>
                {Object.entries(ACTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>

            {editing.action_type === "assign_to" ? (
              <Field label="Salesperson">
                <Select value={editing.action_config?.user_id ?? ""} onChange={(e) => setCfg({ user_id: e.target.value })}>
                  <option value="">Choose…</option>
                  {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.profile?.full_name || p.profile?.email}</option>)}
                </Select>
              </Field>
            ) : editing.action_type === "assign_round_robin" ? (
              <Field label="Salespeople (in turn)">
                <div className="flex flex-wrap gap-2">
                  {people.map((p) => {
                    const ids = editing.action_config?.user_ids ?? [];
                    const on = ids.includes(p.user_id);
                    return (
                      <button key={p.user_id} type="button" onClick={() => setCfg({ user_ids: on ? ids.filter((x) => x !== p.user_id) : [...ids, p.user_id] })}
                        className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${on ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-2 ring-line"}`}>
                        {p.profile?.full_name || p.profile?.email}
                      </button>
                    );
                  })}
                </div>
              </Field>
            ) : editing.action_type === "create_follow_up" ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Task title" hint="Empty = Follow up with <name>"><Input value={editing.action_config?.title ?? ""} onChange={(e) => setCfg({ title: e.target.value })} /></Field>
                <Field label="Type">
                  <Select value={editing.action_config?.type ?? "call"} onChange={(e) => setCfg({ type: e.target.value })}>
                    {["call", "email", "meeting", "demo", "task", "other"].map((t) => <option key={t} value={t}>{t}</option>)}
                  </Select>
                </Field>
                <Field label="Due in (hours)"><Input type="number" min={0} value={editing.action_config?.due_hours ?? 24} onChange={(e) => setCfg({ due_hours: Math.max(0, Number(e.target.value) || 0) })} /></Field>
              </div>
            ) : editing.action_type === "set_priority" ? (
              <Field label="Priority">
                <Select value={editing.action_config?.priority ?? "high"} onChange={(e) => setCfg({ priority: e.target.value })}>
                  {LEAD_PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                </Select>
              </Field>
            ) : editing.action_type === "add_tag" ? (
              <Field label="Tag"><Input value={editing.action_config?.tag ?? ""} onChange={(e) => setCfg({ tag: e.target.value })} placeholder="duplicate-review" /></Field>
            ) : editing.action_type === "notify_assignee" || editing.action_type === "notify_managers" ? (
              <Field label="Message" hint="Empty = a standard message"><Input value={editing.action_config?.message ?? ""} onChange={(e) => setCfg({ message: e.target.value })} /></Field>
            ) : editing.action_type === "record_revenue" ? (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-ink-2">Records the lead's won value in its activity history. Revenue counts only when a won value is typed on the lead (or its expected value is filled in) — it is never estimated.</p>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={() => void remove()}
        title="Delete this rule?" description={`"${deleting?.name}" stops running. Its history is kept.`} confirmLabel="Delete" tone="danger" />
    </div>
  );
}
