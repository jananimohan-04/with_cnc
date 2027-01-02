// Library folders: the tree on the page. A place is a folder id, a module ('crm', 'inventory', ...: the folder every
// module has by itself) or '' for the first level.
export interface LibraryFolder { id: string; name: string; parent: string } // parent: a place
export interface FolderNode { place: string; name: string; auto: boolean; depth: number; hidden?: boolean }

export interface FolderTree {
  folders: LibraryFolder[];
  counts: Record<string, number>;     // files directly in each place
  modules: { place: string; name: string; hidden?: boolean }[]; // in the order shown
  showHidden?: boolean;               // also the modules' folders that are hidden
  root?: string;                      // name of the first level (Library)
  unit?: string;                      // what is counted (file)
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
const childrenOf = (t: FolderTree, place: string) => t.folders.filter((f) => f.parent === place).sort(byName);

const inUse = (t: FolderTree) => t.modules.filter((m) => m.place === 'library' || t.counts[m.place] || t.folders.some((f) => f.parent === m.place));
export const hiddenCount = (t: FolderTree) => inUse(t).filter((m) => m.hidden).length;

/** The folders shown inside a place. A module shows on the first level once it has something ("library" always), unless it is hidden. */
export function foldersIn(t: FolderTree, place: string): FolderNode[] {
  const own = childrenOf(t, place).map((f) => ({ place: f.id, name: f.name, auto: false, depth: 0 }));
  if (place) return own;
  const auto = inUse(t).filter((m) => t.showHidden || !m.hidden);
  return [...auto.map((m) => ({ ...m, auto: true, depth: 0 })), ...own];
}

/** The place and everything inside it. */
export function within(t: FolderTree, place: string): string[] {
  const out = [place];
  for (let i = 0; i < out.length; i++) for (const f of t.folders) if (f.parent === out[i] && !out.includes(f.id)) out.push(f.id);
  return out;
}

export const filesIn = (t: FolderTree, place: string) => within(t, place).reduce((n, p) => n + (t.counts[p] ?? 0), 0);

export function placeName(t: FolderTree, place: string): string {
  if (!place) return t.root ?? 'Library';
  return t.modules.find((m) => m.place === place)?.name ?? t.folders.find((f) => f.id === place)?.name ?? 'Library';
}
export const placeExists = (t: FolderTree, place: string) => !place || t.modules.some((m) => m.place === place) || t.folders.some((f) => f.id === place);

/** From the first level down to the place itself. */
export function trail(t: FolderTree, place: string): string[] {
  const out: string[] = [];
  for (let p = place; p && !out.includes(p); p = t.folders.find((f) => f.id === p)?.parent ?? '') out.unshift(p);
  return ['', ...out];
}
export const pathName = (t: FolderTree, place: string) => trail(t, place).slice(1).map((p) => placeName(t, p)).join(' / ');

/** Every folder in reading order, for "Move to". */
export function allFolders(t: FolderTree): FolderNode[] {
  const out: FolderNode[] = [];
  const walk = (place: string, depth: number) => {
    for (const n of foldersIn(t, place)) {
      if (out.some((o) => o.place === n.place)) continue;
      out.push({ ...n, depth });
      walk(n.place, depth + 1);
    }
  };
  walk('', 0);
  return out;
}

export const canMoveFolder = (t: FolderTree, id: string, to: string) =>
  !within(t, id).includes(to) && t.folders.find((f) => f.id === id)?.parent !== to;
