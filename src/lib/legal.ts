// Legal segment: agreements, company documents, due dates, cases.
// Database: supabase/migrations/20270116000000_legal.sql (legal_* tables, legal_due_done(), private bucket legal-files).
import { supabase } from '@/lib/supabase';
import type { LegalArea, LegalRow } from '@/lib/legalDates';

const SQL_FILE = '20270116000000_legal.sql';
const BUCKET = 'legal-files';
/** Supabase free plan: 50 MB a file. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export interface LegalFile { id: string; path: string; file_name: string; size: number | null; mime: string | null }
export type LegalRecord = LegalRow & { files: LegalFile[] };

export interface LegalField {
  key: string;
  label: string;
  type?: 'text' | 'date' | 'money' | 'select' | 'notes';
  options?: readonly string[];
  required?: boolean;
  placeholder?: string;
}
export interface LegalColumn { key: string; label: string; kind?: 'date' | 'until' | 'money' | 'status' }
export interface LegalAreaDef {
  title: string;
  one: string;
  module: string;
  table: string;
  link: string;
  fields: LegalField[];
  columns: LegalColumn[];
  empty: string;
}

export const LEGAL_AREAS: Record<LegalArea, LegalAreaDef> = {
  agreements: {
    title: 'Agreements and Contracts', one: 'agreement', module: 'legal-agreements', table: 'legal_agreements', link: 'agreement_id',
    empty: 'Add customer and supplier agreements, NDAs and rent agreements with their signed copies.',
    fields: [
      { key: 'name', label: 'Name', required: true, placeholder: 'Yearly supply agreement' },
      { key: 'party', label: 'With (company or person)' },
      { key: 'kind', label: 'Type', type: 'select', options: ['Customer', 'Supplier', 'NDA', 'Employment', 'Rent or lease', 'Service', 'Loan', 'Partner', 'Other'] },
      { key: 'status', label: 'Status', type: 'select', options: ['Draft', 'Sent', 'Signed', 'Ended'] },
      { key: 'number', label: 'Agreement no.' },
      { key: 'value', label: 'Value (₹)', type: 'money' },
      { key: 'start_date', label: 'Start date', type: 'date' },
      { key: 'end_date', label: 'End date', type: 'date' },
      { key: 'notes', label: 'Notes', type: 'notes' },
    ],
    columns: [
      { key: 'party', label: 'With' }, { key: 'kind', label: 'Type' }, { key: 'status', label: 'Status', kind: 'status' },
      { key: 'start_date', label: 'Start', kind: 'date' }, { key: 'end_date', label: 'End', kind: 'until' }, { key: 'value', label: 'Value', kind: 'money' },
    ],
  },
  documents: {
    title: 'Documents and Licences', one: 'document', module: 'legal-documents', table: 'legal_documents', link: 'document_id',
    empty: 'Add GST, Udyam, ISO, factory licence and other company papers with their expiry dates.',
    fields: [
      { key: 'name', label: 'Name', required: true, placeholder: 'GST registration certificate' },
      { key: 'kind', label: 'Type', type: 'select', options: ['GST', 'Udyam (MSME)', 'ISO', 'PAN', 'TAN', 'Company registration', 'Import Export Code', 'Factory licence', 'Trade licence', 'Fire NOC', 'Pollution control', 'PF', 'ESI', 'Insurance', 'Trademark', 'Other'] },
      { key: 'number', label: 'Number' },
      { key: 'issued_by', label: 'Issued by' },
      { key: 'issue_date', label: 'Issue date', type: 'date' },
      { key: 'expiry_date', label: 'Expiry date (empty = does not expire)', type: 'date' },
      { key: 'notes', label: 'Notes', type: 'notes' },
    ],
    columns: [
      { key: 'kind', label: 'Type' }, { key: 'number', label: 'Number' }, { key: 'issued_by', label: 'Issued by' },
      { key: 'issue_date', label: 'Issued', kind: 'date' }, { key: 'expiry_date', label: 'Expires', kind: 'until' },
    ],
  },
  'due-dates': {
    title: 'Due Dates', one: 'due date', module: 'legal-due-dates', table: 'legal_due_dates', link: 'due_id',
    empty: 'Add GST, TDS, PF and ESI filings and renewals. End and expiry dates from the other Legal pages show here by themselves.',
    fields: [
      { key: 'name', label: 'Name', required: true, placeholder: 'GSTR-3B filing' },
      { key: 'kind', label: 'Type', type: 'select', options: ['GST', 'TDS', 'PF', 'ESI', 'Income tax', 'ROC', 'Renewal', 'Insurance', 'Other'] },
      { key: 'due_date', label: 'Due date', type: 'date', required: true },
      { key: 'repeat_every', label: 'Repeats', type: 'select', options: ['None', 'Monthly', 'Quarterly', 'Half-yearly', 'Yearly'] },
      { key: 'notes', label: 'Notes', type: 'notes' },
    ],
    columns: [],
  },
  cases: {
    title: 'Cases and Notices', one: 'case or notice', module: 'legal-cases', table: 'legal_cases', link: 'case_id',
    empty: 'Add notices received or sent and court cases, with the reply-by and hearing dates.',
    fields: [
      { key: 'name', label: 'Name', required: true, placeholder: 'GST notice for 2025-26' },
      { key: 'kind', label: 'Type', type: 'select', options: ['Notice received', 'Notice sent', 'Tax notice', 'Court case', 'Cheque bounce', 'Labour', 'Payment recovery', 'Other'] },
      { key: 'party', label: 'Other party' },
      { key: 'status', label: 'Status', type: 'select', options: ['Open', 'Replied', 'In court', 'Closed'] },
      { key: 'number', label: 'Case or notice no.' },
      { key: 'authority', label: 'Court or office' },
      { key: 'received_on', label: 'Received or sent on', type: 'date' },
      { key: 'reply_by', label: 'Reply by', type: 'date' },
      { key: 'next_date', label: 'Next hearing', type: 'date' },
      { key: 'amount', label: 'Amount (₹)', type: 'money' },
      { key: 'lawyer_name', label: 'Lawyer' },
      { key: 'lawyer_phone', label: 'Lawyer phone' },
      { key: 'notes', label: 'Notes', type: 'notes' },
    ],
    columns: [
      { key: 'kind', label: 'Type' }, { key: 'party', label: 'Other party' }, { key: 'number', label: 'Number' }, { key: 'status', label: 'Status', kind: 'status' },
      { key: 'reply_by', label: 'Reply by', kind: 'until' }, { key: 'next_date', label: 'Next hearing', kind: 'until' }, { key: 'lawyer_name', label: 'Lawyer' },
    ],
  },
};

type DbError = { message?: string; code?: string } | null;
function explain(error: DbError): never {
  const msg = error?.message ?? 'Something went wrong.';
  if (/PGRST20[25]|42P01|42883/.test(error?.code ?? '') || /schema cache|does not exist|bucket not found/i.test(msg)) {
    throw new Error(`Legal is not set up in the database yet. Ask your administrator to run the SQL file ${SQL_FILE}.`);
  }
  if (error?.code === '42501' || /row-level security|unauthorized/i.test(msg)) {
    throw new Error('You do not have the right for this. Ask your administrator (Access Management, Legal).');
  }
  if (/legal_(agreements|documents)_dates/.test(msg) && error?.code === '23514') throw new Error('The last date is before the first date.');
  if (error?.code === '23505') throw new Error('This due date is already in the list.');
  throw new Error(msg);
}

const table = (area: LegalArea) => supabase.from(LEGAL_AREAS[area].table as never);

export async function listLegal(companyId: string, area: LegalArea): Promise<LegalRecord[]> {
  const page = 1000;
  const rows: LegalRow[] = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await table(area).select('*').eq('company_id', companyId).order('created_at', { ascending: false }).order('id').range(from, from + page - 1);
    if (error) explain(error);
    rows.push(...((data ?? []) as unknown as LegalRow[]));
    if ((data ?? []).length < page) break;
  }
  const byRecord = new Map<string, LegalFile[]>();
  const link = LEGAL_AREAS[area].link;
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase.from('legal_files' as never).select('*').eq('company_id', companyId).eq('area', area).order('created_at').order('id').range(from, from + page - 1);
    if (error) explain(error);
    for (const f of (data ?? []) as unknown as (LegalFile & Record<string, string>)[]) byRecord.set(f[link], [...(byRecord.get(f[link]) ?? []), f]);
    if ((data ?? []).length < page) break;
  }
  return rows.map((r) => ({ ...r, files: byRecord.get(r.id) ?? [] }));
}

/** What the form holds (all text) -> what the table takes. */
export function toRow(area: LegalArea, form: Record<string, string>): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const f of LEGAL_AREAS[area].fields) {
    const v = (form[f.key] ?? '').trim();
    out[f.key] = !v ? null : f.type === 'money' ? Number(v.replace(/,/g, '')) : v;
  }
  return out;
}

export async function saveLegal(companyId: string, area: LegalArea, id: string | null, form: Record<string, string>): Promise<string> {
  const row = toRow(area, form);
  const q = id
    ? table(area).update(row as never).eq('id', id).select('id')
    : table(area).insert({ ...row, company_id: companyId } as never).select('id');
  const { data, error } = await q;
  if (error) explain(error);
  const saved = (data as unknown as { id: string }[] | null)?.[0];
  if (!saved) explain({ code: '42501' });
  return saved.id;
}

export async function addDueDates(companyId: string, rows: { name: string; kind: string; due_date: string; repeat_every: string }[]): Promise<void> {
  const { error } = await table('due-dates').insert(rows.map((r) => ({ ...r, company_id: companyId })) as never);
  if (error) explain(error);
}

export async function deleteLegal(area: LegalArea, r: LegalRecord): Promise<void> {
  const { data, error } = await table(area).delete().eq('id', r.id).select('id');
  if (error) explain(error);
  if (!(data as unknown[] | null)?.length) explain({ code: '42501' });
  // the record is gone; its scans go too (a file that could not be removed stays private and unlinked)
  if (r.files.length) await supabase.storage.from(BUCKET).remove(r.files.map((f) => f.path));
}

/** Marks a due date done (or not). Returns the date of the next turn when it repeats. */
export async function markDue(id: string, done: boolean): Promise<string | null> {
  const { data, error } = await supabase.rpc('legal_due_done' as never, { p_id: id, p_done: done } as never);
  if (error) explain(error);
  return (data as string | null) ?? null;
}

export async function addLegalFile(companyId: string, area: LegalArea, recordId: string, file: File): Promise<void> {
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than 50 MB.`);
  const safe = file.name.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').slice(-80) || 'file';
  const path = `${companyId}/${area}/${recordId}/${crypto.randomUUID()}-${safe}`;
  const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
  if (up.error) explain(up.error);
  const { error } = await supabase.from('legal_files' as never).insert({
    company_id: companyId, area, [LEGAL_AREAS[area].link]: recordId, path, file_name: file.name.slice(0, 300), mime: file.type || null, size: file.size,
  } as never);
  if (error) {
    await supabase.storage.from(BUCKET).remove([path]);
    explain(error);
  }
}

export async function removeLegalFile(f: LegalFile): Promise<void> {
  const { data, error } = await supabase.from('legal_files' as never).delete().eq('id', f.id).select('id');
  if (error) explain(error);
  if (!(data as unknown[] | null)?.length) explain({ code: '42501' });
  await supabase.storage.from(BUCKET).remove([f.path]);
}

/** Opens a file in a new tab through a link that works for 5 minutes. */
export async function openLegalFile(f: LegalFile): Promise<void> {
  const tab = window.open('', '_blank');
  if (!tab) throw new Error('Allow pop-ups to open the file.');
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(f.path, 300);
  if (error || !data?.signedUrl) { tab.close(); throw new Error(error?.message || 'The file could not be opened.'); }
  tab.location.href = data.signedUrl;
}
