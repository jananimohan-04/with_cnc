// Sales Pipeline Trash: a card deleted from the Kanban board or a stage list is copied into pipeline_trash
// (20261215000000_pipeline_trash.sql) before its rows are removed, so it can be restored or deleted for good.

import { supabase } from '@/lib/supabase';

export interface TrashItem {
  id: string;
  company_id: string;
  stage: string;
  card_type: string;
  table_name: string;
  ref_no: string | null;
  customer: string | null;
  part: string | null;
  qty: string | null;
  value: number | null;
  card_date: string | null;
  record_ids: string[];
  rows: any[];
  child_rows: any[];
  deleted_by: string | null;
  deleted_at: string;
}

/** The board column a card type belongs to (Trash shows the same columns as the Kanban board). */
export const TRASH_STAGE_OF_TYPE: Record<string, string> = {
  lead: 'Enquiry', quotation: 'Quotation', order: 'Sales Order', inward: 'Inward',
  finished_goods: 'Finished Goods', dc: 'DC', invoice: 'Invoice',
};

const missingTable = (e: any) => {
  const m = String(e?.message ?? '') + ' ' + String(e?.code ?? '');
  return /pipeline_trash/.test(m) && /(does not exist|schema cache|PGRST205|42P01)/i.test(m);
};
export const TRASH_MIGRATION = '20261215000000_pipeline_trash.sql';

/**
 * Copy the card's rows into Trash. Returns null when saved, 'missing' when Trash is not set up yet,
 * or an error message.
 */
export async function moveToTrash(opts: {
  card: { stage: string; type: string; refNo?: string; customer?: string; part?: string; qty?: string | number; value?: number; date?: string };
  table: string;
  ids: string[];
  deletedBy: string;
}): Promise<null | 'missing' | string> {
  const { card, table, ids } = opts;
  const { data: rows, error } = await supabase.from(table).select('*').in('id', ids);
  if (error) return error.message;
  if (!rows?.length) return null;               // already gone: nothing to keep
  const r0 = rows[0] as any;   // a card built from a bare row: take its number / company / part from the row
  const refNo = card.refNo || r0.inward_no || r0.delivery_no || r0.invoice_no || r0.order_no || r0.quote_no || r0.enquiry_no || r0.lead_no || r0.wo_no || '';
  const customer = card.customer || r0.customer_name || r0.customer || r0.party_name || '';
  const part = card.part || r0.part_name || '';
  const qty = card.qty ?? r0.quantity ?? '';
  let childRows: any[] = [];
  if (table === 'cnc_invoices') {
    const r = await supabase.from('cnc_invoice_items').select('*').in('invoice_id', ids);
    childRows = r.data ?? [];
  }
  const ins = await supabase.from('pipeline_trash').insert({
    company_id: (rows[0] as any).company_id ?? null,
    stage: TRASH_STAGE_OF_TYPE[card.type] ?? card.stage,
    card_type: card.type,
    table_name: table,
    ref_no: refNo || null,
    customer: customer || null,
    part: part || null,
    qty: qty == null || qty === '' ? null : String(qty),
    value: Number(card.value) || null,
    card_date: card.date || null,
    record_ids: rows.map((r: any) => String(r.id)),
    rows,
    child_rows: childRows,
    deleted_by: opts.deletedBy || null,
  });
  if (ins.error) return missingTable(ins.error) ? 'missing' : ins.error.message;
  return null;
}

export async function listTrash(): Promise<{ items: TrashItem[]; missing: boolean; error?: string }> {
  const { data, error } = await supabase.from('pipeline_trash').select('*').order('deleted_at', { ascending: false }).limit(2000);
  if (error) return { items: [], missing: missingTable(error), error: error.message };
  return { items: (data ?? []) as TrashItem[], missing: false };
}

/** Put the rows back with the same ids, then take the item out of Trash. */
export async function restoreFromTrash(item: TrashItem): Promise<string | null> {
  const rows = Array.isArray(item.rows) ? item.rows : [];
  if (rows.length) {
    const r = await supabase.from(item.table_name).insert(rows);
    if (r.error) {
      if (/duplicate key|already exists/i.test(r.error.message)) {
        return `It could not be restored: a record with the same number or id already exists (${r.error.message}).`;
      }
      return r.error.message;
    }
  }
  const children = Array.isArray(item.child_rows) ? item.child_rows : [];
  if (item.table_name === 'cnc_invoices' && children.length) {
    const c = await supabase.from('cnc_invoice_items').insert(children);
    if (c.error) console.warn('Restoring invoice lines failed:', c.error.message);
  }
  // a restored sales invoice bills its delivery challan again
  if (item.table_name === 'cnc_invoices') {
    for (const inv of rows) {
      const t = String(inv?.invoice_type ?? 'Sales Invoice');
      if (inv?.cancelled || ['Proforma Invoice', 'Quotation', 'Credit Note'].includes(t)) continue;
      if (inv?.delivery_id) await supabase.from('cnc_deliveries').update({ status: 'Billed' }).eq('id', inv.delivery_id);
      else if (inv?.dc_no) {
        const nos = String(inv.dc_no).split(/[,;/]+/).map((s) => s.trim()).filter(Boolean);
        if (nos.length) await supabase.from('cnc_deliveries').update({ status: 'Billed' }).in('delivery_no', nos);
      }
    }
  }
  const d = await supabase.from('pipeline_trash').delete().eq('id', item.id);
  return d.error ? d.error.message : null;
}

export async function deleteForever(ids: string[]): Promise<string | null> {
  if (!ids.length) return null;
  const d = await supabase.from('pipeline_trash').delete().in('id', ids);
  return d.error ? d.error.message : null;
}

export async function getRetentionDays(companyId: string | null | undefined): Promise<number | null> {
  if (!companyId) return null;
  const { data } = await supabase.from('pipeline_trash_settings').select('retention_days').eq('company_id', companyId).maybeSingle();
  return (data as any)?.retention_days ?? null;
}

export async function saveRetentionDays(companyId: string, days: number | null, by: string): Promise<string | null> {
  const { data: existing } = await supabase.from('pipeline_trash_settings').select('id').eq('company_id', companyId).maybeSingle();
  const payload = { company_id: companyId, retention_days: days, updated_by: by || null, updated_at: new Date().toISOString() };
  const r = existing
    ? await supabase.from('pipeline_trash_settings').update(payload).eq('id', (existing as any).id)
    : await supabase.from('pipeline_trash_settings').insert(payload);
  return r.error ? r.error.message : null;
}

/** Delete, for good, the Trash items older than each company's setting. Quiet: Trash may not be set up. */
export async function purgeExpiredTrash(): Promise<number> {
  const { data: settings, error } = await supabase.from('pipeline_trash_settings').select('company_id, retention_days');
  if (error || !settings?.length) return 0;
  let removed = 0;
  for (const s of settings as any[]) {
    if (!s.retention_days) continue;
    const cutoff = new Date(Date.now() - s.retention_days * 86400000).toISOString();
    const d = await supabase.from('pipeline_trash').delete().eq('company_id', s.company_id).lt('deleted_at', cutoff).select('id');
    removed += d.data?.length ?? 0;
  }
  return removed;
}
