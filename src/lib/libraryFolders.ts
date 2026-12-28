// Library folders in the database: supabase/migrations/20270114000000_library_folders.sql. The files themselves never move.
import { supabase } from '@/lib/supabase';
import { SOURCE_LABELS, displayName, type MediaFilters, type MediaItem } from '@/lib/library';
import type { FolderTree } from '@/lib/folderTree';

export const FOLDER_SQL = '20270114000000_library_folders.sql';
const MODULES = Object.entries(SOURCE_LABELS).map(([place, name]) => ({ place, name }));
const isModule = (place: string) => place in SOURCE_LABELS;

type Failure = { message?: string; code?: string };
const isMissing = (e: Failure) => /PGRST20[25]|42883|42P01/.test(e.code ?? '') || /schema cache|does not exist/i.test(e.message ?? '');

function explain(e: Failure): never {
  if (isMissing(e)) throw new Error(`Folders are not set up in the database yet. Ask your administrator to run the SQL file ${FOLDER_SQL}.`);
  if (e.code === '23505') throw new Error('There is already a folder with this name here.');
  if (e.code === '23503') throw new Error('This folder is not there any more. Refresh the page.');
  if (e.code === '42501' || /row-level security/i.test(e.message ?? '')) throw new Error('You do not have the right for this in the Library. Ask your administrator (Access Management → Library).');
  throw new Error(e.message ?? 'Something went wrong.');
}

/** null: the SQL file has not been run yet (the Library then shows all files as before). */
export async function loadFolders(companyId: string): Promise<FolderTree | null> {
  const [f, c] = await Promise.all([
    supabase.from('library_folders').select('id, name, parent_id, parent_source').eq('company_id', companyId).order('created_at').limit(1000),
    supabase.rpc('library_folder_counts', { p_company: companyId }),
  ]);
  const error = f.error ?? c.error;
  if (error) { if (isMissing(error)) return null; explain(error); }
  return {
    modules: MODULES,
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

const parentOf = (place: string) => ({ parent_id: place && !isModule(place) ? place : null, parent_source: isModule(place) ? place : null });

export async function createFolder(companyId: string, name: string, parent: string): Promise<void> {
  const { error } = await supabase.from('library_folders').insert({ company_id: companyId, name: name.trim(), ...parentOf(parent) });
  if (error) explain(error);
}

async function changeFolder(id: string, patch: Record<string, unknown>) {
  const { data, error } = await supabase.from('library_folders').update(patch).eq('id', id).select('id');
  if (error) explain(error);
  if (!data?.length) explain({ code: '42501' });
}
export const renameFolder = (id: string, name: string) => changeFolder(id, { name: name.trim() });
export const moveFolder = (id: string, to: string) => changeFolder(id, parentOf(to));

/** Deletes the folder and the folders inside it. No file is deleted: they show in the folder of their module again. */
export async function deleteFolder(id: string): Promise<void> {
  const { data, error } = await supabase.from('library_folders').delete().eq('id', id).select('id');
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
