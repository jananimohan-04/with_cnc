// Train Argus AI (our own service): the words it should know, what it hears wrongly, and examples of filled forms.
// Everything works from the next sentence on, and each entry can be removed again.

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Mic, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { getArgusAi, training, type Training } from '@/lib/ai/argusAi';
import { getMicProvider } from '@/lib/ai/providers';
import { tryMic } from '@/lib/ai/speechToText';

const box = 'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500/30';
const main = 'inline-flex h-9 items-center gap-1.5 rounded-lg bg-violet-700 px-3.5 text-xs font-bold text-white hover:bg-violet-800 disabled:opacity-50';
type Tab = 'speak' | 'words' | 'examples';

/** {company:'ABC', items:[{productName:'shaft', quantity:50}]} -> "ABC · shaft 50" */
const inWords = (v: unknown): string => (Array.isArray(v) ? v.map(inWords).filter(Boolean).join(', ') : v && typeof v === 'object'
  ? Object.values(v).map(inWords).filter(Boolean).join(' · ') : String(v ?? ''));

export function TrainAiModal({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('speak');
  const [data, setData] = useState<Training | null>(null);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [heard, setHeard] = useState('');
  const [right, setRight] = useState('');
  const [lang, setLang] = useState('ta-IN');
  const [sound, setSound] = useState<Blob | null>(null);
  const [words, setWords] = useState('');
  const [pair, setPair] = useState({ heard: '', right: '' });

  const run = useCallback(async <T extends Training>(what: string, job: () => Promise<T>, done?: (r: T) => string) => {
    setBusy(what); setNote(null);
    try { const r = await job(); setData(r); if (done) setNote({ ok: true, text: done(r) }); return true; } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : 'It did not work. Please try again.' }); return false;
    } finally { setBusy(''); }
  }, []);
  useEffect(() => { void run('load', training.get); }, [run]);

  const ownMic = getMicProvider()?.provider === 'argus';
  const speak = async () => {
    setBusy('speak'); setNote(null); setHeard(''); setRight(''); setSound(null);
    const r = await tryMic(lang);
    setBusy('');
    if (!r.text) { setNote({ ok: false, text: r.error || 'Nothing was heard.' }); return; }
    setHeard(r.text); setRight(r.text); setSound(r.sound ?? null);
  };
  const saveSentence = () => run('sentence', () => training.sentence(heard, right, lang.slice(0, 2), data?.keepRecordings ? sound : null), (r) => {
    setHeard(''); setRight(''); setSound(null);
    const kept = r.kept ? ' The recording is kept.' : '';
    return r.learned.length ? `Learned: ${r.learned.map((l) => `"${l.heard}" is "${l.right}"`).join(', ')}.${kept}` : `No rule was made from this sentence. Use "Heard / Correct" for single words.${kept}`;
  });

  const del = (kind: 'words' | 'corrections' | 'examples', item: string, name: string) => (
    <button type="button" aria-label={`Remove ${name}`} disabled={!!busy} onClick={() => void run('del', () => training.remove(kind, item))} className="shrink-0 rounded p-1 text-red-600 hover:bg-red-50"><Trash2 size={13} /></button>
  );
  const empty = (t: string) => <p className="rounded-lg border border-dashed border-slate-300 px-3 py-4 text-center text-xs text-slate-500">{t}</p>;

  return (
    <Modal open onClose={onClose} title="Train Argus AI" subtitle="What you teach here is used from the next sentence on" size="lg" zIndex={70}>
      <div className="space-y-4">
        <div role="tablist" className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
          {([['speak', 'Speak and correct'], ['words', `Words (${data?.words.length ?? 0})`], ['examples', `Form examples (${data?.examples.length ?? 0})`]] as [Tab, string][]).map(([id, t]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { setTab(id); setNote(null); }}
              className={`h-8 flex-1 whitespace-nowrap rounded-lg px-3 text-xs font-bold ${tab === id ? 'bg-white text-violet-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{t}</button>
          ))}
        </div>
        {note && <p role="status" data-testid="train-note" className={`rounded-lg px-3 py-2 text-xs font-medium ${note.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>{note.text}</p>}
        {!data && !note && <p className="flex items-center gap-2 text-xs text-slate-500"><Loader2 size={14} className="animate-spin" /> Loading…</p>}

        {data && tab === 'speak' && (
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-xs text-slate-600">Say a sentence you use at work. Correct the text, then save it.{!ownMic && <b className="text-amber-800"> Argus AI is not your microphone now, so this trains on what another microphone hears.</b>}</p>
              <div className="flex flex-wrap gap-2">
                <select aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value)} className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700">
                  <option value="ta-IN">தமிழ் (Tamil)</option><option value="en-IN">English</option>
                </select>
                <button type="button" data-testid="train-speak" disabled={!!busy} onClick={() => void speak()} className={main}>
                  {busy === 'speak' ? <Loader2 size={14} className="animate-spin" /> : <Mic size={14} />}{busy === 'speak' ? 'Listening, speak now…' : 'Speak'}
                </button>
              </div>
              {heard && (
                <div className="space-y-2 rounded-xl border border-violet-200 bg-violet-50/50 p-3">
                  <p className="text-xs text-slate-700">Heard: <b>{heard}</b></p>
                  <label className="block text-xs font-semibold text-slate-600">What you really said
                    <textarea data-testid="train-right" rows={2} value={right} onChange={(e) => setRight(e.target.value)} className={`mt-1 ${box}`} />
                  </label>
                  <button type="button" data-testid="train-save" disabled={!!busy || !right.trim() || (right.trim() === heard && !(data.keepRecordings && sound))} onClick={() => void saveSentence()} className={main}>Save</button>
                </div>
              )}
            </div>
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-800">Heard / Correct ({data.corrections.length})</h4>
              <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void run('pair', () => training.addCorrection(pair.heard, pair.right)).then((ok) => { if (ok) setPair({ heard: '', right: '' }); }); }}>
                <input aria-label="Heard" placeholder="Heard, e.g. shops" value={pair.heard} onChange={(e) => setPair({ ...pair, heard: e.target.value })} className={`${box} flex-1 basis-36`} />
                <input aria-label="Correct" placeholder="Correct, e.g. shafts" value={pair.right} onChange={(e) => setPair({ ...pair, right: e.target.value })} className={`${box} flex-1 basis-36`} />
                <button type="submit" disabled={!!busy || !pair.heard.trim() || !pair.right.trim()} className={main}>Add</button>
              </form>
              {data.corrections.length ? (
                <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                  {[...data.corrections].reverse().map((c) => <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-slate-700"><span className="min-w-0 break-words">{c.heard} → <b>{c.right}</b></span>{del('corrections', c.id, c.heard)}</li>)}
                </ul>
              ) : empty('No corrections yet.')}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 text-xs text-slate-700">
              <label className="flex cursor-pointer items-start gap-2">
                <input type="checkbox" checked={data.keepRecordings} disabled={!!busy} onChange={(e) => void run('keep', () => training.keepRecordings(e.target.checked))} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-violet-600" />
                <span><b>Keep my recordings from this screen</b><br />They stay on the Argus AI computer and can be used later to train a voice model. Kept now: {data.recordings}.</span>
              </label>
              {data.recordings > 0 && <button type="button" disabled={!!busy} onClick={() => { if (window.confirm(`Delete all ${data.recordings} recordings?`)) void run('delrec', training.deleteRecordings); }} className="h-8 rounded-lg border border-red-200 px-3 font-semibold text-red-700 hover:bg-red-50">Delete recordings</button>}
            </div>
          </div>
        )}

        {data && tab === 'words' && (
          <div className="space-y-3">
            <p className="text-xs text-slate-600">Customer names, products and shop words it should listen for. The newest 60 are used for hearing. Names already in a form's list do not have to be added for that form.</p>
            <textarea data-testid="train-words" rows={3} value={words} onChange={(e) => setWords(e.target.value)} placeholder="One on each line, or with commas between" className={box} />
            <button type="button" data-testid="train-words-add" disabled={!!busy || !words.trim()} className={main}
              onClick={() => void run('words', () => training.addWords(words.split(/[\n,;]+/).map((w) => w.trim()).filter(Boolean))).then((ok) => { if (ok) setWords(''); })}>Add words</button>
            {data.words.length ? <div className="flex max-h-64 flex-wrap gap-1.5 overflow-y-auto">
              {[...data.words].reverse().map((w) => <span key={w} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white pl-2.5 pr-1 text-xs text-slate-700">{w}{del('words', w, w)}</span>)}
            </div> : empty('No words yet.')}
          </div>
        )}

        {data && tab === 'examples' && (
          <div className="space-y-3">
            <p className="text-xs text-slate-600">These come from "Speak to fill": when you correct a result there and fill the form, it is remembered here. Remove an example that is wrong.</p>
            {data.examples.length ? (
              <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                {[...data.examples].reverse().map((e) => <li key={e.id} className="flex items-start justify-between gap-2 px-3 py-2 text-xs text-slate-700"><span className="min-w-0 break-words"><b>{e.form}:</b> {e.text}<br /><span className="text-slate-500">{inWords(e.values)}</span></span>{del('examples', e.id, e.text)}</li>)}
              </ul>
            ) : empty('No examples yet.')}
          </div>
        )}
        {!getArgusAi() && <p className="text-xs text-red-700">Argus AI is not linked.</p>}
      </div>
    </Modal>
  );
}
