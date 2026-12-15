// Service client for Enterprise Multi-Mailbox Integration & Email Hub

import { supabase } from '@/lib/supabase';
import { API_BASE } from '@/retail/api';
import { isTauri } from '@/lib/desktop/isTauri';

export type MailProviderType = 'gmail' | 'outlook' | 'zoho' | 'other';
export type MailIntegrationType = 'sending' | 'receiving' | 'both';

export interface EmailAccount {
  id: string;
  company_id?: string;
  name: string;
  email: string;
  provider: MailProviderType;
  type: MailIntegrationType;
  is_shared: boolean;
  assigned_user_ids: string[];
  /** A person's mail rules: the companies ("@abc.com") or people whose mails they may see. Missing = every mail. */
  user_rules?: Record<string, string[]>;
  /** A chosen person's access: 'read' = receive only, 'send' = send only. Missing = both. */
  user_access?: Record<string, 'read' | 'send'>;
  smtp_host?: string;
  smtp_port?: number;
  smtp_user?: string;
  has_smtp_pass?: boolean;
  imap_host?: string;
  imap_port?: number;
  imap_user?: string;
  has_imap_pass?: boolean;
  imap_ssl?: boolean;
  from_name?: string;
  status: 'connected' | 'error' | 'pending';
  verified_at: string | null;
  last_error: string | null;
  created_by?: string;
  created_at: string;
  updated_at?: string;
  /** May this person send from it and read its mail? */
  can_use?: boolean;
  can_read?: boolean;
  can_send?: boolean;
  can_manage?: boolean;
}

export interface UserMailPermission {
  user_id: string;
  full_name: string;
  email: string;
  role: string;
  status: string;
  can_connect_sending: boolean;
  can_connect_receiving: boolean;
  can_use_ai_composer: boolean;
  is_admin: boolean;
}

export type MailFolder = 'inbox' | 'sent';
export interface MailPerson { name: string; address: string }
/** One line of the mail list. */
export interface MailRow { uid: number; subject: string; from: MailPerson[]; to: MailPerson[]; at: string | null; read: boolean; answered: boolean; attachments: number }
export interface MailAttachment { part: string; name: string; type: string; size: number; inline: boolean }
/** One mail, opened. `html` comes from outside: show it only in a closed frame. */
export interface OpenMail {
  uid: number; subject: string; from: MailPerson[]; reply_to: MailPerson[]; to: MailPerson[]; cc: MailPerson[]; at: string | null;
  message_id: string; references: string[]; html: string; text: string; cut: boolean; attachments: MailAttachment[];
}

export interface SentEmailLog {
  id: string;
  account_id: string;
  account_email: string;
  company_id?: string;
  sender_user_id: string;
  sender_name?: string;
  from_address: string;
  to_addresses: string[];
  cc_addresses?: string[];
  bcc_addresses?: string[];
  subject: string;
  body_text: string;
  ai_generated: boolean;
  ai_prompt?: string | null;
  message_id?: string;
  status: string;
  created_at: string;
  direction?: 'outbound';
}

export interface CallerPermissions {
  can_connect_sending: boolean;
  can_connect_receiving: boolean;
  can_use_ai_composer: boolean;
  is_admin: boolean;
}

const WEB_ORIGIN = 'https://with-cnc.vercel.app';

async function authHeaders(): Promise<HeadersInit> {
  const { data } = await supabase.auth.getSession();
  return {
    Authorization: `Bearer ${data.session?.access_token ?? ''}`,
    'Content-Type': 'application/json',
  };
}

async function call(endpoint: string, options: RequestInit = {}): Promise<Response> {
  const base = API_BASE || (isTauri() ? WEB_ORIGIN : '');
  const url = `${base}${endpoint}`;
  const headers = await authHeaders();

  if (isTauri()) {
    const { fetch: desktopFetch } = await import('@tauri-apps/plugin-http');
    return desktopFetch(url, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  }
  return window.fetch(url, { ...options, headers: { ...headers, ...(options.headers || {}) } });
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const res = await call(endpoint, options);
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) {
    const msg = json.error || `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return json as T;
}

/** The Adviser uses the mail IDs connected here: tell it when they change. */
export const MAIL_ACCOUNTS_CHANGED = 'argus:mail-accounts-changed';

export const mailIntegrationApi = {
  // Fetch all accessible accounts
  async getAccounts(companyId?: string): Promise<{ accounts: EmailAccount[]; caller_permissions: CallerPermissions; user_id: string }> {
    const query = companyId ? `?company_id=${encodeURIComponent(companyId)}` : '';
    return request<{ accounts: EmailAccount[]; caller_permissions: CallerPermissions; user_id: string; ok: boolean }>(
      `/api/mail-integration/accounts${query}`
    );
  },

  // Save / connect an email account
  async saveAccount(payload: {
    id?: string;
    name: string;
    email: string;
    provider: MailProviderType;
    type: MailIntegrationType;
    is_shared?: boolean;
    assigned_user_ids?: string[];
    smtp_host?: string;
    smtp_port?: number;
    smtp_user?: string;
    smtp_pass?: string;
    imap_host?: string;
    imap_port?: number;
    imap_user?: string;
    imap_pass?: string;
    imap_ssl?: boolean;
    from_name?: string;
    company_id?: string;
  }): Promise<{ account: EmailAccount; message: string }> {
    return request<{ account: EmailAccount; message: string; ok: boolean }>(
      '/api/mail-integration/accounts/save',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  // Assign users directly to an account
  async assignUsers(payload: {
    id: string;
    is_shared: boolean;
    assigned_user_ids: string[];
    user_rules?: Record<string, string[]>;
    user_access?: Record<string, 'read' | 'send'>;
  }): Promise<{ ok: boolean; account: EmailAccount; message: string }> {
    return request<{ ok: boolean; account: EmailAccount; message: string }>(
      '/api/mail-integration/accounts/assign-users',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

    // Test live connection
  async testConnection(payload: {
    id?: string;
    test_type: 'smtp' | 'imap';
    host?: string;
    port?: number;
    user?: string;
    pass?: string;
  }): Promise<{ ok: boolean; message: string }> {
    return request<{ ok: boolean; message: string }>('/api/mail-integration/accounts/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Disconnect / delete an account
  async deleteAccount(id: string): Promise<{ ok: boolean; message: string }> {
    return request<{ ok: boolean; message: string }>('/api/mail-integration/accounts/delete', {
      method: 'POST',
      body: JSON.stringify({ id }),
    });
  },

  // Get user permission list (admin only)
  async getPermissions(companyId?: string): Promise<{ users: UserMailPermission[] }> {
    const query = companyId ? `?company_id=${encodeURIComponent(companyId)}` : '';
    return request<{ users: UserMailPermission[]; ok: boolean }>(`/api/mail-integration/permissions${query}`);
  },

  // Save permission for a specific user
  async savePermission(payload: {
    user_id: string;
    company_id?: string;
    can_connect_sending: boolean;
    can_connect_receiving: boolean;
    can_use_ai_composer: boolean;
  }): Promise<{ ok: boolean; message: string }> {
    return request<{ ok: boolean; message: string }>('/api/mail-integration/permissions/save', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Send an outbound email (manual or AI-drafted)
  async sendEmail(payload: {
    account_id: string;
    to: string;
    cc?: string;
    bcc?: string;
    subject: string;
    body: string;
    is_ai_generated?: boolean;
    ai_prompt?: string;
    in_reply_to?: string;
    references?: string[];
    attachments?: { name: string; type: string; data: string }[];
  }): Promise<{ ok: boolean; messageId: string; sent_at: string; message: string }> {
    return request<{ ok: boolean; messageId: string; sent_at: string; message: string }>('/api/mail-integration/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // The companies (e-mail domains) found in a mailbox's newest mails, most mails first: the mail rules list
  async mailDomains(id: string): Promise<{ ok: boolean; domains: { domain: string; mails: number }[] }> {
    return request('/api/mail-integration/accounts/domains', { method: 'POST', body: JSON.stringify({ id }) });
  },

  // One page of the mailbox, newest first (read live from the mail provider)
  async listMail(payload: { account_id: string; folder: MailFolder; page: number; q?: string }): Promise<{ mails: MailRow[]; total: number; more: boolean; rules?: string[] }> {
    return request('/api/mail-integration/mailbox/list', { method: 'POST', body: JSON.stringify(payload) });
  },

  // One mail with its text; it becomes "read" in the mailbox
  async openMail(payload: { account_id: string; folder: MailFolder; uid: number }): Promise<{ mail: OpenMail }> {
    return request('/api/mail-integration/mailbox/message', { method: 'POST', body: JSON.stringify(payload) });
  },

  async getAttachment(payload: { account_id: string; folder: MailFolder; uid: number; part: string }): Promise<Blob> {
    const res = await call('/api/mail-integration/mailbox/attachment', { method: 'POST', body: JSON.stringify(payload) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `The attachment could not be opened (${res.status}).`);
    return res.blob();
  },

  // AI Email Composer
  async aiCompose(payload: {
    prompt: string;
    purpose?: 'quotation_followup' | 'payment_reminder' | 'delivery_update' | 'rfq_dispatch' | 'reply_inquiry' | 'general';
    tone?: 'professional' | 'formal' | 'friendly' | 'urgent' | 'persuasive';
    recipient_name?: string;
    context?: string;
    original_message?: string;
  }): Promise<{ ok: boolean; subject: string; body: string; source: string }> {
    return request<{ ok: boolean; subject: string; body: string; source: string }>('/api/mail-integration/ai-compose', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Activity audit logs
  async getLogs(): Promise<{ logs: any[] }> {
    return request<{ logs: any[]; ok: boolean }>('/api/mail-integration/logs');
  },
};
