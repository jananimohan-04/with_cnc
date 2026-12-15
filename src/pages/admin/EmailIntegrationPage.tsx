import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  Mail,
  Inbox,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  Trash2,
  Edit2,
  Plus,
  ExternalLink,
  Users,
  Search,
  Server,
  X,
  Check,
  ChevronDown,
  Info,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { MailboxPanel } from './MailboxPanel';
import { MailUsersPicker, mailUsersReady } from './MailUsersPicker';
import {
  mailIntegrationApi,
  MAIL_ACCOUNTS_CHANGED,
  type EmailAccount,
  type MailProviderType,
  type MailIntegrationType,
  type CallerPermissions,
} from '@/lib/mailIntegrationService';
import { supabase } from '@/lib/supabase';

// Provider Presets
const PROVIDER_PRESETS: Record<
  MailProviderType,
  { name: string; host: string; port: number; imapHost: string; imapPort: number; pwHint: string; guide: string; guideUrl?: string }
> = {
  gmail: {
    name: 'Gmail / Google Workspace',
    host: 'smtp.gmail.com',
    port: 587,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    pwHint: '16-letter Google App Password',
    guide: 'Open Google Account → Security → 2-Step Verification → App passwords. Create one named "Argus ERP" and paste the 16 letters here.',
    guideUrl: 'https://myaccount.google.com/apppasswords',
  },
  outlook: {
    name: 'Outlook / Microsoft 365',
    host: 'smtp.office365.com',
    port: 587,
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    pwHint: 'Account password or App Password',
    guide: 'Open Microsoft Account → Security → Advanced Security Options → App Passwords. For Microsoft 365, ensure SMTP AUTH is enabled.',
    guideUrl: 'https://account.live.com/proofs/AppPassword',
  },
  zoho: {
    name: 'Zoho Mail',
    host: 'smtp.zoho.in',
    port: 587,
    imapHost: 'imap.zoho.in',
    imapPort: 993,
    pwHint: 'Application-specific Password',
    guide: 'Open Zoho Accounts → Security → App Passwords → Generate New. For global accounts use smtp.zoho.com.',
    guideUrl: 'https://accounts.zoho.in/home#security/app_password',
  },
  other: {
    name: 'Other (Company / Custom)',
    host: '',
    port: 587,
    imapHost: '',
    imapPort: 993,
    pwHint: 'Mailbox Password or App Password',
    guide: 'Enter SMTP outgoing and IMAP incoming host names and ports provided by your hosting provider or IT administrator.',
  },
};

export function EmailIntegrationPage() {
  const { profile, company, isSuperAdmin, isCompanyAdmin } = useAuth();

  // State
  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState<EmailAccount[]>([]);
  const [callerPerms, setCallerPerms] = useState<CallerPermissions>({
    can_connect_sending: true,
    can_connect_receiving: true,
    can_use_ai_composer: true,
    is_admin: true,
  });
  const [colleagues, setColleagues] = useState<{ id: string; full_name: string; email: string; role: string }[]>([]);

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'both' | 'sending' | 'receiving'>('all');

  // The mailbox shown under the list
  const [boxId, setBoxId] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);
  const openBox = (id: string) => {
    setBoxId(id);
    boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Testing & Action feedback
  const [testingId, setTestingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modal State for Connecting / Editing
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<EmailAccount | null>(null);

  // Modal State for Direct User Assignment
  const [assignModalAccount, setAssignModalAccount] = useState<EmailAccount | null>(null);
  const [assignIsShared, setAssignIsShared] = useState(false);
  const [assignUserIds, setAssignUserIds] = useState<string[]>([]);
  const [assignRules, setAssignRules] = useState<Record<string, string[]>>({});   // the chosen people's mail rules
  const [assignAccess, setAssignAccess] = useState<Record<string, 'read' | 'send'>>({});   // receive only / send only
  const [assignDomains, setAssignDomains] = useState<{ domain: string; mails: number }[] | null>(null);   // companies found in its mails
  const [savingAssignment, setSavingAssignment] = useState(false);

  // Connection Form State
  const [connProvider, setConnProvider] = useState<MailProviderType>('gmail');
  const [connType, setConnType] = useState<MailIntegrationType>('both');
  const [connName, setConnName] = useState('');
  const [connEmail, setConnEmail] = useState('');
  const [connPass, setConnPass] = useState('');
  const [connFromName, setConnFromName] = useState(profile?.full_name || '');
  const [connSmtpHost, setConnSmtpHost] = useState(PROVIDER_PRESETS.gmail.host);
  const [connSmtpPort, setConnSmtpPort] = useState('587');
  const [connImapHost, setConnImapHost] = useState(PROVIDER_PRESETS.gmail.imapHost);
  const [connImapPort, setConnImapPort] = useState('993');
  const [connImapSsl, setConnImapSsl] = useState(true);
  const [connIsShared, setConnIsShared] = useState(true);
  const [connAssignedUsers, setConnAssignedUsers] = useState<string[]>([]);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [connecting, setConnecting] = useState(false);

  // Load Data
  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [accRes, colRes] = await Promise.all([
        mailIntegrationApi.getAccounts(company?.id),
        supabase.from('company_users').select('id, full_name, email, role, status, company_id').eq('status', 'Active'),
      ]);

      setAccounts(accRes.accounts || []);
      if (accRes.caller_permissions) setCallerPerms(accRes.caller_permissions);
      setColleagues((colRes.data || []).filter((c) => !company?.id || c.company_id === company.id || c.id === profile?.id));
    } catch (err: any) {
      console.error('Failed to load email integration data:', err);
      setFeedback({ type: 'error', message: err.message || 'Failed to fetch email accounts.' });
    } finally {
      setLoading(false);
    }
  }, [company?.id, profile?.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {                                        // a success message goes away by itself
    if (feedback?.type !== 'success') return;
    const t = setTimeout(() => setFeedback(null), 5000);
    return () => clearTimeout(t);
  }, [feedback]);

  // Open Connect Modal
  const handleOpenConnect = (acc?: EmailAccount) => {
    setFeedback(null);
    if (acc) {
      setEditingAccount(acc);
      setConnProvider(acc.provider || 'gmail');
      setConnType(acc.type || 'both');
      setConnName(acc.name || '');
      setConnEmail(acc.email || '');
      setConnPass('');
      setConnFromName(acc.from_name || profile?.full_name || '');
      setConnSmtpHost(acc.smtp_host || PROVIDER_PRESETS[acc.provider]?.host || '');
      setConnSmtpPort(String(acc.smtp_port || 587));
      setConnImapHost(acc.imap_host || PROVIDER_PRESETS[acc.provider]?.imapHost || '');
      setConnImapPort(String(acc.imap_port || 993));
      setConnImapSsl(acc.imap_ssl !== false);
      setConnIsShared(acc.is_shared !== false);
      setConnAssignedUsers(acc.assigned_user_ids || []);
      setShowAdvancedSettings(acc.provider === 'other');
    } else {
      setEditingAccount(null);
      setConnProvider('gmail');
      setConnType('both');
      setConnName('');
      setConnEmail('');
      setConnPass('');
      setConnFromName(profile?.full_name || '');
      setConnSmtpHost(PROVIDER_PRESETS.gmail.host);
      setConnSmtpPort('587');
      setConnImapHost(PROVIDER_PRESETS.gmail.imapHost);
      setConnImapPort('993');
      setConnImapSsl(true);
      setConnIsShared(true);
      setConnAssignedUsers([]);
      setShowAdvancedSettings(false);
    }
    setFeedback(null);
    setModalOpen(true);
  };

  const selectProvider = (p: MailProviderType) => {
    setConnProvider(p);
    const preset = PROVIDER_PRESETS[p];
    setConnSmtpHost(preset.host);
    setConnSmtpPort(String(preset.port));
    setConnImapHost(preset.imapHost);
    setConnImapPort(String(preset.imapPort));
    if (p === 'other') setShowAdvancedSettings(true);
  };

  // Submit Connect / Edit Form
  const handleSaveConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    // Google shows the App Password in 4 groups with spaces ("abcd efgh ijkl mnop"): the spaces are not part of it.
    const pass = connProvider === 'gmail' ? connPass.replace(/\s+/g, '') : connPass;
    if (connProvider === 'gmail' && pass && pass.length !== 16) {
      setFeedback({
        type: 'error',
        message: `Gmail needs a 16-letter App Password, not your normal Gmail password (the one entered has ${pass.length} characters). Press "Generate Password", create one named "Argus ERP", and paste it here.`,
      });
      return;
    }
    setConnecting(true);
    setFeedback(null);

    try {
      const res = await mailIntegrationApi.saveAccount({
        id: editingAccount?.id,
        name: connName.trim() || `${connEmail.split('@')[0]} Mailbox`,
        email: connEmail.trim(),
        provider: connProvider,
        type: connType,
        is_shared: isSuperAdmin || isCompanyAdmin ? connIsShared : false,
        assigned_user_ids: isSuperAdmin || isCompanyAdmin ? connAssignedUsers : [profile?.id || ''],
        smtp_host: connSmtpHost.trim(),
        smtp_port: Number(connSmtpPort) || 587,
        smtp_user: connEmail.trim(),
        smtp_pass: pass,
        imap_host: connImapHost.trim(),
        imap_port: Number(connImapPort) || 993,
        imap_user: connEmail.trim(),
        imap_pass: pass,
        imap_ssl: connImapSsl,
        from_name: connFromName.trim() || profile?.full_name || '',
        company_id: company?.id,
      });

      setFeedback({ type: 'success', message: res.message || 'Mail ID connected and verified successfully!' });
      setModalOpen(false);
      loadData();
      window.dispatchEvent(new Event(MAIL_ACCOUNTS_CHANGED));
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to connect mail account.' });
    } finally {
      setConnecting(false);
    }
  };

  // Open Direct User Assignment Popover/Modal
  const handleOpenAssignModal = (acc: EmailAccount) => {
    setAssignModalAccount(acc);
    setAssignIsShared(acc.is_shared);
    setAssignUserIds(acc.assigned_user_ids || []);
    setAssignRules(acc.user_rules || {});
    setAssignAccess(acc.user_access || {});
    setAssignDomains(null);
    mailIntegrationApi.mailDomains(acc.id).then((r) => setAssignDomains(r.domains || [])).catch(() => setAssignDomains([]));
  };

  // Save Direct User Assignment
  const handleSaveUserAssignment = async () => {
    if (!assignModalAccount) return;
    setSavingAssignment(true);
    try {
      await mailIntegrationApi.assignUsers({
        id: assignModalAccount.id,
        is_shared: assignIsShared,
        assigned_user_ids: assignUserIds,
        user_rules: assignRules,
        user_access: assignAccess,
      });

      setAccounts((prev) =>
        prev.map((a) =>
          a.id === assignModalAccount.id
            ? { ...a, is_shared: assignIsShared, assigned_user_ids: assignUserIds, user_rules: assignRules, user_access: assignAccess }
            : a
        )
      );

      setFeedback({
        type: 'success',
        message: `Updated user assignment for ${assignModalAccount.email}.`,
      });
      setAssignModalAccount(null);
      loadData();
      window.dispatchEvent(new Event(MAIL_ACCOUNTS_CHANGED));
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to update user assignments.' });
    } finally {
      setSavingAssignment(false);
    }
  };

  // Test live connection
  const handleTestAccount = async (acc: EmailAccount, testType: 'smtp' | 'imap') => {
    setTestingId(`${acc.id}-${testType}`);
    setFeedback(null);
    try {
      const res = await mailIntegrationApi.testConnection({ id: acc.id, test_type: testType });
      setFeedback({ type: 'success', message: `${acc.email} (${testType.toUpperCase()}): ${res.message}` });
    } catch (e: any) {
      setFeedback({ type: 'error', message: `${acc.email} (${testType.toUpperCase()}): ${e.message}` });
    } finally {
      setTestingId(null);
    }
  };

  // Delete / Disconnect Account
  const handleDeleteAccount = async (id: string, email: string) => {
    if (!window.confirm(`Disconnect mailbox "${email}"? Outgoing dispatch and inbound sync for this mail ID will stop.`)) {
      return;
    }
    try {
      await mailIntegrationApi.deleteAccount(id);
      setFeedback({ type: 'success', message: `Mailbox ${email} disconnected successfully.` });
      loadData();
      window.dispatchEvent(new Event(MAIL_ACCOUNTS_CHANGED));
    } catch (e: any) {
      setFeedback({ type: 'error', message: e.message || 'Failed to disconnect mailbox.' });
    }
  };

  // Filtered Accounts
  const filteredAccounts = useMemo(() => {
    return accounts.filter((acc) => {
      if (typeFilter !== 'all' && acc.type !== typeFilter) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchesEmail = acc.email.toLowerCase().includes(q);
        const matchesName = acc.name?.toLowerCase().includes(q);
        const matchesProvider = acc.provider?.toLowerCase().includes(q);
        const assignedNames = (acc.assigned_user_ids || [])
          .map((uid) => colleagues.find((c) => c.id === uid)?.full_name?.toLowerCase())
          .filter(Boolean)
          .join(' ');
        const matchesUser = assignedNames.includes(q);
        return matchesEmail || matchesName || matchesProvider || matchesUser;
      }
      return true;
    });
  }, [accounts, typeFilter, searchQuery, colleagues]);

  // the mailbox that is open below (the panel opens the first readable one by itself)
  const usable = accounts.filter((a) => a.can_use !== false);
  const openBoxId = (usable.find((a) => a.id === boxId) ?? usable.find((a) => a.type !== 'sending') ?? usable[0])?.id;
  const iconBtn = 'inline-flex h-7 min-w-[1.75rem] items-center justify-center rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50';

  const canManage = isSuperAdmin || isCompanyAdmin || callerPerms.can_connect_sending || callerPerms.can_connect_receiving;

  return (
    <div className="min-h-full space-y-2.5 bg-[#f8fbff] p-2.5 font-sans text-slate-800 sm:p-3">
      {/* The connected mail IDs: one slim block, so the mailbox below gets the screen */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs" data-testid="mail-ids">
        <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
          <h1 className="flex shrink-0 items-center gap-1.5 text-sm font-black text-slate-900"><Mail className="h-4 w-4 text-blue-600" />Email Integration</h1>
          <span className="shrink-0 text-[11px] text-slate-500">{accounts.length} mail ID{accounts.length === 1 ? '' : 's'}</span>
          <div className="relative min-w-[9rem] flex-1 sm:max-w-[16rem]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input type="text" placeholder="Search mail ID or user" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
              className="h-7 w-full rounded-lg border border-slate-200 bg-white !pl-8 pr-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none" />
          </div>
          <div className="flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100 p-0.5">
            {([['all', 'All'], ['both', 'Send & Receive'], ['sending', 'Sending'], ['receiving', 'Receiving']] as const).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setTypeFilter(id)}
                className={`whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold ${typeFilter === id ? 'bg-blue-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}>{label}</button>
            ))}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <button type="button" onClick={loadData} disabled={loading} title="Refresh" aria-label="Refresh" className={iconBtn}><RefreshCw className={`h-3.5 w-3.5 text-blue-600 ${loading ? 'animate-spin' : ''}`} /></button>
            {canManage && (
              <button type="button" onClick={() => handleOpenConnect()} className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg bg-blue-600 px-2.5 text-xs font-bold text-white hover:bg-blue-500"><Plus className="h-3.5 w-3.5" />Connect Mail ID</button>
            )}
          </div>
        </div>

        {feedback && (
          <div className={`flex items-center gap-2 border-t px-3 py-1 text-xs font-medium ${feedback.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
            {feedback.type === 'success' ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600" />}
            <span className="min-w-0 flex-1 break-words">{feedback.message}</span>
            <button type="button" onClick={() => setFeedback(null)} aria-label="Close message" className="shrink-0 p-0.5 opacity-70 hover:opacity-100"><X className="h-3.5 w-3.5" /></button>
          </div>
        )}

        {filteredAccounts.length === 0 ? (
          <p className="border-t border-slate-100 px-3 py-3 text-center text-xs text-slate-500">
            {loading ? 'Loading…' : accounts.length ? 'No mail ID matches your search.' : 'No mail ID is connected yet. Press "Connect Mail ID" to add your Gmail, Outlook, Zoho or company mail.'}
          </p>
        ) : (
          <div className="max-h-[40vh] divide-y divide-slate-100 overflow-y-auto border-t border-slate-100 md:max-h-[114px]">
            {filteredAccounts.map((acc) => {
              const names = (acc.assigned_user_ids || []).map((id) => colleagues.find((x) => x.id === id)).filter(Boolean).map((x) => x!.full_name || x!.email);
              const people = acc.is_shared ? 'All users' : !names.length ? 'No users yet' : names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
              const isOpen = acc.id === openBoxId;
              return (
                <div key={acc.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1 text-xs ${isOpen ? 'bg-blue-50' : 'hover:bg-slate-50'}`}>
                  <span className="flex min-w-0 basis-full items-center gap-2 md:basis-0 md:grow" title={acc.name || acc.email}>
                    <span className={`h-2 w-2 shrink-0 rounded-full ${acc.last_error ? 'bg-red-500' : 'bg-emerald-500'}`} title={acc.last_error || 'Connected'} />
                    <b className="truncate text-slate-900">{acc.email}</b>
                    <span className="shrink-0 text-[11px] text-slate-500">{acc.type === 'both' ? 'Send & Receive' : acc.type === 'sending' ? 'Sending only' : 'Receiving only'}</span>
                  </span>
                  {canManage ? (
                    <button type="button" onClick={() => handleOpenAssignModal(acc)} title={`Who can use it: ${acc.is_shared ? 'all users' : names.join(', ') || 'nobody yet'}. Press to change.`} className={`${iconBtn} max-w-[16rem] gap-1 px-2`}>
                      <Users className="h-3.5 w-3.5 shrink-0 text-blue-600" /><span className="truncate">{people}</span><ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
                    </button>
                  ) : <span className="max-w-[16rem] truncate text-slate-600">{people}</span>}
                  <span className="ml-auto flex items-center gap-1 md:ml-0">
                    {acc.type !== 'receiving' && (
                      <button type="button" disabled={testingId === `${acc.id}-smtp`} onClick={() => handleTestAccount(acc, 'smtp')} title="Test sending (SMTP)" aria-label="Test sending" className={iconBtn}>
                        {testingId === `${acc.id}-smtp` ? <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" /> : <Server className="h-3.5 w-3.5" />}
                      </button>
                    )}
                    {acc.type !== 'sending' && (
                      <button type="button" disabled={testingId === `${acc.id}-imap`} onClick={() => handleTestAccount(acc, 'imap')} title="Test receiving (IMAP)" aria-label="Test receiving" className={iconBtn}>
                        {testingId === `${acc.id}-imap` ? <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" /> : <Inbox className="h-3.5 w-3.5" />}
                      </button>
                    )}
                    {canManage && <>
                      <button type="button" onClick={() => handleOpenConnect(acc)} title="Edit connection" aria-label="Edit connection" className={iconBtn}><Edit2 className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => handleDeleteAccount(acc.id, acc.email)} title="Disconnect mail ID" aria-label="Disconnect mail ID" className={`${iconBtn} hover:!text-red-600`}><Trash2 className="h-3.5 w-3.5" /></button>
                    </>}
                    {acc.can_use !== false && (
                      <button type="button" onClick={() => openBox(acc.id)} className={`ml-1 inline-flex h-7 w-[5.5rem] items-center justify-center gap-1 rounded-lg text-[11px] font-bold ${isOpen ? 'border border-blue-300 bg-white text-blue-700' : 'bg-blue-600 text-white hover:bg-blue-500'}`}>
                        {isOpen ? 'Opened' : 'Open mail'}
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* The mailbox itself: received mail, sent mail, new mail */}
      <div ref={boxRef} className="scroll-mt-2">
        <MailboxPanel accounts={accounts} selectedId={boxId} onSelect={setBoxId} />
      </div>

      {/* ========================================================================= */}
      {/* DIRECT USER ASSIGNMENT MODAL ("stright to that selecting the users")      */}
      {/* ========================================================================= */}
      {assignModalAccount && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingAssignment) setAssignModalAccount(null);
          }}
        >
          <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[85vh] animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center font-bold">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Select Users for Mail ID
                  </h3>
                  <p className="text-xs text-slate-500 font-mono truncate max-w-xs">
                    {assignModalAccount.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={savingAssignment}
                onClick={() => setAssignModalAccount(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <MailUsersPicker
                value={{ shared: assignIsShared, ids: assignUserIds, rules: assignRules, access: assignAccess }}
                onChange={(v) => { setAssignIsShared(v.shared); setAssignUserIds(v.ids); setAssignRules(v.rules || {}); setAssignAccess(v.access || {}); }}
                colleagues={colleagues}
                myId={profile?.id || ''}
                companyName={company?.company_name}
                domains={assignDomains || []}
                domainsLoading={assignDomains === null}
              />
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-100 flex items-center justify-end gap-2 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={savingAssignment}
                onClick={() => setAssignModalAccount(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingAssignment || !mailUsersReady({ shared: assignIsShared, ids: assignUserIds })}
                onClick={handleSaveUserAssignment}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-sm shadow-blue-500/20 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {savingAssignment ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Save User Assignment</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* CONNECT NEW / EDIT MAIL ID MODAL (Opened by Top Adding Button)             */}
      {/* ========================================================================= */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget && !connecting) setModalOpen(false);
          }}
        >
          <div className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center font-bold">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {editingAccount ? 'Edit Connected Mail ID' : 'Connect New Mail ID'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Integrate your company mailbox with automated live SMTP/IMAP verification.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={connecting}
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form Body */}
            <form onSubmit={handleSaveConnection} className="flex flex-col flex-1 overflow-hidden">
              <div className="p-6 space-y-5 overflow-y-auto flex-1">
                {/* 1. Provider Cards */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2 font-mono">
                    Select Email Provider
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {(
                      [
                        { id: 'gmail', label: 'Gmail / Google', icon: 'Google' },
                        { id: 'outlook', label: 'Outlook / M365', icon: 'Microsoft' },
                        { id: 'zoho', label: 'Zoho Mail', icon: 'Zoho' },
                        { id: 'other', label: 'Custom / Other', icon: 'SMTP/IMAP' },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => selectProvider(p.id)}
                        className={`p-3 rounded-xl border text-center transition-all cursor-pointer ${
                          connProvider === p.id
                            ? 'bg-blue-50 border-blue-600 text-blue-700 font-bold ring-2 ring-blue-100 shadow-xs'
                            : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-bold">{p.label}</div>
                      </button>
                    ))}
                  </div>

                  {/* Provider Guide Hint */}
                  <div className="mt-2.5 p-3 rounded-xl bg-blue-50/70 border border-blue-100 text-[11px] text-blue-900 flex items-start gap-2">
                    <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                    <div className="leading-relaxed">
                      <span>{PROVIDER_PRESETS[connProvider].guide}</span>
                      {PROVIDER_PRESETS[connProvider].guideUrl && (
                        <a
                          href={PROVIDER_PRESETS[connProvider].guideUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-bold text-blue-700 hover:underline ml-1"
                        >
                          <span>Generate Password</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {/* 2. Mailbox Credentials */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Email Address <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      placeholder="e.g. sales@yourcompany.com"
                      value={connEmail}
                      onChange={(e) => setConnEmail(e.target.value)}
                      className="w-full px-3.5 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      App Password / Password {editingAccount && <span className="text-slate-400 font-normal">(Leave blank to keep current)</span>}
                    </label>
                    <input
                      type="password"
                      required={!editingAccount}
                      placeholder={PROVIDER_PRESETS[connProvider].pwHint}
                      value={connPass}
                      onChange={(e) => setConnPass(e.target.value)}
                      className="w-full px-3.5 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {/* 3. Display Name & Capabilities */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      From Display Name
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Argus Sales & Invoicing"
                      value={connFromName}
                      onChange={(e) => setConnFromName(e.target.value)}
                      className="w-full px-3.5 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Mailbox Mode
                    </label>
                    <select
                      value={connType}
                      onChange={(e) => setConnType(e.target.value as MailIntegrationType)}
                      className="w-full px-3.5 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="both">Send &amp; Receive (SMTP + IMAP) — Recommended</option>
                      <option value="sending">Sending Only (SMTP Outbound)</option>
                      <option value="receiving">Receiving Only (IMAP Inbound)</option>
                    </select>
                  </div>
                </div>

                {/* 4. Supported Users (Selecting the Users Directly in Setup) */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 uppercase tracking-wider font-mono">
                      Who can use this mail ID?
                    </span>
                  </div>

                  <MailUsersPicker
                    value={{ shared: connIsShared, ids: connAssignedUsers }}
                    onChange={(v) => { setConnIsShared(v.shared); setConnAssignedUsers(v.ids); }}
                    colleagues={colleagues}
                    myId={profile?.id || ''}
                    companyName={company?.company_name}
                  />
                </div>

                {/* 5. Toggle Advanced Server Settings (SMTP / IMAP hosts) */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowAdvancedSettings(!showAdvancedSettings)}
                    className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
                  >
                    <span>{showAdvancedSettings ? '− Hide' : '+ Show'} Advanced Server Settings (Host/Port)</span>
                  </button>

                  {showAdvancedSettings && (
                    <div className="mt-3 p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">SMTP Outbound Host</label>
                        <input
                          type="text"
                          value={connSmtpHost}
                          onChange={(e) => setConnSmtpHost(e.target.value)}
                          className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">SMTP Port</label>
                        <input
                          type="text"
                          value={connSmtpPort}
                          onChange={(e) => setConnSmtpPort(e.target.value)}
                          className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">IMAP Inbound Host</label>
                        <input
                          type="text"
                          value={connImapHost}
                          onChange={(e) => setConnImapHost(e.target.value)}
                          className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">IMAP Port</label>
                        <input
                          type="text"
                          value={connImapPort}
                          onChange={(e) => setConnImapPort(e.target.value)}
                          className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Modal Footer (an error also shows here: the page banner is hidden behind this popup) */}
              {feedback?.type === 'error' && (
                <div role="alert" className="mx-4 mt-3 px-3 py-2 rounded-lg border border-red-200 bg-red-50 text-[11px] font-semibold text-red-700 shrink-0">
                  {feedback.message}
                </div>
              )}
              <div className="p-4 border-t border-slate-100 flex items-center justify-end gap-2.5 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={connecting || !mailUsersReady({ shared: connIsShared, ids: connAssignedUsers })}
                  className="px-5 py-2.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-500/25 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {connecting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying &amp; Connecting...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      <span>{editingAccount ? 'Save Changes' : 'Connect Mail ID'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
