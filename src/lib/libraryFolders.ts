// Library folders in the database: 20270114000000_library_folders.sql (images and videos; the files themselves never
// move), 20270115000000_library_content_folders.sql (contents) and 20270126000000_library_module_folders.sql (own names
// for the folders BI makes by itself, and hiding them). All in supabase/migrations.
import { supabase } from '@/lib/supabase';
import { SOURCE_LABELS, displayName, type MediaFilters, type MediaItem, type MediaSource } from '@/lib/library';
import type { FolderTree } from '@/lib/folderTree';

export const FOLDER_SQL = '20270114000000_library_folders.sql';
export const CONTENT_FOLDER_SQL = '20270115000000_library_content_folders.sql';
export type Area = 'files' | 'contents';
const TABLE: Record<Area, string> = { files: 'library_folders', contents: 'library_content_folders' };
const MODULES = Object.entries(SOURCE_LABELS).map(([place, name]) => ({ place, name }));
const isModule = (place: string) => place in SOURCE_LABELS;

type Failure = { message?: string; code?: string };
const isMissing = (e: Failure) => /PGRST20[25]|42883|42P01/.test(e.code ?? '') || /schema cache|does not exist/i.test(e.message ?? '');

function explain(e: Failure): never {
  if (isMissing(e)) throw new Error(`Folders are not set up in the database yet. Ask your administrator to run the SQL file ${/library_content_/.test(e.message ?? '') ? CONTENT_FOLDER_SQL : FOLDER_SQL}.`);
  if (e.code === '23505') throw new Error('There is already a folder with this name here.');
  if (e.code === '23503') throw new Error('This folder is not there any more. Refresh the page.');
  if (e.code === '42501' || /row-level security/i.test(e.message ?? '')) throw new Error('You do not have the right for this in the Library. Ask your administrator (Access Management → Library).');
  throw new Error(e.message ?? 'Something went wrong.');
}

/** null: the SQL file has not been run yet (the Library then shows all files as before). */
export async function loadFolders(companyId: string): Promise<(FolderTree & { canName: boolean }) | null> {
  const [f, c, m] = await Promise.all([
    supabase.from('library_folders').select('id, name, parent_id, parent_source').eq('company_id', companyId).order('created_at').limit(1000),
    supabase.rpc('library_folder_counts', { p_company: companyId }),
    supabase.from('library_module_folders').select('source, name, hidden').eq('company_id', companyId),
  ]);
  const error = f.error ?? c.error;
  if (error) { if (isMissing(error)) return null; explain(error); }
  if (m.error && !isMissing(m.error)) explain(m.error);
  const own = (m.data ?? []) as { source: string; name: string | null; hidden: boolean }[];
  const modules = MODULES.map(({ place, name }) => { const o = own.find((x) => x.source === place); return { place, name: o?.name?.trim() || name, hidden: !!o?.hidden }; });
  // the names of this company, also under each file and in the filters
  for (const x of modules) SOURCE_LABELS[x.place as MediaSource] = x.name;
  return {
    canName: !m.error, // false: that SQL file has not been run yet
    modules,
    folders: ((f.data ?? []) as { id: string; name: string; parent_id: string | null; parent_source: string | null }[])
      .map((r) => ({ id: r.id, name: r.name, parent: r.parent_id ?? r.parent_source ?? '' })),
    counts: Object.fromEntries(((c.data ?? []) as { place: string; files: number }[]).map((r) => [r.place, Number(r.files) || 0])),
  };
}

export async function listFolderMedia(companyId: string, place: string, deep: boolean, f: MediaFilters, offset: number, limit: number): Promise<{ items: MediaItem[]; total: number }> {
  const { data, error } = await supabase.rpc('library_folder_media', {
    p_company: companyId, p_place: place || null, p_deep: deep, p_kind: f.kind ?? null, p_source: f.source ?? null,
    p_content: f.contentId ?? null, p_search: f.search?.trim() || null, p_limit: limit, p_offset: offset,
  });
  if (error) explain(error);
  const rows = (data ?? []) as (MediaItem & { total: number })[];
  return {
    items: rows.map(({ total: _total, ...r }) => ({ ...r, file_name: displayName(r.file_name), content_ids: r.content_ids ?? [] })),
    total: rows.length ? Number(rows[0].total) : 0,
  };
}

const parentOf = (place: string, area: Area) => (area === 'contents' ? { parent_id: place || null } : { parent_id: place && !isModule(place) ? place : null, parent_source: isModule(place) ? place : null });

export async function createFolder(companyId: string, name: string, parent: string, area: Area = 'files'): Promise<void> {
  const { error } = await supabase.from(TABLE[area]).insert({ company_id: companyId, name: name.trim(), ...parentOf(parent, area) });
  if (error) explain(error);
}

async function changeFolder(id: string, patch: Record<string, unknown>, area: Area) {
  const { data, error } = await supabase.from(TABLE[area]).update(patch).eq('id', id).select('id');
  if (error) explain(error);
  if (!data?.length) explain({ code: '42501' });
}
export const renameFolder = (id: string, name: string, area: Area = 'files') => changeFolder(id, { name: name.trim() }, area);
export const moveFolder = (id: string, to: string, area: Area = 'files') => changeFolder(id, parentOf(to, area), area);

/** Names, hides or shows a folder that BI makes by itself. What is not given stays as it is; no file is touched. */
export async function changeModuleFolder(companyId: string, source: string, patch: { name?: string; hidden?: boolean }): Promise<void> {
  const { error } = await supabase.from('library_module_folders').upsert({ company_id: companyId, source, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'company_id,source' });
  if (error) explain(error);
}

/** Deletes the folder and the folders inside it. Nothing in it is deleted: files show in the folder of their module
 *  again, contents on the first level. */
export async function deleteFolder(id: string, area: Area = 'files'): Promise<void> {
  const { data, error } = await supabase.from(TABLE[area]).delete().eq('id', id).select('id');
  if (error) explain(error);
  if (!data?.length) explain({ code: '42501' });
}

type Ref = { bucket: string; path: string };
const placeRows = (companyId: string, files: Ref[], place: string) => files.map((m) => ({
  company_id: companyId, bucket: m.bucket, path: m.path, folder_id: isModule(place) ? null : place, source: isModule(place) ? place : null,
}));

export async function moveFiles(companyId: string, files: Ref[], place: string): Promise<void> {
  if (!files.length || !place) return;
  const { error } = await supabase.from('library_file_places').upsert(placeRows(companyId, files, place), { onConflict: 'company_id,bucket,path' });
  if (error) explain(error);
}

/** New uploads: the right "Create" is enough. Without a folder they are in "Uploaded in Library" by themselves. */
export async function placeUploads(companyId: string, files: Ref[], place: string | undefined): Promise<void> {
  if (!files.length || !place || place === 'library') return;
  const { error } = await supabase.from('library_file_places').insert(placeRows(companyId, files, place));
  if (error) explain(error);
}

// ---------------------------------------------------------------- folders for contents
/** The folders and, for each content inside one, its folder. null: the SQL file has not been run yet. */
export async function loadContentFolders(companyId: string): Promise<{ folders: FolderTree['folders']; where: Record<string, string> } | null> {
  const [f, p] = await Promise.all([
    supabase.from('library_content_folders').select('id, name, parent_id').eq('company_id', companyId).order('created_at').limit(1000),
    supabase.from('library_content_places').select('content_id, folder_id').eq('company_id', companyId).limit(1000),
  ]);
  const error = f.error ?? p.error;
  if (error) { if (isMissing(error)) return null; explain(error); }
  return {
    folders: ((f.data ?? []) as { id: string; name: string; parent_id: string | null }[]).map((r) => ({ id: r.id, name: r.name, parent: r.parent_id ?? '' })),
    where: Object.fromEntries(((p.data ?? []) as { content_id: string; folder_id: string }[]).map((r) => [r.content_id, r.folder_id])),
  };
}

type ContentRef = { id: string; company_id: string };
export async function moveContent(c: ContentRef, to: string): Promise<void> {
  const { error } = to
    ? await supabase.from('library_content_places').upsert({ content_id: c.id, company_id: c.company_id, folder_id: to }, { onConflict: 'content_id' })
    : await supabase.from('library_content_places').delete().eq('content_id', c.id);
  if (error) explain(error);
}
/** A new content: the right "Create" is enough. */
export async function placeNewContent(c: ContentRef, folder: string): Promise<void> {
  if (!folder) return;
  const { error } = await supabase.from('library_content_places').insert({ content_id: c.id, company_id: c.company_id, folder_id: folder });
  if (error) explain(error);
}
