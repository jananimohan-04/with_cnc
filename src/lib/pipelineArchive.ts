// Archive for Sales Pipeline enquiries and quotations (the client was not interested).
// An archived record keeps all its data; only its status becomes 'Archived', so it leaves the board.
// The status it had is kept in archived_from, so Restore puts it back exactly
// (migration 20261210000000_pipeline_archive.sql; before it is run, Restore falls back to New / Sent).

import { supabase } from '@/lib/supabase';

export type ArchiveTable = 'cnc_enquiries' | 'cnc_quotations';
export const ARCHIVED = 'Archived';

const missingArchiveCols = (e: { message?: string } | null) => !!e && /archived_(from|at)/i.test(String(e.message ?? ''));

export async function archiveRecord(table: ArchiveTable, id: string, currentStatus: string | null | undefined): Promise<void> {
  const full = { status: ARCHIVED, archived_from: currentStatus || null, archived_at: new Date().toISOString() };
  let r = await supabase.from(table).update(full).eq('id', id);
  if (missingArchiveCols(r.error)) r = await supabase.from(table).update({ status: ARCHIVED }).eq('id', id);
  if (r.error) throw r.error;
}

export async function restoreRecord(table: ArchiveTable, id: string, archivedFrom: string | null | undefined): Promise<void> {
  const fallback = table === 'cnc_enquiries' ? 'New' : 'Sent';
  const status = archivedFrom && archivedFrom !== ARCHIVED ? archivedFrom : fallback;
  let r = await supabase.from(table).update({ status, archived_from: null, archived_at: null }).eq('id', id);
  if (missingArchiveCols(r.error)) r = await supabase.from(table).update({ status }).eq('id', id);
  if (r.error) throw r.error;
}
