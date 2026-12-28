import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Images, Film, Image as ImageIcon, Upload, Plus, Search, Check, X, FolderPlus, FolderMinus, Trash2, Pencil,
  Download, Layers, Loader2, Play, Tag, Share2, SlidersHorizontal, FolderInput,
} from 'lucide-react';
import { BulkSendModal, type BulkChannel, type BulkPerson } from '@/components/BulkSendModal';
import { RecipientPicker } from '@/components/RecipientPicker';
import { prepareShareFiles, type ShareFile } from '@/lib/shareMedia';
import { useAuth } from '@/contexts/AuthContext';
import { Modal } from '@/components/ui/Modal';
import {
  SOURCE_LABELS, MAX_UPLOAD_BYTES, keyOf, listMedia, urlsFor, checkUpload, uploadFile, deleteUploads, listContents,
  renameMedia, contentCovers, saveContent, deleteContent, addToContent, removeFromContent, formatSize,
  type MediaItem, type MediaKind, type MediaSource, type LibraryContent, type ContentDraft,
} from '@/lib/library';
import { splitName } from '@/lib/mediaEdit';
import { canMoveFolder, foldersIn, pathName, placeExists, placeName, within, type FolderNode, type FolderTree } from '@/lib/folderTree';
import { FOLDER_SQL, createFolder, deleteFolder, listFolderMedia, loadFolders, moveFiles, moveFolder, placeUploads, renameFolder } from '@/lib/libraryFolders';
import { MediaEditor } from './MediaEditor';
import { FolderNameModal, FolderTile, MoveModal, PathLine, type DropRule } from './Folders';

const field = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50';
const primary = `${btn} bg-brand-600 text-white hover:bg-brand-700`;
const secondary = `${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;
const PAGE = 60;

type Tab = 'media' | 'contents';
type FileRef = { bucket: string; path: string };

function useNotice() {
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(null), 5000); return () => clearTimeout(t); }, [notice]);
  return { notice, ok: (text: string) => setNotice({ ok: true, text }), fail: (e: unknown) => setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) }) };
}

/** A picture or the first frame of a video. */
function Preview({ item, url, className = '' }: { item: { kind: MediaKind }; url?: string; className?: string }) {
  if (!url) {
    return <div className={`flex items-center justify-center bg-slate-100 text-slate-400 ${className}`}>{item.kind === 'video' ? <Film size={28} /> : <ImageIcon size={28} />}</div>;
  }
  if (item.kind === 'video') {
    return (
      <div className={`relative bg-slate-900 ${className}`}>
        <video src={`${url}#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
        <span className="absolute inset-0 flex items-center justify-center"><span className="rounded-full bg-black/55 p-2.5 text-white"><Play size={16} fill="currentColor" /></span></span>
      </div>
    );
  }
  return <img src={url} alt="" draggable={false} loading="lazy" className={`bg-slate-100 object-cover ${className}`} />;
}

export function LibraryPage() {
  const { company, profile, canDo } = useAuth();
  const companyId = company?.id ?? profile?.active_company_id ?? profile?.company_id ?? null;
  const may = {
    create: canDo('library', 'create'),
    edit: canDo('library', 'edit'),
    remove: canDo('library', 'delete'),
  };
  const { notice, ok, fail } = useNotice();

  const [tab, setTab] = useState<Tab>('media');
  // ---- filters
  const [search, setSearch] = useState('');
  const [searchApplied, setSearchApplied] = useState('');
  const [kind, setKind] = useState<MediaKind | ''>('');
  const [source, setSource] = useState<MediaSource | ''>('');
  const [contentId, setContentId] = useState('');
  useEffect(() => { const t = setTimeout(() => setSearchApplied(search), 350); return () => clearTimeout(t); }, [search]);

  // ---- folders. undefined = still loading, null = the SQL file has not been run (all files are shown, as before)
  const [tree, setTree] = useState<FolderTree | null | undefined>(undefined);
  const [params, setParams] = useSearchParams();
  const wanted = params.get('folder') ?? '';
  const inFolders = !!tree && params.get('view') !== 'all';
  const place = inFolders && placeExists(tree, wanted) ? wanted : '';
  const go = (next: { folder?: string; view?: 'all' }) => {
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      p.delete('folder'); p.delete('view');
      if (next.folder) p.set('folder', next.folder);
      if (next.view) p.set('view', next.view);
      return p;
    });
  };
  const openFolder = (p: string) => { setSearch(''); setSearchApplied(''); setKind(''); setContentId(''); go({ folder: p }); };
  /** A search looks into the folders inside too, as on a computer. */
  const deep = !!(searchApplied || contentId || (!place && kind));
  const treeSeq = useRef(0);
  const refreshFolders = useCallback(async () => {
    if (!companyId) return;
    const seq = ++treeSeq.current;
    try { const t = await loadFolders(companyId); if (seq === treeSeq.current) setTree(t); }
    catch (e) { if (seq === treeSeq.current) { setTree((prev) => prev ?? null); setError(e instanceof Error ? e.message : String(e)); } }
  }, [companyId]);
  useEffect(() => { setTree(undefined); void refreshFolders(); }, [refreshFolders]);
  const [namingFolder, setNamingFolder] = useState<FolderNode | 'new' | null>(null);
  const [moving, setMoving] = useState<{ files: MediaItem[] } | { folder: FolderNode } | null>(null);
  const dragged = useRef<{ files: MediaItem[] } | { folder: FolderNode } | null>(null);

  // ---- media
  const [items, setItems] = useState<MediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<MediaItem | null>(null);
  const [renaming, setRenaming] = useState<MediaItem | null>(null);
  const [editingMedia, setEditingMedia] = useState<MediaItem | null>(null);
  const loadSeq = useRef(0);
  // ---- share the selected files by WhatsApp / e-mail to companies and CRM leads
  const [sharePick, setSharePick] = useState(false);
  const [shareSend, setShareSend] = useState<{ channel: BulkChannel; people: BulkPerson[]; files: ShareFile[] } | null>(null);
  const [sharePreparing, setSharePreparing] = useState(false);
  const shareFiles = useRef<Promise<ShareFile[]> | null>(null);

  // ---- contents
  const [contents, setContents] = useState<LibraryContent[]>([]);
  const [covers, setCovers] = useState<Record<string, FileRef>>({});
  const contentById = useMemo(() => Object.fromEntries(contents.map((c) => [c.id, c])), [contents]);

  const loadContents = useCallback(async () => {
    if (!companyId) return;
    try {
      const [list, cov] = await Promise.all([listContents(companyId), contentCovers(companyId)]);
      setContents(list);
      setCovers(cov);
      const u = await urlsFor(Object.values(cov));
      setUrls((prev) => ({ ...prev, ...u }));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [companyId]);

  const shownCount = useRef(0);
  shownCount.current = items.length;
  const ready = tree !== undefined;
  const loadMedia = useCallback(async (append: boolean) => {
    if (!companyId || !ready) return;
    const seq = ++loadSeq.current;
    if (inFolders && !place && !deep) { setItems([]); setTotal(0); setSelected(new Set()); setLoading(false); return; } // first level: only folders
    setLoading(true);
    setError(null);
    try {
      const offset = append ? shownCount.current : 0;
      const filters = { kind: kind || null, source: inFolders ? null : source || null, contentId: contentId || null, search: searchApplied };
      const r = tree ? await listFolderMedia(companyId, place, deep, filters, offset, PAGE) : await listMedia(companyId, filters, offset, PAGE);
      if (seq !== loadSeq.current) return;
      setItems((prev) => (append ? [...prev, ...r.items] : r.items));
      setTotal(r.total);
      if (!append) setSelected(new Set());
      const u = await urlsFor(r.items);
      if (seq === loadSeq.current) setUrls((prev) => ({ ...prev, ...u }));
    } catch (e) {
      if (seq === loadSeq.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
    // the tree itself is left out: renaming a folder does not change the files
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, kind, source, contentId, searchApplied, ready, !!tree, inFolders, place, deep]);

  useEffect(() => { setItems([]); setTotal(0); setSelected(new Set()); }, [place, inFolders]);
  useEffect(() => { void loadMedia(false); }, [loadMedia]);
  useEffect(() => { void loadContents(); }, [loadContents]);

  const refreshAll = async () => { await Promise.all([loadMedia(false), loadContents(), refreshFolders()]); };

  // ---- move files and folders: by the popup, or dragged onto a folder
  const canTake = (what: typeof moving, to: string) => {
    if (!what || !tree) return false;
    return 'folder' in what ? canMoveFolder(tree, what.folder.place, to) : !!to && what.files.some((m) => m.place !== to);
  };
  async function moveTo(what: NonNullable<typeof moving>, to: string) {
    if (!companyId || !tree) return;
    if ('folder' in what) await moveFolder(what.folder.place, to);
    else await moveFiles(companyId, what.files.filter((m) => m.place !== to), to);
    ok(`${'folder' in what ? `"${what.folder.name}"` : what.files.length === 1 ? `"${what.files[0].file_name}"` : `${what.files.length} files`} moved to "${placeName(tree, to)}".`);
    await refreshAll();
  }
  const dropRule: DropRule = {
    can: (to) => may.edit && canTake(dragged.current, to),
    drop: (to) => { const what = dragged.current; dragged.current = null; if (what) moveTo(what, to).catch(fail); },
  };
  async function removeFolder(n: FolderNode) {
    if (!window.confirm(`Delete the folder "${n.name}"${tree && within(tree, n.place).length > 1 ? ' and the folders inside it' : ''}?\n\nNo image or video is deleted. They go back to the folder of the module they came from.`)) return;
    try { await deleteFolder(n.place); ok(`Folder "${n.name}" deleted. Its files are back in the folder of their module.`); await refreshAll(); } catch (e) { fail(e); }
  }
  const shownFolders: (FolderNode & { found?: boolean })[] = !inFolders || !tree ? []
    : !deep ? foldersIn(tree, place)
      : searchApplied && !contentId && !kind
        ? tree.folders.filter((f) => f.id !== place && (!place || within(tree, place).includes(f.id)) && f.name.toLowerCase().includes(searchApplied.trim().toLowerCase()))
          .map((f) => ({ place: f.id, name: f.name, auto: false, depth: 0, found: true })) : [];

  const selectedItems = items.filter((m) => selected.has(keyOf(m)));
  const toggle = (m: MediaItem) => setSelected((prev) => {
    const next = new Set(prev);
    const k = keyOf(m);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });
  const allShownSelected = items.length > 0 && items.every((m) => selected.has(keyOf(m)));

  // ---- modals
  const [uploadOpen, setUploadOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<LibraryContent | 'new' | null>(null);
  const [busy, setBusy] = useState(false);

  async function removeSelectedFromContent() {
    if (!contentId || !selectedItems.length) return;
    setBusy(true);
    try {
      await removeFromContent(contentId, selectedItems);
      ok(`${selectedItems.length} removed from "${contentById[contentId]?.title ?? 'content'}". The files themselves stay in the Library.`);
      await refreshAll();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function deleteSelectedUploads() {
    const own = selectedItems.filter((m) => m.source === 'library');
    if (!own.length) return;
    const others = selectedItems.length - own.length;
    const msg = `Delete ${own.length} file${own.length === 1 ? '' : 's'} uploaded in the Library for good?`
      + (others ? `\n\n${others} other selected file${others === 1 ? ' belongs' : 's belong'} to other modules and will not be touched.` : '');
    if (!window.confirm(msg)) return;
    setBusy(true);
    try {
      await deleteUploads(own.map((m) => m.path));
      ok(`${own.length} file${own.length === 1 ? '' : 's'} deleted.`);
      await refreshAll();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  function showContent(id: string) {
    setContentId(id);
    go({ view: params.get('view') === 'all' ? 'all' : undefined });
    setTab('media');
  }

  if (!companyId) {
    return <div className="p-6 text-sm text-slate-500">Choose a company first.</div>;
  }

  const filtered = !!(kind || (source && !inFolders) || contentId || searchApplied);
  const canDeleteSelected = may.remove && selectedItems.some((m) => m.source === 'library');

  return (
    <div className="space-y-4 p-4 sm:p-6">
      {/* one line: name, tabs, folder path, view, buttons (wraps on a small screen) */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-200 pb-2">
        <h1 className="text-xl font-bold text-slate-800">Library</h1>
        <div className="flex gap-1">
          {([['media', 'Images & videos', Images], ['contents', 'Contents', Layers]] as const).map(([key, label, Icon]) => (
            <button key={key} type="button" onClick={() => setTab(key)} aria-pressed={tab === key}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${tab === key ? 'bg-brand-50 text-brand-700' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700'}`}>
              <Icon size={16} />{label}
              {key === 'contents' && contents.length > 0 && <span className="rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">{contents.length}</span>}
            </button>
          ))}
        </div>
        <div className={`min-w-0 xl:order-none xl:block xl:flex-1 xl:basis-0 ${place && tab === 'media' ? 'order-last basis-full' : 'hidden'}`}>
          {tab === 'media' && tree && place && <PathLine tree={tree} place={place} onOpen={openFolder} rule={dropRule} />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tab === 'media' && tree && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-sm">
              {([['Folders', true], ['All files', false]] as const).map(([label, on]) => (
                <button key={label} type="button" aria-pressed={inFolders === on} onClick={() => { if (inFolders !== on) go(on ? {} : { view: 'all' }); }}
                  className={`whitespace-nowrap rounded-md px-3 py-1.5 font-medium ${inFolders === on ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{label}</button>
              ))}
            </div>
          )}
          {may.create && <button type="button" className={`${secondary} whitespace-nowrap`} onClick={() => setEditing('new')}><Plus size={16} />New content</button>}
          {may.create && inFolders && tab === 'media' && <button type="button" className={`${secondary} whitespace-nowrap`} onClick={() => setNamingFolder('new')}><FolderPlus size={16} />New folder</button>}
          {may.create && <button type="button" className={primary} onClick={() => setUploadOpen(true)}><Upload size={16} />Upload</button>}
        </div>
      </div>

      {notice && (
        <div className={`rounded-lg px-3 py-2 text-sm ${notice.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{notice.text}</div>
      )}

      {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {tab === 'media' ? (
        <>
          {tree === null && may.edit && !error && (
            <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Folders are ready to use after your administrator runs the SQL file {FOLDER_SQL} in Supabase.</div>
          )}
          {/* filters */}
          <div className={`grid grid-cols-1 gap-2 sm:grid-cols-2 ${inFolders ? 'lg:grid-cols-[1fr_auto_auto]' : 'lg:grid-cols-[1fr_auto_auto_auto]'}`}>
            <label className="relative">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-slate-400" />
              <input className={`${field} pl-9`} placeholder={inFolders ? `Search in ${place && tree ? placeName(tree, place) : 'the Library'}…` : 'Search by file name…'} value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <select className={field} value={kind} onChange={(e) => setKind(e.target.value as MediaKind | '')} aria-label="Type">
              <option value="">Images and videos</option>
              <option value="image">Images only</option>
              <option value="video">Videos only</option>
            </select>
            {!inFolders && <select className={field} value={source} onChange={(e) => setSource(e.target.value as MediaSource | '')} aria-label="Module">
              <option value="">All modules</option>
              {(Object.keys(SOURCE_LABELS) as MediaSource[]).map((s) => <option key={s} value={s}>{SOURCE_LABELS[s]}</option>)}
            </select>}
            <select className={field} value={contentId} onChange={(e) => setContentId(e.target.value)} aria-label="Content">
              <option value="">All contents</option>
              {contents.map((c) => <option key={c.id} value={c.id}>{c.title} ({c.item_count})</option>)}
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
            <span>
              {(loading || !ready) && !items.length ? 'Loading…' : inFolders && !place && !deep ? `${shownFolders.length} folder${shownFolders.length === 1 ? '' : 's'}` : `${total} file${total === 1 ? '' : 's'}${filtered ? ' match' : ''}`}
              {contentId && contentById[contentId] && <> in <b className="text-slate-700">{contentById[contentId].title}</b></>}
            </span>
            <div className="flex items-center gap-3">
              {filtered && (
                <button type="button" className="text-brand-700 hover:underline" onClick={() => { setSearch(''); setKind(''); setSource(''); setContentId(''); }}>Clear filters</button>
              )}
              {items.length > 0 && (
                <button type="button" className="text-brand-700 hover:underline"
                  onClick={() => setSelected(allShownSelected ? new Set() : new Set(items.map(keyOf)))}>
                  {allShownSelected ? 'Unselect all' : 'Select all shown'}
                </button>
              )}
            </div>
          </div>

          {/* selection bar */}
          {selected.size > 0 && (
            <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 shadow-sm">
              <span className="text-sm font-medium text-brand-800">{selected.size} selected</span>
              {(may.edit || may.create) && (
                <button type="button" className={primary} disabled={busy} onClick={() => setAddOpen(true)}><FolderPlus size={16} />Add to content</button>
              )}
              <button type="button" className={secondary} disabled={busy || sharePreparing}
                onClick={() => { shareFiles.current = prepareShareFiles(selectedItems); shareFiles.current.catch(() => {}); setSharePick(true); }}>
                {sharePreparing ? <Loader2 size={16} className="animate-spin" /> : <Share2 size={16} />}Share
              </button>
              {tree && may.edit && (
                <button type="button" className={secondary} disabled={busy} onClick={() => setMoving({ files: selectedItems })}><FolderInput size={16} />Move to…</button>
              )}
              {contentId && may.edit && (
                <button type="button" className={secondary} disabled={busy} onClick={removeSelectedFromContent}><FolderMinus size={16} />Remove from this content</button>
              )}
              {canDeleteSelected && (
                <button type="button" className={`${secondary} text-red-600`} disabled={busy} onClick={deleteSelectedUploads}><Trash2 size={16} />Delete</button>
              )}
              <button type="button" className={`${btn} ml-auto text-slate-600 hover:bg-white`} onClick={() => setSelected(new Set())}><X size={16} />Clear</button>
            </div>
          )}

          {shownFolders.length > 0 && tree && (
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
              {shownFolders.map((n) => (
                <FolderTile key={n.place} tree={tree} node={n} may={may} rule={dropRule} showPath={n.found} onOpen={() => openFolder(n.place)}
                  onRename={() => setNamingFolder(n)} onMove={() => setMoving({ folder: n })} onDelete={() => void removeFolder(n)}
                  onDragStart={() => { dragged.current = { folder: n }; }} onDragEnd={() => { dragged.current = null; }} />
              ))}
            </ul>
          )}

          {/* grid */}
          {!ready || (!items.length && shownFolders.length > 0) ? null : !loading && !items.length && !error ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
              <Images className="mx-auto mb-2 text-slate-300" size={40} />
              <p className="font-medium text-slate-700">{filtered ? 'Nothing matches these filters.' : place ? 'This folder is empty.' : 'No images or videos yet.'}</p>
              <p className="mt-1 text-sm text-slate-500">
                {filtered ? 'Try another filter.' : place ? 'Upload here, or move files here from another folder.' : 'Images and videos added anywhere in BI show here. You can also upload them here.'}
              </p>
            </div>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
              {items.map((m) => {
                const k = keyOf(m);
                const isSel = selected.has(k);
                return (
                  <li key={k} draggable={!!tree && may.edit} data-file={m.file_name} onDragEnd={() => { dragged.current = null; }}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', m.file_name);
                      e.dataTransfer.effectAllowed = 'move';
                      dragged.current = { files: isSel ? selectedItems : [m] };
                    }}
                    className={`group relative overflow-hidden rounded-xl border bg-white transition-shadow hover:shadow-md ${isSel ? 'border-brand-500 ring-2 ring-brand-500/40' : 'border-slate-200'}`}>
                    <button type="button" className="block w-full text-left" onClick={() => (selected.size ? toggle(m) : setOpen(m))}>
                      <Preview item={m} url={urls[k]} className="aspect-square w-full" />
                      <div className="space-y-0.5 p-2">
                        <p className="truncate text-xs font-medium text-slate-800" title={m.file_name}>{m.file_name}</p>
                        <p className="truncate text-[11px] text-slate-500">{tree && m.place && (deep || !inFolders) ? pathName(tree, m.place) : SOURCE_LABELS[m.source]}</p>
                        {m.content_ids.length > 0 && (
                          <p className="truncate text-[11px] text-brand-700">
                            <Layers size={11} className="mr-0.5 inline" />
                            {m.content_ids.map((id) => contentById[id]?.title).filter(Boolean).join(', ')}
                          </p>
                        )}
                      </div>
                    </button>
                    {(may.edit || may.create) && (
                      <div className="flex gap-1 border-t border-slate-100 p-1">
                        {may.edit && <button type="button" className={`${btn} flex-1 px-1 py-1 text-xs text-slate-600 hover:bg-slate-50`} onClick={() => setRenaming(m)}>Rename</button>}
                        {may.create && <button type="button" className={`${btn} flex-1 px-1 py-1 text-xs text-slate-600 hover:bg-slate-50`} disabled={!urls[k]} onClick={() => setEditingMedia(m)}>Edit</button>}
                        {tree && may.edit && <button type="button" className={`${btn} flex-1 px-1 py-1 text-xs text-slate-600 hover:bg-slate-50`} onClick={() => setMoving({ files: [m] })}>Move</button>}
                      </div>
                    )}
                    <button type="button" aria-label={isSel ? 'Unselect' : 'Select'} onClick={() => toggle(m)}
                      className={`absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-md border shadow-sm transition-opacity ${isSel ? 'border-brand-600 bg-brand-600 text-white opacity-100' : 'border-white bg-white/90 text-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100'}`}>
                      <Check size={14} />
                    </button>
                    {m.kind === 'video' && <span className="absolute right-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">VIDEO</span>}
                  </li>
                );
              })}
            </ul>
          )}

          {loading && <div className="flex justify-center py-4 text-slate-400"><Loader2 className="animate-spin" /></div>}
          {!loading && items.length < total && (
            <div className="flex justify-center"><button type="button" className={secondary} onClick={() => loadMedia(true)}>Show more ({total - items.length} left)</button></div>
          )}
        </>
      ) : (
        <ContentsTab
          contents={contents} covers={covers} urls={urls} may={may}
          onOpen={showContent}
          onEdit={(c) => setEditing(c)}
          onDelete={async (c) => {
            if (!window.confirm(`Delete the content "${c.title}"? Its images and videos stay in the Library.`)) return;
            try { await deleteContent(c.id); if (contentId === c.id) setContentId(''); ok('Content deleted.'); await loadContents(); } catch (e) { fail(e); }
          }}
          onNew={() => setEditing('new')}
        />
      )}

      {open && (
        <PreviewModal item={open} url={urls[keyOf(open)]} contents={open.content_ids.map((id) => contentById[id]).filter(Boolean)} onClose={() => setOpen(null)}
          onRename={may.edit ? () => { setRenaming(open); setOpen(null); } : undefined}
          onEdit={may.create ? () => { setEditingMedia(open); setOpen(null); } : undefined}
          onMove={tree && may.edit ? () => { setMoving({ files: [open] }); setOpen(null); } : undefined}
          onSelect={() => { toggle(open); setOpen(null); }} />
      )}
      {namingFolder && tree && (
        <FolderNameModal title={namingFolder === 'new' ? `New folder in ${placeName(tree, place)}` : 'Rename folder'} start={namingFolder === 'new' ? '' : namingFolder.name}
          action={namingFolder === 'new' ? 'Create' : 'Rename'} onClose={() => setNamingFolder(null)}
          onSave={async (name) => {
            if (namingFolder === 'new') await createFolder(companyId, name, place); else await renameFolder(namingFolder.place, name);
            setNamingFolder(null);
            ok(namingFolder === 'new' ? `Folder "${name}" created.` : `Folder renamed to "${name}".`);
            await refreshFolders();
          }} />
      )}
      {moving && tree && (
        <MoveModal tree={tree} can={(to) => canTake(moving, to)} onClose={() => setMoving(null)}
          title={'folder' in moving ? `Move folder "${moving.folder.name}"` : moving.files.length === 1 ? 'Move file' : `Move ${moving.files.length} files`}
          onMove={async (to) => { await moveTo(moving, to); setMoving(null); }} />
      )}
      {renaming && (
        <RenameModal companyId={companyId} item={renaming} onClose={() => setRenaming(null)}
          onDone={(name) => {
            const k = keyOf(renaming);
            setItems((prev) => prev.map((m) => (keyOf(m) === k ? { ...m, file_name: name } : m)));
            setRenaming(null);
            ok(`Renamed to "${name}".`);
          }} />
      )}
      {editingMedia && urls[keyOf(editingMedia)] && (
        <MediaEditor item={editingMedia} url={urls[keyOf(editingMedia)]} companyId={companyId} onClose={() => setEditingMedia(null)}
          onSaved={async (name, file) => {
            const to = editingMedia.place;
            setEditingMedia(null);
            try { if (tree) await placeUploads(companyId, [file], to); } catch (e) { fail(e); await refreshAll(); return; }
            ok(`"${name}" saved as a new file${tree && to ? ` in "${placeName(tree, to)}"` : ' in the Library'}.`);
            await refreshAll();
          }} />
      )}
      {uploadOpen && (
        <UploadModal companyId={companyId} place={place || undefined} folderName={tree && place ? placeName(tree, place) : undefined} contents={contents} canCreateContent={may.create}
          onClose={() => setUploadOpen(false)}
          onDone={async (n, contentTitle) => { setUploadOpen(false); ok(`${n} file${n === 1 ? '' : 's'} uploaded${contentTitle ? ` and added to "${contentTitle}"` : ''}.`); await refreshAll(); }} />
      )}
      {sharePick && (
        <RecipientPicker companyId={companyId} onClose={() => setSharePick(false)}
          onPick={async (people, channel) => {
            setSharePick(false); setSharePreparing(true);
            try {
              const files = await (shareFiles.current ?? prepareShareFiles(selectedItems));
              if (!files.length) throw new Error('Could not open the selected files to share.');
              setShareSend({ channel, people, files });
            } catch (e) { fail(e); } finally { setSharePreparing(false); }
          }} />
      )}
      {shareSend && (
        <BulkSendModal channel={shareSend.channel} people={shareSend.people} files={shareSend.files} companyId={companyId}
          senderName={company?.company_name || ''} canWhatsApp={canDo('whatsapp', 'create')}
          onClose={() => setShareSend(null)}
          onDone={(sentTo) => ok(`Shared with ${sentTo.length} ${sentTo.length === 1 ? 'recipient' : 'recipients'}.`)} />
      )}
      {addOpen && (
        <AddToContentModal companyId={companyId} files={selectedItems} contents={contents} canCreate={may.create}
          onClose={() => setAddOpen(false)}
          onDone={async (title) => { setAddOpen(false); ok(`${selectedItems.length} added to "${title}".`); setSelected(new Set()); await refreshAll(); }}
          onError={fail} />
      )}
      {editing && (
        <ContentModal companyId={companyId} content={editing === 'new' ? null : editing} contents={contents} canCreateMedia={may.create}
          onClose={() => setEditing(null)}
          onSaved={async (c, isNew, added) => {
            setEditing(null);
            ok(`${isNew ? `Content "${c.title}" created` : 'Content saved'}${added ? ` with ${added} new file${added === 1 ? '' : 's'}` : ''}.`);
            await refreshAll();
          }}
          onError={fail} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- contents tab
function ContentsTab({ contents, covers, urls, may, onOpen, onEdit, onDelete, onNew }: {
  contents: LibraryContent[]; covers: Record<string, FileRef>; urls: Record<string, string>;
  may: { create: boolean; edit: boolean; remove: boolean };
  onOpen: (id: string) => void; onEdit: (c: LibraryContent) => void; onDelete: (c: LibraryContent) => void; onNew: () => void;
}) {
  const [q, setQ] = useState('');
  const shown = contents.filter((c) => {
    const s = q.trim().toLowerCase();
    return !s || c.title.toLowerCase().includes(s) || (c.description ?? '').toLowerCase().includes(s) || c.tags.some((t) => t.toLowerCase().includes(s));
  });
  if (!contents.length) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
        <Layers className="mx-auto mb-2 text-slate-300" size={40} />
        <p className="font-medium text-slate-700">No contents yet.</p>
        <p className="mt-1 text-sm text-slate-500">A content groups images and videos, for example "Diwali offer" or "Product brochure".</p>
        {may.create && <button type="button" className={`${primary} mt-4`} onClick={onNew}><Plus size={16} />New content</button>}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <label className="relative block max-w-md">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-slate-400" />
        <input className={`${field} pl-9`} placeholder="Search contents or tags…" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {shown.map((c) => {
          const cover = covers[c.id];
          const coverKind: MediaKind = cover && /\.(mp4|mov|webm|m4v|avi|mkv|3gp|mpe?g)$/i.test(cover.path) ? 'video' : 'image';
          return (
            <li key={c.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <button type="button" className="block w-full text-left" onClick={() => onOpen(c.id)}>
                {cover ? <Preview item={{ kind: coverKind }} url={urls[keyOf(cover)]} className="aspect-video w-full" />
                  : <div className="flex aspect-video items-center justify-center bg-slate-50 text-slate-300"><Layers size={32} /></div>}
                <div className="p-3">
                  <p className="truncate font-medium text-slate-800">{c.title}</p>
                  <p className="text-xs text-slate-500">{c.item_count} file{c.item_count === 1 ? '' : 's'}</p>
                  {c.description && <p className="mt-1 line-clamp-2 text-sm text-slate-600">{c.description}</p>}
                  {c.tags.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {c.tags.map((t) => <span key={t} className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600"><Tag size={10} />{t}</span>)}
                    </div>
                  )}
                </div>
              </button>
              {(may.edit || may.remove) && (
                <div className="flex justify-end gap-1 border-t border-slate-100 px-2 py-1.5">
                  {may.edit && <button type="button" className={`${btn} px-2 py-1 text-slate-600 hover:bg-slate-50`} onClick={() => onEdit(c)}><Pencil size={14} />Edit</button>}
                  {may.remove && <button type="button" className={`${btn} px-2 py-1 text-red-600 hover:bg-red-50`} onClick={() => onDelete(c)}><Trash2 size={14} />Delete</button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!shown.length && <p className="text-sm text-slate-500">No content matches “{q}”.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- preview
function PreviewModal({ item, url, contents, onClose, onSelect, onRename, onEdit, onMove }: {
  item: MediaItem; url?: string; contents: LibraryContent[]; onClose: () => void; onSelect: () => void; onRename?: () => void; onEdit?: () => void; onMove?: () => void;
}) {
  return (
    <Modal open onClose={onClose} title={item.file_name} subtitle={SOURCE_LABELS[item.source]} size="lg"
      footer={(
        <div className="flex flex-wrap justify-end gap-2">
          {onRename && <button type="button" className={secondary} onClick={onRename}><Pencil size={16} />Rename</button>}
          {url && onEdit && <button type="button" className={secondary} onClick={onEdit}><SlidersHorizontal size={16} />Edit</button>}
          {onMove && <button type="button" className={secondary} onClick={onMove}><FolderInput size={16} />Move</button>}
          {url && <a className={secondary} href={url} target="_blank" rel="noreferrer" download={item.file_name}><Download size={16} />Download</a>}
          <button type="button" className={primary} onClick={onSelect}><Check size={16} />Select</button>
        </div>
      )}>
      <div className="space-y-3">
        <div className="flex max-h-[60vh] justify-center overflow-hidden rounded-lg bg-slate-900">
          {!url ? <div className="p-10 text-sm text-slate-400">This file could not be opened.</div>
            : item.kind === 'video' ? <video src={url} controls playsInline className="max-h-[60vh] w-full" />
              : <img src={url} alt={item.file_name} className="max-h-[60vh] object-contain" />}
        </div>
        <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          <div><dt className="text-xs text-slate-500">Type</dt><dd>{item.kind === 'video' ? 'Video' : 'Image'}</dd></div>
          <div><dt className="text-xs text-slate-500">Size</dt><dd>{formatSize(item.size) || '—'}</dd></div>
          <div><dt className="text-xs text-slate-500">Added</dt><dd>{new Date(item.created_at).toLocaleDateString()}</dd></div>
          <div><dt className="text-xs text-slate-500">In contents</dt><dd>{contents.length ? contents.map((c) => c.title).join(', ') : '—'}</dd></div>
        </dl>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- rename
function RenameModal({ companyId, item, onClose, onDone }: { companyId: string; item: MediaItem; onClose: () => void; onDone: (name: string) => void }) {
  const { stem, ext } = splitName(item.file_name);
  const [name, setName] = useState(stem);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = name.trim();
  async function save() {
    if (!next || busy) return;
    setBusy(true); setError(null);
    try { await renameMedia(companyId, item, next + ext); onDone(next + ext); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={item.kind === 'video' ? 'Rename video' : 'Rename image'} size="sm"
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className={secondary} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className={primary} disabled={busy || !next || next === stem} onClick={() => void save()}>{busy && <Loader2 size={16} className="animate-spin" />}Rename</button>
        </div>
      )}>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="flex items-center gap-2">
          <input autoFocus className={field} value={name} maxLength={190} aria-label="New name" onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
          {ext && <span className="text-sm text-slate-500">{ext}</span>}
        </div>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <p className="text-xs text-slate-500">Only the name in the Library changes. Posts, ads and products that use this file keep working.</p>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- upload
function UploadModal({ companyId, place, folderName, contents, canCreateContent, onClose, onDone }: {
  companyId: string; place?: string; folderName?: string; contents: LibraryContent[]; canCreateContent: boolean;
  onClose: () => void; onDone: (count: number, contentTitle: string | null) => void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [target, setTarget] = useState('');      // '' = only upload, 'new' = new content, else content id
  const [newTitle, setNewTitle] = useState('');
  const [progress, setProgress] = useState<Record<string, 'wait' | 'up' | 'done' | string>>({});
  const [running, setRunning] = useState(false);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const add = (list: FileList | null) => {
    if (!list) return;
    setFiles((prev) => [...prev, ...Array.from(list).filter((f) => !prev.some((p) => p.name === f.name && p.size === f.size))]);
  };
  const problems = files.map(checkUpload).filter(Boolean) as string[];
  const good = files.filter((f) => !checkUpload(f));

  async function run() {
    if (!good.length) return;
    setRunning(true);
    const done: FileRef[] = [];
    for (const f of good) {
      setProgress((p) => ({ ...p, [f.name]: 'up' }));
      try {
        done.push(await uploadFile(companyId, f));
        setProgress((p) => ({ ...p, [f.name]: 'done' }));
      } catch (e) {
        setProgress((p) => ({ ...p, [f.name]: e instanceof Error ? e.message : String(e) }));
      }
    }
    let title: string | null = null;
    try {
      await placeUploads(companyId, done, place);
      if (done.length && target) {
        let id = target;
        if (target === 'new') {
          const c = await saveContent(companyId, { title: newTitle || 'New content', description: '', tags: [] });
          id = c.id;
          title = c.title;
        } else {
          title = contents.find((c) => c.id === target)?.title ?? null;
        }
        await addToContent(companyId, id, done);
      }
    } catch (e) {
      setProgress((p) => ({ ...p, _content: e instanceof Error ? e.message : String(e) }));
      setRunning(false);
      return;
    }
    setRunning(false);
    if (done.length === good.length) onDone(done.length, title);
  }

  return (
    <Modal open onClose={running ? () => undefined : onClose} title="Upload images and videos" subtitle={folderName ? `Into the folder "${folderName}"` : undefined} size="md" isDirty={files.length > 0 && !running}
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className={secondary} disabled={running} onClick={onClose}>Close</button>
          <button type="button" className={primary} disabled={running || !good.length || (target === 'new' && !newTitle.trim())} onClick={run}>
            {running ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}Upload {good.length || ''}
          </button>
        </div>
      )}>
      <div className="space-y-4">
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}
          className={`rounded-xl border-2 border-dashed p-6 text-center ${drag ? 'border-brand-500 bg-brand-50' : 'border-slate-300'}`}>
          <Upload className="mx-auto mb-2 text-slate-400" />
          <p className="text-sm text-slate-600">Drop images and videos here, or</p>
          <button type="button" className={`${secondary} mt-2`} onClick={() => input.current?.click()}>Choose files</button>
          <input ref={input} type="file" multiple accept="image/*,video/*" className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          <p className="mt-2 text-xs text-slate-500">Up to {MAX_UPLOAD_BYTES / 1024 / 1024} MB a file.</p>
        </div>

        {files.length > 0 && (
          <ul className="max-h-48 space-y-1 overflow-auto text-sm">
            {files.map((f) => {
              const st = progress[f.name];
              const bad = checkUpload(f);
              return (
                <li key={f.name + f.size} className="flex items-center gap-2">
                  {f.type.startsWith('video/') ? <Film size={14} className="text-slate-400" /> : <ImageIcon size={14} className="text-slate-400" />}
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <span className="text-xs text-slate-500">{formatSize(f.size)}</span>
                  {st === 'up' ? <Loader2 size={14} className="animate-spin text-brand-600" />
                    : st === 'done' ? <Check size={14} className="text-emerald-600" />
                      : st ? <span className="max-w-[40%] truncate text-xs text-red-600" title={st}>{st}</span>
                        : bad ? <span className="text-xs text-red-600">Not allowed</span>
                          : !running && <button type="button" aria-label="Remove" className="text-slate-400 hover:text-slate-600" onClick={() => setFiles((p) => p.filter((x) => x !== f))}><X size={14} /></button>}
                </li>
              );
            })}
          </ul>
        )}
        {problems.length > 0 && <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{problems.map((p) => <p key={p}>{p}</p>)}</div>}

        <label className="block text-sm">
          <span className="mb-1 block font-medium text-slate-700">Add to a content (optional)</span>
          <select className={field} value={target} onChange={(e) => setTarget(e.target.value)} disabled={running}>
            <option value="">Only upload</option>
            {canCreateContent && <option value="new">+ New content…</option>}
            {contents.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </label>
        {target === 'new' && <input className={field} placeholder="Content name, e.g. Diwali offer" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} maxLength={200} disabled={running} />}
        {progress._content && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{progress._content}</div>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- add selected files to a content
function AddToContentModal({ companyId, files, contents, canCreate, onClose, onDone, onError }: {
  companyId: string; files: FileRef[]; contents: LibraryContent[]; canCreate: boolean;
  onClose: () => void; onDone: (title: string) => void; onError: (e: unknown) => void;
}) {
  const [target, setTarget] = useState(contents[0]?.id ?? (canCreate ? 'new' : ''));
  const [newTitle, setNewTitle] = useState('');
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      let id = target;
      let title = contents.find((c) => c.id === target)?.title ?? '';
      if (target === 'new') {
        const c = await saveContent(companyId, { title: newTitle, description: '', tags: [] });
        id = c.id; title = c.title;
      }
      await addToContent(companyId, id, files);
      onDone(title);
    } catch (e) { onError(e); setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={`Add ${files.length} file${files.length === 1 ? '' : 's'} to a content`} size="sm"
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className={secondary} onClick={onClose}>Cancel</button>
          <button type="button" className={primary} disabled={busy || !target || (target === 'new' && !newTitle.trim())} onClick={run}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <FolderPlus size={16} />}Add
          </button>
        </div>
      )}>
      <div className="space-y-3">
        <select className={field} value={target} onChange={(e) => setTarget(e.target.value)}>
          {canCreate && <option value="new">+ New content…</option>}
          {contents.map((c) => <option key={c.id} value={c.id}>{c.title} ({c.item_count})</option>)}
        </select>
        {target === 'new' && <input autoFocus className={field} placeholder="Content name, e.g. Product brochure" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} maxLength={200} />}
        <p className="text-xs text-slate-500">The files stay where they are; the content only groups them. Files already in it are skipped.</p>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- create / edit a content, with its images and videos
type Pending =
  | { type: 'pick'; key: string; ref: FileRef; kind: MediaKind; name: string; url?: string }
  | { type: 'local'; key: string; file: File; kind: MediaKind; name: string; url: string };

function ContentModal({ companyId, content, contents, canCreateMedia, onClose, onSaved, onError }: {
  companyId: string; content: LibraryContent | null; contents: LibraryContent[]; canCreateMedia: boolean;
  onClose: () => void; onSaved: (c: LibraryContent, isNew: boolean, added: number) => void; onError: (e: unknown) => void;
}) {
  const [draft, setDraft] = useState<ContentDraft>({ title: content?.title ?? '', description: content?.description ?? '', tags: content?.tags ?? [] });
  const [tagText, setTagText] = useState((content?.tags ?? []).join(', '));
  const [busy, setBusy] = useState<string | null>(null);
  // files already in the content (when editing), files to add, files to take out
  const [current, setCurrent] = useState<MediaItem[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Pending[]>([]);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!content) return;
    let off = false;
    listMedia(companyId, { contentId: content.id }, 0, 200)
      .then(async (r) => { if (off) return; setCurrent(r.items); const u = await urlsFor(r.items); if (!off) setUrls(u); })
      .catch(onError);
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, content?.id]);

  // local previews are freed when the window closes
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  useEffect(() => () => { for (const p of pendingRef.current) if (p.type === 'local') URL.revokeObjectURL(p.url); }, []);

  const taken = new Set([...current.map(keyOf), ...pending.map((p) => p.key)]);

  function addLocal(list: FileList | null) {
    if (!list) return;
    const bad: string[] = [];
    const next: Pending[] = [];
    for (const f of Array.from(list)) {
      const problem = checkUpload(f);
      if (problem) { bad.push(problem); continue; }
      const key = `local/${f.name}/${f.size}/${f.lastModified}`;
      if (taken.has(key)) continue;
      next.push({ type: 'local', key, file: f, kind: f.type.startsWith('video/') ? 'video' : 'image', name: f.name, url: URL.createObjectURL(f) });
    }
    setProblems(bad);
    setPending((p) => [...p, ...next]);
  }

  function addPicked(items: MediaItem[], pickedUrls: Record<string, string>) {
    setPending((p) => [...p, ...items.filter((m) => !taken.has(keyOf(m))).map((m): Pending => ({
      type: 'pick', key: keyOf(m), ref: { bucket: m.bucket, path: m.path }, kind: m.kind, name: m.file_name, url: pickedUrls[keyOf(m)],
    }))]);
    setPicking(false);
  }

  function dropPending(key: string) {
    setPending((p) => {
      const gone = p.find((x) => x.key === key);
      if (gone?.type === 'local') URL.revokeObjectURL(gone.url);
      return p.filter((x) => x.key !== key);
    });
  }

  async function save() {
    try {
      setBusy('Saving…');
      const tags = [...new Set(tagText.split(',').map((t) => t.trim()).filter(Boolean))].slice(0, 30);
      const saved = await saveContent(companyId, { ...draft, tags }, content?.id);
      const toAdd: FileRef[] = pending.filter((p): p is Extract<Pending, { type: 'pick' }> => p.type === 'pick').map((p) => p.ref);
      const locals = pending.filter((p): p is Extract<Pending, { type: 'local' }> => p.type === 'local');
      const failed: string[] = [];
      for (let i = 0; i < locals.length; i++) {
        setBusy(`Uploading ${i + 1} of ${locals.length}…`);
        try { toAdd.push(await uploadFile(companyId, locals[i].file)); } catch (e) { failed.push(e instanceof Error ? e.message : String(e)); }
      }
      if (toAdd.length) { setBusy('Adding to the content…'); await addToContent(companyId, saved.id, toAdd); }
      if (removed.size) await removeFromContent(saved.id, current.filter((m) => removed.has(keyOf(m))));
      if (failed.length) { setProblems(failed); setBusy(null); onError(new Error(`${failed.length} file${failed.length === 1 ? '' : 's'} could not be uploaded; the rest was saved.`)); return; }
      onSaved(saved, !content, toAdd.length);
    } catch (e) { onError(e); setBusy(null); }
  }

  const shown: { key: string; kind: MediaKind; name: string; url?: string; note?: string; onRemove: () => void; faded?: boolean }[] = [
    ...current.map((m) => ({
      key: keyOf(m), kind: m.kind, name: m.file_name, url: urls[keyOf(m)], faded: removed.has(keyOf(m)),
      note: removed.has(keyOf(m)) ? 'Will be taken out' : undefined,
      onRemove: () => setRemoved((r) => { const n = new Set(r); if (n.has(keyOf(m))) n.delete(keyOf(m)); else n.add(keyOf(m)); return n; }),
    })),
    ...pending.map((p) => ({ key: p.key, kind: p.kind, name: p.name, url: p.url, note: p.type === 'local' ? 'New upload' : 'From Library', onRemove: () => dropPending(p.key) })),
  ];
  const dirty = !!(pending.length || removed.size || draft.title !== (content?.title ?? '') || draft.description !== (content?.description ?? ''));

  return (
    <>
      <Modal open onClose={busy ? () => undefined : onClose} title={content ? 'Edit content' : 'New content'} size="lg" isDirty={dirty && !busy}
        footer={(
          <div className="flex flex-wrap items-center justify-end gap-2">
            {busy && <span className="mr-auto text-sm text-slate-500">{busy}</span>}
            <button type="button" className={secondary} disabled={!!busy} onClick={onClose}>Cancel</button>
            <button type="button" className={primary} disabled={!!busy || !draft.title.trim()} onClick={save}>
              {busy && <Loader2 size={16} className="animate-spin" />}{content ? 'Save' : 'Create'}
            </button>
          </div>
        )}>
        <div className="space-y-4">
          <label className="block text-sm"><span className="mb-1 block font-medium text-slate-700">Name</span>
            <input autoFocus className={field} value={draft.title} maxLength={200} placeholder="e.g. Diwali offer, Product brochure, Machine demo"
              onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </label>
          <label className="block text-sm"><span className="mb-1 block font-medium text-slate-700">Description / text</span>
            <textarea className={`${field} min-h-[100px]`} value={draft.description} maxLength={5000} placeholder="The text that goes with these images and videos (caption, post text, notes)"
              onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
          </label>
          <label className="block text-sm"><span className="mb-1 block font-medium text-slate-700">Tags</span>
            <input className={field} value={tagText} placeholder="Separate with commas, e.g. offer, 2026, machines" onChange={(e) => setTagText(e.target.value)} />
          </label>

          <div className="rounded-xl border border-slate-200 p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="mr-auto text-sm font-medium text-slate-700">Images and videos ({shown.filter((s) => !s.faded).length})</span>
              {canCreateMedia && (
                <button type="button" className={secondary} disabled={!!busy} onClick={() => fileInput.current?.click()}><Upload size={16} />From computer</button>
              )}
              <button type="button" className={secondary} disabled={!!busy} onClick={() => setPicking(true)}><Images size={16} />From Library</button>
              <input ref={fileInput} type="file" multiple accept="image/*,video/*" className="hidden" onChange={(e) => { addLocal(e.target.files); e.target.value = ''; }} />
            </div>
            {problems.length > 0 && <div className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{problems.map((p) => <p key={p}>{p}</p>)}</div>}
            {shown.length ? (
              <ul className="grid max-h-72 grid-cols-3 gap-2 overflow-auto sm:grid-cols-4 md:grid-cols-5">
                {shown.map((s) => (
                  <li key={s.key} className={`relative overflow-hidden rounded-lg border border-slate-200 ${s.faded ? 'opacity-40' : ''}`}>
                    <Preview item={{ kind: s.kind }} url={s.url} className="aspect-square w-full" />
                    <p className="truncate px-1.5 pt-1 text-[11px] text-slate-700" title={s.name}>{s.name}</p>
                    <p className="truncate px-1.5 pb-1 text-[10px] text-slate-500">{s.note ?? 'In this content'}</p>
                    <button type="button" aria-label={s.faded ? 'Keep' : 'Take out'} disabled={!!busy} onClick={s.onRemove}
                      className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-slate-600 shadow hover:text-red-600">
                      {s.faded ? <Plus size={12} /> : <X size={12} />}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-4 text-center text-sm text-slate-500">No images or videos yet. Add them from your computer or pick ones already in the Library.</p>
            )}
            <p className="mt-2 text-xs text-slate-500">Taking a file out of the content does not delete it from the Library. Up to {MAX_UPLOAD_BYTES / 1024 / 1024} MB a file.</p>
          </div>
        </div>
      </Modal>
      {picking && (
        <MediaPicker companyId={companyId} contents={contents} taken={taken} onClose={() => setPicking(false)} onPick={addPicked} onError={onError} />
      )}
    </>
  );
}

// ---------------------------------------------------------------- pick files already in the Library
function MediaPicker({ companyId, contents, taken, onClose, onPick, onError }: {
  companyId: string; contents: LibraryContent[]; taken: Set<string>;
  onClose: () => void; onPick: (items: MediaItem[], urls: Record<string, string>) => void; onError: (e: unknown) => void;
}) {
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [kind, setKind] = useState<MediaKind | ''>('');
  const [source, setSource] = useState<MediaSource | ''>('');
  const [contentId, setContentId] = useState('');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [chosen, setChosen] = useState<Map<string, MediaItem>>(new Map());
  const seq = useRef(0);
  useEffect(() => { const t = setTimeout(() => setApplied(search), 350); return () => clearTimeout(t); }, [search]);

  const load = useCallback(async (offset: number) => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const r = await listMedia(companyId, { kind: kind || null, source: source || null, contentId: contentId || null, search: applied }, offset, PAGE);
      if (my !== seq.current) return;
      setItems((prev) => (offset ? [...prev, ...r.items] : r.items));
      setTotal(r.total);
      const u = await urlsFor(r.items);
      if (my === seq.current) setUrls((prev) => ({ ...prev, ...u }));
    } catch (e) { onError(e); } finally { if (my === seq.current) setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, kind, source, contentId, applied]);
  useEffect(() => { void load(0); }, [load]);

  const toggle = (m: MediaItem) => setChosen((prev) => {
    const next = new Map(prev);
    if (next.has(keyOf(m))) next.delete(keyOf(m)); else next.set(keyOf(m), m);
    return next;
  });

  return (
    <Modal open onClose={onClose} title="Choose from the Library" size="xl"
      footer={(
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-sm text-slate-500">{chosen.size} chosen</span>
          <button type="button" className={secondary} onClick={onClose}>Cancel</button>
          <button type="button" className={primary} disabled={!chosen.size} onClick={() => onPick([...chosen.values()], urls)}><Check size={16} />Add {chosen.size || ''}</button>
        </div>
      )}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto]">
          <label className="relative">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-slate-400" />
            <input className={`${field} pl-9`} placeholder="Search by file name…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <select className={field} value={kind} onChange={(e) => setKind(e.target.value as MediaKind | '')} aria-label="Type">
            <option value="">Images and videos</option><option value="image">Images only</option><option value="video">Videos only</option>
          </select>
          <select className={field} value={source} onChange={(e) => setSource(e.target.value as MediaSource | '')} aria-label="Module">
            <option value="">All modules</option>
            {(Object.keys(SOURCE_LABELS) as MediaSource[]).map((s) => <option key={s} value={s}>{SOURCE_LABELS[s]}</option>)}
          </select>
          <select className={field} value={contentId} onChange={(e) => setContentId(e.target.value)} aria-label="Content">
            <option value="">All contents</option>
            {contents.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </div>
        <ul className="grid max-h-[55vh] grid-cols-3 gap-2 overflow-auto sm:grid-cols-4 lg:grid-cols-6">
          {items.map((m) => {
            const k = keyOf(m);
            const already = taken.has(k);
            const isSel = chosen.has(k);
            return (
              <li key={k}>
                <button type="button" disabled={already} onClick={() => toggle(m)}
                  className={`relative block w-full overflow-hidden rounded-lg border text-left ${isSel ? 'border-brand-500 ring-2 ring-brand-500/40' : 'border-slate-200'} ${already ? 'opacity-40' : ''}`}>
                  <Preview item={m} url={urls[k]} className="aspect-square w-full" />
                  <p className="truncate px-1.5 py-1 text-[11px] text-slate-700" title={m.file_name}>{already ? 'Already added' : m.file_name}</p>
                  <span className={`absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded border ${isSel ? 'border-brand-600 bg-brand-600 text-white' : 'border-white bg-white/90 text-transparent'}`}><Check size={12} /></span>
                </button>
              </li>
            );
          })}
        </ul>
        {loading && <div className="flex justify-center text-slate-400"><Loader2 className="animate-spin" /></div>}
        {!loading && !items.length && <p className="py-6 text-center text-sm text-slate-500">Nothing matches these filters.</p>}
        {!loading && items.length < total && (
          <div className="flex justify-center"><button type="button" className={secondary} onClick={() => load(items.length)}>Show more ({total - items.length} left)</button></div>
        )}
      </div>
    </Modal>
  );
}
