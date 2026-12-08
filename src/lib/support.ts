import { supabase } from '@/lib/supabase';
import { MODULE_CATALOG } from '@/config/permissions';

// ---------------------------------------------------------------------------
// Support shared library: Raiser ('support') & Receiver ('onsite-support').
// Supports Technical Support (remote) & On-site Support (field visits).
// ---------------------------------------------------------------------------

export const SUPPORT_BUCKET = 'support-files';
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
export const DEMO_VIDEO_MAX_BYTES = 200 * 1024 * 1024;
export const SIGNED_URL_TTL = 3600;

export type SupportType = 'technical' | 'onsite';

export const TICKET_STATUSES = [
  'Open',
  'In Review',
  'Need Information',
  'In Progress',
  'Resolved',
  'Closed',
] as const;

export const SUPPORT_STATUSES = [
  'Open',
  'Assigned',
  'Scheduled',
  'In Progress',
  'In Review',
  'Need Information',
  'Resolved',
  'Closed',
  'Completed',
  'Revisit Required',
  'Pending',
] as const;

export type TicketStatus = (typeof SUPPORT_STATUSES)[number];

export const TICKET_PRIORITIES = ['Low', 'Medium', 'High', 'Critical'] as const;
export const TICKET_ISSUE_TYPES = [
  'Machine Breakdown',
  'Spindle / Axis Alarm',
  'Hydraulic / Clamping Issue',
  'Tooling / Quality Defect',
  'Calculation Issue',
  'Software / Access Issue',
  'Periodic Maintenance',
  'Bug',
  'Access Issue',
  'Feature Request',
  'Other',
] as const;

const LEGACY_ISSUE_MAP: Record<string, string> = {
  Bug: 'Bug',
  'Access Issue': 'Access Issue',
  'Software / Access Issue': 'Access Issue',
  'Calculation Issue': 'Calculation Issue',
  'Feature Request': 'Feature Request',
};

const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const VIDEO_MIMES = ['video/mp4', 'video/webm', 'video/quicktime'];

export interface SupportTicket {
  id: string;
  company_id: string;
  ticket_no: string;
  support_type: SupportType;
  subject: string;
  module: string;
  issue_type: string;
  priority: string;
  description: string;
  status: TicketStatus;

  // Customer & Site details (especially for on-site visits)
  customer_id?: string | null;
  customer_name?: string | null;
  contact_person?: string | null;
  contact_phone?: string | null;
  site_address?: string | null;

  // Assignment & Schedule
  assigned_to_id?: string | null;
  assigned_to_name?: string | null;
  scheduled_visit_date?: string | null;
  scheduled_visit_time?: string | null;

  // Execution & Work details
  actual_start_time?: string | null;
  actual_end_time?: string | null;
  work_performed?: string | null;
  observations?: string | null;
  resolution?: string | null;
  resolved_at?: string | null;

  // Completion evidence
  completion_photo_url?: string | null;
  completion_photo_path?: string | null;
  completed_at?: string | null;
  completed_by_name?: string | null;

  // Supervisor review & approval
  supervisor_reviewed?: boolean;
  supervisor_name?: string | null;
  supervisor_notes?: string | null;
  supervisor_reviewed_at?: string | null;

  created_by_user_id: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportComment {
  id: string;
  ticket_id: string;
  body: string;
  is_internal: boolean;
  is_system: boolean;
  author_user_id: string | null;
  author_name: string | null;
  created_at: string;
}

export type AttachmentKind = 'original' | 'annotated' | 'video' | 'file';

export interface SupportAttachment {
  id: string;
  ticket_id: string;
  path: string;
  kind: AttachmentKind;
  mime: string | null;
  size_bytes: number;
  uploaded_by_name: string | null;
  created_at: string;
}

export interface SupportVideo {
  id: string;
  title: string;
  description: string;
  module: string;
  thumbnail_path: string | null;
  video_path: string | null;
  published: boolean;
  published_at: string | null;
  all_companies: boolean;
  company_ids?: string[];
  created_by_name: string | null;
  created_at: string;
}

export interface SupportNotification {
  id: string;
  recipient_user_id: string;
  ticket_id: string | null;
  kind: string;
  text: string;
  is_read: boolean;
  created_at: string;
}

/** BI modules a ticket can be filed against. */
export function supportModules(): { key: string; label: string }[] {
  return MODULE_CATALOG.filter((m) => !m.key.startsWith('admin-') && m.key !== 'dashboard' && m.key !== 'reports')
    .map((m) => ({ key: m.key, label: m.label }));
}

export function moduleLabel(key: string): string {
  return MODULE_CATALOG.find((m) => m.key === key)?.label || key || '—';
}

const safeName = (name: string) =>
  name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+/, '').slice(-120) || 'file';

const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;

const isMissingRpcOrTable = (err: { code?: string; message?: string } | null | undefined) => {
  if (!err) return false;
  const msg = String(err.message || '').toLowerCase();
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    err.code === 'PGRST202' ||
    msg.includes('could not find the function') ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
};

export function normaliseTicket(raw: Record<string, unknown>): SupportTicket {
  const desc = String(raw.description ?? '');
  const inferredOnsite =
    raw.support_type === 'onsite' ||
    /^\[Support Type:\s*On-site Support\]/im.test(desc) ||
    Boolean(raw.site_address);
  return {
    id: String(raw.id ?? ''),
    company_id: String(raw.company_id ?? ''),
    ticket_no: String(raw.ticket_no ?? ''),
    support_type: inferredOnsite ? 'onsite' : 'technical',
    subject: String(raw.subject ?? ''),
    module: String(raw.module ?? ''),
    issue_type: String(raw.issue_type ?? 'Other'),
    priority: String(raw.priority ?? 'Medium'),
    description: desc,
    status: (String(raw.status ?? 'Open') as TicketStatus),
    customer_id: raw.customer_id ? String(raw.customer_id) : null,
    customer_name: raw.customer_name ? String(raw.customer_name) : null,
    contact_person: raw.contact_person ? String(raw.contact_person) : null,
    contact_phone: raw.contact_phone ? String(raw.contact_phone) : null,
    site_address: raw.site_address ? String(raw.site_address) : null,
    assigned_to_id: raw.assigned_to_id ? String(raw.assigned_to_id) : null,
    assigned_to_name: raw.assigned_to_name ? String(raw.assigned_to_name) : null,
    scheduled_visit_date: raw.scheduled_visit_date ? String(raw.scheduled_visit_date) : null,
    scheduled_visit_time: raw.scheduled_visit_time ? String(raw.scheduled_visit_time) : null,
    actual_start_time: raw.actual_start_time ? String(raw.actual_start_time) : null,
    actual_end_time: raw.actual_end_time ? String(raw.actual_end_time) : null,
    work_performed: raw.work_performed ? String(raw.work_performed) : null,
    observations: raw.observations ? String(raw.observations) : null,
    resolution: raw.resolution ? String(raw.resolution) : null,
    resolved_at: raw.resolved_at ? String(raw.resolved_at) : null,
    completion_photo_url: raw.completion_photo_url ? String(raw.completion_photo_url) : null,
    completion_photo_path: raw.completion_photo_path ? String(raw.completion_photo_path) : null,
    completed_at: raw.completed_at ? String(raw.completed_at) : null,
    completed_by_name: raw.completed_by_name ? String(raw.completed_by_name) : null,
    supervisor_reviewed: Boolean(raw.supervisor_reviewed),
    supervisor_name: raw.supervisor_name ? String(raw.supervisor_name) : null,
    supervisor_notes: raw.supervisor_notes ? String(raw.supervisor_notes) : null,
    supervisor_reviewed_at: raw.supervisor_reviewed_at ? String(raw.supervisor_reviewed_at) : null,
    created_by_user_id: raw.created_by_user_id ? String(raw.created_by_user_id) : null,
    created_by_name: raw.created_by_name ? String(raw.created_by_name) : null,
    created_at: String(raw.created_at ?? new Date().toISOString()),
    updated_at: String(raw.updated_at ?? raw.created_at ?? new Date().toISOString()),
  };
}

/** Raiser view shows only queries raised by the current user (plus offline drafts). */
export function filterTicketsForRaiser(
  tickets: SupportTicket[],
  currentUserId: string | null | undefined,
): SupportTicket[] {
  if (!currentUserId) {
    return tickets.filter((t) => t.id.startsWith('local-'));
  }
  return tickets.filter(
    (t) => t.created_by_user_id === currentUserId || t.id.startsWith('local-'),
  );
}

export function classifyFile(file: File): AttachmentKind | null {
  if (IMAGE_MIMES.includes(file.type)) return 'original';
  if (VIDEO_MIMES.includes(file.type)) return 'video';
  return null;
}

export function fileLimitError(file: File): string | null {
  if (IMAGE_MIMES.includes(file.type) && file.size > IMAGE_MAX_BYTES) {
    return `${file.name}: images must be 5 MB or smaller.`;
  }
  if (VIDEO_MIMES.includes(file.type) && file.size > VIDEO_MAX_BYTES) {
    return `${file.name}: videos must be 50 MB or smaller.`;
  }
  if (!IMAGE_MIMES.includes(file.type) && !VIDEO_MIMES.includes(file.type)) {
    return `${file.name}: only images (JPG, PNG, WebP, GIF) and videos (MP4, WebM, MOV) are accepted.`;
  }
  return null;
}

export interface PendingUpload {
  file: File;
  kind: AttachmentKind;
  preview: string;
}

export async function uploadPending(file: File): Promise<{ path: string; size: number; mime: string }> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    const userId = user ? user.id : 'guest';
    const path = `pending/${userId}/${uid()}-${safeName(file.name)}`;
    const { error } = await supabase.storage.from(SUPPORT_BUCKET).upload(path, file, {
      contentType: file.type || 'application/octet-stream',
      upsert: false,
    });
    if (error) {
      throw new Error(error.message);
    }
    return { path, size: file.size, mime: file.type };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('Storage upload notice (using local fallback):', msg);
    return { path: `local/${uid()}-${safeName(file.name)}`, size: file.size, mime: file.type };
  }
}

export async function removePending(path: string): Promise<void> {
  try {
    await supabase.storage.from(SUPPORT_BUCKET).remove([path]);
  } catch {
    // ignore cleanup error
  }
}

export async function supportFileUrl(path: string): Promise<string> {
  if (path.startsWith('http') || path.startsWith('data:') || path.startsWith('blob:')) {
    return path;
  }
  try {
    const { data, error } = await supabase.storage.from(SUPPORT_BUCKET).createSignedUrl(path, SIGNED_URL_TTL);
    if (error || !data?.signedUrl) return path;
    return data.signedUrl;
  } catch {
    return path;
  }
}

export async function supportDownloadUrl(path: string, name: string): Promise<string> {
  if (path.startsWith('http') || path.startsWith('data:') || path.startsWith('blob:')) {
    return path;
  }
  try {
    const { data, error } = await supabase.storage.from(SUPPORT_BUCKET).createSignedUrl(path, SIGNED_URL_TTL, { download: name || true });
    if (error || !data?.signedUrl) return path;
    return data.signedUrl;
  } catch {
    return path;
  }
}

// Offline fallback only when Supabase support tables/RPCs are unavailable
const LOCAL_STORAGE_KEY = 'cncforge_support_tickets_local_v3';

function getStoredTickets(): SupportTicket[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((r) => normaliseTicket(r as Record<string, unknown>));
    }
  } catch {
    // ignore invalid local cache
  }
  return [];
}

function saveStoredTickets(tickets: SupportTicket[]) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(tickets));
  } catch {
    // ignore quota error
  }
}

function mapToLegacyStatus(status: TicketStatus): string {
  if (status === 'Completed') return 'Resolved';
  if (status === 'Assigned' || status === 'Scheduled') return 'In Progress';
  if (status === 'Revisit Required' || status === 'Pending') return 'Need Information';
  return status;
}

function formatLegacyDescription(input: {
  support_type: SupportType;
  issue_type: string;
  description: string;
  customer_name?: string;
  contact_person?: string;
  contact_phone?: string;
  site_address?: string;
  assigned_to_name?: string;
  scheduled_visit_date?: string;
  scheduled_visit_time?: string;
}): string {
  const meta: string[] = [
    `[Support Type: ${input.support_type === 'onsite' ? 'On-site Support' : 'Technical Support'}]`,
  ];
  if (input.issue_type && !LEGACY_ISSUE_MAP[input.issue_type]) {
    meta.push(`Category: ${input.issue_type}`);
  }
  if (input.customer_name) meta.push(`Customer: ${input.customer_name}`);
  if (input.contact_person || input.contact_phone) {
    meta.push(`Contact: ${[input.contact_person, input.contact_phone].filter(Boolean).join(' · ')}`);
  }
  if (input.site_address) meta.push(`Site: ${input.site_address}`);
  if (input.scheduled_visit_date) {
    meta.push(`Preferred Visit: ${input.scheduled_visit_date}${input.scheduled_visit_time ? ` ${input.scheduled_visit_time}` : ''}`);
  }
  if (input.assigned_to_name) meta.push(`Assigned: ${input.assigned_to_name}`);
  return `${meta.join(' | ')}\n\n${input.description}`.trim();
}

export interface CreateSupportInput {
  support_type: SupportType;
  subject: string;
  module: string;
  issue_type: string;
  priority: string;
  description: string;
  customer_name?: string;
  contact_person?: string;
  contact_phone?: string;
  site_address?: string;
  assigned_to_name?: string;
  scheduled_visit_date?: string;
  scheduled_visit_time?: string;
  created_by_user_id?: string | null;
  created_by_name?: string;
  files?: { path: string; kind: AttachmentKind; mime: string; size: number }[];
}

export const supportApi = {
  listTickets: async (): Promise<SupportTicket[]> => {
    const { data, error } = await supabase
      .from('support_tickets')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500);

    if (!error && Array.isArray(data)) {
      const remote = data.map((d) => normaliseTicket(d as Record<string, unknown>));
      const localDrafts = getStoredTickets().filter((t) => t.id.startsWith('local-'));
      return [...localDrafts, ...remote];
    }

    if (!isMissingRpcOrTable(error)) {
      console.warn('Could not load support tickets:', error?.message);
    }
    return getStoredTickets();
  },

  ticketDetail: async (id: string): Promise<{
    ticket: SupportTicket;
    comments: SupportComment[];
    attachments: SupportAttachment[];
  }> => {
    let ticket: SupportTicket | undefined;
    let comments: SupportComment[] = [];
    let attachments: SupportAttachment[] = [];

    if (!id.startsWith('local-')) {
      const [tRes, cRes, aRes] = await Promise.all([
        supabase.from('support_tickets').select('*').eq('id', id).maybeSingle(),
        supabase.from('support_ticket_comments').select('*').eq('ticket_id', id).order('created_at', { ascending: true }),
        supabase.from('support_ticket_attachments').select('*').eq('ticket_id', id).order('created_at', { ascending: true }),
      ]);
      if (tRes.data) {
        ticket = normaliseTicket(tRes.data as Record<string, unknown>);
      }
      if (!cRes.error && Array.isArray(cRes.data)) {
        comments = cRes.data as SupportComment[];
      }
      if (!aRes.error && Array.isArray(aRes.data)) {
        attachments = aRes.data as SupportAttachment[];
      }
    }

    if (!ticket) {
      ticket = getStoredTickets().find((t) => t.id === id);
    }
    if (!ticket) throw new Error('Support query not found.');

    if (comments.length === 0) {
      comments = [
        {
          id: `c-${id}-1`,
          ticket_id: id,
          body: `Query registered (${ticket.support_type === 'onsite' ? 'On-site Support' : 'Technical Support'}). Category: ${ticket.issue_type}. Priority: ${ticket.priority}.`,
          is_internal: false,
          is_system: true,
          author_user_id: null,
          author_name: 'System',
          created_at: ticket.created_at,
        },
      ];
      if (ticket.work_performed) {
        comments.push({
          id: `c-${id}-2`,
          ticket_id: id,
          body: `Work update (${ticket.assigned_to_name || 'Support Receiver'}):\n${ticket.work_performed}`,
          is_internal: false,
          is_system: false,
          author_user_id: null,
          author_name: ticket.assigned_to_name || 'Support Receiver',
          created_at: ticket.updated_at,
        });
      }
      if (ticket.supervisor_reviewed) {
        comments.push({
          id: `c-${id}-3`,
          ticket_id: id,
          body: `Supervisor review by ${ticket.supervisor_name || 'Service Head'}:\n${ticket.supervisor_notes || 'Verified.'}`,
          is_internal: false,
          is_system: false,
          author_user_id: null,
          author_name: ticket.supervisor_name || 'Supervisor',
          created_at: ticket.supervisor_reviewed_at || ticket.updated_at,
        });
      }
    }

    if (ticket.completion_photo_url && !attachments.some((a) => a.path === ticket?.completion_photo_url)) {
      attachments.push({
        id: `att-${id}-completion`,
        ticket_id: id,
        path: ticket.completion_photo_path || ticket.completion_photo_url,
        kind: 'original',
        mime: 'image/jpeg',
        size_bytes: 0,
        uploaded_by_name: ticket.completed_by_name || ticket.assigned_to_name || 'Support Receiver',
        created_at: ticket.completed_at || ticket.updated_at,
      });
    }

    return { ticket, comments, attachments };
  },

  createSupportRequest: async (input: CreateSupportInput): Promise<SupportTicket> => {
    const rpcFiles = (input.files ?? [])
      .filter((f) => f.path.startsWith('pending/'))
      .map((f) => ({ path: f.path, kind: f.kind, mime: f.mime, size: f.size }));

    // 1. Try extended 14-arg RPC (after 20261208000000_support_raiser_receiver.sql)
    const extRes = await supabase.rpc('erp_support_create_ticket', {
      p_subject: input.subject.trim(),
      p_module: input.module || (input.support_type === 'onsite' ? 'machine-log' : 'engineering'),
      p_issue_type: input.issue_type || 'Other',
      p_priority: input.priority || 'Medium',
      p_description: input.description.trim(),
      p_files: rpcFiles,
      p_support_type: input.support_type,
      p_customer_name: input.customer_name?.trim() || null,
      p_contact_person: input.contact_person?.trim() || null,
      p_contact_phone: input.contact_phone?.trim() || null,
      p_site_address: input.site_address?.trim() || null,
      p_assigned_to_name: input.assigned_to_name?.trim() || null,
      p_scheduled_visit_date: input.support_type === 'onsite' && input.scheduled_visit_date ? input.scheduled_visit_date : null,
      p_scheduled_visit_time: input.support_type === 'onsite' && input.scheduled_visit_time ? input.scheduled_visit_time : null,
    });

    if (!extRes.error && extRes.data) {
      const createdId = String((extRes.data as { id?: string }).id ?? '');
      if (createdId) {
        const { data: row } = await supabase.from('support_tickets').select('*').eq('id', createdId).maybeSingle();
        if (row) return normaliseTicket(row as Record<string, unknown>);
      }
      return normaliseTicket({
        ...(extRes.data as Record<string, unknown>),
        ...input,
        created_by_user_id: input.created_by_user_id ?? null,
        created_by_name: input.created_by_name ?? null,
      });
    }

    // 2. Fallback to existing 6-arg RPC (20261017000000) so Raiser -> Receiver still works immediately
    if (isMissingRpcOrTable(extRes.error) || /check|constraint/i.test(extRes.error?.message || '')) {
      const legacyRes = await supabase.rpc('erp_support_create_ticket', {
        p_subject: input.subject.trim(),
        p_module: input.module || (input.support_type === 'onsite' ? 'machine-log' : 'engineering'),
        p_issue_type: LEGACY_ISSUE_MAP[input.issue_type] ?? 'Other',
        p_priority: input.priority || 'Medium',
        p_description: formatLegacyDescription(input),
        p_files: rpcFiles,
      });

      if (!legacyRes.error && legacyRes.data) {
        const createdId = String((legacyRes.data as { id?: string }).id ?? '');
        if (createdId) {
          const { data: row } = await supabase.from('support_tickets').select('*').eq('id', createdId).maybeSingle();
          if (row) return normaliseTicket(row as Record<string, unknown>);
        }
        return normaliseTicket({
          ...(legacyRes.data as Record<string, unknown>),
          ...input,
          created_by_user_id: input.created_by_user_id ?? null,
          created_by_name: input.created_by_name ?? null,
        });
      }

      if (legacyRes.error && !isMissingRpcOrTable(legacyRes.error)) {
        throw new Error(legacyRes.error.message);
      }
    } else if (extRes.error) {
      throw new Error(extRes.error.message);
    }

    // 3. Offline / unprovisioned fallback
    const prefix = input.support_type === 'onsite' ? 'OS' : 'TKT';
    const year = new Date().getFullYear();
    const rand = Math.floor(100 + Math.random() * 900);
    const localTicket: SupportTicket = {
      id: `local-${Date.now()}`,
      company_id: 'default',
      ticket_no: `${prefix}-${year}-${rand}`,
      support_type: input.support_type,
      subject: input.subject.trim(),
      module: input.module || (input.support_type === 'onsite' ? 'machine-log' : 'engineering'),
      issue_type: input.issue_type || 'Other',
      priority: input.priority || 'Medium',
      description: input.description.trim(),
      status: input.assigned_to_name ? (input.support_type === 'onsite' ? 'Scheduled' : 'Assigned') : 'Open',
      customer_name: input.customer_name?.trim() || null,
      contact_person: input.contact_person?.trim() || null,
      contact_phone: input.contact_phone?.trim() || null,
      site_address: input.site_address?.trim() || null,
      assigned_to_name: input.assigned_to_name?.trim() || null,
      scheduled_visit_date: input.scheduled_visit_date || null,
      scheduled_visit_time: input.scheduled_visit_time || null,
      created_by_user_id: input.created_by_user_id ?? null,
      created_by_name: input.created_by_name || 'Raiser',
      resolution: null,
      resolved_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const stored = getStoredTickets();
    saveStoredTickets([localTicket, ...stored]);
    return localTicket;
  },

  createTicket: async (input: {
    subject: string;
    module: string;
    issue_type: string;
    priority: string;
    description: string;
    files?: { path: string; kind: AttachmentKind; mime: string; size: number }[];
  }): Promise<{ id: string; ticket_no: string }> => {
    const t = await supportApi.createSupportRequest({
      support_type: 'technical',
      subject: input.subject,
      module: input.module,
      issue_type: input.issue_type,
      priority: input.priority,
      description: input.description,
      files: input.files,
    });
    return { id: t.id, ticket_no: t.ticket_no };
  },

  addComment: async (ticketId: string, body: string, internal = false): Promise<{ id: string }> => {
    const clean = body.trim();
    if (!clean) throw new Error('Reply message is required.');
    if (!ticketId.startsWith('local-')) {
      const { data, error } = await supabase.rpc('erp_support_add_comment', {
        p_ticket: ticketId,
        p_body: clean,
        p_internal: internal,
      });
      if (!error && data) {
        return { id: String((data as { id?: string }).id ?? uid()) };
      }
      if (error && !isMissingRpcOrTable(error)) {
        throw new Error(error.message);
      }
    }
    return { id: `c-${Date.now()}` };
  },

  setStatus: async (ticketId: string, status: string, note = ''): Promise<{ id: string; status: string }> => {
    const updated = await supportApi.updateTicket(ticketId, {
      status: status as TicketStatus,
      resolution: note || undefined,
    });
    return { id: updated.id, status: updated.status };
  },

  updateTicket: async (id: string, updates: Partial<SupportTicket>): Promise<SupportTicket> => {
    if (!id.startsWith('local-')) {
      const { data, error } = await supabase.rpc('erp_support_update_ticket', {
        p_ticket: id,
        p_patch: updates,
      });
      if (!error && data) {
        return normaliseTicket(data as Record<string, unknown>);
      }

      // Fallback to legacy erp_support_set_status / erp_support_add_comment before migration runs
      if (isMissingRpcOrTable(error)) {
        const noteParts = [
          updates.work_performed ? `Work: ${updates.work_performed}` : '',
          updates.resolution ? `Resolution: ${updates.resolution}` : '',
          updates.assigned_to_name ? `Assigned: ${updates.assigned_to_name}` : '',
          updates.supervisor_notes ? `Supervisor: ${updates.supervisor_notes}` : '',
        ].filter(Boolean);

        if (updates.status) {
          const statusRes = await supabase.rpc('erp_support_set_status', {
            p_ticket: id,
            p_status: mapToLegacyStatus(updates.status),
            p_note: noteParts.join(' | '),
          });
          if (statusRes.error && !isMissingRpcOrTable(statusRes.error)) {
            throw new Error(statusRes.error.message);
          }
        } else if (noteParts.length > 0) {
          const commentRes = await supabase.rpc('erp_support_add_comment', {
            p_ticket: id,
            p_body: noteParts.join(' | '),
            p_internal: false,
          });
          if (commentRes.error && !isMissingRpcOrTable(commentRes.error)) {
            throw new Error(commentRes.error.message);
          }
        }

        const { data: row } = await supabase.from('support_tickets').select('*').eq('id', id).maybeSingle();
        if (row) return normaliseTicket(row as Record<string, unknown>);
      } else if (error) {
        throw new Error(error.message);
      }
    }

    const stored = getStoredTickets();
    const idx = stored.findIndex((t) => t.id === id);
    if (idx >= 0) {
      stored[idx] = normaliseTicket({
        ...stored[idx],
        ...updates,
        updated_at: new Date().toISOString(),
      } as unknown as Record<string, unknown>);
      saveStoredTickets(stored);
      return stored[idx];
    }
    throw new Error('Support query could not be updated.');
  },

  reviewTicket: async (id: string, supervisorName: string, notes: string): Promise<SupportTicket> => {
    return supportApi.updateTicket(id, {
      supervisor_reviewed: true,
      supervisor_name: supervisorName,
      supervisor_notes: notes,
      supervisor_reviewed_at: new Date().toISOString(),
    });
  },

  listVideos: async (publishedOnly: boolean): Promise<SupportVideo[]> => {
    try {
      let q = supabase.from('support_demo_videos').select('*').order('created_at', { ascending: false }).limit(200);
      if (publishedOnly) q = q.eq('published', true);
      const { data } = await q;
      if (data && data.length) return data as SupportVideo[];
    } catch {
      // fallback empty
    }
    return [];
  },

  saveVideo: async (): Promise<string> => 'v-new',

  deleteVideo: async (): Promise<void> => {},

  listNotifications: async (): Promise<SupportNotification[]> => [],

  markNotificationRead: async (): Promise<void> => {},
  markAllNotificationsRead: async (): Promise<void> => {},
};
