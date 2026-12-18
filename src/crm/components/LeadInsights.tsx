// Lead page cards (Phase 3): the lead score with its reasons, and an AI suggestion for the next step. The suggestion
// uses the company's own AI setup (its Default AI, which can be the company's own Argus AI), with the built-in AI as
// the safety net, so it works without any extra key.
import { useState } from "react";
import { Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useToast } from "../providers/ToastProvider";
import { useAuth } from "../providers/AuthProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { FOLLOW_UP_TYPES, type FollowUpType, type Lead, type LeadActivity, type LeadNote } from "../lib/types";
import { Button, Card, CardHeader } from "./ui/primitives";
import { statusLabel, toLocalInputValue } from "../lib/format";
import { whatsappNumber } from "../lib/contact";
import { emptyFollowUpDraft, type FollowUpDraft } from "../lib/followUpTypes";
import { FollowUpEditor } from "./FollowUpEditor";
import { aiComplete } from "@/lib/ai/run";
import { loadCompanyAi } from "@/lib/ai/providers";
import { setArgusCompany } from "@/lib/ai/argusAi";

export interface LeadScore { score: number; grade: "hot" | "warm" | "cold"; reasons: { label: string; points: number }[] }

const GRADE_STYLE: Record<LeadScore["grade"], { label: string; chip: string; bar: string }> = {
  hot: { label: "Hot", chip: "bg-rose-100 text-rose-700 ring-rose-200", bar: "bg-rose-500" },
  warm: { label: "Warm", chip: "bg-amber-100 text-amber-800 ring-amber-200", bar: "bg-amber-500" },
  cold: { label: "Cold", chip: "bg-sky-100 text-sky-700 ring-sky-200", bar: "bg-sky-500" },
};

/** Small "82 Hot" chip, used in lists. */
export function ScoreChip({ score }: { score: LeadScore | undefined }) {
  if (!score) return null;
  const g = GRADE_STYLE[score.grade];
  return (
    <span
      title={`Lead score ${score.score} / 100 (${g.label})`}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ring-1 ring-inset ${g.chip}`}
    >
      {score.score}
      <span className="font-semibold">{g.label}</span>
    </span>
  );
}

export function LeadScoreCard({ lead, refreshKey }: { lead: Lead; refreshKey: unknown }) {
  const closed = lead.status === "converted" || lead.status === "lost";
  const res = useAsync<{ scores: Record<string, LeadScore> }>(
    (signal) => api.post("/leads/scores", { ids: [lead.id] }, { signal }),
    [lead.id, lead.updated_at, refreshKey],
    { enabled: !closed },
  );
  const score = res.data?.scores?.[lead.id];

  return (
    <Card>
      <CardHeader title="Lead score" subtitle="Worked out from the details, stage and activity" />
      <div className="p-3">
        {closed ? (
          <p className="text-sm text-ink-2">This lead is {lead.status === "converted" ? "won" : "lost"}, so it is not scored.</p>
        ) : res.error ? (
          <p className="text-sm text-rose-600">The score could not be worked out: {res.errorMessage}</p>
        ) : !score ? (
          <p className="text-sm text-ink-3">Working it out…</p>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <span className="font-display text-3xl font-bold tabular-nums text-ink">{score.score}</span>
              <span className="text-xs text-ink-3">/ 100</span>
              <ScoreChip score={score} />
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2">
              <div className={`h-full ${GRADE_STYLE[score.grade].bar}`} style={{ width: `${score.score}%` }} />
            </div>
            <ul className="mt-3 space-y-1 text-xs">
              {score.reasons.map((r) => (
                <li key={r.label} className="flex items-center justify-between gap-2">
                  <span className="text-ink-2">{r.label}</span>
                  <span className={`font-semibold tabular-nums ${r.points < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                    {r.points > 0 ? `+${r.points}` : r.points}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-ink-3">Hot is 70 and over, Warm 40 to 69, Cold under 40.</p>
          </>
        )}
      </div>
    </Card>
  );
}

interface Suggestion {
  summary: string;
  next_action: string;
  follow_up: { title: string; type: FollowUpType; due_in_hours: number } | null;
  whatsapp_message: string;
}

const SYSTEM = `You are a sales assistant inside a CRM. You get one lead with its details, stage, recent activity, notes and score.
Suggest the single best next step for the salesperson. Be concrete and short. Use only the facts given; do not invent prices, products or dates.
Answer with one JSON object:
{"summary": "<2 sentences: where this lead stands>",
 "next_action": "<one sentence: what to do next and why>",
 "follow_up": {"title": "<short follow-up title>", "type": "call|email|meeting|demo|task|other", "due_in_hours": <number 1-336>} or null,
 "whatsapp_message": "<a short, polite message the salesperson can send the customer, in the language of the lead's notes; empty if no phone>"}`;

function parseSuggestion(text: string): Suggestion | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]) as Record<string, unknown>;
    const fu = o.follow_up as Record<string, unknown> | null | undefined;
    const type = FOLLOW_UP_TYPES.includes(String(fu?.type) as FollowUpType) ? (String(fu?.type) as FollowUpType) : "call";
    const hours = Math.min(336, Math.max(1, Number(fu?.due_in_hours) || 24));
    return {
      summary: String(o.summary ?? "").trim(),
      next_action: String(o.next_action ?? "").trim(),
      follow_up: fu && String(fu.title ?? "").trim() ? { title: String(fu.title).trim().slice(0, 200), type, due_in_hours: hours } : null,
      whatsapp_message: String(o.whatsapp_message ?? "").trim(),
    };
  } catch {
    return null;
  }
}

function leadContext(lead: Lead, activity: LeadActivity[], notes: LeadNote[], score: LeadScore | undefined): string {
  const lines = [
    `Name: ${lead.full_name}`,
    lead.organization ? `Company: ${lead.organization}` : "",
    `Has phone: ${lead.phone ? "yes" : "no"}; has e-mail: ${lead.email ? "yes" : "no"}`,
    `Stage: ${statusLabel(lead.status)}; priority: ${lead.priority}; source: ${String(lead.source).replace(/_/g, " ")}`,
    lead.interested_in ? `Interested in: ${lead.interested_in}` : "",
    Number(lead.expected_value) > 0 ? `Expected value: ${lead.expected_value}` : "",
    `Created: ${lead.created_at}; now: ${new Date().toISOString()}`,
    lead.next_follow_up_at ? `Next follow-up: ${lead.next_follow_up_at}` : "No follow-up planned",
    score ? `Score: ${score.score}/100 (${score.grade}); ${score.reasons.map((r) => `${r.label} ${r.points > 0 ? "+" : ""}${r.points}`).join(", ")}` : "",
    "",
    "Recent activity (newest first):",
    ...activity.slice(0, 15).map((a) => {
      const meta = a.metadata && Object.keys(a.metadata).length ? ` ${JSON.stringify(a.metadata).slice(0, 160)}` : "";
      const change = a.field ? ` ${a.field}: ${a.old_value ?? ""} -> ${a.new_value ?? ""}` : "";
      return `- ${a.created_at} ${a.action}${change}${meta}`;
    }),
    "",
    "Notes (newest first):",
    ...notes.slice(0, 8).map((n) => `- ${n.created_at}: ${n.body.slice(0, 400)}`),
  ];
  return lines.filter((l, i) => l !== "" || i > 0).join("\n");
}

export function AiSuggestionCard({
  lead,
  activity,
  notes,
  onChanged,
}: {
  lead: Lead;
  activity: LeadActivity[];
  notes: LeadNote[];
  onChanged: () => void;
}) {
  const { role, companyId } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tip, setTip] = useState<Suggestion | null>(null);
  const [draft, setDraft] = useState<FollowUpDraft | null>(null);
  const [saving, setSaving] = useState(false);

  async function suggest() {
    setBusy(true);
    setError("");
    try {
      setArgusCompany(companyId);
      await loadCompanyAi(companyId);
      let score: LeadScore | undefined;
      if (lead.status !== "converted" && lead.status !== "lost") {
        const r = await api.post<{ scores: Record<string, LeadScore> }>("/leads/scores", { ids: [lead.id] }).catch(() => null);
        score = r?.scores?.[lead.id];
      }
      const text = await aiComplete(SYSTEM, [{ role: "user", text: leadContext(lead, activity, notes, score) }], {
        jsonMode: true,
        maxTokens: 600,
        temperature: 0.3,
      });
      const parsed = parseSuggestion(text);
      if (!parsed || !parsed.next_action) throw new Error("The AI answer could not be read. Try again.");
      setTip(parsed);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveAsNote() {
    if (!tip) return;
    setSaving(true);
    try {
      const body = [`AI suggestion: ${tip.next_action}`, tip.summary ? `Summary: ${tip.summary}` : ""].filter(Boolean).join("\n");
      await api.post(`/leads/${lead.id}/notes`, { body });
      toast.success("Saved as a note.");
      onChanged();
    } catch (e) {
      toast.fromError(e, "The note could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  function openFollowUp() {
    if (!tip?.follow_up) return;
    const due = new Date(Date.now() + tip.follow_up.due_in_hours * 3_600_000).toISOString();
    setDraft({
      ...emptyFollowUpDraft(toLocalInputValue(due), lead.id),
      type: tip.follow_up.type,
      title: tip.follow_up.title,
      description: tip.next_action,
      assigned_to: lead.assigned_to ?? "",
    });
  }

  const phone = lead.phone ? whatsappNumber(lead.phone) : "";

  return (
    <Card>
      <CardHeader
        title="AI suggestion"
        subtitle="Uses your company's AI setup"
        actions={
          <Button variant="secondary" size="sm" onClick={() => void suggest()} disabled={busy}>
            <Sparkles className="size-4" aria-hidden />
            {busy ? "Thinking…" : tip ? "Ask again" : "Suggest next step"}
          </Button>
        }
      />
      <div className="space-y-2 p-3 text-sm">
        {error ? <p className="text-rose-600">{error}</p> : null}
        {!tip && !error ? (
          <p className="text-ink-3">Reads this lead's details, activity and notes and suggests what to do next. Nothing is changed until you choose.</p>
        ) : null}
        {tip ? (
          <>
            {tip.summary ? <p className="text-ink-2">{tip.summary}</p> : null}
            <p className="rounded-lg bg-violet-50 px-2.5 py-2 font-medium text-violet-900 ring-1 ring-violet-200">{tip.next_action}</p>
            {tip.whatsapp_message ? (
              <div className="rounded-lg bg-surface-2 px-2.5 py-2 text-xs text-ink-2">
                <div className="mb-1 font-semibold text-ink">Message to send</div>
                <p className="whitespace-pre-wrap">{tip.whatsapp_message}</p>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2 pt-1">
              {tip.follow_up && can(role, PERMISSIONS.FOLLOW_UP_CREATE) ? (
                <Button variant="primary" size="sm" onClick={openFollowUp}>Create this follow-up</Button>
              ) : null}
              {tip.whatsapp_message ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(tip.whatsapp_message).then(() => toast.success("Message copied."), () => undefined);
                  }}
                >
                  Copy message
                </Button>
              ) : null}
              {tip.whatsapp_message && phone ? (
                <a href={`https://wa.me/${phone}?text=${encodeURIComponent(tip.whatsapp_message)}`} target="_blank" rel="noreferrer">
                  <Button variant="secondary" size="sm">Open in WhatsApp</Button>
                </a>
              ) : null}
              {can(role, PERMISSIONS.NOTE_CREATE) ? (
                <Button variant="ghost" size="sm" onClick={() => void saveAsNote()} disabled={saving}>
                  Save as note
                </Button>
              ) : null}
            </div>
            <p className="text-[11px] text-ink-3">AI suggestions can be wrong: check before you act.</p>
          </>
        ) : null}
      </div>
      {draft ? (
        <FollowUpEditor
          initial={draft}
          onClose={() => setDraft(null)}
          onSaved={() => {
            setDraft(null);
            onChanged();
          }}
        />
      ) : null}
    </Card>
  );
}
