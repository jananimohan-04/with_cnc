// One-time setup of an Additional Channel, in plain steps: where to create the app, which address to paste there,
// and the app keys (a BI Super Admin saves them; they are stored encrypted on the BI server, never in the browser).
import { useState } from "react";
import { CheckCircle2, Circle, ExternalLink, KeyRound } from "lucide-react";
import { api } from "../../lib/api";
import { useAsync } from "../../lib/hooks";
import { useToast } from "../../providers/ToastProvider";
import { Modal } from "../../components/ui/Modal";
import { Button, Field, Input } from "../../components/ui/primitives";
import { CopyLine } from "../../pages/IntegrationSetup";
import type { ChannelState } from "./registry";

interface KeyField { key: string; label: string; help: string | null; secret: boolean; set: boolean; from_server: boolean; value: string | null }
interface Approval { key: string; label: string; help: string | null; on: boolean; from_server: boolean }
interface Address { label: string; url: string }
interface Part { callbacks: Address[]; keys: KeyField[]; approvals: Approval[] }
interface Guide extends Partial<Part> {
  provider: string; name: string; needed: boolean; text?: string; done?: boolean; can_edit: boolean; table_ready?: boolean;
  portal?: { label: string; url: string }; steps?: string[];
  optional?: (Part & { title: string; text: string }) | null;
}

export function SetupModal({ channel, onClose, onDone }: { channel: ChannelState; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const q = useAsync<Guide>((signal) => api.get(`/additional/setup/${channel.provider}`, undefined, { signal }), [channel.provider]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [approvals, setApprovals] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const g = q.data;
  const edit = !!g?.can_edit;

  async function save() {
    setBusy(true);
    try {
      const r = await api.post<Guide>(`/additional/setup/${channel.provider}`, { values, approvals });
      if (r) q.setData(r);
      setValues({}); setApprovals({});
      toast.success(`${channel.name} setup saved`, r?.done ? "Now press Connect on the card." : "Saved. Fill in the rest to finish.");
      onDone();
    } catch (e) { toast.fromError(e, "Could not save"); }
    finally { setBusy(false); }
  }

  const keyBox = (f: KeyField) => (
    <Field key={f.key} label={f.label} hint={f.from_server ? "Set in the server settings." : f.help ?? (f.set ? "Saved. Leave empty to keep it." : undefined)}>
      <div className="flex gap-2">
        <Input type={f.secret ? "password" : "text"} autoComplete="off" disabled={!edit || f.from_server}
          placeholder={f.set ? (f.secret ? "•••••••• saved" : f.value ?? "saved") : "Paste here"}
          value={values[f.key] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
        {f.key === "WHATSAPP_VERIFY_TOKEN" && edit && !f.from_server ? (
          <Button size="sm" variant="secondary" onClick={() => setValues((v) => ({ ...v, [f.key]: `argus-${crypto.randomUUID().replace(/-/g, "")}` }))}>Generate</Button>
        ) : null}
      </div>
    </Field>
  );
  const approvalBox = (a: Approval) => (
    <label key={a.key} className="flex items-start gap-2 text-sm text-ink-2">
      <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" disabled={!edit || a.from_server}
        checked={approvals[a.key] ?? a.on} onChange={(e) => setApprovals((v) => ({ ...v, [a.key]: e.target.checked }))} />
      <span>{a.label}</span>
    </label>
  );
  const changed = Object.values(values).some((v) => v.trim()) || Object.keys(approvals).length > 0;

  return (
    <Modal open onClose={onClose} size="lg" title={`Set up ${channel.name}`}
      description={g?.needed ? "One time only. After this, anyone allowed can press Connect." : undefined}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          {edit && g?.needed ? <Button loading={busy} disabled={!changed} icon={<KeyRound className="size-4" />} onClick={() => void save()}>Save</Button> : null}
        </>
      )}>
      {q.loading && !g ? <p className="text-sm text-ink-3">Loading…</p> : null}
      {q.errorMessage && !g ? <p className="text-sm text-danger">{q.errorMessage}</p> : null}
      {g && !g.needed ? <p className="text-sm text-ink-2">{g.text}</p> : null}
      {g && g.needed ? (
        <div className="space-y-5">
          <p className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm ring-1 ${g.done ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-800 ring-amber-200"}`}>
            {g.done ? <CheckCircle2 className="size-4" /> : <Circle className="size-4" />}
            {g.done ? "Setup is complete. Close this and press Connect." : "Not finished yet. Follow the steps below."}
          </p>
          {!edit ? <p className="text-xs text-ink-3">Only a BI Super Admin can save these. Share this page with them.</p> : null}
          {g.table_ready === false ? <p className="text-xs text-danger">Run the SQL file 20261204000000_crm_app_settings.sql first, then save.</p> : null}

          <ol className="space-y-2">
            {(g.steps ?? []).map((s, i) => (
              <li key={i} className="flex gap-3 text-sm text-ink-2">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">{i + 1}</span>
                <span className="pt-0.5">{s}</span>
              </li>
            ))}
          </ol>
          {g.portal ? (
            <a href={g.portal.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
              Open {g.portal.label} <ExternalLink className="size-3.5" />
            </a>
          ) : null}
          {(g.callbacks ?? []).map((c) => <CopyLine key={c.url} label={c.label} value={c.url} />)}
          <div className="grid gap-3 sm:grid-cols-2">{(g.keys ?? []).map(keyBox)}</div>
          {(g.approvals ?? []).length ? <div className="space-y-2">{(g.approvals ?? []).map(approvalBox)}</div> : null}

          {g.optional ? (
            <details className="rounded-xl ring-1 ring-line">
              <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-ink">{g.optional.title}</summary>
              <div className="space-y-3 px-3 pb-3">
                <p className="text-xs text-ink-3">{g.optional.text}</p>
                {g.optional.callbacks.map((c) => <CopyLine key={c.url} label={c.label} value={c.url} />)}
                {g.optional.keys.length ? <div className="grid gap-3 sm:grid-cols-2">{g.optional.keys.map(keyBox)}</div> : null}
                {g.optional.approvals.map(approvalBox)}
              </div>
            </details>
          ) : null}
          {edit ? <p className="text-[11px] text-ink-3">Keys are stored encrypted on the BI server. It can take up to a minute before every server uses new keys.</p> : null}
        </div>
      ) : null}
    </Modal>
  );
}
