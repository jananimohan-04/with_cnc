// Library > Contents: groups of images and videos, in folders like on a computer.
import { useRef, useState } from 'react';
import { FolderInput, FolderOpen, Layers, Pencil, Plus, Tag, Trash2 } from 'lucide-react';
import { keyOf, type LibraryContent, type MediaKind } from '@/lib/library';
import { canMoveFolder, foldersIn, pathName, placeName, within, type FolderNode, type FolderTree } from '@/lib/folderTree';
import { deleteFolder, moveContent, moveFolder, renameFolder } from '@/lib/libraryFolders';
import { FolderNameModal, FolderTile, MoveModal, PathLine, type DropRule } from './Folders';
import { Preview } from './Preview';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50';
const primary = `${btn} bg-brand-600 text-white hover:bg-brand-700`;

type Moving = { content: LibraryContent } | { folder: FolderNode };

export function ContentsTab({ contents, covers, urls, may, search, tree, where, place, onFolder, onOpen, onEdit, onDelete, onNew, onChanged, ok, fail }: {
  contents: LibraryContent[]; covers: Record<string, { bucket: string; path: string }>; urls: Record<string, string>;
  may: { create: boolean; edit: boolean; remove: boolean }; search: string;
  /** null: the SQL file for these folders has not been run (all contents are shown, as before) */
  tree: FolderTree | null; where: Record<string, string>; place: string; onFolder: (place: string) => void;
  onOpen: (id: string) => void; onEdit: (c: LibraryContent) => void; onDelete: (c: LibraryContent) => void; onNew: () => void;
  onChanged: () => Promise<void>; ok: (text: string) => void; fail: (e: unknown) => void;
}) {
  const [renaming, setRenaming] = useState<FolderNode | null>(null);
  const [moving, setMoving] = useState<Moving | null>(null);
  const dragged = useRef<Moving | null>(null);
  const placeOf = (c: LibraryContent) => where[c.id] ?? '';

  const s = search.trim().toLowerCase();
  const inside = tree && s ? within(tree, place) : [place];
  const shown = contents.filter((c) => {
    if (tree && !(s && !place) && !inside.includes(placeOf(c))) return false;
    return !s || c.title.toLowerCase().includes(s) || (c.description ?? '').toLowerCase().includes(s) || c.tags.some((t) => t.toLowerCase().includes(s));
  });
  const folders: FolderNode[] = !tree ? [] : !s ? foldersIn(tree, place)
    : tree.folders.filter((f) => f.id !== place && (!place || inside.includes(f.id)) && f.name.toLowerCase().includes(s)).map((f) => ({ place: f.id, name: f.name, auto: false, depth: 0 }));

  const canTake = (what: Moving | null, to: string) => !!what && !!tree && ('folder' in what ? canMoveFolder(tree, what.folder.place, to) : placeOf(what.content) !== to);
  async function moveTo(what: Moving, to: string) {
    if (!tree) return;
    if ('folder' in what) await moveFolder(what.folder.place, to, 'contents');
    else await moveContent(what.content, to);
    ok(`"${'folder' in what ? what.folder.name : what.content.title}" moved to "${placeName(tree, to)}".`);
    await onChanged();
  }
  const rule: DropRule = {
    can: (to) => may.edit && canTake(dragged.current, to),
    drop: (to) => { const what = dragged.current; dragged.current = null; if (what) moveTo(what, to).catch(fail); },
  };
  async function removeFolder(n: FolderNode) {
    if (!window.confirm(`Delete the folder "${n.name}"${tree && within(tree, n.place).length > 1 ? ' and the folders inside it' : ''}?\n\nNo content, image or video is deleted. Its contents go back to the first level.`)) return;
    try { await deleteFolder(n.place, 'contents'); ok(`Folder "${n.name}" deleted. Its contents are on the first level.`); await onChanged(); } catch (e) { fail(e); }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
        {tree && place && <PathLine tree={tree} place={place} onOpen={onFolder} rule={rule} />}
        <span>{shown.length} content{shown.length === 1 ? '' : 's'}{s ? ' match' : ''}</span>
      </div>

      {tree && folders.length > 0 && (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
          {folders.map((n) => (
            <FolderTile key={n.place} tree={tree} node={n} may={may} rule={rule} showPath={!!s} onOpen={() => onFolder(n.place)}
              onRename={() => setRenaming(n)} onMove={() => setMoving({ folder: n })} onDelete={() => void removeFolder(n)}
              onDragStart={() => { dragged.current = { folder: n }; }} onDragEnd={() => { dragged.current = null; }} />
          ))}
        </ul>
      )}

      {shown.length > 0 ? (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((c) => {
            const cover = covers[c.id];
            const coverKind: MediaKind = cover && /\.(mp4|mov|webm|m4v|avi|mkv|3gp|mpe?g)$/i.test(cover.path) ? 'video' : 'image';
            return (
              <li key={c.id} data-content={c.title} draggable={!!tree && may.edit} onDragEnd={() => { dragged.current = null; }}
                onDragStart={(e) => { e.dataTransfer.setData('text/plain', c.title); e.dataTransfer.effectAllowed = 'move'; dragged.current = { content: c }; }}
                className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <button type="button" className="block w-full text-left" onClick={() => onOpen(c.id)}>
                  {cover ? <Preview item={{ kind: coverKind }} url={urls[keyOf(cover)]} className="aspect-video w-full" />
                    : <div className="flex aspect-video items-center justify-center bg-slate-50 text-slate-300"><Layers size={32} /></div>}
                  <div className="p-3">
                    <p className="truncate font-medium text-slate-800">{c.title}</p>
                    <p className="truncate text-xs text-slate-500">{c.item_count} file{c.item_count === 1 ? '' : 's'}{tree && s && placeOf(c) ? ` · ${pathName(tree, placeOf(c))}` : ''}</p>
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
                    {tree && may.edit && <button type="button" className={`${btn} px-2 py-1 text-slate-600 hover:bg-slate-50`} onClick={() => setMoving({ content: c })}><FolderInput size={14} />Move</button>}
                    {may.remove && <button type="button" className={`${btn} px-2 py-1 text-red-600 hover:bg-red-50`} onClick={() => onDelete(c)}><Trash2 size={14} />Delete</button>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : s ? (!folders.length && <p className="text-sm text-slate-500">Nothing matches “{search}”.</p>)
        : !folders.length && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
            {place ? <FolderOpen className="mx-auto mb-2 text-slate-300" size={40} /> : <Layers className="mx-auto mb-2 text-slate-300" size={40} />}
            <p className="font-medium text-slate-700">{place ? 'This folder is empty.' : 'No contents yet.'}</p>
            <p className="mt-1 text-sm text-slate-500">{place ? 'Create a content here, or move one here.' : 'A content groups images and videos, for example "Diwali offer" or "Product brochure".'}</p>
            {may.create && <button type="button" className={`${primary} mt-4`} onClick={onNew}><Plus size={16} />New content</button>}
          </div>
        )}

      {renaming && (
        <FolderNameModal title="Rename folder" start={renaming.name} action="Rename" onClose={() => setRenaming(null)}
          onSave={async (name) => { await renameFolder(renaming.place, name, 'contents'); setRenaming(null); ok(`Folder renamed to "${name}".`); await onChanged(); }} />
      )}
      {moving && tree && (
        <MoveModal tree={tree} can={(to) => canTake(moving, to)} onClose={() => setMoving(null)}
          title={'folder' in moving ? `Move folder "${moving.folder.name}"` : `Move "${moving.content.title}"`}
          onMove={async (to) => { await moveTo(moving, to); setMoving(null); }} />
      )}
    </div>
  );
}
