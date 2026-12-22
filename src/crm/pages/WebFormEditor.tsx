// Build or change one web form (and its landing page): the fields, what happens after an entry, the look, the page
// around it, then share it as a link or put it on a website. The preview shows the saved version from the server.
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowDown, ArrowLeft, ArrowUp, Copy, ExternalLink, Plus, RefreshCw, Trash2 } from "lucide-react";
import { api, listOf } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { displayName } from "../lib/format";
import {
  WEB_FIELD_MAP_LABELS, WEB_FIELD_MAPS, WEB_FIELD_TYPE_LABELS, WEB_FIELD_TYPES, formUrl, starterFields, typeForMap,
  type WebField, type WebFieldMap, type WebFieldType, type WebForm, type WebFormPage, type WebFormSettings,
} from "../lib/webForms";
import { PageHeader } from "../components/ui/pagebits";
import { Button, Card, CardHeader, Field, Input, Select, Textarea } from "../components/ui/primitives";
import { ConfirmDialog } from "../components/ui/Modal";

interface Draft {
  name: string;
  slug: string;
  is_active: boolean;
  fields: WebField[];
  settings: WebFormSettings;
  page: WebFormPage;
}

const EMPTY: Draft = {
  name: "",
  slug: "",
  is_active: true,
  fields: starterFields(),
  settings: { submit_label: "Send", priority: "medium", accent: "#4f46e5", tags: [] },
  page: { enabled: false, show_company: true, bullets: [] },
};

const fromForm = (f: WebForm): Draft => ({
  name: f.name, slug: f.slug, is_active: f.is_active, fields: f.fields, settings: f.settings ?? {}, page: f.page ?? {},
});

const newId = (base: string, taken: string[]) => {
  if (!taken.includes(base)) return base;
  for (let i = 2; ; i++) if (!taken.includes(`${base}_${i}`)) return `${base}_${i}`;
};

function CopyBox({ label, value, rows = 1 }: { label: string; value: string; rows?: number }) {
  const toast = useToast();
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wide text-ink-2">{label}</span>
        <Button
          size="sm"
          variant="ghost"
          icon={<Copy className="size-3.5" />}
          onClick={() => void navigator.clipboard.writeText(value).then(() => toast.success("Copied."), () => toast.error("Copy failed", "Select the text and copy it."))}
        >
          Copy
        </Button>
      </div>
      {rows > 1 ? (
        <textarea readOnly rows={rows} value={value} className="w-full rounded-md border border-line bg-surface-2 p-2 font-mono text-[11px] text-ink-2" onFocus={(e) => e.currentTarget.select()} />
      ) : (
        <input readOnly value={value} className="w-full rounded-md border border-line bg-surface-2 px-2 py-1 font-mono text-[11px] text-ink-2" onFocus={(e) => e.currentTarget.select()} />
      )}
    </div>
  );
}

export default function WebFormEditor() {
  const { formId = "new" } = useParams();
  const isNew = formId === "new";
  const navigate = useNavigate();
  const toast = useToast();
  const { role } = useAuth();
  const canManage = can(role, PERMISSIONS.INTEGRATION_MANAGE);

  const list = useAsync<{ ready: boolean; base_url: string }>((signal) => api.get("/web-forms", undefined, { signal }), []);
  const form = useAsync<WebForm>((signal) => api.get(`/web-forms/${formId}`, undefined, { signal }), [formId], { enabled: !isNew });
  const members = useAsync<{ data: { user_id: string; profile?: { full_name?: string | null; email?: string | null } | null; role: string }[] }>(
    (signal) => api.get("/members", undefined, { signal }),
    [],
  );

  const [draft, setDraft] = useState<Draft | null>(isNew ? EMPTY : null);
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);
  const [previewMode, setPreviewMode] = useState<"page" | "embed">("page");

  useEffect(() => {
    if (form.data) {
      const d = fromForm(form.data);
      setDraft(d);
      setSaved(JSON.stringify(d));
    }
  }, [form.data]);

  const dirty = draft !== null && JSON.stringify(draft) !== saved;
  const base = list.data?.base_url ?? "";
  const url = !isNew && form.data ? formUrl(base, form.data.slug) : "";

  const setS = (patch: Partial<WebFormSettings>) => setDraft((d) => (d ? { ...d, settings: { ...d.settings, ...patch } } : d));
  const setP = (patch: Partial<WebFormPage>) => setDraft((d) => (d ? { ...d, page: { ...d.page, ...patch } } : d));
  const setField = (i: number, patch: Partial<WebField>) =>
    setDraft((d) => (d ? { ...d, fields: d.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) } : d));
  const moveField = (i: number, by: number) =>
    setDraft((d) => {
      if (!d) return d;
      const j = i + by;
      if (j < 0 || j >= d.fields.length) return d;
      const fields = [...d.fields];
      [fields[i], fields[j]] = [fields[j], fields[i]];
      return { ...d, fields };
    });
  const removeField = (i: number) => setDraft((d) => (d ? { ...d, fields: d.fields.filter((_, j) => j !== i) } : d));

  const usedMaps = useMemo(() => new Set((draft?.fields ?? []).map((f) => f.maps_to).filter(Boolean)), [draft?.fields]);

  function addLeadField(map: WebFieldMap) {
    setDraft((d) => {
      if (!d) return d;
      const id = newId(map, d.fields.map((f) => f.id));
      return { ...d, fields: [...d.fields, { id, type: typeForMap(map), label: WEB_FIELD_MAP_LABELS[map].replace(/ \(.*\)$/, ""), required: false, maps_to: map }] };
    });
  }
  function addQuestion() {
    setDraft((d) => {
      if (!d) return d;
      const id = newId(`q${d.fields.length + 1}`, d.fields.map((f) => f.id));
      return { ...d, fields: [...d.fields, { id, type: "text", label: "Your question", required: false, maps_to: null }] };
    });
  }

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError("");
    try {
      const body = { ...draft, slug: draft.slug.trim() || undefined };
      if (isNew) {
        const created = await api.post<WebForm>("/web-forms", body);
        toast.success("Form saved. It is live: share the link or put it on your website.");
        setSaved(JSON.stringify(fromForm(created)));
        navigate(`/crm/web-forms/${created.id}`, { replace: true });
      } else {
        const updated = await api.patch<WebForm>(`/web-forms/${formId}`, body);
        form.setData(updated);
        setPreviewKey((k) => k + 1);
        toast.success("Form saved.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    try {
      await api.delete(`/web-forms/${formId}`);
      toast.success("Form deleted. The leads it brought stay in the CRM.");
      navigate("/crm/web-forms");
    } catch (e) {
      toast.fromError(e, "Could not delete the form.");
    }
  }

  if (!draft) {
    return (
      <div className="space-y-3">
        <PageHeader title="Web form" />
        <Card className="p-4 text-sm text-ink-3">{form.errorMessage ?? "Loading…"}</Card>
      </div>
    );
  }

  const workers = (listOf(members.data)).filter((m) => m.role !== "viewer");
  const embedScript = url ? `<script src="${url}/embed.js" async></script>` : "";
  const embedFrame = url ? `<iframe src="${url}?embed=1" style="width:100%;min-height:640px;border:0" title="${draft.name.replace(/"/g, "")}"></iframe>` : "";

  return (
    <div className="space-y-3">
      <PageHeader
        title={isNew ? "New web form" : draft.name || "Web form"}
        subtitle="Every entry becomes a lead with the source Website form."
        actions={
          <>
            <Link to="/crm/web-forms"><Button size="sm" variant="secondary" icon={<ArrowLeft className="size-4" />}>All forms</Button></Link>
            {!isNew && canManage ? <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => setConfirmDelete(true)}>Delete</Button> : null}
            {canManage ? <Button size="sm" variant="primary" loading={saving} disabled={!dirty && !isNew} onClick={() => void save()}>{isNew ? "Save and publish" : dirty ? "Save changes" : "Saved"}</Button> : null}
          </>
        }
      />
      {list.data && !list.data.ready ? <Card className="border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Web forms are not set up in the database yet: run 20261231000000_crm_web_forms.sql in Supabase.</Card> : null}
      {error ? <Card className="border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</Card> : null}

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <fieldset disabled={!canManage} className="min-w-0 space-y-3">
          {/* ------------------------------------------------------------ basics */}
          <Card>
            <CardHeader title="Basics" />
            <div className="grid gap-3 p-3 sm:grid-cols-2">
              <Field label="Form name" required hint="Only your team sees this; it is also kept on each lead.">
                <Input value={draft.name} maxLength={120} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. CNC quote request" />
              </Field>
              <Field label="Web address" hint={isNew ? "Leave empty to make one from the name." : "Changing it breaks links already shared."}>
                <Input value={draft.slug} maxLength={64} onChange={(e) => setDraft({ ...draft, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} placeholder="cnc-quote" />
              </Field>
              <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
                <input type="checkbox" checked={draft.is_active} onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })} />
                Live: the form takes entries (switch off to pause it)
              </label>
            </div>
          </Card>

          {/* ------------------------------------------------------------ fields */}
          <Card>
            <CardHeader title="Fields" subtitle="Each answer goes to the lead field you choose; the rest are kept in the lead's notes." />
            <div className="divide-y divide-line">
              {draft.fields.map((f, i) => (
                <div key={i} className="grid gap-2 px-3 py-2 sm:grid-cols-[1fr_8.5rem_10rem_auto]">
                  <Input value={f.label} maxLength={120} onChange={(e) => setField(i, { label: e.target.value })} aria-label="Label" />
                  <Select value={f.type} onChange={(e) => setField(i, { type: e.target.value as WebFieldType, options: e.target.value === "select" ? f.options ?? ["Option 1", "Option 2"] : undefined })} aria-label="Type">
                    {WEB_FIELD_TYPES.map((t) => <option key={t} value={t}>{WEB_FIELD_TYPE_LABELS[t]}</option>)}
                  </Select>
                  <Select value={f.maps_to ?? ""} onChange={(e) => setField(i, { maps_to: (e.target.value || null) as WebFieldMap | null })} aria-label="Goes to">
                    <option value="">Into the notes</option>
                    {WEB_FIELD_MAPS.map((m) => (
                      <option key={m} value={m} disabled={m !== "notes" && m !== f.maps_to && usedMaps.has(m)}>{WEB_FIELD_MAP_LABELS[m]}</option>
                    ))}
                  </Select>
                  <div className="flex items-center gap-1">
                    <label className="mr-1 flex items-center gap-1 text-[11px] text-ink-2" title="Must be filled in">
                      <input type="checkbox" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} /> Required
                    </label>
                    <Button size="sm" variant="ghost" aria-label="Move up" onClick={() => moveField(i, -1)} disabled={i === 0}><ArrowUp className="size-3.5" /></Button>
                    <Button size="sm" variant="ghost" aria-label="Move down" onClick={() => moveField(i, 1)} disabled={i === draft.fields.length - 1}><ArrowDown className="size-3.5" /></Button>
                    <Button size="sm" variant="ghost" aria-label="Remove field" onClick={() => removeField(i)}><Trash2 className="size-3.5" /></Button>
                  </div>
                  {f.type === "select" ? (
                    <Textarea
                      className="sm:col-span-4"
                      rows={2}
                      value={(f.options ?? []).join("\n")}
                      onChange={(e) => setField(i, { options: e.target.value.split("\n").map((o) => o.slice(0, 120)) })}
                      placeholder="One choice per line"
                    />
                  ) : null}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
              <Select
                className="w-auto"
                value=""
                onChange={(e) => { if (e.target.value) addLeadField(e.target.value as WebFieldMap); }}
                aria-label="Add a lead field"
              >
                <option value="">+ Add a lead field…</option>
                {WEB_FIELD_MAPS.filter((m) => m === "notes" || !usedMaps.has(m)).map((m) => <option key={m} value={m}>{WEB_FIELD_MAP_LABELS[m]}</option>)}
              </Select>
              <Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={addQuestion}>Add your own question</Button>
            </div>
          </Card>

          {/* ------------------------------------------------------------ after sending */}
          <Card>
            <CardHeader title="After an entry" />
            <div className="grid gap-3 p-3 sm:grid-cols-2">
              <Field label="Give the lead to">
                <Select value={draft.settings.assign_to ?? ""} onChange={(e) => setS({ assign_to: e.target.value || null })}>
                  <option value="">Nobody: use the lead assignment from Settings</option>
                  {workers.map((m) => <option key={m.user_id} value={m.user_id}>{displayName(m.profile ?? null)}</option>)}
                </Select>
              </Field>
              <Field label="Priority">
                <Select value={draft.settings.priority ?? "medium"} onChange={(e) => setS({ priority: e.target.value as WebFormSettings["priority"] })}>
                  <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option>
                </Select>
              </Field>
              <Field label="Campaign" hint="Kept on the lead. Left empty, the utm_campaign of the link is used.">
                <Input value={draft.settings.campaign ?? ""} maxLength={200} onChange={(e) => setS({ campaign: e.target.value })} />
              </Field>
              <Field label="Tags" hint="Separate with commas (up to 10).">
                <Input value={(draft.settings.tags ?? []).join(", ")} onChange={(e) => setS({ tags: e.target.value.split(",").map((t) => t.trimStart()).slice(0, 10) })} />
              </Field>
              <Field label="Thank-you heading">
                <Input value={draft.settings.thank_you_title ?? ""} maxLength={120} onChange={(e) => setS({ thank_you_title: e.target.value })} placeholder="Thank you!" />
              </Field>
              <Field label="Thank-you message">
                <Input value={draft.settings.thank_you ?? ""} maxLength={1000} onChange={(e) => setS({ thank_you: e.target.value })} placeholder="We have your details and will get in touch with you soon." />
              </Field>
              <Field label="Or open this page instead" hint="Optional, e.g. your own thank-you page." className="sm:col-span-2">
                <Input value={draft.settings.redirect_url ?? ""} maxLength={1000} onChange={(e) => setS({ redirect_url: e.target.value })} placeholder="https://" />
              </Field>
            </div>
          </Card>

          {/* ------------------------------------------------------------ look */}
          <Card>
            <CardHeader title="Look of the form" />
            <div className="grid gap-3 p-3 sm:grid-cols-2">
              <Field label="Heading above the form">
                <Input value={draft.settings.form_title ?? ""} maxLength={120} onChange={(e) => setS({ form_title: e.target.value })} placeholder="Get a free quote" />
              </Field>
              <Field label="Button text">
                <Input value={draft.settings.submit_label ?? ""} maxLength={60} onChange={(e) => setS({ submit_label: e.target.value })} placeholder="Send" />
              </Field>
              <Field label="Short text above the fields" className="sm:col-span-2">
                <Input value={draft.settings.form_intro ?? ""} maxLength={400} onChange={(e) => setS({ form_intro: e.target.value })} />
              </Field>
              <Field label="Agreement tick box" hint="Optional. When filled in, people must tick it, e.g. to agree to be contacted." className="sm:col-span-2">
                <Input value={draft.settings.consent_text ?? ""} maxLength={500} onChange={(e) => setS({ consent_text: e.target.value })} placeholder="I agree to be contacted about my enquiry." />
              </Field>
              <Field label="Colour">
                <div className="flex items-center gap-2">
                  <input type="color" value={draft.settings.accent ?? "#4f46e5"} onChange={(e) => setS({ accent: e.target.value })} className="h-8 w-12 cursor-pointer rounded border border-line" />
                  <span className="font-mono text-xs text-ink-2">{draft.settings.accent ?? "#4f46e5"}</span>
                </div>
              </Field>
            </div>
          </Card>

          {/* ------------------------------------------------------------ landing page */}
          <Card>
            <CardHeader title="Landing page" subtitle="Put the form on a full page with a headline, text and a picture." />
            <div className="grid gap-3 p-3 sm:grid-cols-2">
              <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
                <input type="checkbox" checked={!!draft.page.enabled} onChange={(e) => setP({ enabled: e.target.checked })} />
                Show the form on a landing page
              </label>
              {draft.page.enabled ? (
                <>
                  <Field label="Headline" className="sm:col-span-2">
                    <Input value={draft.page.headline ?? ""} maxLength={200} onChange={(e) => setP({ headline: e.target.value })} placeholder="Precision CNC parts, delivered on time" />
                  </Field>
                  <Field label="Sub-headline" className="sm:col-span-2">
                    <Input value={draft.page.subheadline ?? ""} maxLength={400} onChange={(e) => setP({ subheadline: e.target.value })} />
                  </Field>
                  <Field label="Text" hint="A blank line starts a new paragraph." className="sm:col-span-2">
                    <Textarea rows={4} value={draft.page.body ?? ""} maxLength={6000} onChange={(e) => setP({ body: e.target.value })} />
                  </Field>
                  <Field label="Points with a tick" hint="One per line (up to 12)." className="sm:col-span-2">
                    <Textarea rows={3} value={(draft.page.bullets ?? []).join("\n")} onChange={(e) => setP({ bullets: e.target.value.split("\n").slice(0, 12) })} />
                  </Field>
                  <Field label="Picture address" hint="A picture already online (https://...)." className="sm:col-span-2">
                    <Input value={draft.page.image_url ?? ""} maxLength={1000} onChange={(e) => setP({ image_url: e.target.value })} placeholder="https://" />
                  </Field>
                </>
              ) : null}
              <label className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" checked={draft.page.show_company !== false} onChange={(e) => setP({ show_company: e.target.checked })} />
                Show the company name
              </label>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" checked={!!draft.page.noindex} onChange={(e) => setP({ noindex: e.target.checked })} />
                Keep it out of Google search
              </label>
            </div>
          </Card>
        </fieldset>

        {/* ------------------------------------------------------------ preview + share */}
        <div className="min-w-0 space-y-3 xl:sticky xl:top-3 xl:self-start">
          <Card>
            <CardHeader
              title="Share"
              subtitle={url ? (draft.is_active ? "Live: entries become leads straight away." : "Paused: the link shows that the form is closed.") : "Save the form to get its link."}
            />
            {url ? (
              <div className="space-y-3 p-3">
                <CopyBox label="Link for ads, WhatsApp, e-mails and QR codes" value={url} />
                <CopyBox label="Put it on your website (paste where the form should be)" value={embedScript} />
                <CopyBox label="Or as an iframe" value={embedFrame} rows={2} />
                <p className="text-[11px] text-ink-3">
                  Add utm_source / utm_campaign to the link (for example ?utm_source=facebook&amp;utm_campaign=diwali) and they are kept on the lead.
                </p>
              </div>
            ) : null}
          </Card>
          {url ? (
            <Card>
              <CardHeader
                title="Preview"
                subtitle={dirty ? "Showing the saved version: save to see your changes." : "As visitors see it. Preview visits are not counted."}
                actions={
                  <>
                    <Select className="w-auto" value={previewMode} onChange={(e) => setPreviewMode(e.target.value as "page" | "embed")} aria-label="Preview">
                      <option value="page">Page</option>
                      <option value="embed">On a website</option>
                    </Select>
                    <Button size="sm" variant="ghost" aria-label="Reload" onClick={() => setPreviewKey((k) => k + 1)}><RefreshCw className="size-3.5" /></Button>
                    <a href={`${url}?preview=1`} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost" aria-label="Open"><ExternalLink className="size-3.5" /></Button></a>
                  </>
                }
              />
              <iframe
                key={`${previewKey}-${previewMode}`}
                title="Form preview"
                src={`${url}?preview=1${previewMode === "embed" ? "&embed=1" : ""}`}
                className="h-[680px] w-full rounded-b-xl border-0 bg-slate-50"
              />
            </Card>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => void remove()}
        title="Delete this form?"
        description="Its link and website code stop working. The leads it brought stay in the CRM."
        confirmLabel="Delete form"
      />
    </div>
  );
}
