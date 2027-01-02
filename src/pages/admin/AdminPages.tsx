import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, Edit, Edit2, Trash2, Users as UsersIcon, Building2, ShieldCheck, Settings as SettingsIcon, FileText, ChevronDown, ChevronRight, Search, Lock, KeyRound, Plus, Download, Upload, Power, Briefcase, CheckSquare, Square, Check, X, Layers, SlidersHorizontal, CheckCircle2, AlertCircle, Handshake, Sparkles, Package } from 'lucide-react';
import { fetchJobDescriptions, createJobDescription, EMPTY_JD, type JobDescription } from '@/lib/jdBuild';
import { fetchUserJdMap, saveUserJd, getUserJdId } from '@/lib/userJd';
import { JobDescriptionModal, JobDescriptionViewModal, JobDescriptionFormFields, toDraft, fromDraft, type JdDraft } from '@/components/admin/JobDescriptionModal';
import { CompanyMenuSelector, AccessPackagesPanel } from '@/components/admin/CompanyMenuSelector';
import { SupportAccessLog } from './SupportAccessLog';
import { ATTENDANCE_LINKED_MODULES, NEVER_OFF, RETAIL_LINKED_MODULES, fetchDisabledModules, fetchPlanOff, setModuleOff } from '@/lib/moduleSwitches';
import { fetchAccessPackages, saveAccessPackage, getAvailableRetailCategories, RETAIL_COMPANY_CATEGORY_IDS, type AccessPackage } from '@/lib/accessPackages';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Badge, Button, StatCard } from '@/components/ui/Card';
import { Modal, FormField, inputClass } from '@/components/ui/Modal';
import { supabase } from '@/lib/supabase';
import { exportCsv } from '@/lib/reportExport';
import { todayISO } from '@/lib/format';
import { useAuth, type ErpRole } from '@/contexts/AuthContext';
import { useHeaderKpis } from '@/contexts/HeaderKpiContext';
import { isTauri } from '@/lib/desktop/isTauri';
import { UpdatesSettingsPage } from '@/components/desktop/UpdatesSettingsPage';
import { DocumentProfilePage } from '@/pages/quotation/CompanyProfilePage';
import { ProfilesCreatedPanel } from '@/pages/admin/ProfilesCreatedPanel';
import { RetailRolesPanel } from '@/pages/admin/RetailRolesPanel';
import {
  ADMIN_RESERVED_MODULES, COMPANY_MODULES, MODULE_CATALOG, subModulesOf, withSubMenus, withSubsAfterHeading, PERM_CATEGORIES, PLATFORM_MODULE_KEYS, SUPPORT_BLOCKED_MODULES, VISIBLE_MODULES,
  emptyMatrix, fullMatrix, matrixToPayload, rowsToMatrix,
  type PermAction, type PermMatrix,
} from '@/config/permissions';
import { MENU_CATALOG } from '@/retail/menuCatalog';
import type { FromEmployee, PeopleLink } from '@/lib/peopleLink';
import { EmployeeDirectoryPage } from '@/modules/ai-attendance/pages/EmployeeDirectoryPage';
import '@/modules/ai-attendance/styles/exactAttendance.css';
import { api as retailApi } from '@/retail/api';

// ---------------------------------------------------------------------------------------
// Users and companies are read through RLS and written ONLY through the erp_save_user /
// erp_save_company database functions, which enforce every role and company rule.
// The checks in this file just keep the UI from offering actions that would be refused.
// ---------------------------------------------------------------------------------------

interface CompanyRow {
  id: string;
  company_name: string;
  code: string | null;
  status: 'Active' | 'Inactive';
  created_at: string;
}

interface UserRow {
  id: string;
  email: string;
  full_name: string;
  role: ErpRole;
  status: 'Active' | 'Inactive';
  company_id: string | null;
  last_login_at: string | null;
  created_at: string;
  company_name: string;
  mobile?: string | null;
  retail_role?: string | null;
  support_read_only?: boolean;
  /** shown as "Sales": a User in every other way (20270122000000_sales_role.sql) */
  is_sales?: boolean;
}

/** A Retail Store role (sales partner tier, content writer, finance...), kept by the Retail Store backend. */
interface RetailRole { id: string; name: string; category?: string; markupPct?: number; requireTerms?: boolean; terms?: string; active?: boolean }

const ROLE_LABELS: Record<ErpRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  COMPANY_ADMIN: 'Company Admin',
  USER: 'User',
  SUPPORT: 'Support team',
};
const roleName = (u: { role: ErpRole; is_sales?: boolean }) => (u.role === 'USER' && u.is_sales ? 'Sales' : ROLE_LABELS[u.role] ?? u.role);

/** Super Admin and support team accounts have no company of their own. */
const spansCompanies = (role: ErpRole) => role === 'SUPER_ADMIN' || role === 'SUPPORT';

const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

function useCompanies() {
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('companies').select('id, company_name, code, status, created_at').order('company_name');
    if (error) console.error('Failed to load companies:', error);
    setCompanies((data as CompanyRow[]) || []);
  }, []);
  useEffect(() => { load(); }, [load]);
  return { companies, reload: load };
}

// Retail sales partners: a partner is its own company (its BI users see only it) linked to the main company whose Retail Store it sells from.
type PartnerType = 'regional' | 'channel' | 'referral';
interface PartnerLink { id: string; partner_of: string | null; partner_type: PartnerType | null; partner_parent_id: string | null }
const PARTNER_TYPES: { id: PartnerType; label: string; under: string }[] = [
  { id: 'regional', label: 'Regional Partner', under: 'Comes directly under the main company. Can have Channel and Referral partners under it.' },
  { id: 'channel', label: 'Channel Partner', under: 'Comes under a Regional partner, or directly under the main company. Can have Referral partners under it.' },
  { id: 'referral', label: 'Referral Partner', under: 'Comes under a Channel or Regional partner, or directly under the main company.' },
];
const partnerLabel = (t: PartnerType | null | undefined) => PARTNER_TYPES.find((x) => x.id === t)?.label || 'Partner';
/** Which partner types may be the one above a partner of type t */
const PARENT_TYPES: Record<PartnerType, PartnerType[]> = { regional: [], channel: ['regional'], referral: ['regional', 'channel'] };

function usePartnerLinks() {
  const [links, setLinks] = useState<Map<string, PartnerLink>>(new Map());
  const [ready, setReady] = useState(false);   // false = the partner columns do not exist yet (migration not applied)
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('companies').select('id, partner_of, partner_type, partner_parent_id');
    if (error) { setReady(false); setLinks(new Map()); return; }
    setReady(true);
    setLinks(new Map(((data as PartnerLink[]) || []).map((l) => [l.id, l])));
  }, []);
  useEffect(() => { load(); }, [load]);
  return { links, linksReady: ready, reloadLinks: load };
}

/** The partners of a main company as a tree: Regional > Channel > Referral */
function PartnerTree({ mainId, links, companies, onOpen }: { mainId: string; links: Map<string, PartnerLink>; companies: CompanyRow[]; onOpen: (id: string) => void }) {
  const name = (id: string) => companies.find((c) => c.id === id)?.company_name || '—';
  const partners = [...links.values()].filter((l) => l.partner_of === mainId);
  const order: Record<string, number> = { regional: 1, channel: 2, referral: 3 };
  const kids = (parent: string | null) => partners.filter((l) => (l.partner_parent_id || null) === parent)
    .sort((a, b) => (order[a.partner_type || ''] - order[b.partner_type || '']) || name(a.id).localeCompare(name(b.id)));
  const tone: Record<string, string> = { regional: 'bg-indigo-50 text-indigo-700 border-indigo-200', channel: 'bg-sky-50 text-sky-700 border-sky-200', referral: 'bg-amber-50 text-amber-700 border-amber-200' };
  const branch = (parent: string | null, depth: number): JSX.Element | null => {
    const list = kids(parent);
    if (!list.length) return null;
    return (
      <ul className={depth ? 'ml-5 border-l border-slate-200 pl-3 space-y-1.5 mt-1.5' : 'space-y-1.5'}>
        {list.map((l) => (
          <li key={l.id}>
            <button type="button" onClick={() => onOpen(l.id)} className="inline-flex items-center gap-2 text-sm text-slate-800 hover:text-brand-600">
              <span className={`text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded border ${tone[l.partner_type || ''] || ''}`}>{partnerLabel(l.partner_type)}</span>
              <span className="font-medium">{name(l.id)}</span>
            </button>
            {branch(l.id, depth + 1)}
          </li>
        ))}
      </ul>
    );
  };
  if (!partners.length) return <p className="text-sm text-slate-500 bg-white border border-slate-200 rounded-xl px-4 py-6 text-center">No retail partners yet. Create a company for the partner, then in Edit company tick “This company is a Retail sales partner”.</p>;
  return <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">{branch(null, 0)}</div>;
}

// ======================================================================================
// User Management
// ======================================================================================

const emptyUserForm = { id: null as string | null, full_name: '', email: '', role: 'USER' as ErpRole, status: 'Active' as 'Active' | 'Inactive', company_id: '', mobile: '', retail_role: '', terms: false, support_read_only: false, is_sales: false,
  // demo access ('' = follow the company setting, 'none' = no demo, or a demo company id), changes allowed, demo menus (null = same as their account)
  demo_choice: '', demo_edit: false, demo_menus: null as string[] | null,
  // name and mobile are kept in the employee entry: not asked again here
  from_employee: false };

/**
 * people: the Users page without its own table. Its forms, checks and dialogs stay here; the list is the employee
 * directory, which shows each person once (employee details and sign-in together). main: the company's own page (Super
 * Admins also see the Super Admin and support accounts there, and the support access log).
 */
export function UsersPage({ embeddedCompanyId, people }: { embeddedCompanyId?: string; people?: { render: (link: PeopleLink) => ReactNode; main?: boolean } } = {}) {
  const navigate = useNavigate();
  const { profile, company, isSuperAdmin, isCompanyAdmin, retailEnabled } = useAuth();
  const [searchParams] = useSearchParams();
  const { companies } = useCompanies();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [companyFilter, setCompanyFilter] = useState<string>(() => embeddedCompanyId ?? searchParams.get('company') ?? company?.id ?? '');
  const [form, setForm] = useState(emptyUserForm);
  // demo companies (20261207000000_demo_access.sql); ready = false until that update has run
  const [demoInfo, setDemoInfo] = useState<{ ready: boolean; list: { id: string; company_name: string; is_demo: boolean }[]; byCompany: Map<string, string> }>({ ready: false, list: [], byCompany: new Map() });
  const [demoMenuFind, setDemoMenuFind] = useState('');
  useEffect(() => {
    if (!isSuperAdmin) return;
    void supabase.from('companies').select('id, company_name, is_demo, demo_company_id').order('company_name').then(({ data, error }) => {
      if (error) return;
      const rows = (data ?? []) as { id: string; company_name: string; is_demo: boolean; demo_company_id: string | null }[];
      setDemoInfo({ ready: true, list: [...rows.filter((r) => r.is_demo), ...rows.filter((r) => !r.is_demo)], byCompany: new Map(rows.filter((r) => r.demo_company_id).map((r) => [r.id, r.demo_company_id as string])) });
    });
  }, [isSuperAdmin]);
  const [showForm, setShowForm] = useState(false);
  const [viewing, setViewing] = useState<UserRow | null>(null);
  const [toDelete, setToDelete] = useState<UserRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [retailRoles, setRetailRoles] = useState<RetailRole[]>([]);
  const [showRoles, setShowRoles] = useState(false);
  const [companyRetailMap, setCompanyRetailMap] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!isSuperAdmin) return;
    let live = true;
    supabase.from('companies').select('id, retail_enabled').then(({ data, error }) => {
      if (!live || error || !data) return;
      const map: Record<string, boolean> = {};
      (data as any[]).forEach((c) => { map[c.id] = c.retail_enabled !== false; });
      setCompanyRetailMap(map);
    });
    return () => { live = false; };
  }, [isSuperAdmin]);

  const effectiveCompanyId = embeddedCompanyId || companyFilter || (!isSuperAdmin ? (company?.id ?? '') : '');
  const showRetailHeader = isSuperAdmin
    ? (effectiveCompanyId ? companyRetailMap[effectiveCompanyId] !== false : true)
    : retailEnabled;
  const showRetailInForm = isSuperAdmin
    ? (form.company_id ? companyRetailMap[form.company_id] !== false : true)
    : retailEnabled;

  const loadRetailRoles = useCallback(async () => {
    if (!isSuperAdmin && !retailEnabled) { setRetailRoles([]); return; }
    const keep = (rows: RetailRole[]) => (rows || []).filter(x => x.id !== 'super_admin' && x.id !== 'company_admin' && x.active !== false);
    const { data, error } = await supabase.from('retail_roles').select('id, name, category, markup_pct, require_terms, terms, active').order('name');
    if (!error && data && data.length) {
      setRetailRoles(keep((data as any[]).map(x => ({ id: x.id, name: x.name, category: x.category, markupPct: Number(x.markup_pct) || 0, requireTerms: !!x.require_terms, terms: x.terms, active: x.active }))));
      return;
    }
    // table not created yet / still empty: the roles held by the Retail Store
    retailApi.get('/api/roles').then((rows: RetailRole[]) => setRetailRoles(keep(rows))).catch(() => setRetailRoles([]));
  }, [isSuperAdmin, retailEnabled]);
  useEffect(() => { void loadRetailRoles(); }, [loadRetailRoles]);

  // Job Description state
  const [allJds, setAllJds] = useState<JobDescription[]>([]);
  const [userJdMap, setUserJdMap] = useState<Record<string, string>>({});
  const [selectedJdId, setSelectedJdId] = useState<string | null>(null);
  const [showJdFormInline, setShowJdFormInline] = useState(false);
  const [jdDraft, setJdDraft] = useState<JdDraft>(() => toDraft(EMPTY_JD));
  const [showJdModal, setShowJdModal] = useState(false);
  const [editingJdForModal, setEditingJdForModal] = useState<JobDescription | 'new' | null>(null);
  const [viewingJd, setViewingJd] = useState<JobDescription | null>(null);
  const [targetUserForJd, setTargetUserForJd] = useState<UserRow | null>(null);

  const [salesReady, setSalesReady] = useState(false); // the "Sales" role is offered once its SQL has been run
  const loadUsers = useCallback(async () => {
    setLoading(true);
    const [usersRes, jdsRes, mapRes] = await Promise.all([
      supabase
        .from('company_users')
        .select('id, email, full_name, role, status, company_id, last_login_at, created_at, companies!company_users_company_id_fkey(company_name)')
        .order('created_at', { ascending: false }),
      fetchJobDescriptions().catch(() => []),
      fetchUserJdMap().catch(() => ({})),
    ]);
    if (usersRes.error) console.error('Failed to load users:', usersRes.error);
    // mobile + Retail Store role live in extra columns; a failed read (migration not applied yet) just leaves them empty
    const extra = await supabase.from('company_users').select('id, mobile, retail_role');
    const extraById = new Map(((extra.error ? [] : extra.data) as any[]).map(x => [x.id, x]));
    // View only for support team members (column added by 20261205000000_support_team.sql)
    const sup = await supabase.from('company_users').select('id, support_read_only').eq('role', 'SUPPORT');
    const roById = new Map(((sup.error ? [] : sup.data) as any[]).map(x => [x.id, !!x.support_read_only]));
    const sales = await supabase.from('company_users').select('id').eq('is_sales', true);
    const salesIds = new Set(((sales.error ? [] : sales.data) as any[]).map(x => x.id));
    setSalesReady(!sales.error);
    setUsers(((usersRes.data as any[]) || []).map(u => ({ ...u, is_sales: salesIds.has(u.id), mobile: extraById.get(u.id)?.mobile ?? null, retail_role: extraById.get(u.id)?.retail_role ?? null, support_read_only: roById.get(u.id) ?? false, company_name: u.companies?.company_name ?? (u.role === 'SUPER_ADMIN' ? 'All companies' : u.role === 'SUPPORT' ? 'Companies open to support' : '—') })));
    setAllJds(jdsRes);
    setUserJdMap(mapRes);
    setLoading(false);
  }, []);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  const visibleUsers = useMemo(
    () => (embeddedCompanyId ? users.filter(u => u.company_id === embeddedCompanyId || (!!people?.main && isSuperAdmin && spansCompanies(u.role)))
      : isSuperAdmin && companyFilter ? users.filter(u => u.company_id === companyFilter || spansCompanies(u.role)) : users),
    [users, companyFilter, isSuperAdmin, embeddedCompanyId, people?.main],
  );

  // A Super Admin may edit anyone except themselves (self-edit stays blocked
  // so nobody can accidentally remove their own Super Admin access).
  const canEdit = (u: UserRow) =>
    u.id !== profile?.id && (isSuperAdmin || (isCompanyAdmin && !spansCompanies(u.role) && u.company_id === profile?.company_id));

  const openCreate = (from?: FromEmployee) => {
    const emp = from && 'full_name' in from ? from : undefined;   // (a click event is not an employee)
    setForm({ ...emptyUserForm, company_id: isSuperAdmin ? embeddedCompanyId || companyFilter || company?.id || '' : profile?.company_id ?? '',
      ...(emp ? { full_name: emp.full_name, mobile: emp.mobile, email: emp.email, from_employee: true } : {}) });
    setSelectedJdId(null);
    setShowJdFormInline(false);
    setJdDraft(toDraft({ ...EMPTY_JD, title: '' }));
    setFormError(null);
    setShowForm(true);
  };

  const openEdit = (u: UserRow, from?: FromEmployee) => {
    setForm({ ...emptyUserForm, id: u.id, full_name: u.full_name, email: u.email, role: u.role, status: u.status, company_id: u.company_id ?? '', mobile: u.mobile ?? '', retail_role: u.retail_role ?? '', terms: false, support_read_only: !!u.support_read_only, is_sales: !!u.is_sales,
      ...(from ? { full_name: from.full_name || u.full_name, mobile: from.mobile || (u.mobile ?? ''), from_employee: true } : {}) });
    if (isSuperAdmin && demoInfo.ready) {
      void supabase.from('company_users').select('demo_company_id, demo_blocked, demo_read_only, demo_modules').eq('id', u.id).maybeSingle().then(({ data }) => {
        const d = data as { demo_company_id: string | null; demo_blocked: boolean; demo_read_only: boolean; demo_modules: string[] | null } | null;
        if (d) setForm((f) => (f.id === u.id ? { ...f, demo_choice: d.demo_blocked ? 'none' : (d.demo_company_id ?? ''), demo_edit: d.demo_read_only === false, demo_menus: d.demo_modules } : f));
      });
    }
    const currentJdId = getUserJdId(userJdMap, u);
    setSelectedJdId(currentJdId);
    setShowJdFormInline(false);
    const existing = allJds.find(j => j.id === currentJdId);
    if (existing) {
      setJdDraft(toDraft(existing));
    } else {
      setJdDraft(toDraft({ ...EMPTY_JD, title: u.full_name ? `${u.full_name} - Role` : '' }));
    }
    setFormError(null);
    setShowForm(true);
  };

  const openAssignJdForUser = (u: UserRow) => {
    setTargetUserForJd(u);
    const currentJdId = getUserJdId(userJdMap, u);
    const existing = allJds.find(j => j.id === currentJdId);
    if (existing) {
      setEditingJdForModal(existing);
    } else {
      setEditingJdForModal('new');
    }
    setShowJdModal(true);
  };

  const handleJdSaved = async (savedJd: JobDescription) => {
    setAllJds(prev => {
      const exists = prev.some(j => j.id === savedJd.id);
      return exists ? prev.map(j => (j.id === savedJd.id ? savedJd : j)) : [savedJd, ...prev];
    });

    if (showForm) {
      setSelectedJdId(savedJd.id);
      setShowJdFormInline(false);
    }

    if (targetUserForJd) {
      await saveUserJd(targetUserForJd.id, targetUserForJd.email, savedJd.id, targetUserForJd.company_id);
      setUserJdMap(prev => ({
        ...prev,
        [targetUserForJd.id]: savedJd.id,
        [targetUserForJd.email.toLowerCase()]: savedJd.id,
      }));
      setTargetUserForJd(null);
    }
  };

  const save = async (next: typeof emptyUserForm) => {
    setSaving(true);
    setFormError(null);
    const { data: savedData, error } = await supabase.rpc('erp_save_user', {
      p_id: next.id,
      p_email: next.email,
      p_full_name: next.full_name,
      p_role: next.role,
      p_status: next.status,
      // Company Admins never choose a company: the database uses their own.
      // Super Admin accounts span all companies: no company is sent.
      p_company_id: isSuperAdmin && !spansCompanies(next.role) ? next.company_id || null : null,
    });
    if (error) {
      setSaving(false);
      setFormError(error.message);
      return { error: error.message, data: null };
    }
    // "Sales" or plain "User": the same access, another name
    if (salesReady && next.role === 'USER') {
      const uid = next.id || (savedData as any)?.id;
      const { error: sErr } = uid ? await supabase.rpc('erp_set_user_sales', { p_user_id: uid, p_sales: next.is_sales }) : { error: null };
      if (sErr) { setSaving(false); setFormError('The person was saved, but the Sales role was not: ' + sErr.message); await loadUsers(); return { error: sErr.message, data: savedData }; }
    }
    // support team: View only (Super Admin only)
    if (next.role === 'SUPPORT' && isSuperAdmin) {
      const sid = next.id || (savedData as any)?.id;
      const { error: roErr } = sid ? await supabase.rpc('erp_set_support_read_only', { p_user_id: sid, p_read_only: !!next.support_read_only }) : { error: null };
      if (roErr) { setSaving(false); setFormError('The person was saved, but View only was not: ' + roErr.message); await loadUsers(); return { error: roErr.message, data: savedData }; }
    }
    // demo access (Super Admin only)
    if (isSuperAdmin && demoInfo.ready && (next.role === 'USER' || next.role === 'COMPANY_ADMIN')) {
      const did = next.id || (savedData as any)?.id;
      const pickedCo = demoInfo.list.find((c) => c.id === next.demo_choice);
      if (pickedCo && !pickedCo.is_demo) {
        if (!confirm(`Make "${pickedCo.company_name}" a demo company?\n\nPeople you give demo access can then see its data (view only unless you allow changes). Choose this only for a company made for demos.`)) {
          setSaving(false); setFormError('The person was saved, but Demo access was not: choose a demo company.'); await loadUsers(); return { error: 'demo', data: savedData };
        }
        const { error: mErr } = await supabase.rpc('erp_set_company_demo', { p_company_id: pickedCo.id, p_is_demo: true, p_demo_company_id: null });
        if (mErr) { setSaving(false); setFormError('The person was saved, but Demo access was not: ' + mErr.message); await loadUsers(); return { error: mErr.message, data: savedData }; }
        setDemoInfo((d) => ({ ...d, list: d.list.map((c) => (c.id === pickedCo.id ? { ...c, is_demo: true } : c)) }));
      }
      const { error: dmErr } = did ? await supabase.rpc('erp_set_user_demo', {
        p_user_id: did, p_demo_company_id: next.demo_choice && next.demo_choice !== 'none' ? next.demo_choice : null,
        p_blocked: next.demo_choice === 'none', p_read_only: !next.demo_edit, p_modules: next.demo_menus,
      }) : { error: null };
      if (dmErr) { setSaving(false); setFormError('The person was saved, but Demo access was not: ' + dmErr.message); await loadUsers(); return { error: dmErr.message, data: savedData }; }
    }
    // Retail Store details (mobile, Retail Store role): saved with the user; a failure here never undoes the user itself
    const savedId = next.id || (savedData as any)?.id;
    const allowRetail = isSuperAdmin
      ? (next.company_id ? companyRetailMap[next.company_id] !== false : true)
      : retailEnabled;
    if (savedId) {
      const { error: dErr } = await supabase.rpc('erp_save_user_details', {
        p_id: savedId,
        p_data: { mobile: next.mobile, retail_role: allowRetail && next.role === 'USER' ? next.retail_role : '', terms_accepted: allowRetail ? (next.terms || undefined) : undefined },
      });
      if (dErr) console.warn('Could not save the mobile / Retail Store role (apply the company hub migration):', dErr.message);
    }
    // the person is also set up in the Retail Store right away (otherwise it happens on their first login)
    const retailRole = next.role === 'SUPPORT' ? '' : next.role === 'SUPER_ADMIN' ? 'super_admin' : next.role === 'COMPANY_ADMIN' ? 'company_admin' : next.retail_role;
    if (allowRetail && !next.id && retailRole) {
      const co = companies.find(c => c.id === (next.company_id || profile?.company_id));
      try {
        await retailApi.post('/api/users', {
          name: next.full_name || next.email.split('@')[0], email: next.email, mobile: next.mobile, role: retailRole,
          companyId: next.role === 'SUPER_ADMIN' ? null : (co?.code || co?.id), termsAccepted: next.terms || retailRoles.find(x => x.id === retailRole)?.requireTerms === false,
        });
      } catch { /* created on their first login instead */ }
    }
    setSaving(false);
    await loadUsers();
    return { error: null, data: savedData };
  };

  const handleSubmit = async () => {
    if (!form.email.trim()) { setFormError('Google account email is required'); return; }
    if (showRetailInForm && form.role === 'USER' && form.retail_role && retailRoles.find(x => x.id === form.retail_role)?.requireTerms && !form.terms && !form.id) { setFormError('Accept the sales terms for this Retail Store role'); return; }
    if (isSuperAdmin && !spansCompanies(form.role) && !form.company_id) { setFormError('Select a company'); return; }

    setSaving(true);
    setFormError(null);

    let effectiveJdId = selectedJdId;

    // If inline JD form was filled with a title, create the JD now
    if (showJdFormInline && !selectedJdId && jdDraft.title.trim()) {
      try {
        const createdJd = await createJobDescription(fromDraft(jdDraft));
        effectiveJdId = createdJd.id;
        setAllJds(prev => [createdJd, ...prev]);
      } catch (e) {
        setFormError(e instanceof Error ? e.message : 'Failed to save Job Description');
        setSaving(false);
        return;
      }
    }

    const res = await save(form);
    if (res.error) {
      setSaving(false);
      return;
    }

    const savedUserId = form.id || (res.data as any)?.id;
    const targetCompanyId = form.company_id || profile?.company_id || null;
    await saveUserJd(savedUserId, form.email, effectiveJdId, targetCompanyId);

    if (effectiveJdId) {
      setUserJdMap(prev => ({
        ...prev,
        [form.email.toLowerCase()]: effectiveJdId,
        ...(savedUserId ? { [savedUserId]: effectiveJdId } : {}),
      }));
    } else {
      setUserJdMap(prev => {
        const nextMap = { ...prev };
        delete nextMap[form.email.toLowerCase()];
        if (savedUserId) delete nextMap[savedUserId];
        return nextMap;
      });
    }

    setSaving(false);
    setShowForm(false);
    // a new user starts with no menus: open their menus right away (only the menus their company has are offered)
    if (!form.id && savedUserId && form.role === 'USER'
      && confirm(`${form.full_name || form.email} is saved.\n\nChoose the menus this person may use now? (Only the menus of their company are offered.)`)) {
      navigate(`/admin/access?user=${savedUserId}${targetCompanyId ? `&company=${targetCompanyId}` : ''}`);
    }
  };

  // Permanent: removes the BI user and their Google sign-in (erp_delete_user enforces who may do this).
  const confirmDeleteUser = async () => {
    if (!toDelete) return;
    setDeleting(true); setDeleteError(null);
    const { error } = await supabase.rpc('erp_delete_user', { p_id: toDelete.id });
    setDeleting(false);
    if (error) { setDeleteError(error.message); return; }
    setToDelete(null);
    await loadUsers();
  };

  const columns: Column<UserRow>[] = [
    { key: 'full_name', label: 'Name', sortable: true, render: (r) => (
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center text-xs font-bold text-slate-600">
          {(r.full_name || r.email).slice(0, 2).toUpperCase()}
        </div>
        <p className="font-medium text-slate-800">{r.full_name || <span className="text-slate-400 italic">Not signed in yet</span>}</p>
      </div>
    )},
    { key: 'email', label: 'Email', sortable: true, render: (r) => <span className="text-sm text-slate-600">{r.email}</span> },
    { key: 'company_name', label: 'Company', sortable: true, render: (r) => <span className="text-sm text-slate-600">{r.company_name}</span> },
    { key: 'role', label: 'Role', sortable: true, render: (r) => <Badge variant={r.role === 'USER' ? 'neutral' : 'brand'}>{roleName(r)}</Badge> },
    {
      key: 'jd',
      label: 'Job Description',
      sortable: true,
      render: (r) => {
        const jdId = getUserJdId(userJdMap, r);
        const jd = allJds.find(j => j.id === jdId);
        if (jd) {
          return (
            <button
              type="button"
              onClick={() => setViewingJd(jd)}
              title={`View ${jd.title} JD`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-orange-50 text-orange-700 border border-orange-200 hover:bg-orange-100 hover:border-orange-300 transition-all text-left group"
            >
              <Briefcase size={12} className="text-orange-600 shrink-0 group-hover:scale-110 transition-transform" />
              <span className="truncate max-w-[130px]">{jd.title}</span>
            </button>
          );
        }
        return canEdit(r) ? (
          <button
            type="button"
            onClick={() => openAssignJdForUser(r)}
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md border border-dashed border-orange-300 text-orange-600 bg-orange-50/40 hover:bg-orange-100/60 transition-colors"
            title="Create or assign Job Description"
          >
            <Plus size={11} /> Create JD
          </button>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        );
      }
    },
    { key: 'status', label: 'Status', sortable: true, render: (r) => <Badge variant={r.status === 'Active' ? 'success' : 'error'} dot>{r.status}</Badge> },
    { key: 'created_at', label: 'Created Date', sortable: true, render: (r) => <span className="text-xs text-slate-500">{formatDate(r.created_at)}</span> },
    {
      key: 'actions', label: 'Actions', align: 'center', render: (r) => (
        <div className="flex items-center justify-center gap-1">
          <button title="View" onClick={() => setViewing(r)} className="p-1.5 text-slate-400 hover:text-brand-600 hover:bg-brand-50 rounded transition-colors"><Eye size={15} /></button>
          <button
            title="Job Description"
            onClick={() => {
              const jdId = getUserJdId(userJdMap, r);
              const jd = allJds.find(j => j.id === jdId);
              if (jd) setViewingJd(jd);
              else openAssignJdForUser(r);
            }}
            className="p-1.5 text-slate-400 hover:text-orange-600 hover:bg-orange-50 rounded transition-colors"
          >
            <Briefcase size={15} />
          </button>
          {canEdit(r) && (
            <>
              <button title="Manage access" aria-label={`Manage access for ${r.email}`} onClick={() => navigate(`/admin/access?user=${r.id}${r.company_id ? `&company=${r.company_id}` : ''}`)} className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded transition-colors"><KeyRound size={15} /></button>
              <button title="Edit" onClick={() => openEdit(r)} className="p-1.5 text-slate-400 hover:text-brand-600 hover:bg-brand-50 rounded transition-colors"><Edit size={15} /></button>
              {r.id !== profile?.id && <button title="Delete user" aria-label={`Delete user ${r.email}`} onClick={() => { setDeleteError(null); setToDelete(r); }} className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"><Trash2 size={15} /></button>}
            </>
          )}
        </div>
      )
    },
  ];

  const roleOptions: ErpRole[] = isSuperAdmin ? ['SUPER_ADMIN', 'SUPPORT', 'COMPANY_ADMIN', 'USER'] : ['COMPANY_ADMIN', 'USER'];
  const ownCompanyName = companies.find(c => c.id === profile?.company_id)?.company_name ?? company?.company_name ?? '';

  const [search, setSearch] = useState('');

  const searchedUsers = useMemo(() => {
    if (!search.trim()) return visibleUsers;
    const q = search.toLowerCase();
    return visibleUsers.filter(u =>
      (u.full_name || '').toLowerCase().includes(q) ||
      (u.email || '').toLowerCase().includes(q) ||
      (u.role || '').toLowerCase().includes(q) || roleName(u).toLowerCase().includes(q) ||
      (u.company_name || '').toLowerCase().includes(q)
    );
  }, [visibleUsers, search]);

  const activeCount = visibleUsers.filter(u => u.status === 'Active').length;
  const inactiveCount = visibleUsers.filter(u => u.status !== 'Active').length;

  const handleExport = () => {
    if (searchedUsers.length === 0) return;
    exportCsv(`BI_Users_${todayISO()}`, [
      ['Full Name', 'Email', 'Company', 'Role', 'Status', 'Created Date'],
      ...searchedUsers.map(u => [
        u.full_name || '',
        u.email || '',
        u.company_name || '',
        roleName(u),
        u.status || '',
        formatDate(u.created_at),
      ]),
    ]);
  };

  const handleExportRef = useRef(handleExport);
  handleExportRef.current = handleExport;
  const openCreateRef = useRef(openCreate);
  openCreateRef.current = openCreate;

  const { setHeader, setTabActions, setHeaderCenter } = useHeaderKpis();

  useEffect(() => {
    if (embeddedCompanyId) return;   // inside a company's hub the toolbar is part of the page, not the top bar
    setHeader({ title: 'Employee and User Management' });
    setHeaderCenter(
      <div className="flex items-center gap-1.5">
        <div className="flex items-center gap-1 px-2 py-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs">
          <UsersIcon size={11} className="text-slate-600" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Total:</span>
          <span className="text-xs font-black text-slate-800 tabular-nums">{visibleUsers.length}</span>
        </div>
        <div className="flex items-center gap-1 px-2 py-0.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs">
          <UsersIcon size={11} className="text-emerald-600" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Active:</span>
          <span className="text-xs font-black text-emerald-900 tabular-nums">{activeCount}</span>
        </div>
        <div className="flex items-center gap-1 px-2 py-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs">
          <UsersIcon size={11} className="text-slate-500" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Inactive:</span>
          <span className="text-xs font-black text-slate-700 tabular-nums">{inactiveCount}</span>
        </div>
      </div>
    );
    setTabActions(
      <div className="flex items-center gap-2">
        {isSuperAdmin && (
          <select
            value={companyFilter}
            onChange={(e) => setCompanyFilter(e.target.value)}
            className="h-7 px-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md shadow-sm focus:outline-none focus:border-brand-500 max-w-[150px] truncate"
          >
            <option value="">All companies</option>
            {companies.map(c => <option key={c.id} value={c.id}>{c.company_name}</option>)}
          </select>
        )}
        <div className="relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search records..."
            className="h-7 w-32 xl:w-44 pl-7 pr-2 text-xs rounded-md border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-500/30 focus:border-brand-500 transition-all placeholder:text-slate-400"
          />
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={<Upload size={13} />}
          onClick={() => handleExportRef.current()}
          className="h-7 py-1 text-xs px-2.5 shadow-sm font-semibold"
        >
          EXPORT
        </Button>
        {(isSuperAdmin || isCompanyAdmin) && showRetailHeader && (
          <Button variant="secondary" size="sm" icon={<ShieldCheck size={13} />} onClick={() => setShowRoles(true)} className="h-7 py-1 text-xs px-2.5 shadow-sm font-semibold">
            RETAIL ROLES
          </Button>
        )}
        <Button
          onClick={() => openCreateRef.current()}
          icon={<Plus size={14} />}
          size="sm"
          className="h-7 py-1 text-xs px-2.5 shadow-sm"
        >
          Create User
        </Button>
      </div>
    );
    return () => {
      setHeader(null);
      setHeaderCenter(null);
      setTabActions(null);
    };
  }, [setHeader, setHeaderCenter, setTabActions, visibleUsers.length, activeCount, inactiveCount, isSuperAdmin, isCompanyAdmin, showRetailHeader, companyFilter, companies, search, embeddedCompanyId]);

  const link: PeopleLink | null = people ? {
    users: visibleUsers,
    loading,
    roleLabel: (u) => roleName(u as UserRow),
    jdTitle: (u) => allJds.find(j => j.id === getUserJdId(userJdMap, u as UserRow))?.title ?? null,
    canEdit: (u) => canEdit(u as UserRow),
    create: (from) => openCreate(from),
    edit: (u, from) => openEdit(u as UserRow, from),
    view: (u) => setViewing(u as UserRow),
    jd: (u) => { const jd = allJds.find(j => j.id === getUserJdId(userJdMap, u as UserRow)); if (jd) setViewingJd(jd); else openAssignJdForUser(u as UserRow); },
    access: (u) => navigate(`/admin/access?user=${u.id}${(u as UserRow).company_id ? `&company=${(u as UserRow).company_id}` : ''}`),
    remove: (u) => { setDeleteError(null); setToDelete(u as UserRow); },
    retailRoles: (isSuperAdmin || isCompanyAdmin) && showRetailHeader ? () => setShowRoles(true) : null,
  } : null;

  return (
    <div className={embeddedCompanyId ? 'space-y-2' : 'p-3 sm:p-4 lg:px-4 lg:pt-1.5 lg:pb-4 bg-grid min-h-full space-y-2'}>
      {isSuperAdmin && (!embeddedCompanyId || people?.main) && users.some(u => u.role === 'SUPPORT') && <SupportAccessLog />}
      {link && people!.render(link)}
      {embeddedCompanyId && !link && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500"><b className="text-slate-800">{visibleUsers.length}</b> users · <b className="text-emerald-700">{activeCount}</b> active</span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search users…" className="h-8 w-44 px-2.5 text-xs rounded-md border border-slate-200 bg-white focus:outline-none focus:ring-1 focus:ring-brand-500/30 focus:border-brand-500" />
            {(isSuperAdmin || isCompanyAdmin) && showRetailHeader && <Button variant="secondary" size="sm" icon={<ShieldCheck size={13} />} onClick={() => setShowRoles(true)} className="h-8 text-xs">RETAIL ROLES</Button>}
            <Button size="sm" icon={<Plus size={14} />} onClick={() => openCreate()} className="h-8 text-xs">Create User</Button>
          </div>
        </div>
      )}
      {!link && <><div className={embeddedCompanyId ? 'hidden' : 'lg:hidden'}>
        <PageHeader
          title="Employee and User Management"
          description={isSuperAdmin ? 'All Argus BI users across companies. Users sign in with their Google account — no passwords.' : `Users of ${ownCompanyName}. Users sign in with their Google account — no passwords.`}
          actions={isSuperAdmin ? (
            <select value={companyFilter} onChange={(e) => setCompanyFilter(e.target.value)} className={`${inputClass} w-56`}>
              <option value="">All companies</option>
              {companies.map(c => <option key={c.id} value={c.id}>{c.company_name}</option>)}
            </select>
          ) : undefined}
        />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
          <StatCard label="Total Users" value={visibleUsers.length.toString()} icon={<UsersIcon size={20} />} accent="brand" />
          <StatCard label="Active" value={activeCount.toString()} icon={<UsersIcon size={20} />} accent="success" />
          <StatCard label="Inactive" value={inactiveCount.toString()} icon={<UsersIcon size={20} />} accent="neutral" />
        </div>
      </div>
      <DataTable
        data={searchedUsers}
        columns={columns}
        searchKeys={['full_name', 'email', 'role', 'company_name']}
        onAdd={() => openCreate()}
        addLabel="Create User"
        emptyMessage={loading ? 'Loading…' : 'No users yet'}
        hideToolbar
      /></>}

      {showRetailHeader && <RetailRolesPanel open={showRoles} onClose={() => setShowRoles(false)} onChanged={() => void loadRetailRoles()} canEdit={isSuperAdmin} />}

      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title={form.id ? 'Edit User' : 'Create User'}
        subtitle="The user signs in with Continue with Google using this exact email address."
        size={showJdFormInline ? 'xl' : 'lg'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button onClick={handleSubmit} disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save Changes' : 'Create User'}</Button>
          </div>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {form.from_employee ? (
            <p className="md:col-span-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <b className="text-slate-800">{form.full_name || 'This employee'}</b>{form.mobile ? ` · ${form.mobile}` : ''} — name and mobile come from the employee details.
            </p>
          ) : (
            <FormField label="Full Name">
              <input className={inputClass} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} placeholder="e.g. Priya Sharma" />
            </FormField>
          )}
          <FormField label="Gmail / Google Account Email" required>
            <input className={inputClass} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@gmail.com" />
          </FormField>
          <FormField label="Company" required={!spansCompanies(form.role)}>
            {isSuperAdmin && form.role === 'SUPER_ADMIN' ? (
              <input className={`${inputClass} !bg-slate-100 !text-slate-500 cursor-not-allowed`} value="All companies" disabled title="Super Admin accounts span all companies" />
            ) : isSuperAdmin && form.role === 'SUPPORT' ? (
              <input className={`${inputClass} !bg-slate-100 !text-slate-500 cursor-not-allowed`} value="Every company not marked Hidden from support" disabled title="Hide a company from support in Company Management" />
            ) : isSuperAdmin ? (
              <select className={inputClass} value={form.company_id} onChange={(e) => setForm({ ...form, company_id: e.target.value })}>
                <option value="">Select company…</option>
                {companies.map(c => <option key={c.id} value={c.id}>{c.company_name}</option>)}
              </select>
            ) : (
              <input className={`${inputClass} !bg-slate-100 !text-slate-500 cursor-not-allowed`} value={ownCompanyName} disabled title="Users are always created in your own company" />
            )}
          </FormField>
          <FormField label="Role" required>
            <select className={inputClass} value={form.role === 'USER' && form.is_sales ? 'SALES' : form.role}
              onChange={(e) => setForm({ ...form, is_sales: e.target.value === 'SALES', role: e.target.value === 'SALES' ? 'USER' : e.target.value as ErpRole })} disabled={roleOptions.length === 1}>
              {roleOptions.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              {salesReady && <option value="SALES">Sales</option>}
            </select>
          </FormField>
          {isSuperAdmin && form.role === 'SUPPORT' && (
            <div className="sm:col-span-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
              <p className="font-bold">Support team</p>
              <p className="mt-0.5">Can switch between every company that is not marked <b>Hidden from support</b> in Company Management, to help with technical problems. Never sees the hidden companies, and never gets User Management, Access Management, Company Management, Settings, Audit Logs or Mail Integration. Every company they open is logged.</p>
              <label className="mt-2 flex items-center gap-2 font-semibold cursor-pointer">
                <input type="checkbox" checked={!!form.support_read_only} onChange={(e) => setForm({ ...form, support_read_only: e.target.checked })} />
                View only (can look and guide, but cannot create, change or delete anything)
              </label>
            </div>
          )}
          {isSuperAdmin && demoInfo.ready && (form.role === 'USER' || form.role === 'COMPANY_ADMIN') && (() => {
            const companyDemo = form.company_id ? demoInfo.byCompany.get(form.company_id) : undefined;
            const demoName = (id?: string) => demoInfo.list.find((c) => c.id === id)?.company_name;
            const effective = form.demo_choice === 'none' ? undefined : (form.demo_choice || companyDemo);
            const mods = VISIBLE_MODULES.filter((m) => m.key !== 'dashboard' && !SUPPORT_BLOCKED_MODULES.includes(m.key)
              && (!demoMenuFind.trim() || m.label.toLowerCase().includes(demoMenuFind.trim().toLowerCase())));
            const picked = new Set(form.demo_menus ?? []);
            return (
              <div className="sm:col-span-2 rounded-lg border border-violet-200 bg-violet-50/60 px-3 py-2.5 text-xs text-violet-950 space-y-2">
                <p className="font-bold flex items-center gap-1.5"><Sparkles size={13} className="text-violet-600" />Demo access (for reference)</p>
                <select className={inputClass} value={form.demo_choice} onChange={(e) => setForm({ ...form, demo_choice: e.target.value })}>
                  <option value="">Same as their company{companyDemo ? ` (${demoName(companyDemo) ?? 'demo'})` : ' (no demo)'}</option>
                  {demoInfo.list.some((c) => c.is_demo) && <optgroup label="Demo companies">{demoInfo.list.filter((c) => c.is_demo).map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}</optgroup>}
                  <optgroup label="Other companies (becomes a demo company)">{demoInfo.list.filter((c) => !c.is_demo && c.id !== form.company_id).map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}</optgroup>
                  <option value="none">No demo access</option>
                </select>
                {!demoInfo.list.some((c) => c.is_demo) && <p className="text-[11px] text-violet-800">Choose the demo company (e.g. "Demo"). When you save, it is marked as a demo company.</p>}
                {effective && (
                  <>
                    <p className="text-[11px] text-violet-800">They get an <b>Open demo</b> button at the top and see <b>{demoName(effective) ?? 'the demo'}</b>. Never the administration pages.</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      <label className="flex items-center gap-1.5 font-semibold cursor-pointer"><input type="radio" checked={form.demo_menus === null} onChange={() => setForm({ ...form, demo_menus: null })} />Same menus as their account</label>
                      <label className="flex items-center gap-1.5 font-semibold cursor-pointer"><input type="radio" checked={form.demo_menus !== null} onChange={() => setForm({ ...form, demo_menus: form.demo_menus ?? [] })} />Choose the demo menus</label>
                    </div>
                    {form.demo_menus !== null && (
                      <div className="rounded-md border border-violet-200 bg-white p-2 space-y-1.5">
                        <div className="flex items-center gap-2">
                          <input value={demoMenuFind} onChange={(e) => setDemoMenuFind(e.target.value)} placeholder="Find a menu" className="h-7 flex-1 rounded border border-slate-200 px-2 text-xs" />
                          <span className="text-[11px] text-slate-500 whitespace-nowrap">{picked.size} chosen</span>
                          <button type="button" onClick={() => setForm({ ...form, demo_menus: [] })} className="text-[11px] font-semibold text-slate-500 hover:text-rose-600">Clear</button>
                        </div>
                        <div className="max-h-48 overflow-y-auto space-y-1.5">
                          {PERM_CATEGORIES.map((cat) => {
                            const list = mods.filter((m) => m.category === cat);
                            if (!list.length) return null;
                            return (
                              <div key={cat}>
                                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{cat}</p>
                                <div className="grid sm:grid-cols-2 gap-x-3">
                                  {list.map((m) => (
                                    <label key={m.key} className="flex items-center gap-1.5 py-0.5 text-[11px] text-slate-700 cursor-pointer">
                                      <input type="checkbox" checked={picked.has(m.key)} onChange={() => { const n = new Set(picked); if (n.has(m.key)) n.delete(m.key); else n.add(m.key); setForm({ ...form, demo_menus: [...n] }); }} />
                                      {m.label}
                                    </label>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <p className="text-[10px] text-slate-400">Menus they also have in their own account keep the same rights; the others are view only.</p>
                      </div>
                    )}
                    <label className="flex items-center gap-2 font-semibold cursor-pointer">
                      <input type="checkbox" checked={form.demo_edit} onChange={(e) => setForm({ ...form, demo_edit: e.target.checked })} />
                      Can make changes in the demo (otherwise View only)
                    </label>
                  </>
                )}
              </div>
            );
          })()}
          {!form.from_employee && (
            <FormField label="Mobile Number">
              <input className={inputClass} value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} placeholder="Optional" />
            </FormField>
          )}
          {form.role === 'USER' && showRetailInForm && (
            <FormField label="Retail Store Role">
              <select className={inputClass} value={form.retail_role} onChange={(e) => setForm({ ...form, retail_role: e.target.value, terms: false })}>
                <option value="">No Retail Store access</option>
                {retailRoles.map(x => <option key={x.id} value={x.id}>{x.name}{typeof x.markupPct === 'number' && x.markupPct > 0 ? ` (+${x.markupPct}%)` : ''}</option>)}
              </select>
            </FormField>
          )}
          <FormField label="Status" required>
            <select className={inputClass} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as 'Active' | 'Inactive' })}>
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
          </FormField>
        </div>
        {form.role === 'USER' && showRetailInForm && retailRoles.find(x => x.id === form.retail_role)?.requireTerms && (
          <label className="mt-3 flex items-start gap-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.checked })} />
            <span><b>Sales terms accepted.</b> {retailRoles.find(x => x.id === form.retail_role)?.terms}</span>
          </label>
        )}

        {/* Job Description (JD) Section */}
        <div className="mt-5 pt-4 border-t border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <Briefcase size={14} className="text-orange-500" />
                Job Description (JD)
              </h4>
              <p className="text-[11px] text-slate-500">
                Configure role requirements, outcomes, responsibilities and KPIs for this user.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setEditingJdForModal('new');
                setShowJdModal(true);
              }}
              className="!text-orange-600 !border-orange-200 hover:!bg-orange-50 text-xs font-semibold"
            >
              <Plus size={13} /> Create New JD
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
            <FormField label="Assign Existing JD">
              <select
                className={inputClass}
                value={selectedJdId || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__NEW__') {
                    setEditingJdForModal('new');
                    setShowJdModal(true);
                  } else {
                    setSelectedJdId(val || null);
                  }
                }}
              >
                <option value="">-- No Job Description assigned --</option>
                <option value="__NEW__">➕ Create New Job Description...</option>
                {allJds.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title} {j.department ? `(${j.department})` : ''}
                  </option>
                ))}
              </select>
            </FormField>

            {(() => {
              const activeJd = allJds.find(j => j.id === selectedJdId);
              if (activeJd) {
                return (
                  <div className="flex flex-col justify-end">
                    <div className="flex items-center gap-2 p-2 rounded-lg bg-orange-50/80 border border-orange-200">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-orange-950 truncate">{activeJd.title}</p>
                        <p className="text-[10px] text-orange-700 truncate">
                          {[activeJd.department, activeJd.employment, activeJd.location].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setViewingJd(activeJd)}
                          title="View JD"
                          className="!h-7 !px-2 text-xs"
                        >
                          <Eye size={12} /> View
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setEditingJdForModal(activeJd);
                            setShowJdModal(true);
                          }}
                          title="Edit JD"
                          className="!h-7 !px-2 text-xs"
                        >
                          <Edit2 size={12} /> Edit
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setSelectedJdId(null)}
                          title="Remove assignment"
                          className="!h-7 !px-2 !text-red-600 hover:!bg-red-50 text-xs"
                        >
                          <Trash2 size={12} />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              }
              return (
                <div className="flex items-center pt-5">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-600 select-none">
                    <input
                      type="checkbox"
                      checked={showJdFormInline}
                      onChange={(e) => setShowJdFormInline(e.target.checked)}
                      className="rounded text-orange-600 focus:ring-orange-500"
                    />
                    <span>Fill JD form directly inside this user dialog</span>
                  </label>
                </div>
              );
            })()}
          </div>

          {/* Inline JD form (when user checks the box) */}
          {showJdFormInline && !selectedJdId && (
            <div className="mt-3 p-3 bg-slate-50/70 border border-slate-200 rounded-xl space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Create Job Description for this User
                </span>
                <span className="text-[11px] text-slate-500">Will be saved and assigned upon user creation</span>
              </div>
              <JobDescriptionFormFields
                draft={jdDraft}
                onChange={(key, val) => setJdDraft(prev => ({ ...prev, [key]: val }))}
              />
            </div>
          )}
        </div>

        {formError && <p className="mt-4 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{formError}</p>}
      </Modal>

      <Modal open={!!viewing} onClose={() => setViewing(null)} title="User Details" size="sm">
        {viewing && (
          <dl className="grid grid-cols-3 gap-y-3 text-sm">
            <dt className="text-slate-500">Name</dt><dd className="col-span-2 font-medium text-slate-800">{viewing.full_name || '—'}</dd>
            <dt className="text-slate-500">Email</dt><dd className="col-span-2 font-medium text-slate-800 break-all">{viewing.email}</dd>
            <dt className="text-slate-500">Company</dt><dd className="col-span-2 font-medium text-slate-800">{viewing.company_name}</dd>
            <dt className="text-slate-500">Role</dt><dd className="col-span-2 font-medium text-slate-800">{roleName(viewing)}</dd>
            <dt className="text-slate-500">Status</dt><dd className="col-span-2 font-medium text-slate-800">{viewing.status}</dd>
            <dt className="text-slate-500">Job Description</dt>
            <dd className="col-span-2 font-medium text-slate-800">
              {(() => {
                const jdId = getUserJdId(userJdMap, viewing);
                const jd = allJds.find(j => j.id === jdId);
                return jd ? (
                  <button
                    type="button"
                    onClick={() => {
                      setViewing(null);
                      setViewingJd(jd);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-orange-50 text-orange-700 border border-orange-200 hover:bg-orange-100 transition-colors"
                  >
                    <Briefcase size={12} className="text-orange-600" />
                    <span>{jd.title} ({jd.department})</span>
                  </button>
                ) : (
                  <span className="text-slate-400 italic">None assigned</span>
                );
              })()}
            </dd>
            <dt className="text-slate-500">Created</dt><dd className="col-span-2 font-medium text-slate-800">{formatDate(viewing.created_at)}</dd>
            <dt className="text-slate-500">Last login</dt><dd className="col-span-2 font-medium text-slate-800">{viewing.last_login_at ? new Date(viewing.last_login_at).toLocaleString('en-IN', { hour12: false }) : 'Never'}</dd>
          </dl>
        )}
      </Modal>

      {/* Standalone / Triggered Job Description Modals */}
      <JobDescriptionModal
        open={showJdModal}
        onClose={() => {
          setShowJdModal(false);
          setEditingJdForModal(null);
        }}
        initialData={editingJdForModal && editingJdForModal !== 'new' ? editingJdForModal : { ...EMPTY_JD, title: targetUserForJd?.full_name ? `${targetUserForJd.full_name} - Role` : '' }}
        onSaved={handleJdSaved}
        zIndex={60}
      />

      <JobDescriptionViewModal
        open={!!viewingJd}
        onClose={() => setViewingJd(null)}
        jd={viewingJd}
        onEdit={(j) => {
          setEditingJdForModal(j);
          setShowJdModal(true);
        }}
        companyName={ownCompanyName}
        zIndex={60}
      />
      <Modal open={!!toDelete} onClose={() => !deleting && setToDelete(null)} title="Delete user permanently?" size="sm"
        footer={<><Button variant="secondary" onClick={() => setToDelete(null)} disabled={deleting}>Cancel</Button><button onClick={confirmDeleteUser} disabled={deleting} className="h-9 px-4 text-sm font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50">{deleting ? 'Deleting…' : 'Delete permanently'}</button></>}>
        <p className="text-sm text-slate-700"><b>{toDelete?.full_name || toDelete?.email}</b> ({toDelete?.email}) will be removed completely, including their Google sign-in. This cannot be undone.</p>
        {deleteError && <p className="mt-4 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{deleteError}</p>}
      </Modal>
    </div>
  );
}

// One page per company, like the Retail Store's Company Hub: the company's details and its users together.
function CompanyHub({ company, onBack, onEdit, links, companies, onOpen }: { company: CompanyRow; onBack: () => void; onEdit: (c: CompanyRow) => void; links: Map<string, PartnerLink>; companies: CompanyRow[]; onOpen: (id: string) => void }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'users' | 'details' | 'partners'>('users');
  const link = links.get(company.id);
  const isPartner = !!link?.partner_of;
  const partnerCount = [...links.values()].filter((l) => l.partner_of === company.id).length;
  const coName = (id: string | null | undefined) => companies.find((c) => c.id === id)?.company_name || '—';
  const [details, setDetails] = useState<Record<string, string | null>>({});
  useEffect(() => {
    supabase.from('companies').select(COMPANY_DETAIL_KEYS.join(',')).eq('id', company.id).maybeSingle().then(({ data }) => { if (data) setDetails(data as any); });
  }, [company.id]);
  const rows: [string, string | null | undefined][] = [
    ['GST No.', company.code], ['Status', company.status], ['Created', formatDate(company.created_at)],
    ['Industry', details.industry], ['Company email', details.email], ['Phone', details.phone], ['Plan', details.plan],
    ['Address', details.address], ['Description', details.description],
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onBack} className="text-xs font-semibold text-brand-600 hover:underline">← All companies</button>
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center text-slate-500"><Building2 size={15} /></div>
          <h2 className="text-lg font-bold text-slate-800">{company.company_name}</h2>
          <Badge variant={company.status === 'Active' ? 'success' : 'error'} dot>{company.status}</Badge>
          {isPartner && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-full px-2 py-0.5">
              <Handshake size={12} />{partnerLabel(link!.partner_type)} of {coName(link!.partner_of)}{link!.partner_parent_id ? ` · under ${coName(link!.partner_parent_id)}` : ''}
            </span>
          )}
        </div>
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" size="sm" icon={<KeyRound size={13} />} onClick={() => navigate(`/admin/access?company=${company.id}`)} className="h-8 text-xs">Manage access</Button>
          <Button variant="secondary" size="sm" icon={<Edit2 size={13} />} onClick={() => onEdit(company)} className="h-8 text-xs">Edit company</Button>
        </div>
      </div>
      <div className="flex gap-1 border-b border-slate-200">
        {([['users', 'Employees & users'], ['details', 'Company details'], ...((!isPartner && partnerCount) || (isPartner && link!.partner_type !== 'referral') ? [['partners', isPartner ? 'Partners under it' : `Retail partners (${partnerCount})`]] : [])] as [typeof tab, string][]).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-4 py-2 text-sm font-semibold -mb-px border-b-2 ${tab === k ? 'border-brand-500 text-brand-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{label}</button>
        ))}
      </div>
      {tab === 'users' && isPartner && (
        <p className="text-xs text-indigo-800 bg-indigo-50 border border-indigo-100 rounded-lg px-3 py-2">
          Everyone in this company signs in as a <b>{partnerLabel(link!.partner_type)}</b> of {coName(link!.partner_of)} in the Retail Store, whatever Retail role is chosen below. In Argus BI they see only this company.
        </p>
      )}
      {tab === 'users' && (
        <div className="att-view-split-2080">
          <UsersPage embeddedCompanyId={company.id} people={{ render: (link) => <EmployeeDirectoryPage companyId={company.id} companyName={company.company_name} people={link} /> }} />
        </div>
      )}
      {tab === 'partners' && (isPartner
        ? <PartnerTree mainId={link!.partner_of!} links={new Map([...links].filter(([id]) => { let p = links.get(id)?.partner_parent_id; while (p) { if (p === company.id) return true; p = links.get(p)?.partner_parent_id; } return false; }).map(([id, l]) => [id, l.partner_parent_id === company.id ? { ...l, partner_parent_id: null } : l]))} companies={companies} onOpen={onOpen} />
        : <PartnerTree mainId={company.id} links={links} companies={companies} onOpen={onOpen} />)}
      {tab === 'details' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {rows.map(([k, v]) => (
            <div key={k} className="grid grid-cols-3 gap-3 px-4 py-2.5 text-sm"><span className="text-slate-500">{k}</span><span className="col-span-2 text-slate-800 break-words">{v || '—'}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}


// ======================================================================================
// Company Management (Super Admin only)
// ======================================================================================

const emptyCompanyForm = {
  id: null as string | null, company_name: '', code: '', status: 'Active' as 'Active' | 'Inactive',
  // company details (the same ones the Retail Store company form asked for)
  industry: '', email: '', phone: '', address: '', city: '', state: '', pin: '', pan: '', cin: '', plan: 'Scale', description: '',
};
const COMPANY_DETAIL_KEYS = ['industry', 'email', 'phone', 'address', 'plan', 'description'] as const;

export function CompaniesPage() {
  const navigate = useNavigate();
  const [hubParams, setHubParams] = useSearchParams();
  const hubId = hubParams.get('hub');
  const openHub = (id: string | null) => setHubParams(id ? { hub: id } : {});
  const { refresh, profile } = useAuth();
  const { companies, reload } = useCompanies();
  const { links, linksReady, reloadLinks } = usePartnerLinks();
  // Retail sales partner setting of the company being edited
  const emptyPartner = { on: false, of: '', type: 'regional' as PartnerType, parent: '' };
  const [partnerForm, setPartnerForm] = useState(emptyPartner);
  const [userCounts, setUserCounts] = useState<Record<string, number>>({});
  const [form, setForm] = useState(emptyCompanyForm);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<CompanyRow | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Menu Access Configuration State (BI + Retail) + Saved Packages
  const [biOn, setBiOn] = useState(true);
  const [retailOn, setRetailOn] = useState(true);
  const [attendanceOn, setAttendanceOn] = useState(true);
  // support team may open this company (companies.hidden_from_support = false)
  const [supportOpen, setSupportOpen] = useState(true);
  // demo company for reference (20261207000000_demo_access.sql): this company IS a demo, or its people may open one
  const [demoCo, setDemoCo] = useState<{ ready: boolean; isDemo: boolean; demoFor: string; list: { id: string; company_name: string; is_demo: boolean }[] }>({ ready: false, isDemo: false, demoFor: '', list: [] });
  const loadDemoCo = useCallback((companyId: string | null) => {
    setDemoCo({ ready: false, isDemo: false, demoFor: '', list: [] });
    void supabase.from('companies').select('id, company_name, is_demo, demo_company_id').order('company_name').then(({ data, error }) => {
      if (error) return;   // not set up yet: the demo controls stay hidden
      const rows = (data ?? []) as { id: string; company_name: string; is_demo: boolean; demo_company_id: string | null }[];
      const me = rows.find((r) => r.id === companyId);
      const others = rows.filter((r) => r.id !== companyId);
      setDemoCo({ ready: true, isDemo: !!me?.is_demo, demoFor: me?.demo_company_id ?? '', list: [...others.filter((r) => r.is_demo), ...others.filter((r) => !r.is_demo)] });
    });
  }, []);
  const [loadingAccess, setLoadingAccess] = useState(false);
  const [globalDisabledBi, setGlobalDisabledBi] = useState<Set<string>>(new Set());
  const [globalDisabledRetail, setGlobalDisabledRetail] = useState<Set<string>>(new Set());
  const [selectedBi, setSelectedBi] = useState<Set<string>>(new Set());
  const [selectedRetail, setSelectedRetail] = useState<Set<string>>(new Set());

  const [packages, setPackages] = useState<AccessPackage[]>([]);
  const [selectedPackageId, setSelectedPackageId] = useState('');
  const [savePkgOpen, setSavePkgOpen] = useState(false);
  const [savePkgName, setSavePkgName] = useState('');
  const [savePkgDesc, setSavePkgDesc] = useState('');
  const [savingPkg, setSavingPkg] = useState(false);

  const availableRetailItems = useMemo(
    () => getAvailableRetailCategories(globalDisabledRetail).flatMap((cat) => cat.items),
    [globalDisabledRetail],
  );

  // Reuse the menu choices of a company that already exists (only fills the ticks; nothing is saved until Create / Save).
  const [copyingFrom, setCopyingFrom] = useState(false);
  const [copyNote, setCopyNote] = useState<string | null>(null);

  const applyPackagePreset = useCallback((
    pkgId: string,
    pkgList = packages,
    gBi = globalDisabledBi,
    gRetail = globalDisabledRetail,
  ) => {
    setSelectedPackageId(pkgId);
    const pkg = pkgList.find((p) => p.id === pkgId);
    if (!pkg) return;
    setBiOn(pkg.bi_enabled);
    setRetailOn(pkg.retail_enabled);
    setAttendanceOn(pkg.attendance_enabled);
    setSupportOpen(pkg.support_open);
    const biAllowed = withSubMenus(pkg.bi_modules).filter((k) => !gBi.has(k));
    const retailAllowed = pkg.retail_menus.filter((k) => !gRetail.has(k));
    setSelectedBi(new Set(biAllowed));
    setSelectedRetail(new Set(retailAllowed));
    setCopyNote(`Applied package "${pkg.name}" (${biAllowed.length} BI · ${retailAllowed.length} Retail menus). Adjust any menu below if needed.`);
  }, [packages, globalDisabledBi, globalDisabledRetail]);

  const handleQuickSavePackage = async () => {
    const cleanName = savePkgName.trim();
    if (!cleanName) { setFormError('Enter a package name to save.'); return; }
    if (!biOn && !retailOn) { setFormError('Keep at least one platform (Argus BI or Retail Store) on.'); return; }
    setSavingPkg(true);
    setFormError(null);
    try {
      const saved = await saveAccessPackage({
        name: cleanName,
        description: savePkgDesc.trim(),
        bi_enabled: biOn,
        retail_enabled: retailOn,
        attendance_enabled: attendanceOn,
        support_open: supportOpen,
        bi_modules: Array.from(selectedBi),
        retail_menus: Array.from(selectedRetail),
      });
      setPackages((prev) => [...prev.filter((x) => x.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedPackageId(saved.id);
      setSavePkgOpen(false);
      setSavePkgName('');
      setSavePkgDesc('');
      setCopyNote(`Saved reusable package "${saved.name}".`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save package.');
    } finally {
      setSavingPkg(false);
    }
  };

  const copyAccessFrom = async (companyId: string) => {
    const src = (companies as CompanyRow[]).find((c) => c.id === companyId);
    if (!src) return;
    setCopyingFrom(true);
    setCopyNote(null);
    setSelectedPackageId('');
    try {
      const compOffBi = new Set<string>((await fetchDisabledModules(src.id)) || []);
      setSelectedBi(new Set(COMPANY_MODULES.filter((m) => !globalDisabledBi.has(m.key) && !compOffBi.has(m.key)).map((m) => m.key)));

      let retailPerms: string[] | null = null;
      try {
        const coRes = await retailApi.get('/api/companies/' + encodeURIComponent(src.code || src.id));
        if (coRes && Array.isArray(coRes.menuPermissions)) retailPerms = coRes.menuPermissions;
      } catch {}
      if (retailPerms && retailPerms.length > 0) {
        setSelectedRetail(new Set(retailPerms.filter((id) => !globalDisabledRetail.has(id))));
      } else {
        setSelectedRetail(new Set(availableRetailItems.map((i) => i.id)));
      }
      setCopyNote(`Menus copied from ${src.company_name}. Adjust if needed, then save.`);
    } catch (err) {
      console.error('Failed copying company menus:', err);
      setCopyNote('Could not copy menus from that company.');
    } finally {
      setCopyingFrom(false);
    }
  };

  useEffect(() => {
    supabase.from('company_users').select('company_id').then(({ data, error }) => {
      if (error) console.error('Failed to count users:', error);
      const counts: Record<string, number> = {};
      (data || []).forEach((u: { company_id: string | null }) => { if (u.company_id) counts[u.company_id] = (counts[u.company_id] || 0) + 1; });
      setUserCounts(counts);
    });
  }, [companies]);

  const openCreate = async (preselectPackageId?: string) => {
    setBiOn(true); setRetailOn(true); setAttendanceOn(true); setSupportOpen(true);
    loadDemoCo(null);
    setPartnerForm(emptyPartner);
    setForm(emptyCompanyForm);
    setFormError(null);
    setSelectedPackageId('');
    setSavePkgOpen(false);
    setCopyNote(null);
    setLoadingAccess(true);
    setShowForm(true);

    try {
      const [{ data: globalBiRows }, gRetailRes, pkgList] = await Promise.all([
        supabase.from('cnc_disabled_modules').select('module_key').eq('is_global', true),
        retailApi.get('/api/permissions/global-disabled').catch(() => null),
        fetchAccessPackages().catch(() => [] as AccessPackage[]),
      ]);
      const gBi = new Set<string>((globalBiRows || []).map((r: any) => r.module_key));
      setGlobalDisabledBi(gBi);

      const gRetail = new Set<string>(Array.isArray(gRetailRes?.disabled) ? gRetailRes.disabled : []);
      setGlobalDisabledRetail(gRetail);
      setPackages(pkgList);

      if (preselectPackageId && pkgList.some((p) => p.id === preselectPackageId)) {
        applyPackagePreset(preselectPackageId, pkgList, gBi, gRetail);
      } else {
        // Default: select all non-globally-disabled modules for both BI & Retail
        const biAvail = COMPANY_MODULES.filter((m) => !gBi.has(m.key)).map((m) => m.key);
        setSelectedBi(new Set(biAvail));

        const retailAvail: string[] = [];
        (MENU_CATALOG as any[]).forEach((cat) => {
          if (RETAIL_COMPANY_CATEGORY_IDS.includes(cat.id)) {
            (cat.items || []).forEach((item: any) => {
              if (!item.id.startsWith('super_') && !gRetail.has(item.id)) {
                retailAvail.push(item.id);
              }
            });
          }
        });
        setSelectedRetail(new Set(retailAvail));
      }
    } catch (err) {
      console.error('Failed to init company permissions:', err);
    } finally {
      setLoadingAccess(false);
    }
  };

  useEffect(() => {
    const createPkg = hubParams.get('createPackage');
    if (createPkg) {
      const next = new URLSearchParams(hubParams);
      next.delete('createPackage');
      setHubParams(next, { replace: true });
      void openCreate(createPkg);
    }
  }, [hubParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const openEdit = async (r: CompanyRow) => {
    setBiOn(true); setRetailOn(true); setAttendanceOn(true); setSupportOpen(true);
    loadDemoCo(r.id);
    supabase.from('companies').select('hidden_from_support').eq('id', r.id).maybeSingle().then(({ data, error }) => {
      if (!error && data) setSupportOpen(!(data as any).hidden_from_support);
    });
    supabase.from('companies').select('bi_enabled, retail_enabled, attendance_enabled').eq('id', r.id).maybeSingle().then(({ data }) => {
      if (data) { setBiOn((data as any).bi_enabled !== false); setRetailOn((data as any).retail_enabled !== false); setAttendanceOn((data as any).attendance_enabled !== false); }
    });
    setForm({ ...emptyCompanyForm, id: r.id, company_name: r.company_name, code: r.code ?? '', status: r.status });
    {
      const l = links.get(r.id);
      setPartnerForm(l?.partner_of ? { on: true, of: l.partner_of, type: (l.partner_type || 'regional') as PartnerType, parent: l.partner_parent_id || '' } : emptyPartner);
    }
    // company details are read separately: a failed read (migration not applied yet) just leaves them empty
    supabase.from('companies').select(COMPANY_DETAIL_KEYS.join(',')).eq('id', r.id).maybeSingle().then(({ data }) => {
      if (data) setForm(f => (f.id === r.id ? { ...f, ...Object.fromEntries(COMPANY_DETAIL_KEYS.map(k => [k, (data as any)[k] ?? (k === 'plan' ? 'Scale' : '')])) } : f));
    });
    setFormError(null);
    setSelectedPackageId('');
    setSavePkgOpen(false);
    setCopyNote(null);
    setLoadingAccess(true);
    setShowForm(true);

    try {
      const [globalBiRes, compOffBi, pkgList] = await Promise.all([
        supabase.from('cnc_disabled_modules').select('module_key').eq('is_global', true),
        fetchDisabledModules(r.id),
        fetchAccessPackages().catch(() => [] as AccessPackage[]),
      ]);
      setPackages(pkgList);
      const gBi = new Set<string>((globalBiRes.data || []).map((row: any) => row.module_key));
      setGlobalDisabledBi(gBi);

      const compOffBiSet = new Set(compOffBi || []);
      const biSelected = COMPANY_MODULES
        .filter((m) => !gBi.has(m.key) && !compOffBiSet.has(m.key))
        .map((m) => m.key);
      setSelectedBi(new Set(biSelected));

      let gRetail = new Set<string>();
      try {
        const res = await retailApi.get('/api/permissions/global-disabled');
        if (res && Array.isArray(res.disabled)) {
          gRetail = new Set(res.disabled);
        }
      } catch {}
      setGlobalDisabledRetail(gRetail);

      let retailPerms: string[] | null = null;
      try {
        const coCode = r.code || r.id;
        const coRes = await retailApi.get('/api/companies/' + encodeURIComponent(coCode));
        if (coRes && Array.isArray(coRes.menuPermissions)) {
          retailPerms = coRes.menuPermissions;
        }
      } catch {}

      const retailAvail: string[] = [];
      (MENU_CATALOG as any[]).forEach((cat) => {
        if (RETAIL_COMPANY_CATEGORY_IDS.includes(cat.id)) {
          (cat.items || []).forEach((item: any) => {
            if (!item.id.startsWith('super_') && !gRetail.has(item.id)) {
              retailAvail.push(item.id);
            }
          });
        }
      });

      if (retailPerms && retailPerms.length > 0) {
        setSelectedRetail(new Set(retailPerms.filter((id) => !gRetail.has(id))));
      } else {
        setSelectedRetail(new Set(retailAvail));
      }
    } catch (err) {
      console.error('Failed loading company permissions:', err);
    } finally {
      setLoadingAccess(false);
    }
  };

  const handleSubmit = async () => {
    const cleanName = form.company_name.trim();
    const normalizedCode = (form.code || '').trim().toUpperCase();
    const existingCompany = form.id ? companies.find((c) => c.id === form.id) : undefined;
    const prevCode = (existingCompany?.code || '').trim().toUpperCase();
    const prevLink = form.id ? links.get(form.id) : undefined;
    const wantOf = partnerForm.on ? partnerForm.of : null;
    const linkChanged = linksReady && (
      (prevLink?.partner_of || null) !== wantOf
      || (wantOf && ((prevLink?.partner_type || null) !== partnerForm.type || (prevLink?.partner_parent_id || null) !== (partnerForm.parent || null))));
    const codeChanged = normalizedCode !== prevCode;
    const gstValid = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(normalizedCode);

    if (!cleanName) { setFormError('Company name is required'); return; }
    if (loadingAccess) { setFormError('Module permissions are still loading. Please try again in a moment.'); return; }
    if (partnerForm.on && !linksReady) { setFormError('Retail partners need database update 20261121000000_retail_partner_companies.sql. Run it in the SQL Editor first.'); return; }
    if (partnerForm.on && !partnerForm.of) { setFormError('Choose the main company this partner sells for.'); return; }
    // Require valid 15-char GST when linking/creating a partner or changing a partner's GST,
    // without blocking unrelated module/platform edits on an existing company whose GST was untouched.
    if (partnerForm.on && (!form.id || linkChanged || codeChanged) && !gstValid) {
      setFormError(normalizedCode ? 'The GST No. is not valid. It has 15 characters, like 33ABCDE1234F1Z5.' : 'Enter the partner\'s GST No. Every partner needs one, so the same partner cannot be added twice.');
      return;
    }

    const isMissingRpc = (msg?: string) => /schema cache|does not exist|could not find the function/i.test(msg || '');
    const failPartial = async (msg: string, companyId: string) => {
      setForm((f) => ({ ...f, id: companyId, company_name: cleanName, code: normalizedCode }));
      setFormError(msg);
      await Promise.allSettled([reload(), reloadLinks()]);
    };

    setSaving(true);
    setFormError(null);
    try {
      // 1. Save company in Supabase
      const { data: savedCompany, error } = await supabase.rpc('erp_save_company', {
        p_id: form.id, p_company_name: cleanName, p_code: normalizedCode, p_status: form.status,
      });
      if (error) {
        setFormError(error.message);
        return;
      }

      const targetCompanyId = (savedCompany as { id?: string } | null)?.id || form.id;
      if (!targetCompanyId) {
        setFormError('Could not determine saved company ID. Please try again.');
        return;
      }

      // 1b. Company details (industry, contact, address, PAN, CIN, plan...)
      const { error: dErr } = await supabase.rpc('erp_save_company_details', {
        p_id: targetCompanyId,
        p_data: Object.fromEntries(COMPANY_DETAIL_KEYS.map(k => [k, form[k]])),
      });
      if (dErr) {
        if (isMissingRpc(dErr.message)) console.warn('Could not save the company details (apply the company hub migration):', dErr.message);
        else { await failPartial('The company was saved, but its details failed to save: ' + dErr.message, targetCompanyId); return; }
      }

      // 2. Save BI module access for this company
      const biAvail = COMPANY_MODULES.filter((m) => !globalDisabledBi.has(m.key));
      const unselectedBi = biAvail
        .filter((m) => !selectedBi.has(m.key))
        .map((m) => m.key);
      // Retail Store / AI Attendance are not in this list: a "Full off" set for them in Access Management is kept
      (await fetchDisabledModules(targetCompanyId)).forEach((key) => {
        if (PLATFORM_MODULE_KEYS.includes(key) && !globalDisabledBi.has(key)) unselectedBi.push(key);
      });

      const { error: rpcErr } = await supabase.rpc('erp_set_company_disabled_modules', {
        p_company_id: targetCompanyId,
        p_disabled_modules: unselectedBi,
      });
      if (rpcErr) {
        const { error: delErr } = await supabase.from('cnc_disabled_modules').delete().eq('company_id', targetCompanyId).eq('is_global', false);
        let insErr: { message: string } | null = null;
        if (!delErr && unselectedBi.length > 0) {
          const rows = unselectedBi.map((k) => ({
            company_id: targetCompanyId,
            module_key: k,
            disabled_by: profile?.full_name || 'Admin',
            is_global: false,
          }));
          ({ error: insErr } = await supabase.from('cnc_disabled_modules').insert(rows));
        }
        if (delErr || insErr) {
          await failPartial('The company was saved, but Argus BI module access failed to save: ' + (delErr?.message || insErr?.message || rpcErr.message), targetCompanyId);
          return;
        }
      }

      // 3. Save Retail menu access for this company
      const retailAvailItems: string[] = [];
      (MENU_CATALOG as { id: string; items?: { id: string }[] }[]).forEach((cat) => {
        if (RETAIL_COMPANY_CATEGORY_IDS.includes(cat.id)) {
          (cat.items || []).forEach((item) => {
            if (!item.id.startsWith('super_') && !globalDisabledRetail.has(item.id)) {
              retailAvailItems.push(item.id);
            }
          });
        }
      });
      const selectedRetailList = Array.from(selectedRetail);
      const unselectedRetailList = retailAvailItems.filter((id) => !selectedRetail.has(id));

      // Mirror to retail backend without letting a slow/unreachable HTTP mirror stall modal saving
      const syncRetailBackend = async () => {
        const coCode = normalizedCode || targetCompanyId;
        const retailPayload = {
          name: cleanName,
          code: normalizedCode,
          city: form.city || 'Default',
          industry: form.industry || undefined, email: form.email || undefined, phone: form.phone || undefined,
          address: form.address || undefined, state: form.state || undefined, pin: form.pin || undefined,
          description: form.description || undefined, plan: form.plan || undefined,
          gstin: normalizedCode || undefined, pan: form.pan || undefined, cin: form.cin || undefined,
          status: form.status.toLowerCase(),
          menuPermissions: selectedRetailList,
          disabledMenus: unselectedRetailList,
          retailEnabled: retailOn,
          biEnabled: biOn,
        };
        try {
          const patchRes = await retailApi.patch('/api/companies/' + encodeURIComponent(coCode), retailPayload);
          if (!patchRes) await retailApi.post('/api/companies', retailPayload);
        } catch {
          await retailApi.post('/api/companies', retailPayload).catch(() => {});
        }
      };
      await Promise.race([
        syncRetailBackend().catch((err) => console.warn('Failed syncing to retail backend:', err)),
        new Promise<void>((resolve) => setTimeout(resolve, 6000)),
      ]);

      const { error: rmErr } = await supabase.rpc('erp_set_company_retail_menus', {
        p_company_id: targetCompanyId,
        p_retail_menus: selectedRetailList,
      });
      if (rmErr && !isMissingRpc(rmErr.message)) {
        await failPartial('The company was saved, but Retail menu access failed to save: ' + rmErr.message, targetCompanyId);
        return;
      }

      // 4. Platform switches (BI / Retail Store / AI Attendance)
      const { error: pErr } = await supabase.rpc('erp_set_company_platforms', {
        p_company_id: targetCompanyId, p_bi: biOn, p_retail: retailOn, p_attendance: attendanceOn,
      });
      if (pErr) {
        let savedPlatforms = false;
        let platErrMsg = pErr.message;
        if (isMissingRpc(pErr.message)) {
          // Fall back to 3-arg RPC (BI + Retail) if 4-arg attendance signature is not deployed yet
          const { error: p3Err } = await supabase.rpc('erp_set_company_platforms', {
            p_company_id: targetCompanyId, p_bi: biOn, p_retail: retailOn,
          } as never);
          const { error: upErr } = await supabase.from('companies')
            .update({ bi_enabled: biOn, retail_enabled: retailOn, attendance_enabled: attendanceOn })
            .eq('id', targetCompanyId);
          savedPlatforms = !upErr || (!p3Err && attendanceOn);
          if (upErr) platErrMsg = upErr.message;
        }
        if (!savedPlatforms && (!biOn || !retailOn || !attendanceOn || !isMissingRpc(pErr.message))) {
          await failPartial('The company was saved, but platform switches were not: ' + platErrMsg, targetCompanyId);
          return;
        }
      }

      // 4b. Support team access (Super Admin only; needs 20261205000000_support_team.sql)
      const { error: sErr } = await supabase.rpc('erp_set_company_hidden_from_support', {
        p_company_id: targetCompanyId, p_hidden: !supportOpen,
      });
      if (sErr && (!supportOpen || !isMissingRpc(sErr.message))) {
        await failPartial('The company was saved, but Support team access was not: ' + sErr.message, targetCompanyId);
        return;
      }

      // 4c. Demo company / demo access for this company's people (Super Admin only)
      if (demoCo.ready) {
        // the chosen company is not a demo yet: mark it as one first (after asking)
        const pickedCo = demoCo.list.find((c) => c.id === demoCo.demoFor);
        if (!demoCo.isDemo && pickedCo && !pickedCo.is_demo) {
          if (!confirm(`Make "${pickedCo.company_name}" a demo company?\n\nPeople you give demo access can then see its data (view only unless you allow changes). Choose this only for a company made for demos.`)) {
            await failPartial('The company was saved, but Demo access was not: choose a demo company.', targetCompanyId);
            return;
          }
          const { error: mErr } = await supabase.rpc('erp_set_company_demo', { p_company_id: pickedCo.id, p_is_demo: true, p_demo_company_id: null });
          if (mErr) { await failPartial('The company was saved, but Demo access was not: ' + mErr.message, targetCompanyId); return; }
        }
        const { error: dErr } = await supabase.rpc('erp_set_company_demo', {
          p_company_id: targetCompanyId, p_is_demo: demoCo.isDemo, p_demo_company_id: demoCo.isDemo ? null : (demoCo.demoFor || null),
        });
        if (dErr && (demoCo.isDemo || demoCo.demoFor || !isMissingRpc(dErr.message))) {
          await failPartial('The company was saved, but Demo access was not: ' + dErr.message, targetCompanyId);
          return;
        }
      }

      // 5. Retail sales partner: which main company it sells for, its type and the partner it comes under
      if (linkChanged) {
        const { error: ptErr } = await supabase.rpc('erp_set_company_partner', {
          p_company_id: targetCompanyId, p_partner_of: wantOf,
          p_partner_type: wantOf ? partnerForm.type : null, p_parent_id: wantOf && partnerForm.parent ? partnerForm.parent : null,
        });
        if (ptErr) {
          await failPartial('The company was saved, but not its retail partner setting: ' + ptErr.message, targetCompanyId);
          return;
        }
      }

      await Promise.all([reload(), reloadLinks(), refresh()]);
      setShowForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save changes. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  // Permanent: erp_delete_company removes the company, ALL its data and its users, atomically.
  const confirmDeleteCompany = async () => {
    if (!toDelete) return;
    setDeleting(true); setDeleteError(null);
    const { error } = await supabase.rpc('erp_delete_company', { p_id: toDelete.id, p_confirm_name: confirmText });
    setDeleting(false);
    if (error) { setDeleteError(error.message); return; }
    setToDelete(null); setConfirmText('');
    await reload();
    await refresh();
  };

  const [search, setSearch] = useState('');

  const rows = companies.map(c => ({ ...c, users: userCounts[c.id] || 0 }));

  const searchedRows = useMemo(() => {
    if (!search.trim()) return rows;
    const q = search.toLowerCase();
    return rows.filter(r =>
      (r.company_name || '').toLowerCase().includes(q) ||
      (r.code || '').toLowerCase().includes(q) ||
      (r.status || '').toLowerCase().includes(q)
    );
  }, [rows, search]);

  const activeCount = companies.filter(c => c.status === 'Active').length;
  const inactiveCount = companies.filter(c => c.status !== 'Active').length;

  const handleExport = () => {
    if (searchedRows.length === 0) return;
    exportCsv(`BI_Companies_${todayISO()}`, [
      ['Company Name', 'GST No.', 'Users', 'Status', 'Created Date'],
      ...searchedRows.map(r => [
        r.company_name || '',
        r.code || '',
        r.users || 0,
        r.status || '',
        formatDate(r.created_at),
      ]),
    ]);
  };

  const handleExportRef = useRef(handleExport);
  handleExportRef.current = handleExport;
  const openCreateRef = useRef(() => { openCreate(); });
  openCreateRef.current = () => { openCreate(); };

  const { setHeader, setTabActions, setHeaderCenter } = useHeaderKpis();

  useEffect(() => {
    setHeader({ title: 'Employee and User Management' });
    setHeaderCenter(
      <div className="flex items-center gap-1.5">
        <div className="flex items-center gap-1 px-2 py-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs">
          <Building2 size={11} className="text-slate-600" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Companies:</span>
          <span className="text-xs font-black text-slate-800 tabular-nums">{companies.length}</span>
        </div>
        <div className="flex items-center gap-1 px-2 py-0.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs">
          <Building2 size={11} className="text-emerald-600" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Active:</span>
          <span className="text-xs font-black text-emerald-900 tabular-nums">{activeCount}</span>
        </div>
        <div className="flex items-center gap-1 px-2 py-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs">
          <Building2 size={11} className="text-slate-500" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Inactive:</span>
          <span className="text-xs font-black text-slate-700 tabular-nums">{inactiveCount}</span>
        </div>
      </div>
    );
    setTabActions(
      <div className="flex items-center gap-2">
        <div className="relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search records..."
            className="h-7 w-32 xl:w-44 pl-7 pr-2 text-xs rounded-md border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-500/30 focus:border-brand-500 transition-all placeholder:text-slate-400"
          />
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={<Upload size={13} />}
          onClick={() => handleExportRef.current()}
          className="h-7 py-1 text-xs px-2.5 shadow-sm font-semibold"
        >
          EXPORT
        </Button>
        <Button
          onClick={() => openCreateRef.current()}
          icon={<Plus size={14} />}
          size="sm"
          className="h-7 py-1 text-xs px-2.5 shadow-sm"
        >
          Create Company
        </Button>
      </div>
    );
    return () => {
      setHeader(null);
      setHeaderCenter(null);
      setTabActions(null);
    };
  }, [setHeader, setHeaderCenter, setTabActions, companies.length, activeCount, inactiveCount, search]);

  const columns: Column<CompanyRow & { users: number }>[] = [
    { key: 'company_name', label: 'Company', sortable: true, render: (r) => (
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center text-slate-500"><Building2 size={15} /></div>
        <div className="min-w-0">
          <p className="font-medium text-slate-800 hover:text-brand-600">{r.company_name}</p>
          {(() => {
            const l = links.get(r.id);
            if (l?.partner_of) {
              const main = companies.find((c) => c.id === l.partner_of)?.company_name || '—';
              const up = l.partner_parent_id ? companies.find((c) => c.id === l.partner_parent_id)?.company_name : null;
              return <p className="flex items-center gap-1 text-[11px] text-indigo-700"><Handshake size={11} />{partnerLabel(l.partner_type)} of {main}{up ? ` · under ${up}` : ''}</p>;
            }
            const n = [...links.values()].filter((x) => x.partner_of === r.id).length;
            return n ? <p className="text-[11px] text-slate-500">{n} retail partner{n === 1 ? '' : 's'}</p> : null;
          })()}
        </div>
      </div>
    )},
    { key: 'code', label: 'GST No.', sortable: true, render: (r) => <span className="font-mono text-xs text-slate-600">{r.code || '—'}</span> },
    { key: 'users', label: 'Users', sortable: true, align: 'center', render: (r) => <span className="text-sm text-slate-700">{r.users}</span> },
    { key: 'status', label: 'Status', sortable: true, render: (r) => <Badge variant={r.status === 'Active' ? 'success' : 'error'} dot>{r.status}</Badge> },
    { key: 'created_at', label: 'Created Date', sortable: true, render: (r) => <span className="text-xs text-slate-500">{formatDate(r.created_at)}</span> },
    {
      key: 'actions', label: 'Actions', align: 'center', render: (r) => (
        <div className="flex items-center justify-center gap-1">
          <button title="Open company (details and users)" onClick={() => openHub(r.id)} className="p-1.5 text-slate-400 hover:text-brand-600 hover:bg-brand-50 rounded transition-colors"><UsersIcon size={15} /></button>
          <button title="Manage access" aria-label={`Manage access for ${r.company_name}`} onClick={() => navigate(`/admin/access?company=${r.id}`)} className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded transition-colors"><KeyRound size={15} /></button>
          <button title="Edit" onClick={() => openEdit(r)} className="p-1.5 text-slate-400 hover:text-brand-600 hover:bg-brand-50 rounded transition-colors"><Edit size={15} /></button>
          <button title="Delete company" aria-label={`Delete company ${r.company_name}`} onClick={() => { setDeleteError(null); setConfirmText(''); setToDelete(r); }} className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"><Trash2 size={15} /></button>
        </div>
      )
    },
  ];

  return (
    <div className="p-3 sm:p-4 lg:px-4 lg:pt-1.5 lg:pb-4 bg-grid min-h-full space-y-2">
      <div className="lg:hidden">
        <PageHeader title="Company Management" description="Companies using Argus BI. Each company's data is isolated by the database." />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
          <StatCard label="Companies" value={companies.length.toString()} icon={<Building2 size={20} />} accent="brand" />
          <StatCard label="Active" value={activeCount.toString()} icon={<Building2 size={20} />} accent="success" />
          <StatCard label="Inactive" value={inactiveCount.toString()} icon={<Building2 size={20} />} accent="neutral" />
        </div>
      </div>
      {hubId && companies.find(c => c.id === hubId) ? (
        <CompanyHub key={hubId} company={companies.find(c => c.id === hubId)!} onBack={() => openHub(null)} onEdit={(c) => openEdit(c)} links={links} companies={companies} onOpen={(id) => openHub(id)} />
      ) : (
        <DataTable
          data={searchedRows}
          columns={columns}
          searchKeys={['company_name', 'code']}
          onAdd={() => openCreate()}
          addLabel="Create Company"
          onRowClick={(row) => openHub(row.id)}
          hideToolbar
        />
      )}

      <Modal
        open={showForm}
        onClose={() => !saving && setShowForm(false)}
        title={form.id ? 'Edit Company' : 'Create Company'}
        subtitle="Configure company details and assign menu access for both Argus BI and Retail platforms."
        size="xl"
        tall
        footer={
          <div className="w-full space-y-2">
            {formError && (
              <p role="alert" className="text-xs sm:text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 font-medium">
                {formError}
              </p>
            )}
            <div className="flex items-center justify-between w-full">
              <div className="text-xs text-slate-500">
                <span className="font-semibold text-slate-700">{selectedBi.size}</span> Argus BI modules · <span className="font-semibold text-slate-700">{selectedRetail.size}</span> Retail menus granted
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" onClick={() => setShowForm(false)} disabled={saving}>Cancel</Button>
                <Button onClick={handleSubmit} disabled={saving}>
                  {saving ? 'Saving…' : form.id ? 'Save Changes' : 'Create Company'}
                </Button>
              </div>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Top Form Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50/70 p-3 rounded-xl border border-slate-200">
            <FormField label="Company Name" required>
              <input
                className={inputClass}
                value={form.company_name}
                onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                placeholder="e.g. Argus Technology"
              />
            </FormField>
            <FormField label="GST No." required={partnerForm.on}>
              <input
                className={inputClass}
                value={form.code}
                maxLength={15}
                onChange={(e) => setForm({ ...form, code: e.target.value.replace(/\s+/g, '').toUpperCase() })}
                placeholder="e.g. 33ABCDE1234F1Z5"
              />
            </FormField>
            <FormField label="Status" required>
              <select
                className={inputClass}
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as 'Active' | 'Inactive' })}
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </FormField>
          </div>

          {/* Company details: the same ones the Retail Store company form used to ask for */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50/70 p-3 rounded-xl border border-slate-200">
            <FormField label="Industry"><input className={inputClass} value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} placeholder="e.g. CNC Manufacturing" /></FormField>
            <FormField label="Company Email"><input className={inputClass} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></FormField>
            <FormField label="Phone"><input className={inputClass} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></FormField>
            <FormField label="Plan">
              <select className={inputClass} value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value })}>
                <option>Starter</option><option>Growth</option><option>Scale</option><option>Enterprise</option>
              </select>
            </FormField>
            <div className="col-span-2 sm:col-span-4"><FormField label="Address"><input className={inputClass} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Full company address" /></FormField></div>
            <div className="col-span-2 sm:col-span-4"><FormField label="Short Description"><input className={inputClass} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Brief summary or tagline" /></FormField></div>
          </div>

          {/* Retail sales partner: its own company in Argus BI, selling from the main company's Retail Store */}
          {(() => {
            const mains = (companies as CompanyRow[]).filter((c) => c.id !== form.id && !links.get(c.id)?.partner_of);
            const myPartners = form.id ? [...links.values()].filter((l) => l.partner_of === form.id).length : 0;
            const parents = [...links.values()].filter((l) => l.partner_of === partnerForm.of && l.id !== form.id && PARENT_TYPES[partnerForm.type].includes(l.partner_type as PartnerType));
            const coName = (id: string) => (companies as CompanyRow[]).find((c) => c.id === id)?.company_name || '—';
            const mainName = partnerForm.of ? coName(partnerForm.of) : 'the main company';
            return (
              <div className={`p-3 rounded-xl border space-y-2 ${partnerForm.on ? 'bg-indigo-50/50 border-indigo-200' : 'bg-slate-50/70 border-slate-200'}`}>
                <label className={`flex items-center gap-2 text-xs font-bold text-slate-800 ${myPartners ? 'opacity-60' : 'cursor-pointer'}`}>
                  <input type="checkbox" disabled={!!myPartners} checked={partnerForm.on}
                    onChange={(e) => setPartnerForm(e.target.checked ? { ...partnerForm, on: true } : emptyPartner)} />
                  <Handshake size={14} className="text-indigo-600" /> This company is a Retail sales partner
                </label>
                <p className="text-[11px] leading-snug text-slate-500">
                  {myPartners
                    ? `This is a main company with ${myPartners} retail partner${myPartners === 1 ? '' : 's'}, so it cannot be a partner itself.`
                    : "Its users sign in to Argus BI in this company only and never see the main company's data. In the Retail Store they sell the main company's products at their partner price, and see only their own orders plus those of the partners under them."}
                </p>
                {partnerForm.on && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <FormField label="Sells for (main company)" required>
                      <select className={inputClass} value={partnerForm.of} onChange={(e) => setPartnerForm({ ...partnerForm, of: e.target.value, parent: '' })}>
                        <option value="">Choose…</option>
                        {mains.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
                      </select>
                    </FormField>
                    <FormField label="Partner type" required>
                      <select className={inputClass} value={partnerForm.type}
                        onChange={(e) => {
                          const type = e.target.value as PartnerType;
                          const keep = partnerForm.parent && PARENT_TYPES[type].includes(links.get(partnerForm.parent)?.partner_type as PartnerType);
                          setPartnerForm({ ...partnerForm, type, parent: keep ? partnerForm.parent : '' });
                        }}>
                        {PARTNER_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                      </select>
                    </FormField>
                    <FormField label="Comes under">
                      <select className={inputClass} value={partnerForm.parent} disabled={partnerForm.type === 'regional' || !partnerForm.of}
                        onChange={(e) => setPartnerForm({ ...partnerForm, parent: e.target.value })}>
                        <option value="">Directly under {mainName}</option>
                        {parents.map((l) => <option key={l.id} value={l.id}>{coName(l.id)} ({partnerLabel(l.partner_type)})</option>)}
                      </select>
                    </FormField>
                    <p className="sm:col-span-3 text-[11px] text-indigo-800">{PARTNER_TYPES.find((t) => t.id === partnerForm.type)?.under}</p>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Saved Menu Package Preset Bar */}
          <div className="rounded-xl border border-brand-200/80 bg-brand-50/40 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Package size={15} className="text-brand-600 shrink-0" />
                <div>
                  <p className="text-xs font-extrabold text-slate-800">Select Package Preset (optional)</p>
                  <p className="text-[11px] text-slate-500">Pick a saved package from Company &amp; Access Management to auto-select all needed platforms &amp; menus.</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSavePkgOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs"
                >
                  <Plus size={12} /> {savePkgOpen ? 'Cancel save' : 'Save current as Package'}
                </button>
                <button
                  type="button"
                  onClick={() => { setShowForm(false); navigate('/admin/access?tab=packages'); }}
                  className="inline-flex items-center gap-1 rounded-lg border border-brand-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-brand-700 hover:bg-brand-50 shadow-2xs"
                >
                  Manage Packages
                </button>
              </div>
            </div>

            {packages.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Apply menu package"
                  value={selectedPackageId}
                  disabled={loadingAccess}
                  onChange={(e) => {
                    const id = e.target.value;
                    if (!id) { setSelectedPackageId(''); setCopyNote(null); return; }
                    applyPackagePreset(id);
                  }}
                  className="h-8 min-w-[220px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 focus:border-brand-500 focus:outline-none"
                >
                  <option value="">Custom selection (choose a saved package…)</option>
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.bi_modules.length} BI · {p.retail_menus.length} Retail)
                    </option>
                  ))}
                </select>
                <div className="flex flex-wrap items-center gap-1.5">
                  {packages.slice(0, 6).map((p) => {
                    const active = selectedPackageId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={loadingAccess}
                        onClick={() => applyPackagePreset(p.id)}
                        title={p.description || `${p.bi_modules.length} BI · ${p.retail_menus.length} Retail menus`}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border transition-colors ${
                          active
                            ? 'border-brand-600 bg-brand-600 text-white shadow-2xs'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-brand-300 hover:text-brand-700'
                        }`}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                No saved packages yet — press <b>Save current as Package</b> or set up named packages under <b>Company &amp; Access Management → Menu Packages</b>.
              </p>
            )}

            {savePkgOpen && (
              <div className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-2.5">
                <div className="min-w-[180px] flex-1">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">Package Name *</label>
                  <input
                    className={inputClass}
                    value={savePkgName}
                    onChange={(e) => setSavePkgName(e.target.value)}
                    placeholder="e.g. Standard Manufacturing"
                    maxLength={80}
                  />
                </div>
                <div className="min-w-[200px] flex-1">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">Description (optional)</label>
                  <input
                    className={inputClass}
                    value={savePkgDesc}
                    onChange={(e) => setSavePkgDesc(e.target.value)}
                    placeholder="Menus included in this package"
                    maxLength={400}
                  />
                </div>
                <Button size="sm" onClick={() => void handleQuickSavePackage()} disabled={savingPkg}>
                  {savingPkg ? 'Saving…' : 'Save Package'}
                </Button>
              </div>
            )}
          </div>

          {/* Menu Access Header & Controls */}
          <CompanyMenuSelector
            biOn={biOn}
            setBiOn={(v) => { setSelectedPackageId(''); setBiOn(v); }}
            retailOn={retailOn}
            setRetailOn={(v) => { setSelectedPackageId(''); setRetailOn(v); }}
            attendanceOn={attendanceOn}
            setAttendanceOn={(v) => { setSelectedPackageId(''); setAttendanceOn(v); }}
            supportOpen={supportOpen}
            setSupportOpen={(v) => { setSelectedPackageId(''); setSupportOpen(v); }}
            selectedBi={selectedBi}
            setSelectedBi={setSelectedBi}
            selectedRetail={selectedRetail}
            setSelectedRetail={setSelectedRetail}
            globalDisabledBi={globalDisabledBi}
            globalDisabledRetail={globalDisabledRetail}
            onSwitchError={setFormError}
            loading={loadingAccess}
            note={copyNote}
            extraSwitches={demoCo.ready ? [{
              key: 'demo',
              title: 'Demo company (for reference)',
              on: demoCo.isDemo,
              set: (v: boolean) => setDemoCo((d) => ({ ...d, isDemo: v, demoFor: v ? '' : d.demoFor })),
              other: true,
              icon: Sparkles,
              tone: 'orange' as const,
              hint: demoCo.isDemo ? 'On: this is a demo company. Other companies and users can be given access to open it for reference (View only by default).' : 'Off: a normal company. Switch on to let others open it as a demo.',
            }] : []}
            belowSwitches={demoCo.ready && !demoCo.isDemo ? (
              <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-slate-200 bg-violet-50/50 text-xs">
                <Sparkles size={13} className="text-violet-600 shrink-0" />
                <span className="font-extrabold text-slate-800">Demo access for this company's users</span>
                <select value={demoCo.demoFor} onChange={(e) => setDemoCo((d) => ({ ...d, demoFor: e.target.value }))} className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700">
                  <option value="">No demo</option>
                  {demoCo.list.some((c) => c.is_demo) && <optgroup label="Demo companies">{demoCo.list.filter((c) => c.is_demo).map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}</optgroup>}
                  <optgroup label="Other companies (becomes a demo company)">{demoCo.list.filter((c) => !c.is_demo).map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}</optgroup>
                </select>
                <span className="basis-full text-[11px] text-slate-500">
                  {demoCo.list.some((c) => c.is_demo || c.id === demoCo.demoFor)
                    ? 'Everyone in this company gets an "Open demo" button and sees the demo with the same menus they have here, View only. Change it for one person (or pick other demo menus) in User Management.'
                    : 'Choose the demo company (e.g. "Demo"). When you save, it is marked as a demo company.'}
                </span>
              </div>
            ) : null}
            toolbarExtra={
              <select
                value=""
                disabled={copyingFrom || loadingAccess}
                onChange={(e) => { if (e.target.value) copyAccessFrom(e.target.value); }}
                title="Reuse the menu choices of an existing company"
                className="h-6 max-w-[170px] px-1.5 text-[11px] font-semibold rounded border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-1 focus:ring-brand-500/40"
              >
                <option value="">{copyingFrom ? 'Copying…' : 'Copy from company…'}</option>
                {(companies as CompanyRow[]).filter((c) => c.id !== form.id).map((c) => (
                  <option key={c.id} value={c.id}>{c.company_name}</option>
                ))}
              </select>
            }
          />
        </div>
      </Modal>
      <Modal open={!!toDelete} onClose={() => !deleting && setToDelete(null)} title="Delete company permanently?" size="sm"
        footer={<><Button variant="secondary" onClick={() => setToDelete(null)} disabled={deleting}>Cancel</Button><button onClick={confirmDeleteCompany} disabled={deleting || confirmText.trim() !== toDelete?.company_name} className="h-9 px-4 text-sm font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-40">{deleting ? 'Deleting…' : 'Delete everything'}</button></>}>
        <div className="space-y-3 text-sm text-slate-700">
          <p><b>{toDelete?.company_name}</b> and <b>all of its data</b> (enquiries, quotations, orders, inventory, accounts, files records…) will be erased, together with its {userCounts[toDelete?.id ?? ''] || 0} user(s) and their Google sign-ins. <b>This cannot be undone.</b></p>
          <FormField label={`Type the company name to confirm`}>
            <input autoFocus aria-label="Confirm company name" className={inputClass} value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder={toDelete?.company_name} />
          </FormField>
          {deleteError && <p className="text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{deleteError}</p>}
        </div>
      </Modal>
    </div>
  );
}

function AdminStub({ title, description, icon: Icon }: { title: string, description: string, icon: any }) {
  return (
    <div className="p-4 lg:p-6 bg-grid min-h-full">
      <PageHeader title={title} description={description} />
      <div className="flex flex-col items-center justify-center h-64 border border-dashed border-slate-300 rounded-xl bg-slate-50">
        <Icon className="text-slate-400 mb-3" size={32} />
        <h3 className="text-slate-700 font-medium">{title}</h3>
        <p className="text-slate-500 text-sm mt-1">Configuration module coming soon.</p>
      </div>
    </div>
  );
}

export function RolesPage() { return <AdminStub title="Roles" description="Define user roles and group policies" icon={ShieldCheck} />; }
export function PermissionsPage() { return <AdminStub title="Permissions" description="Granular access control matrix" icon={ShieldCheck} />; }
// Web: keeps the original placeholder. Desktop: real About + Updates settings
// (version, startup/periodic check toggles, manual check) — no other settings moved.
// Company Settings: the company profile printed on each document, one tab per document (same setup for all three), plus
// the app updates on the desktop app. A link like /admin/settings?tab=invoice opens straight on a tab.
export function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const { isSuperAdmin } = useAuth();
  const tabs: { id: string; label: string; hint: string; node: JSX.Element }[] = [
    { id: 'quotation', label: 'Quotation Profile', hint: 'Printed on quotations', node: <DocumentProfilePage kind="quotation" embedded /> },
    { id: 'invoice', label: 'Invoice Profile', hint: 'Printed on invoices', node: <DocumentProfilePage kind="invoice" embedded /> },
    { id: 'dc', label: 'Delivery Challan Profile', hint: 'Printed on delivery challans', node: <DocumentProfilePage kind="dc" embedded /> },
    ...(isSuperAdmin ? [{ id: 'created', label: 'Profiles Created', hint: 'Who created which profile', node: <ProfilesCreatedPanel /> }] : []),
    { id: 'updates', label: 'App Updates & Releases', hint: 'Version-wise history & updates', node: <UpdatesSettingsPage /> },
  ];
  const active = tabs.find((t) => t.id === params.get('tab')) ?? tabs[0];
  return (
    <div className="p-4 lg:p-6 bg-grid min-h-full">
      <PageHeader title="Company Settings" description="Set up the company details that are printed on each document: logo, address, GSTIN, contacts, bank and signature." />
      <div role="tablist" aria-label="Settings" className="head-bar mb-4 flex flex-wrap gap-2 rounded-xl px-3 py-2 shadow-sm">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={active.id === t.id} title={t.hint}
            onClick={() => setParams({ tab: t.id }, { replace: true })}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${active.id === t.id ? 'bg-orange-500 text-white shadow-sm' : 'border border-white/15 text-white/90 hover:bg-white/10'}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div key={active.id}>{active.node}</div>
    </div>
  );
}
export { AuditLogsPage } from './AuditLogsPage';
export { EmailIntegrationPage } from './EmailIntegrationPage';

// ======================================================================================
// Company & Access Management: All Companies → Company → Users → User Permissions
const ACTION_LABELS: Record<PermAction, string> = {
  view: 'View', create: 'Create', edit: 'Edit', delete: 'Delete', approve: 'Approve', export: 'Export',
};

const CATEGORY_THEMES: Record<string, {
  cardBg: string;
  cardBorder: string;
  headerBg: string;
  headerBorder: string;
  headerText: string;
  badgeBg: string;
  badgeText: string;
  divider: string;
  rowHover: string;
  accent: string;
  toggleOn: string;
}> = {
  Management: {
    cardBg: 'bg-indigo-50/40',
    cardBorder: 'border-indigo-200/80',
    headerBg: 'bg-indigo-100/70',
    headerBorder: 'border-indigo-200',
    headerText: 'text-indigo-900',
    badgeBg: 'bg-indigo-200/60',
    badgeText: 'text-indigo-800',
    divider: 'divide-indigo-100/70',
    rowHover: 'hover:bg-indigo-100/30',
    accent: 'accent-indigo-600',
    toggleOn: 'bg-indigo-600',
  },
  Sales: {
    cardBg: 'bg-emerald-50/40',
    cardBorder: 'border-emerald-200/80',
    headerBg: 'bg-emerald-100/70',
    headerBorder: 'border-emerald-200',
    headerText: 'text-emerald-900',
    badgeBg: 'bg-emerald-200/60',
    badgeText: 'text-emerald-800',
    divider: 'divide-emerald-100/70',
    rowHover: 'hover:bg-emerald-100/30',
    accent: 'accent-emerald-600',
    toggleOn: 'bg-emerald-600',
  },
  Operations: {
    cardBg: 'bg-amber-50/40',
    cardBorder: 'border-amber-200/80',
    headerBg: 'bg-amber-100/70',
    headerBorder: 'border-amber-200',
    headerText: 'text-amber-900',
    badgeBg: 'bg-amber-200/60',
    badgeText: 'text-amber-800',
    divider: 'divide-amber-100/70',
    rowHover: 'hover:bg-amber-100/30',
    accent: 'accent-amber-600',
    toggleOn: 'bg-amber-600',
  },
  'Sales Pipeline Columns': {
    cardBg: 'bg-rose-50/40', cardBorder: 'border-rose-200/80', headerBg: 'bg-rose-100/70', headerBorder: 'border-rose-200', headerText: 'text-rose-900',
    badgeBg: 'bg-rose-200/60', badgeText: 'text-rose-800', divider: 'divide-rose-100/70', rowHover: 'hover:bg-rose-100/30', accent: 'accent-rose-600', toggleOn: 'bg-rose-600',
  },
  HR: {
    cardBg: 'bg-sky-50/40',
    cardBorder: 'border-sky-200/80',
    headerBg: 'bg-sky-100/70',
    headerBorder: 'border-sky-200',
    headerText: 'text-sky-900',
    badgeBg: 'bg-sky-200/60',
    badgeText: 'text-sky-800',
    divider: 'divide-sky-100/70',
    rowHover: 'hover:bg-sky-100/30',
    accent: 'accent-sky-600',
    toggleOn: 'bg-sky-600',
  },
  Finance: {
    cardBg: 'bg-violet-50/40',
    cardBorder: 'border-violet-200/80',
    headerBg: 'bg-violet-100/70',
    headerBorder: 'border-violet-200',
    headerText: 'text-violet-900',
    badgeBg: 'bg-violet-200/60',
    badgeText: 'text-violet-800',
    divider: 'divide-violet-100/70',
    rowHover: 'hover:bg-violet-100/30',
    accent: 'accent-violet-600',
    toggleOn: 'bg-violet-600',
  },
  'Chat & Support': {
    cardBg: 'bg-teal-50/40',
    cardBorder: 'border-teal-200/80',
    headerBg: 'bg-teal-100/70',
    headerBorder: 'border-teal-200',
    headerText: 'text-teal-900',
    badgeBg: 'bg-teal-200/60',
    badgeText: 'text-teal-800',
    divider: 'divide-teal-100/70',
    rowHover: 'hover:bg-teal-100/30',
    accent: 'accent-teal-600',
    toggleOn: 'bg-teal-600',
  },
  Marketing: {
    cardBg: 'bg-rose-50/40',
    cardBorder: 'border-rose-200/80',
    headerBg: 'bg-rose-100/70',
    headerBorder: 'border-rose-200',
    headerText: 'text-rose-900',
    badgeBg: 'bg-rose-200/60',
    badgeText: 'text-rose-800',
    divider: 'divide-rose-100/70',
    rowHover: 'hover:bg-rose-100/30',
    accent: 'accent-rose-600',
    toggleOn: 'bg-rose-600',
  },
  Legal: {
    cardBg: 'bg-lime-50/40', cardBorder: 'border-lime-200/80', headerBg: 'bg-lime-100/70', headerBorder: 'border-lime-200', headerText: 'text-lime-900',
    badgeBg: 'bg-lime-200/60', badgeText: 'text-lime-800', divider: 'divide-lime-100/70', rowHover: 'hover:bg-lime-100/30', accent: 'accent-lime-600', toggleOn: 'bg-lime-600',
  },
  'AI Assistants': {
    cardBg: 'bg-violet-50/40',
    cardBorder: 'border-violet-200/80',
    headerBg: 'bg-violet-100/70',
    headerBorder: 'border-violet-200',
    headerText: 'text-violet-900',
    badgeBg: 'bg-violet-200/60',
    badgeText: 'text-violet-800',
    divider: 'divide-violet-100/70',
    rowHover: 'hover:bg-violet-100/30',
    accent: 'accent-violet-600',
    toggleOn: 'bg-violet-600',
  },
};

function TriCheckbox({ checked, indeterminate, onChange, label, disabled, title, accentClass }: {
  checked: boolean; indeterminate: boolean; onChange: (on: boolean) => void;
  label: string; disabled?: boolean; title?: string; accentClass?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = indeterminate && !checked; }, [indeterminate, checked]);
  return (
    <label title={title} className={`flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap ${disabled ? 'text-slate-300 cursor-not-allowed' : 'text-slate-600 cursor-pointer hover:text-slate-900'}`}>
      <input ref={ref} type="checkbox" disabled={disabled} checked={checked} onChange={(e) => onChange(e.target.checked)}
        className={`w-3.5 h-3.5 rounded cursor-pointer disabled:cursor-not-allowed ${accentClass ?? 'accent-brand-600'}`} />
      {label}
    </label>
  );
}

export function PermissionEditor({ userId, userEmail, userRole, companyId, companyName, onSaved }: {
  userId: string; userEmail: string; userRole: ErpRole; companyId?: string | null; companyName?: string; onSaved?: () => void;
}) {
  // These stages live on the Sales Pipeline strip (no sidebar entry): their
  // matrix rows still control the pipeline column, KPI tile and list access.
  const emptyFlags0 = { view: false, create: false, edit: false, delete: false, approve: false, export: false };
  const PIPELINE_ONLY: Record<string, boolean> = { enquiries: true, rejected: true, inward: true };
  const { profile, isSuperAdmin, retailEnabled, attendanceEnabled, refreshPermissions } = useAuth();
  // The platform switches of this user's company (Company Management). A switched-off platform takes its menus with it:
  // those rows stay in the list, locked and with the reason, so every menu of the app can always be found here.
  const [target, setTarget] = useState({ retail: retailEnabled, attendance: attendanceEnabled });
  useEffect(() => {
    if (!isSuperAdmin) { setTarget({ retail: retailEnabled, attendance: attendanceEnabled }); return; }
    if (!companyId) { setTarget({ retail: true, attendance: true }); return; }
    let live = true;
    supabase.from('companies').select('retail_enabled, attendance_enabled').eq('id', companyId).maybeSingle().then(({ data, error }) => {
      if (!live) return;
      setTarget(error || !data ? { retail: true, attendance: true } : { retail: (data as any).retail_enabled !== false, attendance: (data as any).attendance_enabled !== false });
    });
    return () => { live = false; };
  }, [isSuperAdmin, retailEnabled, attendanceEnabled, companyId]);
  // the menus the Super Admin did not give this company (Company Management): never given to its users
  const [planOff, setPlanOff] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    void fetchPlanOff(companyId).then((keys) => { if (live) setPlanOff(new Set(keys)); });
    return () => { live = false; };
  }, [companyId]);
  const notInPlan = useCallback((key: string) => {
    if (planOff.has(key)) return true;
    const parent = MODULE_CATALOG.find((d) => d.key === key)?.parent;
    return !!parent && planOff.has(parent) && !!MODULE_CATALOG.find((d) => d.key === key)?.sub;
  }, [planOff]);
  const platformOff = useCallback((key: string): string | null => {
    if (!target.retail && RETAIL_LINKED_MODULES.includes(key)) return 'Retail Store is off for this company';
    if (!target.attendance && ATTENDANCE_LINKED_MODULES.includes(key)) return 'AI Attendance is off for this company';
    if (notInPlan(key)) return 'Not in this company\'s menus (Company Management)';
    return null;
  }, [target, notInPlan]);
  // a Company Admin sees only the menus their company has; the inside menus sit right under their heading
  const activeModules = useMemo(
    () => withSubsAfterHeading(isSuperAdmin ? VISIBLE_MODULES : VISIBLE_MODULES.filter((m) => !notInPlan(m.key))),
    [isSuperAdmin, notInPlan],
  );
  const [find, setFind] = useState('');
  const findText = find.trim().toLowerCase();
  const [matrix, setMatrix] = useState<PermMatrix>(emptyMatrix);
  const [saved, setSaved] = useState<PermMatrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // "Full off": modules switched off for EVERYONE in this user's company (loaded and saved on their own, not with Save Permissions)
  const [fullOff, setFullOff] = useState<Set<string>>(new Set());
  useEffect(() => {
    let off = false;
    void fetchDisabledModules(companyId).then((keys) => { if (!off) setFullOff(new Set(keys)); });
    return () => { off = true; };
  }, [companyId]);
  const toggleFullOff = async (key: string, label: string) => {
    const turnOff = !fullOff.has(key);
    const where = isSuperAdmin ? 'ALL companies' : (companyName || 'this company');
    const msg = turnOff
      ? `Switch "${label}" fully OFF for everyone in ${where}?\n\nIts menu, pages, pipeline column and KPI tile will disappear for every user, administrators included, until you switch it on again.${isSuperAdmin ? ' This applies to every company, including companies added later.' : ''}`
      : `Switch "${label}" back on for ${where}?\n\nEach user will see it again if they have access to it.`;
    if (!window.confirm(msg)) return;
    setError(null); setNotice(null);
    const res = await setModuleOff(key, turnOff, companyId);
    if ('error' in res) { setError(res.error); return; }
    setFullOff(new Set(res.modules));
    setNotice(turnOff ? `${label} is now fully off for everyone in ${where}.` : `${label} is on again for ${where}.`);
    void refreshPermissions();   // this administrator's own menu follows at once
  };

  // Category bulk controls. Select All toggles View only (never grants
  // actions); the Actions menu enables one action at a time (implying View,
  // like the single-module controls) or clears optional actions. Locked and
  // Super-Admin-target modules are always skipped; backend rules still apply.
  const setCategoryView = (cat: string, on: boolean) => {
    setMatrix((prev) => {
      const next = { ...prev };
      activeModules.filter((m) => m.category === cat).forEach((m) => {
        if (lockedForCaller(m.key) || isSuperTarget || platformOff(m.key)) return;
        next[m.key] = on
          ? { ...next[m.key], view: true }
          : { view: false, create: false, edit: false, delete: false, approve: false, export: false };
      });
      return next;
    });
  };

  const setCategoryAction = (cat: string, action: PermAction | 'clear') => {
    setMatrix((prev) => {
      const next = { ...prev };
      activeModules.filter((m) => m.category === cat).forEach((m) => {
        if (lockedForCaller(m.key) || isSuperTarget || platformOff(m.key)) return;
        if (action === 'clear') {
          next[m.key] = { ...next[m.key], create: false, edit: false, delete: false, approve: false, export: false };
        } else if ((m.actions as string[]).includes(action)) {
          next[m.key] = { ...next[m.key], view: true, [action]: true };
        }
      });
      return next;
    });
    setMenuFor(null);
  };

  const isSelf = profile?.id === userId;
  const isSuperTarget = userRole === 'SUPER_ADMIN';
  // Company Admins can never grant these (mirrors the database rule).
  const lockedForCaller = useCallback((key: string) => !isSuperAdmin && ADMIN_RESERVED_MODULES.includes(key), [isSuperAdmin]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase.rpc('erp_get_user_permissions', { p_user_id: userId });
    setLoading(false);
    if (err) { setError(err.message); return; }
    // Admins resolve to full access even with no rows: show that reality as the base.
    const base = (data?.role === 'SUPER_ADMIN' || data?.role === 'COMPANY_ADMIN')
      ? fullMatrix()
      : rowsToMatrix(data?.permissions);
    setMatrix(base);
    setSaved(JSON.parse(JSON.stringify(base)));
  }, [userId]);
  useEffect(() => { load(); }, [load]);

  const [packages, setPackages] = useState<AccessPackage[]>([]);
  useEffect(() => {
    let live = true;
    void fetchAccessPackages().then((list) => { if (live) setPackages(list); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const applyPackageViews = (pkgId: string) => {
    const pkg = packages.find((p) => p.id === pkgId);
    if (!pkg || isSuperTarget) return;
    const modSet = new Set(withSubMenus(pkg.bi_modules));
    setMatrix((prev) => {
      const next = { ...prev };
      activeModules.forEach((m) => {
        // the packages hold the company's menus; Retail Store and AI Attendance are not part of them and stay as they are
        if (lockedForCaller(m.key) || m.platform || platformOff(m.key)) return;
        const on = modSet.has(m.key);
        next[m.key] = on
          ? { ...next[m.key], view: true }
          : { view: false, create: false, edit: false, delete: false, approve: false, export: false };
      });
      return next;
    });
    setNotice(`Applied "${pkg.name}" BI views (${pkg.bi_modules.length} modules). Press Save Permissions to commit.`);
  };

  const dirty = saved !== null && JSON.stringify(matrix) !== JSON.stringify(saved);
  const grantedCount = activeModules.filter((m) => matrix[m.key]?.view && !fullOff.has(m.key) && !platformOff(m.key)).length;

  const setModule = (key: string, patch: Partial<Record<PermAction, boolean>>) => {
    setMatrix((prev) => {
      const next = { ...prev, [key]: { ...prev[key], ...patch } };
      // View off clears every action; an action on implies view.
      if (patch.view === false) {
        next[key] = { view: false, create: false, edit: false, delete: false, approve: false, export: false };
      } else if (Object.entries(patch).some(([a, v]) => a !== 'view' && v)) {
        next[key] = { ...next[key], view: true };
      }
      // a heading takes its inside menus with it: off = all off; switched on = all on (untick the ones not wanted)
      const subs = subModulesOf(key);
      if (subs.length && patch.view === false) subs.forEach((c) => { next[c.key] = { view: false, create: false, edit: false, delete: false, approve: false, export: false }; });
      if (subs.length && patch.view === true && !prev[key]?.view) subs.forEach((c) => { if (!platformOff(c.key)) next[c.key] = { ...next[c.key], view: true }; });
      // an inside menu switched on switches its heading on
      const def = MODULE_CATALOG.find((d) => d.key === key);
      if (def?.sub && def.parent && next[key].view && !next[def.parent]?.view) next[def.parent] = { ...next[def.parent], view: true };
      return next;
    });
  };

  const selectAll = () => {
    const next = emptyMatrix();
    activeModules.forEach((m) => {
      if (platformOff(m.key)) { next[m.key] = { ...matrix[m.key] }; return; }   // switched off for the company: left as it was
      if (lockedForCaller(m.key)) return;
      m.actions.forEach((a) => { next[m.key][a] = true; });
    });
    setMatrix(next);
  };

  const save = async () => {
    if (isSelf) { setError('You cannot edit your own permissions — ask another administrator.'); return; }
    if (isSuperTarget) { setError('Super Admins always have full access — nothing to configure.'); return; }
    const revoked = saved ? VISIBLE_MODULES.filter((m) => saved[m.key]?.view && !matrix[m.key]?.view).map((m) => m.label) : [];
    if (revoked.length && !window.confirm(`Remove access to ${revoked.join(', ')} for ${userEmail}?`)) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    const { error: err } = await supabase.rpc('erp_save_permissions', { p_user_id: userId, p_permissions: matrixToPayload(matrix) });
    setSaving(false);
    if (err) { setError(err.message); return; }
    setSaved(JSON.parse(JSON.stringify(matrix)));
    setNotice('Permissions saved. They apply the next time the user loads a page (no re-login needed).');
    // If an admin trimmed their own session's scope indirectly, refresh local nav.
    if (profile) void refreshPermissions();
    onSaved?.();
  };

  if (loading) {
    return <div className="flex items-center justify-center py-16"><div className="w-8 h-8 border-3 border-slate-200 border-t-brand-500 rounded-full animate-spin" style={{ borderWidth: '3px' }} /></div>;
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-800 truncate">User Access — {userEmail}</h3>
          <p className="text-[11px] text-slate-500">{grantedCount} of {activeModules.length} modules enabled{dirty ? ' · unsaved changes' : ''}</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="relative">
            <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a menu" aria-label="Find a menu"
              className="h-7 w-40 rounded-lg border border-slate-200 bg-white pl-7 pr-2 text-xs text-slate-700 focus:border-brand-500 focus:outline-none" />
          </label>
          {!isSuperTarget && packages.length > 0 && (
            <select
              value=""
              aria-label="Apply saved package views to user"
              onChange={(e) => { if (e.target.value) applyPackageViews(e.target.value); }}
              className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 focus:border-brand-500 focus:outline-none"
            >
              <option value="">Apply Package Views…</option>
              {packages.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.bi_modules.length} BI)</option>
              ))}
            </select>
          )}
          <Button variant="secondary" size="sm" onClick={selectAll}>Select All Allowed</Button>
          <Button variant="secondary" size="sm" onClick={() => setMatrix(emptyMatrix())}>Clear</Button>
          <Button variant="secondary" size="sm" disabled={!dirty} onClick={() => saved && setMatrix(JSON.parse(JSON.stringify(saved)))}>Cancel</Button>
          <Button size="sm" disabled={!dirty || saving} onClick={save}>{saving ? 'Saving…' : 'Save Permissions'}</Button>
        </div>
      </div>
      {error && <p className="text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 text-sm">{error}</p>}
      {notice && <p className="text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-sm">{notice}</p>}
      {isSuperTarget && <p className="text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm">Super Admins always have full access across all companies — there is nothing to configure here.</p>}
      {(() => {
        const renderCategoryCard = (cat: string) => {
          const mods = activeModules.filter((m) => m.category === cat);
          // the search only narrows the rows that are shown; the counts and Select All stay about the whole category
          // the inside menus of a heading show only while the heading is on (and always when searching)
          const shown = (findText && !cat.toLowerCase().includes(findText) ? mods.filter((m) => m.label.toLowerCase().includes(findText)) : mods)
            .filter((m) => !m.sub || !m.parent || !!findText || (matrix[m.parent]?.view && !fullOff.has(m.parent)));
          const heads = mods.filter((m) => !m.sub);
          if (shown.length === 0) return null;
          const isCollapsed = collapsed.has(cat) && !findText;
          const selectable = isSuperTarget ? [] : mods.filter((m) => !lockedForCaller(m.key) && !platformOff(m.key));
          const viewOn = selectable.filter((m) => matrix[m.key]?.view).length;
          const allOn = selectable.length > 0 && viewOn === selectable.length;
          const someOn = viewOn > 0 && viewOn < selectable.length;
          const bulkActions: PermAction[] = (['create', 'edit', 'delete', 'export'] as PermAction[]).filter((a) =>
            selectable.some((m) => (m.actions as string[]).includes(a)));
          const theme = CATEGORY_THEMES[cat] ?? {
            cardBg: 'bg-white',
            cardBorder: 'border-slate-200',
            headerBg: 'bg-slate-50/70',
            headerBorder: 'border-slate-100',
            headerText: 'text-slate-700',
            badgeBg: 'bg-slate-100',
            badgeText: 'text-slate-500',
            divider: 'divide-slate-100',
            rowHover: 'hover:bg-slate-50/50',
            accent: 'accent-brand-600',
            toggleOn: 'bg-brand-600',
          };

          return (
            <div key={cat} className={`${theme.cardBg} rounded-xl border ${theme.cardBorder} shadow-sm overflow-hidden transition-shadow`}>
              <div className={`flex items-center gap-2 pl-2 pr-2.5 h-9 ${theme.headerBg} border-b ${theme.headerBorder}`}>
                <button type="button" onClick={() => setCollapsed((prev) => { const n = new Set(prev); if (n.has(cat)) n.delete(cat); else n.add(cat); return n; })}
                  className="flex items-center gap-1.5 min-w-0 shrink-0 hover:opacity-80" title={isCollapsed ? `Expand ${cat}` : `Collapse ${cat}`}>
                  {isCollapsed ? <ChevronRight size={14} className="text-slate-400 shrink-0" /> : <ChevronDown size={14} className="text-slate-400 shrink-0" />}
                  <span className={`text-xs font-bold ${theme.headerText} uppercase tracking-wider truncate`}>{cat}</span>
                  {cat === 'Sales Pipeline Columns' && <span className="ml-1 text-[10px] font-medium normal-case text-slate-500">· the columns inside Sales Pipelines</span>}
                  <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${theme.badgeBg} ${theme.badgeText} shrink-0`}>{heads.filter((m) => selectable.includes(m) && matrix[m.key]?.view).length}/{heads.length}</span>
                </button>
                <TriCheckbox checked={allOn} indeterminate={someOn} disabled={selectable.length === 0}
                  label="Select All" accentClass={theme.accent}
                  title={selectable.length === 0 ? 'No grantable modules in this category' : `Turn View ${allOn ? 'off' : 'on'} for every ${cat} module (actions untouched when turning on)`}
                  onChange={(on) => setCategoryView(cat, on)} />
                <div className="relative shrink-0 ml-auto">
                  <button type="button" onClick={() => setMenuFor(menuFor === cat ? null : cat)} disabled={selectable.length === 0}
                    className="flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:text-slate-800 border border-slate-200/90 rounded-md bg-white shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed"
                    title="Bulk actions for this category">
                    Actions
                    <ChevronDown size={12} className={`transition-transform ${menuFor === cat ? 'rotate-180' : ''}`} />
                  </button>
                  {menuFor === cat && (
                    <>
                      <button type="button" aria-label="Close menu" onClick={() => setMenuFor(null)} className="fixed inset-0 z-10 cursor-default" />
                      <div className="absolute right-0 z-20 mt-1 w-52 rounded-lg border border-slate-200 bg-white shadow-lg py-1">
                        {bulkActions.map((a) => (
                          <button key={a} type="button" onClick={() => setCategoryAction(cat, a)}
                            className="w-full text-left px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 hover:text-slate-900">
                            Enable {ACTION_LABELS[a]} for this category
                          </button>
                        ))}
                        <div className="border-t border-slate-100 mt-1 pt-1">
                          <button type="button" onClick={() => setCategoryAction(cat, 'clear')}
                            className="w-full text-left px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 hover:text-slate-900">
                            Clear optional actions (keep View)
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
              {!isCollapsed && (
                <div className={`divide-y ${theme.divider}`}>
                  {shown.map((m) => {
                    const locked = lockedForCaller(m.key);
                    const byCompany = platformOff(m.key);
                    const isOff = fullOff.has(m.key) || !!byCompany;
                    // A module that is fully off has no rights for anybody, so its row is shown switched off and locked.
                    const f = isOff ? emptyFlags0 : matrix[m.key];
                    return (
                      <div key={m.key} className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-1.5 ${m.sub ? 'pl-9 pr-3 bg-slate-50/60' : 'px-3'} ${theme.rowHover} transition-colors`}>
                        <label className="flex items-center gap-2 min-w-[9.5rem] cursor-pointer">
                          <button type="button" role="switch" aria-checked={f.view} disabled={locked || isSuperTarget || isOff} aria-label={m.label}
                            onClick={() => setModule(m.key, { view: !f.view })}
                            className={`relative w-8 h-4.5 rounded-full transition-colors shrink-0 ${f.view ? theme.toggleOn : 'bg-slate-300'} ${(locked || isSuperTarget) ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                            style={{ height: '18px', width: '32px' }}>
                            <span className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white shadow transition-all ${f.view ? 'left-[15px]' : 'left-0.5'}`} />
                          </button>
                          <span className={`truncate ${m.sub ? 'text-[11px] font-medium text-slate-700' : 'text-xs font-semibold text-slate-800'}`}>{m.sub ? `↳ ${m.label}` : m.label}</span>
                          {!m.sub && subModulesOf(m.key).length > 0 && f.view && <span className="text-[10px] text-slate-400 whitespace-nowrap">{subModulesOf(m.key).filter((c) => matrix[c.key]?.view).length}/{subModulesOf(m.key).length} menus inside</span>}
                          {locked && <Lock size={12} className="text-slate-400 shrink-0" />}
                          {byCompany && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 whitespace-nowrap" title={`${byCompany}. Switch it on in Company Management to use this menu.`}>{byCompany}</span>}
                          {m.key === 'retail-store' && !byCompany && <span className="text-[10px] text-slate-400 whitespace-nowrap" title="Which Retail Store menus each person sees is set inside the Retail Store, on its Access page">menus inside: Retail Store › Access</span>}
                          {!byCompany && fullOff.has(m.key) && <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-red-700 whitespace-nowrap" data-testid="off-badge">Off for everyone</span>}
                          {PIPELINE_ONLY[m.key] && <span className="text-[10px] text-slate-400 whitespace-nowrap" title="No sidebar entry — this permission controls the Sales Pipeline column, KPI tile and list access">via Sales Pipeline</span>}
                        </label>
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          {!NEVER_OFF.includes(m.key) && !locked && !byCompany && (
                            <button type="button" role="switch" aria-checked={fullOff.has(m.key)} aria-label={`Full off ${m.label}`}
                              title={fullOff.has(m.key) ? `Click to switch ${m.label} back on for the whole company` : `Switch ${m.label} fully off: its menu disappears for everyone in the company`}
                              onClick={() => void toggleFullOff(m.key, m.label)}
                              className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold transition-colors ${fullOff.has(m.key) ? 'border-red-600 bg-red-600 text-white hover:bg-red-700' : 'border-slate-200 bg-white text-slate-500 hover:border-red-300 hover:text-red-600'}`}>
                              <Power size={10} />{fullOff.has(m.key) ? 'Full off · click to turn on' : 'Full off'}
                            </button>
                          )}
                          {m.actions.filter((a) => a !== 'view').map((a) => (
                            <label key={a} className={`flex items-center gap-1 text-[11px] ${(locked || isSuperTarget || isOff || !f.view) ? 'text-slate-300 cursor-not-allowed' : 'text-slate-600 cursor-pointer hover:text-slate-900'}`}>
                              <input type="checkbox" disabled={locked || isSuperTarget || isOff || !f.view} checked={!!f[a]}
                                onChange={(e) => setModule(m.key, { [a]: e.target.checked } as Partial<Record<PermAction, boolean>>)}
                                className={`w-3.5 h-3.5 rounded ${theme.accent}`} />
                              {ACTION_LABELS[a]}
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        };

        // Distribute categories across two vertical columns so cards stack tightly with no blank gaps below shorter boxes
        const leftCategories = ['Marketing', 'Operations', 'HR', 'Management', 'AI Assistants'];
        const rightCategories = ['Sales', 'Sales Pipeline Columns', 'Finance', 'Legal', 'Chat & Support'];

        if (findText && !activeModules.some((m) => m.label.toLowerCase().includes(findText) || m.category.toLowerCase().includes(findText))) {
          return <p className="rounded-xl border border-slate-200 bg-white px-3 py-6 text-center text-sm text-slate-500">No menu matches “{find.trim()}”.</p>;
        }
        return (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
            <div className="flex flex-col gap-3">
              {leftCategories.map(renderCategoryCard)}
            </div>
            <div className="flex flex-col gap-3">
              {rightCategories.map(renderCategoryCard)}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

interface AccessUser {
  id: string;
  is_sales?: boolean;
  email: string;
  full_name: string;
  role: ErpRole;
  status: 'Active' | 'Inactive';
  company_id: string | null;
  company_name: string;
}

export function AccessPage() {
  const { profile, company, isSuperAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { companies } = useCompanies();
  const [users, setUsers] = useState<AccessUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [moduleCounts, setModuleCounts] = useState<Record<string, number>>({});
  const selectedUserId = searchParams.get('user') ?? null;
  const focusedCompany = searchParams.get('company') ?? null;

  const loadUsers = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('company_users')
      .select('id, email, full_name, role, status, company_id, companies!company_users_company_id_fkey(company_name)')
      .order('created_at', { ascending: false });
    if (error) console.error('Failed to load users:', error);
    const sales = await supabase.from('company_users').select('id').eq('is_sales', true);
    const salesIds = new Set(((sales.error ? [] : sales.data) as any[]).map((x) => x.id));
    const rows = ((data as any[]) || []).map((u) => ({
      is_sales: salesIds.has(u.id),
      id: u.id, email: u.email, full_name: u.full_name, role: u.role, status: u.status,
      company_id: u.company_id, company_name: u.companies?.company_name ?? (u.role === 'SUPER_ADMIN' ? 'All companies' : '—'),
    }));
    // Company Admins see their own company (RLS already restricts; this is display only).
    setUsers(isSuperAdmin ? rows : rows.filter((u) => u.company_id === profile?.company_id || u.id === profile?.id));
    setLoading(false);
  }, [isSuperAdmin, profile?.company_id, profile?.id]);
  useEffect(() => { loadUsers(); }, [loadUsers]);

  const visibleCompanies = useMemo(() => {
    const list = isSuperAdmin ? companies : companies.filter((c) => c.id === profile?.company_id);
    const q = query.trim().toLowerCase();
    const rf = roleFilter, sf = statusFilter;
    return list
      .filter((c) => !focusedCompany || c.id === focusedCompany)
      .map((c) => ({
        ...c,
        users: users.filter((u) =>
          u.company_id === c.id &&
          (!q || u.email.toLowerCase().includes(q) || (u.full_name || '').toLowerCase().includes(q)) &&
          (!rf || u.role === rf) &&
          (!sf || u.status === sf)),
      }))
      .filter((c) => {
        const q = query.trim().toLowerCase();
        return c.users.length > 0 || (!q && !roleFilter && !statusFilter && !focusedCompany) || (q && c.company_name.toLowerCase().includes(q));
      });
  }, [companies, users, query, roleFilter, statusFilter, focusedCompany, isSuperAdmin]);

  // Company Admins land expanded on their own company; deep links expand too.
  useEffect(() => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!isSuperAdmin && profile?.company_id) next.add(profile.company_id);
      if (focusedCompany) next.add(focusedCompany);
      const sel = users.find((u) => u.id === selectedUserId);
      if (sel?.company_id) next.add(sel.company_id);
      return next;
    });
  }, [isSuperAdmin, profile?.company_id, focusedCompany, selectedUserId, users]);

  const toggleCompany = async (id: string) => {
    setExpanded((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    // Lazy module counts for the expanded company (one small RPC per user).
    const list = users.filter((u) => u.company_id === id && moduleCounts[u.id] === undefined);
    if (!list.length) return;
    const entries = await Promise.all(list.map(async (u) => {
      const { data, error } = await supabase.rpc('erp_get_user_permissions', { p_user_id: u.id });
      if (error || !data) return [u.id, -1] as const;
      if (data.role === 'SUPER_ADMIN' || data.role === 'COMPANY_ADMIN') return [u.id, -2] as const; // full by role
      return [u.id, (data.permissions ?? []).filter((p: any) => p.can_view).length] as const;
    }));
    setModuleCounts((prev) => {
      const n = { ...prev };
      entries.forEach(([id, c]) => { n[id] = c; });
      return n;
    });
  };

  const selectUser = (id: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set('user', id); else next.delete('user');
    setSearchParams(next, { replace: true });
  };

  const selectedUser = users.find((u) => u.id === selectedUserId) ?? null;
  const canManage = (u: AccessUser) =>
    u.id !== profile?.id && (isSuperAdmin || (u.role !== 'SUPER_ADMIN' && u.company_id === profile?.company_id));
  const activeTab: 'users' | 'packages' = isSuperAdmin && searchParams.get('tab') === 'packages' ? 'packages' : 'users';
  const switchTab = (tab: 'users' | 'packages') => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'packages') next.set('tab', 'packages');
    else next.delete('tab');
    setSearchParams(next, { replace: true });
  };

  // Title lives in the top bar (same line as date/profile); nothing rendered here.
  const { setHeader } = useHeaderKpis();
  useEffect(() => {
    setHeader({
      title: 'Company & Access Management',
      subtitle: activeTab === 'packages'
        ? 'Menu Packages → Name Packages, Choose BI & Retail Menus, and Reuse While Creating Companies'
        : (isSuperAdmin ? 'All Companies → Company → Users → Permissions' : `${company?.company_name ?? 'Your company'} → Users → Permissions`),
    });
    return () => setHeader(null);
  }, [setHeader, isSuperAdmin, activeTab, company?.company_name]);

  return (
    <div className="p-3 bg-grid min-h-full space-y-2.5">
      {isSuperAdmin && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-xl border border-slate-200 px-3 py-2 shadow-sm">
          <div role="tablist" aria-label="Access management mode" className="inline-flex rounded-lg bg-slate-100 p-1 gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'users'}
              onClick={() => switchTab('users')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-all ${
                activeTab === 'users' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <KeyRound size={13} className="text-brand-600" />
              User Permissions
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'packages'}
              onClick={() => switchTab('packages')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-all ${
                activeTab === 'packages' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Package size={13} className="text-brand-600" />
              Menu Packages
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            {activeTab === 'packages'
              ? 'Save named menu presets here, then pick a package while creating or editing a company.'
              : 'Expand a company on the left to adjust individual user permissions, or switch to Menu Packages to create reusable presets.'}
          </p>
        </div>
      )}
      {activeTab === 'packages' ? (
        <AccessPackagesPanel companies={companies} />
      ) : (
        <>
      {focusedCompany && (
        <div className="mb-2">
          <Button variant="secondary" size="sm" onClick={() => { const n = new URLSearchParams(searchParams); n.delete('company'); n.delete('user'); setSearchParams(n, { replace: true }); }}>← All companies</Button>
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] gap-2.5 items-start">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-2.5 border-b border-slate-100 flex flex-col gap-2">
            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search companies or users…"
                className="w-full pl-8 pr-2.5 py-1.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-brand-500" />
            </div>
            <div className="flex gap-2">
              <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="flex-1 px-2 py-1.5 text-xs rounded-lg border border-slate-200 bg-white">
                <option value="">All roles</option>
                <option value="COMPANY_ADMIN">Company Admin</option>
                <option value="USER">Member</option>
                {isSuperAdmin && <option value="SUPER_ADMIN">Super Admin</option>}
              </select>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="flex-1 px-2 py-1.5 text-xs rounded-lg border border-slate-200 bg-white">
                <option value="">Any status</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {loading ? (
              <p className="text-sm text-slate-400 text-center py-8">Loading…</p>
            ) : visibleCompanies.length === 0 ? (
              <p className="text-sm text-slate-400 text-center py-8">No companies or users match.</p>
            ) : visibleCompanies.map((c) => {
              const open = expanded.has(c.id);
              return (
                <div key={c.id} className="border-b border-slate-100 last:border-0">
                  <button type="button" onClick={() => toggleCompany(c.id)}
                    className="w-full flex items-center gap-2 px-3 py-2 hover:bg-slate-50 text-left">
                    {open ? <ChevronDown size={14} className="text-slate-400 shrink-0" /> : <ChevronRight size={14} className="text-slate-400 shrink-0" />}
                    <Building2 size={14} className="text-brand-500 shrink-0" />
                    <span className="text-sm font-bold text-slate-800 truncate">{c.company_name}</span>
                    <span className="ml-auto text-[11px] text-slate-400 shrink-0">{c.users.length} user{c.users.length === 1 ? '' : 's'}</span>
                  </button>
                  {open && (
                    <div className="pb-1">
                      {c.users.length === 0 && <p className="text-xs text-slate-400 px-9 py-1.5">No users match the filters.</p>}
                      {c.users.map((u) => {
                        const mc = moduleCounts[u.id];
                        const active = u.id === selectedUserId;
                        return (
                          <button key={u.id} type="button" onClick={() => selectUser(active ? null : u.id)}
                            className={`w-full flex items-center gap-2 pl-9 pr-3 py-1 text-left hover:bg-brand-50/50 ${active ? 'bg-brand-50' : ''}`}>
                            <span className="min-w-0 flex-1">
                              <span className="block text-[13px] font-semibold text-slate-700 truncate">{u.full_name || u.email}</span>
                              <span className="block text-[11px] text-slate-400 truncate">
                                {roleName(u)} · {u.status}
                                {mc === undefined ? '' : mc === -2 ? ' · full access (role)' : ` · ${mc} modules`}
                              </span>
                            </span>
                            <Badge variant={u.status === 'Active' ? 'success' : 'error'} dot>{u.status}</Badge>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-3">
          {selectedUser ? (
            canManage(selectedUser) ? (
              <PermissionEditor key={selectedUser.id} userId={selectedUser.id} userEmail={selectedUser.email} userRole={selectedUser.role} companyId={selectedUser.company_id} companyName={selectedUser.company_name} onSaved={() => loadUsers()} />
            ) : (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <ShieldCheck size={28} className="text-slate-300 mb-3" />
                <p className="text-sm font-semibold text-slate-700">{selectedUser.email}</p>
                <p className="text-xs text-slate-400 mt-1 max-w-xs">
                  {selectedUser.id === profile?.id
                    ? 'You cannot edit your own permissions — ask another administrator.'
                    : 'You are not authorized to manage this user.'}
                </p>
              </div>
            )
          ) : (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <KeyRound size={28} className="text-slate-300 mb-3" />
              <p className="text-sm font-semibold text-slate-700">Select a user to manage access</p>
              <p className="text-xs text-slate-400 mt-1 max-w-xs">Expand a company, pick a user, then toggle modules and actions. Changes save only when you press Save Permissions.</p>
            </div>
          )}
        </div>
      </div>
        </>
      )}
    </div>
  );
}
