// The "how many copies?" dialog every Print button opens (see src/lib/printCopies.ts).

import { useEffect, useRef, useState } from 'react';
import { Printer, X } from 'lucide-react';
import { copyLabels, lastCopies, MAX_COPIES, registerCopiesDialog, rememberCopies, type CopyKind } from '@/lib/printCopies';

type Ask = { kind: CopyKind; title?: string; resolve: (n: number | null) => void };

export function PrintCopiesHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [n, setN] = useState(1);
  const printRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    registerCopiesDialog((a) => {
      setN(lastCopies(a.kind));
      setAsk((prev) => { prev?.resolve(null); return a; });
    });
    return () => registerCopiesDialog(null);
  }, []);
  useEffect(() => { if (ask) window.setTimeout(() => printRef.current?.focus(), 30); }, [ask]);

  if (!ask) return null;
  const close = (value: number | null) => {
    if (value) rememberCopies(ask.kind, value);
    ask.resolve(value);
    setAsk(null);
  };
  const count = Math.min(MAX_COPIES, Math.max(1, Math.floor(n) || 1));
  const labels = count > 1 ? copyLabels(ask.kind, count) : [];

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/40 p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) close(null); }}
      onKeyDown={(e) => { if (e.key === 'Escape') close(null); if (e.key === 'Enter') close(count); }}
    >
      <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2 font-bold text-slate-800">
            <Printer size={16} className="text-orange-600" /> Print{ask.title ? ` · ${ask.title}` : ''}
          </div>
          <button type="button" onClick={() => close(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="space-y-3 px-4 py-4">
          <div className="text-xs font-semibold text-slate-600">How many copies?</div>
          <div className="flex items-center gap-2">
            {[1, 2, 3].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setN(v)}
                className={`h-10 w-12 rounded-lg border text-sm font-bold transition-colors ${count === v ? 'border-orange-500 bg-orange-500 text-white shadow-sm' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
              >
                {v}
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={MAX_COPIES}
              value={n}
              onChange={(e) => setN(Number(e.target.value))}
              className="h-10 w-20 rounded-lg border border-slate-200 px-2 text-center text-sm font-bold text-slate-800 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
              aria-label="Number of copies"
            />
          </div>
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
            {count === 1 ? (
              'One copy, printed as it is.'
            ) : (
              <>
                <div className="mb-1 font-semibold text-slate-700">{count} copies, each labelled:</div>
                <ol className="list-decimal space-y-0.5 pl-4">
                  {labels.map((l) => <li key={l}>{l}</li>)}
                </ol>
              </>
            )}
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-4 py-3">
          <button type="button" onClick={() => close(null)} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button
            ref={printRef}
            type="button"
            onClick={() => close(count)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-orange-600 px-4 text-sm font-bold text-white shadow-sm hover:bg-orange-700"
          >
            <Printer size={14} /> Print {count > 1 ? `${count} copies` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}
