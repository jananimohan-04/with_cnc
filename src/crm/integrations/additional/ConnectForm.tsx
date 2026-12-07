// Connect a channel that has no sign-in page (WhatsApp Business: phone number ID + token; Telegram: bot token).
// The values go straight to the BI server, which checks them with the platform and stores the token encrypted;
// they are never kept in the browser.
import { useState } from "react";
import { Plug } from "lucide-react";
import { api } from "../../lib/api";
import { useToast } from "../../providers/ToastProvider";
import { Modal } from "../../components/ui/Modal";
import { Button, Field, Input } from "../../components/ui/primitives";
import type { ChannelState } from "./registry";

export function ConnectForm({ channel, onClose, onDone }: { channel: ChannelState; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const fields = channel.connect.fields ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const ready = fields.every((f) => f.optional || (values[f.key] ?? "").trim());

  async function submit() {
    setBusy(true);
    try {
      const r = await api.post<{ account: string; warning: string | null }>(`/additional/channels/${channel.provider}/credentials`, values);
      if (r?.warning) toast.info(`${channel.name} connected`, r.warning);
      else toast.success(`${channel.name} connected`, r?.account ? `Connected as ${r.account}.` : undefined);
      onDone();
      onClose();
    } catch (e) { toast.fromError(e, `Could not connect ${channel.name}`); }
    finally { setBusy(false); }
  }

  return (
    <Modal open onClose={onClose} title={`Connect ${channel.name}`} description="Checked with the platform, then stored encrypted on the BI server only."
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button icon={<Plug className="size-4" />} loading={busy} disabled={!ready} onClick={() => void submit()}>Connect</Button>
        </>
      )}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }} autoComplete="off">
        {fields.map((f) => (
          <Field key={f.key} label={f.label} hint={f.help ?? undefined} required={!f.optional} htmlFor={`cf-${f.key}`}>
            <Input id={`cf-${f.key}`} type={f.secret ? "password" : "text"} autoComplete="off" spellCheck={false}
              value={values[f.key] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
          </Field>
        ))}
        <p className="text-xs text-ink-3">{channel.note}</p>
      </form>
    </Modal>
  );
}
