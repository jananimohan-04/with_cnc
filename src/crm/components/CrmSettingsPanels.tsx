// Settings → Lead stages, Lead sources, Lead assignment (owners / admins change them; everyone sees them) and
// My notifications (each person, for themselves).
import { useMemo, useState } from "react";
import { BellRing, GitBranch, Radio, Save, Shuffle } from "lucide-react";
import { api, listOf } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { LEAD_SOURCES, LEAD_STATUSES } from "../lib/types";
import { CRM_SETTINGS_CHANGED, builtInSourceName, builtInStageName, type NamesSetting } from "../lib/companyLabels";
import { Button, Card, CardHeader, ErrorState, Input, Select, Skeleton } from "./ui/primitives";

interface Assignment { mode: "off" | "one" | "round_robin"; user_id?: string | null; user_ids?: string[]; sources?: string[] }
interface AllSettings {
  stages: NamesSetting;
  sources: NamesSetting;
  assignment: Assignment;
  stages_always_shown: string[];
  prefs_ready: boolean;
}
interface Member { user_id: string; role: string; profile?: { full_name?: string | null; email?: string | null } | null }

const NOTIFY_KINDS: { key: string; label: string; hint: string }[] = [
  { key: "lead_assigned", label: "A lead is given to me", hint: "Someone (or a rule) assigns a lead to you" },
  { key: "follow_up_reminders", label: "Follow-up reminders", hint: "Shortly before a follow-up is due, and when it is late" },
  { key: "daily_digest", label: "Morning summary", hint: "Each morning: your overdue follow-ups and today's" },
  { key: "follow_ups", label: "Other follow-up messages", hint: "For example a follow-up someone gives you" },
  { key: "automations", label: "Messages from automation rules", hint: "Rules that notify the salesperson or the managers" },
  { key: "integrations", label: "Connection problems", hint: "A platform (Facebook, Google…) stopped working" },
];

/** A table of names: built-in name, the company's name, and whether it is used. */
function NamesCard({
  title, subtitle, icon, keys, builtIn, value, locked, canEdit, onSave,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  keys: readonly string[];
  builtIn: (k: string) => string;
  value: NamesSetting;
  locked: string[];
  canEdit: boolean;
  onSave: (v: NamesSetting) => Promise<void>;
}) {
  const [draft, setDraft] = useState<NamesSetting>(value);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(value);
  return (
    <Card>
      <CardHeader
        title={<span className="inline-flex items-center gap-2">{icon}{title}</span>}
        subtitle={subtitle}
        actions={canEdit ? (
          <Button size="sm" variant="primary" icon={<Save className="size-3.5" />} loading={busy} disabled={!dirty}
            onClick={async () => { setBusy(true); try { await onSave(draft); } finally { setBusy(false); } }}>
            Save
          </Button>
        ) : null}
      />
      <div className="grid gap-x-6 gap-y-1.5 p-4 sm:grid-cols-2">
        {keys.map((k) => {
          const hidden = draft.hidden.includes(k);
          const lockedOn = locked.includes(k);
          return (
            <div key={k} className={`flex items-center gap-2 ${hidden ? "opacity-60" : ""}`}>
              <input
                type="checkbox"
                className="size-4 accent-brand-600"
                checked={!hidden}
                disabled={!canEdit || lockedOn}
                title={lockedOn ? "Always used" : hidden ? "Not used: click to use it again" : "Used: click to hide it from the choices"}
                onChange={() => setDraft((d) => ({ ...d, hidden: hidden ? d.hidden.filter((x) => x !== k) : [...d.hidden, k] }))}
              />
              <span className="w-32 shrink-0 truncate text-xs text-ink-3" title={builtIn(k)}>{builtIn(k)}</span>
              <Input
                value={draft.labels[k] ?? ""}
                placeholder={builtIn(k)}
                maxLength={40}
                disabled={!canEdit}
                className="h-8 text-sm"
                aria-label={`Name for ${builtIn(k)}`}
                onChange={(e) => setDraft((d) => ({ ...d, labels: { ...d.labels, [k]: e.target.value } }))}
              />
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export function CrmSettingsPanels() {
  const { role, currentCompany } = useAuth();
  const toast = useToast();
  const canEdit = can(role, PERMISSIONS.SETTINGS_MANAGE);
  const all = useAsync<AllSettings>((signal) => api.get("/crm-settings", undefined, { signal }), [currentCompany?.id]);
  const members = useAsync<{ data: Member[] }>((signal) => api.get("/members", undefined, { signal }), [currentCompany?.id], { enabled: canEdit });
  const prefs = useAsync<{ ready: boolean; muted: string[] }>((signal) => api.get("/notification-prefs", undefined, { signal }), [currentCompany?.id]);
  const people = useMemo(() => (listOf(members.data)).filter((m) => m.role !== "viewer"), [members.data]);

  const [assign, setAssign] = useState<Assignment | null>(null);
  const [savingAssign, setSavingAssign] = useState(false);
  const a = assign ?? all.data?.assignment ?? { mode: "off" };

  async function saveNames(kind: "stages" | "sources", v: NamesSetting) {
    try {
      // empty names mean "use the built-in name"
      const labels = Object.fromEntries(Object.entries(v.labels).map(([k, x]) => [k, x.trim()]).filter(([, x]) => x));
      await api.put(`/crm-settings/${kind}`, { labels, hidden: v.hidden });
      toast.success(kind === "stages" ? "Stages saved" : "Sources saved", "Every page now uses the new names.");
      await all.refetch();
      window.dispatchEvent(new Event(CRM_SETTINGS_CHANGED));
    } catch (e) {
      toast.fromError(e, "Could not save");
    }
  }

  async function saveAssignment() {
    setSavingAssign(true);
    try {
      await api.put("/crm-settings/assignment", a);
      toast.success("Lead assignment saved", a.mode === "off" ? "New leads are not assigned automatically." : "It applies to every new lead from now on.");
      setAssign(null);
      await all.refetch();
    } catch (e) {
      toast.fromError(e, "Could not save the assignment");
    } finally {
      setSavingAssign(false);
    }
  }

  async function toggleKind(key: string) {
    const muted = prefs.data?.muted ?? [];
    const next = muted.includes(key) ? muted.filter((k) => k !== key) : [...muted, key];
    try {
      await api.put("/notification-prefs", { muted: next });
      prefs.setData({ ready: true, muted: next });
    } catch (e) {
      toast.fromError(e, "Could not save");
    }
  }

  if (all.error && !all.data) return <ErrorState title="Couldn't load the CRM settings" description={all.errorMessage ?? undefined} onRetry={() => void all.refetch()} />;
  if (!all.data) return <Skeleton className="h-48" />;
  const d = all.data;
  const nameOf = (id?: string | null) => { const p = people.find((m) => m.user_id === id); return p?.profile?.full_name || p?.profile?.email || "—"; };

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------------------ my notifications */}
      <Card>
        <CardHeader
          title={<span className="inline-flex items-center gap-2"><BellRing className="size-4 text-brand-600" />My notifications</span>}
          subtitle="What the bell tells you in this company. Only for you; switched-off kinds are not sent to you at all."
        />
        {prefs.data && !prefs.data.ready ? (
          <p className="px-4 py-3 text-xs text-amber-800">Ask your administrator to run the SQL file 20261230000000_crm_settings_prefs.sql to choose your notifications.</p>
        ) : (
          <div className="grid gap-2 p-4 sm:grid-cols-2">
            {NOTIFY_KINDS.map((k) => {
              const on = !(prefs.data?.muted ?? []).includes(k.key);
              return (
                <label key={k.key} className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line/70 px-3 py-2 hover:bg-surface-2/60">
                  <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={on} disabled={!prefs.data} onChange={() => void toggleKind(k.key)} />
                  <span>
                    <span className="block text-sm font-semibold text-ink">{k.label}</span>
                    <span className="block text-[11px] text-ink-3">{k.hint}</span>
                  </span>
                </label>
              );
            })}
            <p className="text-[11px] text-ink-3 sm:col-span-2">
              How long before a follow-up the reminder comes, and desktop pop-ups, are set on the <a href="/crm/notifications" className="font-semibold text-brand-600 hover:underline">Notifications</a> page.
              Team changes and system messages are always shown.
            </p>
          </div>
        )}
      </Card>

      {/* ------------------------------------------------------------ lead assignment */}
      <Card>
        <CardHeader
          title={<span className="inline-flex items-center gap-2"><Shuffle className="size-4 text-brand-600" />Lead assignment</span>}
          subtitle="Who gets a new lead that arrives without a salesperson (from any platform, form, import or typed in). A lead someone already assigned is never moved."
          actions={canEdit ? <Button size="sm" variant="primary" icon={<Save className="size-3.5" />} loading={savingAssign} disabled={!assign} onClick={() => void saveAssignment()}>Save</Button> : null}
        />
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap gap-2">
            {([["off", "Nobody (assign by hand)"], ["one", "Always the same person"], ["round_robin", "In turn (round robin)"]] as const).map(([mode, label]) => (
              <button key={mode} type="button" disabled={!canEdit} onClick={() => setAssign({ ...a, mode })}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset ${a.mode === mode ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-2 ring-line hover:bg-slate-50"} disabled:opacity-60`}>
                {label}
              </button>
            ))}
          </div>
          {a.mode === "one" ? (
            canEdit ? (
              <Select value={a.user_id ?? ""} onChange={(e) => setAssign({ ...a, user_id: e.target.value })} className="w-72" aria-label="Salesperson">
                <option value="">Choose the salesperson…</option>
                {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.profile?.full_name || p.profile?.email}</option>)}
              </Select>
            ) : <p className="text-sm text-ink-2">Every new lead goes to {nameOf(a.user_id)}.</p>
          ) : a.mode === "round_robin" ? (
            <div className="flex flex-wrap gap-2">
              {(canEdit ? people : people.filter((p) => (a.user_ids ?? []).includes(p.user_id))).map((p) => {
                const ids = a.user_ids ?? [];
                const on = ids.includes(p.user_id);
                return (
                  <button key={p.user_id} type="button" disabled={!canEdit}
                    onClick={() => setAssign({ ...a, user_ids: on ? ids.filter((x) => x !== p.user_id) : [...ids, p.user_id] })}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${on ? "bg-emerald-600 text-white ring-emerald-600" : "bg-white text-ink-2 ring-line"}`}>
                    {p.profile?.full_name || p.profile?.email}
                  </button>
                );
              })}
            </div>
          ) : null}
          {a.mode !== "off" ? (
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-3">Only for leads from (none ticked = every source)</p>
              <div className="flex flex-wrap gap-1.5">
                {LEAD_SOURCES.map((s) => {
                  const list = a.sources ?? [];
                  const on = list.includes(s);
                  return (
                    <button key={s} type="button" disabled={!canEdit}
                      onClick={() => setAssign({ ...a, sources: on ? list.filter((x) => x !== s) : [...list, s] })}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${on ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-2 ring-line"}`}>
                      {builtInSourceName(s)}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          <p className="text-[11px] text-ink-3">
            It works as the automation rule "New lead assignment (set in Settings)", which runs before your other rules; its runs are listed under
            Automations → Execution history.
          </p>
        </div>
      </Card>

      {/* ------------------------------------------------------------ stages and sources */}
      <NamesCard
        key={`stages-${JSON.stringify(d.stages)}`}
        title="Lead stages"
        subtitle="Your own names for the stages, and the ones you do not use (they are no longer offered; leads already in them keep them). New, Customer and Lost are always used."
        icon={<GitBranch className="size-4 text-brand-600" />}
        keys={LEAD_STATUSES}
        builtIn={builtInStageName}
        value={d.stages}
        locked={d.stages_always_shown}
        canEdit={canEdit}
        onSave={(v) => saveNames("stages", v)}
      />
      <NamesCard
        key={`sources-${JSON.stringify(d.sources)}`}
        title="Lead sources"
        subtitle="Your own names for where leads come from, and the ones you do not use (hidden from the source choices; leads from connected platforms still get theirs)."
        icon={<Radio className="size-4 text-brand-600" />}
        keys={LEAD_SOURCES}
        builtIn={builtInSourceName}
        value={d.sources}
        locked={[]}
        canEdit={canEdit}
        onSave={(v) => saveNames("sources", v)}
      />
      {!canEdit ? <p className="text-[11px] text-ink-3">Only owners and admins change these settings.</p> : null}
    </div>
  );
}
