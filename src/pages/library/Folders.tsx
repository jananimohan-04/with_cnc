// Library folders: the path line, a folder tile, and the popups for a name and for "Move to".
import { useState, type DragEvent, type ReactNode } from 'react';
import { ArrowUp, ChevronRight, Eye, EyeOff, Folder, FolderInput, Home, Loader2, Pencil, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { allFolders, filesIn, foldersIn, pathName, placeName, trail, type FolderNode, type FolderTree } from '@/lib/folderTree';

const field = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50';
const primary = `${btn} bg-brand-600 text-white hover:bg-brand-700`;
const secondary = `${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;

/** What the page knows about dragging: may this place take it, and do it. */
export interface DropRule { can: (place: string) => boolean; drop: (place: string) => void }

function useDrop(place: string, rule: DropRule) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => { if (!rule.can(place)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true); },
      onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
      onDrop: (e: DragEvent) => { setOver(false); if (!rule.can(place)) return; e.preventDefault(); rule.drop(place); },
    },
  };
}

function Crumb({ tree, place, last, onOpen, rule }: { tree: FolderTree; place: string; last: boolean; onOpen: (p: string) => void; rule: DropRule }) {
  const { over, props } = useDrop(place, rule);
  return (
    <button type="button" {...props} onClick={() => onOpen(place)} aria-current={last ? 'page' : undefined}
      className={`inline-flex max-w-[220px] items-center gap-1 rounded-md px-1.5 py-1 ${over ? 'bg-brand-100 ring-2 ring-brand-500' : 'hover:bg-slate-100'} ${last ? 'font-semibold text-slate-800' : 'text-slate-500'}`}>
      {!place && <Home size={14} className="shrink-0" />}<span className="truncate">{placeName(tree, place)}</span>
    </button>
  );
}

export function PathLine({ tree, place, onOpen, rule }: { tree: FolderTree; place: string; onOpen: (p: string) => void; rule: DropRule }) {
  const steps = trail(tree, place);
  return (
    <nav aria-label="Folder" className="flex min-w-0 flex-wrap items-center gap-0.5 text-sm">
      <button type="button" className={`${btn} px-2 py-1 text-slate-600 hover:bg-slate-100`} disabled={!place} title="Up one folder" aria-label="Up one folder" onClick={() => onOpen(steps[steps.length - 2] ?? '')}><ArrowUp size={16} /></button>
      {steps.map((p, i) => (
        <span key={p || 'top'} className="inline-flex items-center">
          {i > 0 && <ChevronRight size={14} className="text-slate-300" />}
          <Crumb tree={tree} place={p} last={i === steps.length - 1} onOpen={onOpen} rule={rule} />
        </span>
      ))}
    </nav>
  );
}

export function FolderTile({ tree, node, may, rule, showPath, onOpen, onRename, onMove, onDelete, onHide, onDragStart, onDragEnd, pick }: {
  tree: FolderTree; node: FolderNode; may: { edit: boolean; remove: boolean }; rule: DropRule; showPath?: boolean;
  onOpen: () => void; onRename: () => void; onMove: () => void; onDelete: () => void; /** for a folder BI makes by itself: hide it, or show it again */ onHide?: () => void; onDragStart: () => void; onDragEnd: () => void; /** a tick at the right of the tile, for choosing the whole folder */ pick?: ReactNode;
}) {
  const { over, props } = useDrop(node.place, rule);
  const files = filesIn(tree, node.place), inside = foldersIn(tree, node.place).length;
  const movable = may.edit && !node.auto;
  const small = `${btn} px-2 py-1 text-slate-500 hover:bg-slate-50`;
  return (
    <li {...props} data-folder={node.name} draggable={movable} onDragEnd={onDragEnd}
      onDragStart={(e) => { e.dataTransfer.setData('text/plain', node.name); e.dataTransfer.effectAllowed = 'move'; onDragStart(); }}
      className={`relative overflow-hidden rounded-xl border bg-white transition-shadow hover:shadow-md ${over ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-500/50' : 'border-slate-200'} ${node.hidden ? 'opacity-60' : ''}`}>
      {pick}
      <button type="button" className={`flex w-full items-center gap-3 p-3 text-left ${pick ? 'pr-12' : ''}`} onClick={onOpen}>
        <Folder size={38} className="shrink-0 fill-amber-300 text-amber-500" strokeWidth={1.2} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-slate-800" title={node.name}>{node.name}</span>
          <span className="block truncate text-xs text-slate-500">
            {node.hidden ? 'Hidden · ' : ''}{showPath ? pathName(tree, node.place) : `${files} ${tree.unit ?? 'file'}${files === 1 ? '' : 's'}${inside ? `, ${inside} folder${inside === 1 ? '' : 's'}` : ''}`}
          </span>
        </span>
      </button>
      {node.auto && onHide && may.edit && (
        <div className="flex justify-end border-t border-slate-100 px-1 py-0.5">
          <button type="button" className={small} title="Rename folder" aria-label={`Rename folder ${node.name}`} onClick={onRename}><Pencil size={14} /></button>
          <button type="button" className={small} title={node.hidden ? 'Show this folder again' : 'Hide folder'} aria-label={`${node.hidden ? 'Show' : 'Hide'} folder ${node.name}`} onClick={onHide}>{node.hidden ? <Eye size={14} /> : <EyeOff size={14} />}</button>
        </div>
      )}
      {!node.auto && (may.edit || may.remove) && (
        <div className="flex justify-end border-t border-slate-100 px-1 py-0.5">
          {may.edit && <button type="button" className={small} title="Rename folder" aria-label={`Rename folder ${node.name}`} onClick={onRename}><Pencil size={14} /></button>}
          {may.edit && <button type="button" className={small} title="Move folder" aria-label={`Move folder ${node.name}`} onClick={onMove}><FolderInput size={14} /></button>}
          {may.remove && <button type="button" className={`${small} text-red-600`} title="Delete folder" aria-label={`Delete folder ${node.name}`} onClick={onDelete}><Trash2 size={14} /></button>}
        </div>
      )}
    </li>
  );
}

export function FolderNameModal({ title, start, action, onClose, onSave }: { title: string; start: string; action: string; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const [name, setName] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = !!name.trim() && name.trim() !== start && !busy;
  async function save() {
    if (!ready) return;
    setBusy(true); setError(null);
    try { await onSave(name.trim()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={title} size="sm"
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className={secondary} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className={primary} disabled={!ready} onClick={() => void save()}>{busy && <Loader2 size={16} className="animate-spin" />}{action}</button>
        </div>
      )}>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input autoFocus className={field} value={name} maxLength={100} placeholder="Folder name" aria-label="Folder name" onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      </form>
    </Modal>
  );
}

/** can: which places may be chosen ('' = first level, only for folders). */
export function MoveModal({ tree, title, can, onClose, onMove }: { tree: FolderTree; title: string; can: (place: string) => boolean; onClose: () => void; onMove: (place: string) => Promise<void> }) {
  const [to, setTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows: FolderNode[] = [...(can('') ? [{ place: '', name: `${placeName(tree, '')} (first level)`, auto: true, depth: 0 }] : []), ...allFolders(tree)];
  async function move() {
    if (to === null) return;
    setBusy(true); setError(null);
    try { await onMove(to); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={title} size="sm"
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className={secondary} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className={primary} disabled={busy || to === null} onClick={() => void move()}>{busy ? <Loader2 size={16} className="animate-spin" /> : <FolderInput size={16} />}Move here</button>
        </div>
      )}>
      <div className="space-y-2">
        <ul className="max-h-[45vh] overflow-auto rounded-lg border border-slate-200 p-1 text-sm">
          {rows.map((n) => (
            <li key={n.place || 'top'}>
              <button type="button" disabled={!can(n.place)} aria-pressed={to === n.place} onClick={() => setTo(n.place)} style={{ paddingLeft: 8 + n.depth * 20 }}
                className={`flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left disabled:opacity-40 ${to === n.place ? 'bg-brand-600 text-white' : 'text-slate-700 enabled:hover:bg-slate-50'}`}>
                <Folder size={16} className="shrink-0 fill-amber-300 text-amber-500" /><span className="truncate">{n.name}</span>
              </button>
            </li>
          ))}
        </ul>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      </div>
    </Modal>
  );
}
