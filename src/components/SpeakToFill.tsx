// "Speak to fill": say one sentence, look at what was understood, and put it into the form. Works on any form:
//   <SpeakToFill form="Enquiry" fields={[...]} onFill={(values) => ...} />
// It shows only when our own Argus AI is linked (Link AI APIs). Nothing is saved to the ERP from here.

import { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Plus, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/contexts/AuthContext';
import { AI_PROVIDERS_EVENT, extractFields, getArgusAi, setArgusCompany, training, warmArgusAi, type SpeakField, type SpeakValues } from '@/lib/ai/argusAi';
import { tryMic } from '@/lib/ai/speechToText';

const LANG_KEY = 'argus.speakToFill.lang';
const input = 'h-9 w-full rounded-lg border bg-white px-2.5 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500/30';
const blank = (fields: SpeakField[]): SpeakValues => Object.fromEntries(fields.map((f) => [f.key, f.type === 'list' ? [] : '']));
/** Short lists (products) help the voice model to hear the right word; a long customer list would not fit. */
const hintOf = (fields: SpeakField[]): string => fields.flatMap((f) => [...(f.fields ?? []), f]).flatMap((f) => (f.options ?? []).slice(0, 15)).join(', ').slice(0, 300);
const hasSomething = (v: unknown): boolean => (Array.isArray(v) ? v.some(hasSomething) : v && typeof v === 'object' ? Object.values(v).some(hasSomething) : v !== '' && v != null);

export function SpeakToFill({ form, fields, onFill, className }: { form: string; fields: SpeakField[]; onFill: (values: SpeakValues) => void; className?: string }) {
  const { company } = useAuth();
  const [linked, setLinked] = useState(() => !!getArgusAi());
  const [open, setOpen] = useState(false);
  useEffect(() => { setArgusCompany(company?.id); }, [company?.id]);
  useEffect(() => {
    const sync = () => setLinked(!!getArgusAi());
    window.addEventListener(AI_PROVIDERS_EVENT, sync);
    return () => window.removeEventListener(AI_PROVIDERS_EVENT, sync);
  }, []);
  if (!linked) return null;
  return (
    <>
      <button type="button" data-testid="speak-to-fill" onClick={() => setOpen(true)} title={`Say the ${form.toLowerCase()} and the form is filled for you`}
        className={className ?? 'inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border border-violet-300 bg-violet-50 px-2 text-[11px] font-bold text-violet-800 hover:bg-violet-100'}>
        <Mic size={12} /> Speak to fill
      </button>
      {open && <SpeakDialog form={form} fields={fields} onClose={() => setOpen(false)} onFill={(v) => { onFill(v); setOpen(false); }} />}
    </>
  );
}

function SpeakDialog({ form, fields, onFill, onClose }: { form: string; fields: SpeakField[]; onFill: (v: SpeakValues) => void; onClose: () => void }) {
  const [lang, setLang] = useState(() => { try { return localStorage.getItem(LANG_KEY) || 'ta-IN'; } catch { return 'ta-IN'; } });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'' | 'listen' | 'read'>('');
  const [error, setError] = useState('');
  const [values, setValues] = useState<SpeakValues | null>(null);
  const [unsure, setUnsure] = useState<string[]>([]);
  const [learn, setLearn] = useState(true);
  const found = useRef({ text: '', values: '' });   // what Argus AI understood, to see whether the person changed it
  const alive = useRef(true);
  useEffect(() => { alive.current = true; try { warmArgusAi(); } catch { /* unlinked meanwhile */ } return () => { alive.current = false; }; }, []);

  const read = async (say: string) => {
    if (!say.trim()) return;
    setBusy('read'); setError('');
    try {
      const r = await extractFields(form, fields, say.trim());
      if (!alive.current) return;
      const v = { ...blank(fields), ...r.values };
      found.current = { text: say.trim(), values: JSON.stringify(v) };
      setValues(v); setUnsure(r.unsure);
      if (!hasSomething(v)) setError('Nothing for this form was found in the sentence. Say it again, or type in the boxes.');
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : 'It did not work. Please try again.'); }
    if (alive.current) setBusy('');
  };

  const speak = async () => {
    setBusy('listen'); setError('');
    const r = await tryMic(lang, hintOf(fields));
    if (!alive.current) return;
    if (!r.text) { setBusy(''); setError(r.error || 'Nothing was heard.'); return; }
    const all = `${text.trim()} ${r.text}`.trim();
    setText(all);
    await read(all);
  };

  const change = (path: string, v: SpeakValues) => { setValues(v); setUnsure((u) => u.filter((x) => x !== path)); };

  const fill = () => {
    if (!values) return;
    // a corrected result is an example for the next time; it is sent in the background, the form does not wait for it
    if (learn && found.current.text && JSON.stringify(values) !== found.current.values) void training.addExample(form, found.current.text, values).catch(() => undefined);
    onFill(values);
  };

  const box = (f: SpeakField, value: any, path: string, set: (v: any) => void) => {
    const look = unsure.includes(path);
    const list = f.options?.length ? `speak-${path.replace(/\W/g, '-')}` : undefined;
    return (
      <label key={path} className="block min-w-0 flex-1 basis-32 text-xs font-semibold text-slate-600">
        {f.label}{look && <span className="ml-1 font-bold text-amber-700">(please check)</span>}
        <input aria-label={f.label} data-testid={`speak-${path}`} list={list} type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined}
          value={value ?? ''} onChange={(e) => set(f.type === 'number' ? e.target.value.replace(/[^\d.]/g, '') : e.target.value)}
          className={`mt-1 ${input} ${look ? 'border-amber-400 bg-amber-50' : 'border-slate-300'}`} />
        {list && <datalist id={list}>{f.options!.slice(0, 500).map((o) => <option key={o} value={o} />)}</datalist>}
      </label>
    );
  };

  return (
    <Modal open onClose={onClose} title={`Speak to fill: ${form}`} subtitle="Say it in one sentence, then check it" size="md" zIndex={80}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={learn} onChange={(e) => setLearn(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-violet-600" /> Learn from my changes
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
            <button type="button" data-testid="speak-fill" disabled={!values || !hasSomething(values) || !!busy} onClick={fill}
              className="h-9 rounded-lg bg-violet-700 px-4 text-xs font-bold text-white hover:bg-violet-800 disabled:opacity-50">Fill the form</button>
          </div>
        </div>
      }>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Language" value={lang} disabled={!!busy} onChange={(e) => { setLang(e.target.value); try { localStorage.setItem(LANG_KEY, e.target.value); } catch { /* storage blocked */ } }}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700">
            <option value="ta-IN">தமிழ் (Tamil)</option>
            <option value="en-IN">English</option>
          </select>
          <button type="button" data-testid="speak-now" disabled={!!busy} onClick={() => void speak()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-violet-700 px-3.5 text-xs font-bold text-white hover:bg-violet-800 disabled:opacity-60">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Mic size={14} />}
            {busy === 'listen' ? 'Listening, speak now…' : busy === 'read' ? 'Reading it…' : text ? 'Say more' : 'Speak'}
          </button>
        </div>
        <textarea aria-label="What was said" data-testid="speak-text" rows={2} value={text} onChange={(e) => setText(e.target.value)} disabled={!!busy}
          placeholder='For example: "Enquiry from ABC Engineering, 50 shafts and 20 flanges"'
          className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500/30" />
        {text.trim() && text.trim() !== found.current.text && !busy && (
          <button type="button" data-testid="speak-read" onClick={() => void read(text)} className="h-8 rounded-lg border border-violet-300 bg-white px-3 text-xs font-bold text-violet-800 hover:bg-violet-50">Read this text</button>
        )}
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-800">{error}</p>}
        {values && (
          <div className="space-y-3 border-t border-slate-200 pt-3" data-testid="speak-values">
            {fields.map((f) => f.type !== 'list' ? box(f, values[f.key], f.key, (v) => change(f.key, { ...values, [f.key]: v })) : (
              <div key={f.key} className="space-y-2">
                <div className="text-xs font-bold text-slate-700">{f.label}</div>
                {(values[f.key] as SpeakValues[]).map((row, i) => (
                  <div key={i} className="flex flex-wrap items-end gap-2">
                    {(f.fields ?? []).map((x) => box(x, row[x.key], `${f.key}.${i}.${x.key}`, (v) => change(`${f.key}.${i}.${x.key}`, { ...values, [f.key]: values[f.key].map((r: SpeakValues, k: number) => (k === i ? { ...r, [x.key]: v } : r)) })))}
                    <button type="button" aria-label={`Remove line ${i + 1}`} onClick={() => { setUnsure((u) => u.filter((x) => !x.startsWith(`${f.key}.`))); setValues({ ...values, [f.key]: values[f.key].filter((_: unknown, k: number) => k !== i) }); }}
                      className="mb-1 rounded-lg p-2 text-red-600 hover:bg-red-50"><Trash2 size={14} /></button>
                  </div>
                ))}
                <button type="button" onClick={() => setValues({ ...values, [f.key]: [...values[f.key], blank(f.fields ?? [])] })} className="inline-flex items-center gap-1 text-xs font-bold text-violet-800 hover:underline"><Plus size={13} /> Add a line</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
