// Pick images / videos from the Library (one content or all of it), many at once, to send by WhatsApp or e-mail.
// Used by the CRM Leads "Share" button; the picked files go to BulkSendModal through prepareShareFiles.

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Film, Image as ImageIcon, Loader2, Mail, MessageCircle, Play, Search, X } from 'lucide-react';
import { keyOf, listContents, listMedia, urlsFor, type LibraryContent, type MediaItem, type MediaKind } from '@/lib/library';
import type { BulkChannel } from '@/components/BulkSendModal';

const PAGE = 60;

export function LibraryPicker({ companyId, onClose, onPick, busy = false }: {
  companyId: string | null | undefined;
  onClose: () => void;
  onPick: (items: MediaItem[], channel: BulkChannel) => void;
  busy?: boolean;
}) {
  const [contents, setContents] = useState<LibraryContent[]>([]);
  const [contentId, setContentId] = useState('');
  const [kind, setKind] = useState<MediaKind | ''>('');
  const [search, setSearch] = useState('');
  const [searchApplied, setSearchApplied] = useState('');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  // picked files are kept across filters, so a content and a search can be combined
  const [picked, setPicked] = useState<Map<string, MediaItem>>(new Map());

  useEffect(() => { const t = setTimeout(() => setSearchApplied(search), 350); return () => clearTimeout(t); }, [search]);
  useEffect(() => {
    if (!companyId) return;
    listContents(companyId).then(setContents).catch(() => setContents([]));
  }, [companyId]);

  const load = async (offset: number) => {
    if (!companyId) return;
    setLoading(true); setErr('');
    try {
      const res = await listMedia(companyId, { kind: kind || null, contentId: contentId || null, search: searchApplied || null }, offset, PAGE);
      setItems(prev => (offset ? [...prev, ...res.items] : res.items));
      setTotal(res.total);
      const u = await urlsFor(res.items);
      setUrls(prev => ({ ...prev, ...u }));
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(0); }, [companyId, kind, contentId, searchApplied]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (m: MediaItem) => setPicked(prev => {
    const n = new Map(prev); const k = keyOf(m);
    if (n.has(k)) n.delete(k); else n.set(k, m);
    return n;
  });
  const allShown = items.length > 0 && items.every(m => picked.has(keyOf(m)));
  const toggleAll = () => setPicked(prev => {
    const n = new Map(prev);
    for (const m of items) { if (allShown) n.delete(keyOf(m)); else n.set(keyOf(m), m); }
    return n;
  });
  const list = useMemo(() => [...picked.values()], [picked]);

  return createPortal(
    <div className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={() => !busy && onClose()}>
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-slate-900">Share from the Library</h3>
            <p className="text-xs text-slate-500">Tick the images and videos to send, then choose WhatsApp or e-mail.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2">
          <label className="relative min-w-[160px] flex-1">
            <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search files" className="h-9 w-full rounded-lg border border-slate-200 pl-8 pr-2 text-sm" />
          </label>
          <select value={contentId} onChange={e => setContentId(e.target.value)} className="h-9 max-w-[200px] rounded-lg border border-slate-200 px-2 text-sm" aria-label="Content">
            <option value="">All contents</option>
            {contents.map(c => <option key={c.id} value={c.id}>{c.title} ({c.item_count})</option>)}
          </select>
          <select value={kind} onChange={e => setKind(e.target.value as MediaKind | '')} className="h-9 rounded-lg border border-slate-200 px-2 text-sm" aria-label="Type">
            <option value="">Images & videos</option>
            <option value="image">Images</option>
            <option value="video">Videos</option>
          </select>
          <button type="button" onClick={toggleAll} disabled={!items.length} className="h-9 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {allShown ? 'Clear shown' : 'Select all shown'}
          </button>
        </div>
        <div className="min-h-[240px] flex-1 overflow-y-auto p-3">
          {err ? <p className="p-4 text-sm text-rose-600">{err}</p>
            : !items.length && loading ? <p className="flex items-center gap-2 p-4 text-sm text-slate-500"><Loader2 size={15} className="animate-spin" />Loading…</p>
              : !items.length ? <p className="p-4 text-sm text-slate-500">No images or videos here.</p> : (
                <>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
                    {items.map(m => {
                      const k = keyOf(m); const on = picked.has(k); const url = urls[k];
                      return (
                        <button key={k} type="button" onClick={() => toggle(m)} title={m.file_name}
                          className={`relative overflow-hidden rounded-lg border-2 text-left ${on ? 'border-brand-500 ring-2 ring-brand-500/30' : 'border-transparent hover:border-slate-300'}`}>
                          {!url ? <div className="flex aspect-square items-center justify-center bg-slate-100 text-slate-400">{m.kind === 'video' ? <Film size={24} /> : <ImageIcon size={24} />}</div>
                            : m.kind === 'video' ? (
                              <div className="relative aspect-square bg-slate-900">
                                <video src={`${url}#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
                                <span className="absolute inset-0 flex items-center justify-center"><span className="rounded-full bg-black/55 p-1.5 text-white"><Play size={12} fill="currentColor" /></span></span>
                              </div>
                            ) : <img src={url} alt="" loading="lazy" className="aspect-square w-full bg-slate-100 object-cover" />}
                          <span className={`absolute left-1.5 top-1.5 grid size-5 place-items-center rounded-full border ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-white bg-black/30 text-transparent'}`}><Check size={12} /></span>
                          <span className="block truncate px-1 py-0.5 text-[10px] text-slate-600">{m.file_name}</span>
                        </button>
                      );
                    })}
                  </div>
                  {items.length < total && (
                    <div className="mt-3 text-center">
                      <button type="button" disabled={loading} onClick={() => void load(items.length)} className="rounded-lg border border-slate-200 px-4 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                        {loading ? 'Loading…' : `Show more (${total - items.length})`}
                      </button>
                    </div>
                  )}
                </>
              )}
        </div>
        <div className="flex items-center gap-2 border-t border-slate-200 px-4 py-3">
          <span className="flex-1 text-sm text-slate-600"><b>{list.length}</b> file{list.length === 1 ? '' : 's'} picked</span>
          <button type="button" disabled={busy || !list.length} onClick={() => onPick(list, 'whatsapp')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <MessageCircle size={15} />}WhatsApp
          </button>
          <button type="button" disabled={busy || !list.length} onClick={() => onPick(list, 'email')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />}E-mail
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
