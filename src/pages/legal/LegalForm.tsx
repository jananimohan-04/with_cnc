// Add / edit / view one Legal record with its scans.
import { useRef, useState } from 'react';
import { FileText, Loader2, Paperclip, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { addLegalFile, LEGAL_AREAS, MAX_FILE_BYTES, openLegalFile, removeLegalFile, saveLegal, type LegalFile, type LegalRecord } from '@/lib/legal';
import { showDate, type LegalArea } from '@/lib/legalDates';

export const field = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:bg-slate-50 disabled:text-slate-600';
const btn = 'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50';
export const primary = `${btn} bg-brand-600 text-white hover:bg-brand-700`;
export const secondary = `${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const sizeText = (n: number | null) => (n == null ? '' : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function LegalForm({ area, companyId, record, canEdit, onClose, onSaved, onChanged }: {
  area: LegalArea;
  companyId: string;
  /** null = a new one */
  record: LegalRecord | null;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** A file was removed or added while the form stays open. */
  onChanged: () => void;
}) {
  const def = LEGAL_AREAS[area];
  const [id, setId] = useState(record?.id ?? null);
  const [form, setForm] = useState<Record<string, string>>(() => Object.fromEntries(def.fields.map((f) => {
    const v = record?.[f.key];
    return [f.key, v == null ? (record || f.type !== 'select' ? '' : f.options?.[0] ?? '') : String(v)];
  })));
  const [files, setFiles] = useState<LegalFile[]>(record?.files ?? []);
  const [waiting, setWaiting] = useState<File[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const missing = def.fields.some((f) => f.required && !form[f.key]?.trim());
  const set = (k: string, v: string) => setForm((p) => ({ ...p, [k]: v }));

  function choose(list: FileList | null) {
    const all = [...(list ?? [])];
    const big = all.find((f) => f.size > MAX_FILE_BYTES);
    setError(big ? `${big.name} is larger than 50 MB.` : null);
    setWaiting((p) => [...p, ...all.filter((f) => f.size <= MAX_FILE_BYTES)]);
  }

  async function save() {
    if (missing || busy) return;
    const bad = def.fields.find((f) => f.type === 'money' && form[f.key]?.trim() && !(Number(form[f.key].replace(/,/g, '')) >= 0));
    if (bad) { setError(`${bad.label}: write a number.`); return; }
    setBusy(true); setError(null);
    let left = waiting;
    try {
      const saved = await saveLegal(companyId, area, id, form);
      setId(saved);   // if a file fails now, pressing Save again changes this record instead of adding a second one
      for (const f of waiting) { await addLegalFile(companyId, area, saved, f); left = left.slice(1); setWaiting(left); }
      onSaved();
    } catch (e) { setError(errorText(e)); setBusy(false); if (left.length < waiting.length || !record) onChanged(); }
  }

  async function dropFile(f: LegalFile) {
    setBusy(true); setError(null);
    try { await removeLegalFile(f); setFiles((p) => p.filter((x) => x.id !== f.id)); onChanged(); } catch (e) { setError(errorText(e)); }
    setBusy(false); setRemoving(null);
  }

  return (
    <Modal open onClose={onClose} size="lg" isDirty={waiting.length > 0}
      title={record ? (canEdit ? `Edit ${def.one}` : record.name) : `New ${def.one}`}
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className={secondary} disabled={busy} onClick={onClose}>{canEdit ? 'Cancel' : 'Close'}</button>
          {canEdit && <button type="button" className={primary} disabled={missing || busy} onClick={() => void save()}>{busy && <Loader2 size={16} className="animate-spin" />}Save</button>}
        </div>
      )}>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {def.fields.map((f, i) => (
          <label key={f.key} className={`block text-xs font-medium text-slate-600 ${i === 0 || f.type === 'notes' ? 'sm:col-span-2' : ''}`}>
            <span className="mb-1 block">{f.label}{f.required && <span className="text-red-600"> *</span>}</span>
            {f.type === 'select' ? (
              <select className={field} disabled={!canEdit} aria-label={f.label} value={form[f.key]} onChange={(e) => set(f.key, e.target.value)}>
                {/* a type written by an import that is not in the list stays as it is */}
                {(f.options!.includes(form[f.key]) ? f.options! : [form[f.key], ...f.options!]).map((o) => <option key={o} value={o}>{f.key === 'repeat_every' && o === 'None' ? 'Does not repeat' : o}</option>)}
              </select>
            ) : f.type === 'notes' ? (
              <textarea className={field} rows={3} maxLength={5000} disabled={!canEdit} aria-label={f.label} value={form[f.key]} onChange={(e) => set(f.key, e.target.value)} />
            ) : (
              <input className={field} disabled={!canEdit} aria-label={f.label} type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'money' ? 'decimal' : undefined}
                autoFocus={i === 0 && !record} maxLength={200} placeholder={canEdit ? f.placeholder : undefined} value={form[f.key]} onChange={(e) => set(f.key, e.target.value)} />
            )}
          </label>
        ))}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>

      <div className="mt-4 border-t border-slate-200 pt-3">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium text-slate-700">Files</p>
          {canEdit && <button type="button" className={`${secondary} ml-auto`} disabled={busy} onClick={() => picker.current?.click()}><Paperclip size={15} />Add file</button>}
          <input ref={picker} type="file" multiple className="hidden" accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,image/*" onChange={(e) => { choose(e.target.files); e.target.value = ''; }} />
        </div>
        {!files.length && !waiting.length && <p className="mt-1 text-sm text-slate-500">No files yet.</p>}
        <ul className="mt-2 space-y-1">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm">
              <FileText size={15} className="shrink-0 text-slate-400" />
              <button type="button" className="min-w-0 truncate text-left font-medium text-brand-700 hover:underline" title={f.file_name} onClick={() => openLegalFile(f).catch((e) => setError(errorText(e)))}>{f.file_name}</button>
              <span className="shrink-0 text-xs text-slate-500">{sizeText(f.size)}</span>
              {canEdit && (removing === f.id ? (
                <span className="ml-auto flex shrink-0 items-center gap-2 text-xs">Delete?
                  <button type="button" className="font-semibold text-red-600" disabled={busy} onClick={() => void dropFile(f)}>Yes</button>
                  <button type="button" className="font-semibold text-slate-600" disabled={busy} onClick={() => setRemoving(null)}>No</button>
                </span>
              ) : <button type="button" className="ml-auto shrink-0 p-1 text-slate-400 hover:text-red-600" aria-label={`Delete file ${f.file_name}`} onClick={() => setRemoving(f.id)}><Trash2 size={15} /></button>)}
            </li>
          ))}
          {waiting.map((f, i) => (
            <li key={`w${i}`} className="flex items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-sm text-slate-600">
              <FileText size={15} className="shrink-0 text-slate-400" />
              <span className="min-w-0 truncate">{f.name}</span><span className="shrink-0 text-xs text-slate-500">added when you save</span>
              <button type="button" className="ml-auto shrink-0 p-1 text-slate-400 hover:text-red-600" aria-label={`Remove ${f.name}`} disabled={busy} onClick={() => setWaiting((p) => p.filter((_, k) => k !== i))}><Trash2 size={15} /></button>
            </li>
          ))}
        </ul>
      </div>
      {record && typeof record.done_on === 'string' && <p className="mt-3 text-sm text-slate-600">Done on {showDate(record.done_on)}</p>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    </Modal>
  );
}
