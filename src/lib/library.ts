// Library: every image and video of the company (read from where each module keeps them) and "contents" that group
// them. Database: supabase/migrations/20270104000000_media_library.sql (library_media(), library_contents,
// library_content_items, bucket library-media).
import { supabase } from '@/lib/supabase';

export type MediaKind = 'image' | 'video';
export type MediaSource = 'library' | 'inventory' | 'enquiries' | 'sales_orders' | 'inwards' | 'crm' | 'retail';

export interface MediaItem {
  bucket: string;
  path: string;
  file_name: string;
  kind: MediaKind;
  source: MediaSource;
  mime: string | null;
  size: number | null;
  created_at: string;
  content_ids: string[];
  /** The folder it is in: a folder id or a module (only when folders are set up). */
  place?: string;
}

export interface LibraryContent {
  id: string;
  company_id: string;
  title: string;
  description: string | null;
  tags: string[];
  created_at: string;
  updated_at: string;
  item_count: number;
}

export const SOURCE_LABELS: Record<MediaSource, string> = {
  library: 'Uploaded in Library',
  inventory: 'Inventory & Digital Store',
  enquiries: 'Enquiries & Quotations',
  sales_orders: 'Sales Orders',
  inwards: 'Inwards',
  crm: 'CRM Ads & Posts',
  retail: 'Retail Store',
};

export const UPLOAD_BUCKET = 'library-media';
/** Supabase free plan: 50 MB a file. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export const keyOf = (m: { bucket: string; path: string }) => `${m.bucket}/${m.path}`;

/** Missing SQL shows as a clear message instead of a database error. */
function explain(error: { message?: string; code?: string } | null): never {
  const msg = error?.message ?? 'Something went wrong.';
  if (/library_file_names/i.test(msg) && /schema cache|does not exist/i.test(msg)) {
    throw new Error('Rename is not set up in the database yet. Ask your administrator to run the SQL file 20270113000000_library_rename.sql.');
  }
  if (/library_media|library_contents|library_content_items|schema cache|does not exist|PGRST20[25]|42883|42P01/i.test(msg)) {
    throw new Error('The Library is not set up in the database yet. Ask your administrator to run the SQL file 20270104000000_media_library.sql.');
  }
  if (error?.code === '42501' || /permission|row-level security/i.test(msg)) {
    throw new Error('You do not have the right for this in the Library. Ask your administrator (Access Management → Library).');
  }
  throw new Error(msg);
}

/** The name the person gave the file, without the random part added at upload (uuid- or time-random-). */
export function displayName(stored: string): string {
  return stored
    .replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, '')
    .replace(/^\d{10,}-[a-z0-9]{4,}-/i, '') || stored;
}

/** Another name for a file in the Library. The file itself stays where it is (ads, posts and products point to it). */
export async function renameMedia(companyId: string, m: { bucket: string; path: string }, name: string): Promise<void> {
  const { error } = await supabase.from('library_file_names')
    .upsert({ company_id: companyId, bucket: m.bucket, path: m.path, name: name.trim().slice(0, 200) }, { onConflict: 'company_id,bucket,path' });
  if (error) explain(error);
}

export interface MediaFilters {
  kind?: MediaKind | null;
  source?: MediaSource | null;
  contentId?: string | null;
  search?: string | null;
}

export async function listMedia(companyId: string, f: MediaFilters, offset: number, limit = 60): Promise<{ items: MediaItem[]; total: number }> {
  const { data, error } = await supabase.rpc('library_media', {
    p_company: companyId,
    p_kind: f.kind ?? null,
    p_source: f.source ?? null,
    p_content: f.contentId ?? null,
    p_search: f.search?.trim() || null,
    p_limit: limit,
    p_offset: offset,
  });
  if (error) explain(error);
  const rows = (data ?? []) as (MediaItem & { total: number })[];
  const items: MediaItem[] = rows.map((r) => ({
    bucket: r.bucket, path: r.path, file_name: displayName(r.file_name), kind: r.kind, source: r.source, mime: r.mime, size: r.size,
    created_at: r.created_at, content_ids: r.content_ids ?? [],
  }));
  return { items, total: rows.length ? Number(rows[0].total) : 0 };
}

// ---------------------------------------------------------------- file addresses (short-lived for private buckets)
const urlCache = new Map<string, { url: string; until: number }>();
const SIGN_SECONDS = 3600;

/** Addresses for many files at once: one request per bucket. Files that cannot be opened are left out. */
export async function urlsFor(items: { bucket: string; path: string }[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const now = Date.now();
  const need = new Map<string, string[]>();
  for (const m of items) {
    const k = keyOf(m);
    const hit = urlCache.get(k);
    if (hit && hit.until > now) { out[k] = hit.url; continue; }
    if (m.bucket === 'retail-media') {
      // the Retail Store bucket is public
      const url = supabase.storage.from(m.bucket).getPublicUrl(m.path).data.publicUrl;
      urlCache.set(k, { url, until: now + 24 * 3600_000 });
      out[k] = url;
      continue;
    }
    need.set(m.bucket, [...(need.get(m.bucket) ?? []), m.path]);
  }
  await Promise.all([...need.entries()].map(async ([bucket, paths]) => {
    const { data } = await supabase.storage.from(bucket).createSignedUrls(paths, SIGN_SECONDS);
    for (const r of data ?? []) {
      if (!r.signedUrl || !r.path) continue;
      const k = `${bucket}/${r.path}`;
      urlCache.set(k, { url: r.signedUrl, until: now + (SIGN_SECONDS - 120) * 1000 });
      out[k] = r.signedUrl;
    }
  }));
  return out;
}

// ---------------------------------------------------------------- uploads (bucket library-media)
export function checkUpload(file: File): string | null {
  const isMedia = file.type.startsWith('image/') || file.type.startsWith('video/');
  if (!isMedia) return `${file.name}: only images and videos can be added to the Library.`;
  if (file.size > MAX_UPLOAD_BYTES) return `${file.name}: larger than 50 MB (the current storage limit for one file).`;
  return null;
}

export async function uploadFile(companyId: string, file: File): Promise<{ bucket: string; path: string }> {
  const problem = checkUpload(file);
  if (problem) throw new Error(problem);
  const safe = file.name.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').slice(-80) || 'file';
  const path = `${companyId}/${crypto.randomUUID()}-${safe}`;
  const { error } = await supabase.storage.from(UPLOAD_BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (error) {
    if (/bucket not found/i.test(error.message)) explain({ message: 'library_media does not exist' });
    if (/row-level security|unauthorized|403/i.test(error.message)) explain({ code: '42501' });
    throw new Error(`${file.name}: ${error.message}`);
  }
  return { bucket: UPLOAD_BUCKET, path };
}

/** Only files uploaded in the Library can be deleted here; other modules' files stay with their module. */
export async function deleteUploads(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const { error } = await supabase.storage.from(UPLOAD_BUCKET).remove(paths);
  if (error) throw new Error(error.message);
  const { error: e2 } = await supabase.from('library_content_items').delete().eq('bucket', UPLOAD_BUCKET).in('path', paths);
  if (e2) explain(e2);
  await supabase.from('library_file_places').delete().eq('bucket', UPLOAD_BUCKET).in('path', paths);
  await supabase.from('library_file_names').delete().eq('bucket', UPLOAD_BUCKET).in('path', paths); // its own name too (if the SQL is there)
}

// ---------------------------------------------------------------- contents
export async function listContents(companyId: string): Promise<LibraryContent[]> {
  const { data, error } = await supabase.from('library_contents_overview')
    .select('id, company_id, title, description, tags, created_at, updated_at, item_count')
    .eq('company_id', companyId).order('updated_at', { ascending: false }).limit(1000);
  if (error) explain(error);
  return ((data ?? []) as LibraryContent[]).map((c) => ({ ...c, tags: c.tags ?? [], item_count: Number(c.item_count) || 0 }));
}

/** The first file of each content, for its cover picture. */
export async function contentCovers(companyId: string): Promise<Record<string, { bucket: string; path: string }>> {
  const { data, error } = await supabase.from('library_content_items')
    .select('content_id, bucket, path, position, created_at')
    .eq('company_id', companyId).order('position').order('created_at').limit(2000);
  if (error) explain(error);
  const out: Record<string, { bucket: string; path: string }> = {};
  for (const r of (data ?? []) as { content_id: string; bucket: string; path: string }[]) {
    if (!out[r.content_id]) out[r.content_id] = { bucket: r.bucket, path: r.path };
  }
  return out;
}

export interface ContentDraft { title: string; description: string; tags: string[] }

export async function saveContent(companyId: string, draft: ContentDraft, id?: string): Promise<LibraryContent> {
  const row = { title: draft.title.trim(), description: draft.description.trim() || null, tags: draft.tags };
  const q = id
    ? supabase.from('library_contents').update(row).eq('id', id).select('*').single()
    : supabase.from('library_contents').insert({ ...row, company_id: companyId }).select('*').single();
  const { data, error } = await q;
  if (error) explain(error);
  return { ...(data as LibraryContent), item_count: 0 };
}

export async function deleteContent(id: string): Promise<void> {
  const { error } = await supabase.from('library_contents').delete().eq('id', id);
  if (error) explain(error);
}

/** Adds files to a content (already there ones are skipped). */
export async function addToContent(companyId: string, contentId: string, files: { bucket: string; path: string }[]): Promise<void> {
  if (!files.length) return;
  const rows = files.map((f, i) => ({ company_id: companyId, content_id: contentId, bucket: f.bucket, path: f.path, position: i }));
  const { error } = await supabase.from('library_content_items').upsert(rows, { onConflict: 'content_id,bucket,path', ignoreDuplicates: true });
  if (error) explain(error);
  // the content moves to the top of the list
  await supabase.from('library_contents').update({ updated_at: new Date().toISOString() }).eq('id', contentId);
}

export async function removeFromContent(contentId: string, files: { bucket: string; path: string }[]): Promise<void> {
  for (const bucket of new Set(files.map((f) => f.bucket))) {
    const paths = files.filter((f) => f.bucket === bucket).map((f) => f.path);
    const { error } = await supabase.from('library_content_items').delete().eq('content_id', contentId).eq('bucket', bucket).in('path', paths);
    if (error) explain(error);
  }
}

export function formatSize(bytes: number | null): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
