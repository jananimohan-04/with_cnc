// Audit log: who changed roles, platform connections, automation rules and campaign status / budgets, and when.
// Written by database triggers, so every change is recorded however it was made. Owners and admins only.
import { History } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { PageHeader } from "../components/ui/pagebits";
import { Badge, Card, EmptyState, ErrorState, TableSkeleton } from "../components/ui/primitives";
import { NotReadyNotice } from "../components/socialhub";
import { formatDateTime } from "../lib/format";

interface Entry { id: string; actor_name: string; action: string; entity: string; entity_id: string | null; details: Record<string, unknown> | null; created_at: string }

const ENTITY: Record<string, string> = {
  crm_members: "Team role",
  crm_social_connections: "Platform connection",
  crm_automation_rules: "Automation rule",
  crm_campaigns: "Campaign",
};

function summary(e: Entry): string {
  const d = (e.details ?? {}) as Record<string, string | null>;
  switch (e.entity) {
    case "crm_members": return d.old_role ? `Role ${d.old_role} → ${d.role}` : `Role ${d.role}`;
    case "crm_social_connections": return [d.provider, d.status, d.account].filter(Boolean).join(" · ");
    case "crm_automation_rules": return `${d.name ?? ""}${d.active === "false" ? " (off)" : ""}`;
    case "crm_campaigns": return [d.name, d.status, d.daily_budget ? `daily budget ${d.daily_budget}` : null, d.lifetime_budget ? `lifetime budget ${d.lifetime_budget}` : null].filter(Boolean).join(" · ");
    default: return "";
  }
}

export default function AuditLog() {
  const { currentCompany } = useAuth();
  const q = useAsync<{ ready: boolean; data: Entry[] }>((signal) => api.get("/audit-logs", undefined, { signal }), [currentCompany?.id]);
  return (
    <div className="mx-auto max-w-6xl space-y-5 animate-in">
      <PageHeader title="Audit Log" subtitle="Important changes in the CRM: roles, connections, automation rules, campaigns and budgets." />
      {q.data && !q.data.ready ? <NotReadyNotice /> : null}
      <Card>
        {q.loading && !q.data ? <TableSkeleton rows={6} columns={4} /> : q.error && !q.data ? (
          <ErrorState title="Couldn't load the audit log" description={q.errorMessage} onRetry={() => void q.refetch()} />
        ) : q.data?.data.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-ink-3">
                <tr><th className="px-5 py-2.5">When</th><th className="px-3">Who</th><th className="px-3">What</th><th className="px-3">Change</th><th className="px-5">Details</th></tr>
              </thead>
              <tbody>
                {q.data.data.map((e) => (
                  <tr key={e.id} className="border-t border-line/70">
                    <td className="whitespace-nowrap px-5 py-2.5 text-xs text-ink-2">{formatDateTime(e.created_at)}</td>
                    <td className="px-3 font-semibold">{e.actor_name}</td>
                    <td className="px-3">{ENTITY[e.entity] ?? e.entity}</td>
                    <td className="px-3"><Badge tone={e.action === "delete" ? "danger" : e.action === "insert" ? "success" : "info"}>{e.action === "insert" ? "added" : e.action === "delete" ? "removed" : "changed"}</Badge></td>
                    <td className="px-5 text-xs text-ink-2">{summary(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState icon={<History className="size-6" />} title="Nothing recorded yet" description="Changes are recorded from the moment the SocialHub database update is run." />}
      </Card>
    </div>
  );
}
