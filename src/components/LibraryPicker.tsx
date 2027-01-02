// Pick images / videos from the Library, many at once, to send by WhatsApp or e-mail: by folder, or by content, the same
// two tabs and folders as on the Library page. A folder or a content can be ticked too: that picks every file in it.
// Used by the CRM Leads "Share" button; the picked files go to BulkSendModal through prepareShareFiles.

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, Film, Image as ImageIcon, Images, Layers, Loader2, Mail, MessageCircle, Minus, Play, Search, X } from 'lucide-react';
import { keyOf, listContents, listMedia, urlsFor, type LibraryContent, type MediaItem, type MediaKind } from '@/lib/library';
import { listFolderMedia, loadContentFolders, loadFolders } from '@/lib/libraryFolders';
import { filesIn, foldersIn, placeExists, within, type FolderNode, type FolderTree } from '@/lib/folderTree';
import { FolderTile, PathLine, type DropRule } from '@/pages/library/Folders';
import type { BulkChannel } from '@/components/BulkSendModal';

const PAGE = 60;
// only for choosing: folders are not changed here
const LOOK = { create: false, edit: false, remove: false };
const NO_DROP: DropRule = { can: () => false, drop: () => undefined };
const nothing = () => undefined;

/** Every file of a list that comes in pages. */
async function allOf(page: (offset: number, limit: number) => Promise<{ items: MediaItem[]; total: number }>): Promise<MediaItem[]> {
  const out: MediaItem[] = [];
  for (;;) {
    const r = await page(out.length, 200);
    out.push(...r.items);
    if (!r.items.length || out.length >= r.total) return out;
  }
}

/** What a tick on a folder or a content stands for. */
interface Group { key: string; name: string; total: number; has: (m: MediaItem) => boolean; files: () => Promise<MediaItem[]> }

/** The same file can be listed by folder and by content; only the folder list tells its place, so that is kept. */
const add = (to: Map<string, MediaItem>, m: MediaItem) => { const k = keyOf(m); to.set(k, { ...m, place: m.place ?? to.get(k)?.place }); };

function GroupTick({ name, state, busy, disabled, onClick }: { name: string; state: 'all' | 'some' | 'none'; busy: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={state === 'all' ? true : state === 'some' ? 'mixed' : false} aria-label={`Pick everything in ${name}`} title={state === 'all' ? 'Remove all its files' : 'Pick all its files'}
      disabled={disabled} onClick={onClick} className="absolute inset-y-0 right-0 z-10 grid w-12 place-items-center disabled:opacity-40">
      <span className={`grid size-6 place-items-center rounded-full border-2 ${state === 'none' ? 'border-slate-300 bg-white text-slate-300' : 'border-brand-600 bg-brand-600 text-white'}`}>
        {busy ? <Loader2 size={13} className="animate-spin" /> : state === 'some' ? <Minus size={13} /> : <Check size={13} />}
      </span>
    </button>
  );
}

export function LibraryPicker({ companyId, onClose, onPick, busy = false }: {
  companyId: string | null | undefined;
  onClose: () => void;
  onPick: (items: MediaItem[], channel: BulkChannel) => void;
  busy?: boolean;
}) {
  const [contents, setContents] = useState<LibraryContent[]>([]);
  const [contentId, setContentId] = useState('');
  const [tab, setTab] = useState<'files' | 'contents'>('files');
  // undefined = still loading, null = folders are not set up (everything is shown in one list)
  const [tree, setTree] = useState<FolderTree | null | undefined>(undefined);
  const [contentFolders, setContentFolders] = useState<Awaited<ReturnType<typeof loadContentFolders>>>(null);
  const [folder, setFolder] = useState('');
  const [contentFolder, setContentFolder] = useState('');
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
  const [totals, setTotals] = useState<Record<string, number>>({}); // how many files a ticked folder or content really gave
  const [picking, setPicking] = useState('');

  useEffect(() => { const t = setTimeout(() => setSearchApplied(search), 350); return () => clearTimeout(t); }, [search]);
  useEffect(() => {
    if (!companyId) return;
    listContents(companyId).then(setContents).catch(() => setContents([]));
    loadFolders(companyId).then(setTree).catch(() => setTree(null));
    loadContentFolders(companyId).then(setContentFolders).catch(() => setContentFolders(null));
  }, [companyId]);

  const place = tree && placeExists(tree, folder) ? folder : '';
  /** A search looks into the folders inside too. */
  const deep = !!(searchApplied || (!place && kind));
  const content = contents.find(c => c.id === contentId);
  const contentTree = useMemo<FolderTree | null>(() => {
    if (!contentFolders) return null;
    const counts: Record<string, number> = {};
    for (const c of contents) { const p = contentFolders.where[c.id] ?? ''; counts[p] = (counts[p] ?? 0) + 1; }
    return { modules: [], folders: contentFolders.folders, counts, root: 'Contents', unit: 'content' };
  }, [contentFolders, contents]);
  const words = searchApplied.trim().toLowerCase();
  const nodes = (t: FolderTree, at: string): FolderNode[] => !words ? foldersIn(t, at)
    : t.folders.filter(f => f.id !== at && (!at || within(t, at).includes(f.id)) && f.name.toLowerCase().includes(words)).map(f => ({ place: f.id, name: f.name, auto: false, depth: 0 }));
  /** Only folders and contents are on the screen, no files. */
  const onlyList = tab === 'contents' ? !contentId : tree === undefined || (!!tree && !place && !deep);
  const shownTree = tab === 'contents' ? (contentId ? null : contentTree) : tree;
  const at = tab === 'contents' ? contentFolder : place;
  const shownFolders = shownTree && (tab === 'contents' || !kind || place) ? nodes(shownTree, at) : [];
  const shownContents = tab !== 'contents' || contentId ? [] : contents.filter(c => {
    if (contentTree) {
      const p = contentFolders?.where[c.id] ?? '';
      if (words ? !!contentFolder && !within(contentTree, contentFolder).includes(p) : p !== contentFolder) return false;
    }
    return !words || [c.title, c.description ?? '', ...c.tags].some(t => t.toLowerCase().includes(words));
  });
  const clearSearch = () => { setSearch(''); setSearchApplied(''); };
  const openFolder = (p: string) => { clearSearch(); if (tab === 'contents') setContentFolder(p); else { setKind(''); setFolder(p); } };
  const openContent = (id: string) => { clearSearch(); setContentId(id); };
  const openTab = (t: 'files' | 'contents') => { clearSearch(); setKind(''); setContentId(''); setTab(t); };

  const loadSeq = useRef(0);
  const load = async (offset: number) => {
    if (!companyId) return;
    const seq = ++loadSeq.current;
    setErr('');
    if (!offset) { setItems([]); setTotal(0); }
    if (onlyList) { setLoading(false); return; }
    setLoading(true);
    try {
      const filters = { kind: kind || null, contentId: tab === 'contents' ? contentId : null, search: searchApplied || null };
      const res = tab === 'files' && tree ? await listFolderMedia(companyId, place, deep, filters, offset, PAGE) : await listMedia(companyId, filters, offset, PAGE);
      if (seq !== loadSeq.current) return;
      setItems(prev => (offset ? [...prev, ...res.items] : res.items));
      setTotal(res.total);
      const u = await urlsFor(res.items);
      setUrls(prev => ({ ...prev, ...u }));
    } catch (e) { if (seq === loadSeq.current) setErr(e instanceof Error ? e.message : String(e)); }
    finally { if (seq === loadSeq.current) setLoading(false); }
  };
  useEffect(() => { void load(0); }, [companyId, tab, kind, contentId, searchApplied, place, onlyList]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (m: MediaItem) => setPicked(prev => {
    const n = new Map(prev); const k = keyOf(m);
    if (n.has(k)) n.delete(k); else add(n, m);
    return n;
  });
  const allShown = items.length > 0 && items.every(m => picked.has(keyOf(m)));
  const toggleAll = () => setPicked(prev => {
    const n = new Map(prev);
    for (const m of items) { if (allShown) n.delete(keyOf(m)); else add(n, m); }
    return n;
  });
  const list = useMemo(() => [...picked.values()], [picked]);

  // ---- a whole folder or content (with Images or Videos chosen: only those)
  const ofKind = (m: MediaItem) => !kind || m.kind === kind;
  const folderGroup = (n: FolderNode): Group => {
    const places = tree ? within(tree, n.place) : [];
    return {
      key: `f:${n.place}:${kind}`, name: n.name, total: kind || !tree ? Infinity : filesIn(tree, n.place),
      has: m => ofKind(m) && !!m.place && places.includes(m.place),
      files: () => allOf((offset, limit) => listFolderMedia(companyId!, n.place, true, { kind: kind || null }, offset, limit)),
    };
  };
  const contentGroup = (key: string, name: string, cs: LibraryContent[]): Group => ({
    key, name, total: cs.length === 1 ? cs[0].item_count : cs.some(c => c.item_count) ? Infinity : 0,
    has: m => cs.some(c => m.content_ids.includes(c.id)),
    files: async () => (await Promise.all(cs.map(c => allOf((offset, limit) => listMedia(companyId!, { contentId: c.id }, offset, limit))))).flat(),
  });
  const groupOf = (n: FolderNode): Group => {
    if (tab === 'files' || !contentTree) return folderGroup(n);
    const places = within(contentTree, n.place);
    return contentGroup(`cf:${n.place}`, n.name, contents.filter(c => places.includes(contentFolders?.where[c.id] ?? '')));
  };
  const groupTick = (g: Group) => {
    const have = list.filter(g.has).length, total = totals[g.key] ?? g.total;
    const state = !have ? 'none' : have >= total ? 'all' : 'some';
    const change = async () => {
      if (state === 'all') { setPicked(prev => new Map([...prev].filter(([, m]) => !g.has(m)))); return; }
      setPicking(g.key); setErr('');
      try {
        const files = await g.files();
        setTotals(prev => ({ ...prev, [g.key]: new Set(files.map(keyOf)).size }));
        setPicked(prev => { const n = new Map(prev); for (const m of files) add(n, m); return n; });
      } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
      finally { setPicking(''); }
    };
    return <GroupTick name={g.name} state={state} busy={picking === g.key} disabled={busy || !!picking || total === 0} onClick={() => void change()} />;
  };

  return createPortal(
    <div className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onClick={() => !busy && onClose()}>
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-slate-900">Share from the Library</h3>
            <p className="text-xs text-slate-500">Tick folders, contents or single files to send, then choose WhatsApp or e-mail.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2">
          <div className="flex gap-1">
            {([['files', 'Images & videos', Images], ['contents', 'Contents', Layers]] as const).map(([key, label, Icon]) => (
              <button key={key} type="button" aria-pressed={tab === key} onClick={() => openTab(key)}
                className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-sm font-semibold ${tab === key ? 'bg-brand-600 text-white' : 'border border-slate-200 text-slate-700 hover:bg-slate-50'}`}><Icon size={15} />{label}</button>
            ))}
          </div>
          <label className="relative min-w-[160px] flex-1">
            <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder={tab === 'contents' && !contentId ? 'Search contents' : 'Search files'} className="h-9 w-full rounded-lg border border-slate-200 pl-8 pr-2 text-sm" />
          </label>
          {(tab === 'files' || contentId) && <select value={kind} onChange={e => setKind(e.target.value as MediaKind | '')} className="h-9 rounded-lg border border-slate-200 px-2 text-sm" aria-label="Type">
            <option value="">Images & videos</option>
            <option value="image">Images</option>
            <option value="video">Videos</option>
          </select>}
          {items.length > 0 && <button type="button" onClick={toggleAll} className="h-9 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {allShown ? 'Clear shown' : 'Select all shown'}
          </button>}
        </div>
        <div className="min-h-[240px] flex-1 overflow-y-auto p-3">
          {content && tab === 'contents' && (
            <div className="mb-2 flex items-center gap-2 text-sm">
              <button type="button" onClick={() => openContent('')} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-slate-600 hover:bg-slate-100"><ArrowLeft size={15} />All contents</button>
              <b className="truncate text-slate-800">{content.title}</b>
            </div>
          )}
          {shownTree && at && <div className="mb-2"><PathLine tree={shownTree} place={at} onOpen={openFolder} rule={NO_DROP} /></div>}
          {shownTree && shownFolders.length > 0 && (
            <ul className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
              {shownFolders.map(n => (
                <FolderTile key={n.place} tree={shownTree} node={n} may={LOOK} rule={NO_DROP} showPath={!!words} onOpen={() => openFolder(n.place)}
                  onRename={nothing} onMove={nothing} onDelete={nothing} onDragStart={nothing} onDragEnd={nothing} pick={groupTick(groupOf(n))} />
              ))}
            </ul>
          )}
          {shownContents.length > 0 && (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
              {shownContents.map(c => (
                <li key={c.id} className="relative">
                  {groupTick(contentGroup(`c:${c.id}`, c.title, [c]))}
                  <button type="button" data-content={c.title} onClick={() => openContent(c.id)} className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 pr-12 text-left hover:shadow-md">
                    <Layers size={30} className="shrink-0 text-brand-600" strokeWidth={1.4} />
                    <span className="min-w-0"><span className="block truncate text-sm font-medium text-slate-800">{c.title}</span><span className="block text-xs text-slate-500">{c.item_count} file{c.item_count === 1 ? '' : 's'}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {err ? <p className="p-4 text-sm text-rose-600">{err}</p>
            : !items.length && (loading || (tab === 'files' && tree === undefined)) ? <p className="flex items-center gap-2 p-4 text-sm text-slate-500"><Loader2 size={15} className="animate-spin" />Loading…</p>
              : !items.length ? (shownFolders.length || shownContents.length ? null : <p className="p-4 text-sm text-slate-500">{onlyList && tab === 'contents' ? 'No contents here.' : 'No images or videos here.'}</p>) : (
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
          <button type="button" disabled={busy || !!picking || !list.length} onClick={() => onPick(list, 'whatsapp')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <MessageCircle size={15} />}WhatsApp
          </button>
          <button type="button" disabled={busy || !!picking || !list.length} onClick={() => onPick(list, 'email')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />}E-mail
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
