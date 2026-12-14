import { androidGoogleSignIn, isAndroidApp } from '@/lib/android/auth';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { applyDisabledModules, effectiveMatrix, type PermAction, type PermMatrix } from '@/config/permissions';
import { ATTENDANCE_LINKED_MODULES, fetchDisabledModules, RETAIL_LINKED_MODULES } from '@/lib/moduleSwitches';
import { isTauri } from '@/lib/desktop/isTauri';
import { desktopGoogleSignIn } from '@/lib/desktop/auth';

export type ErpRole = 'SUPER_ADMIN' | 'COMPANY_ADMIN' | 'USER' | 'SUPPORT';

export interface ErpProfile {
  id: string;
  email: string;
  full_name: string;
  role: ErpRole;
  status: 'Active' | 'Inactive';
  company_id: string | null;
  active_company_id: string | null;
  /** Support team member with View only switched on. */
  support_read_only?: boolean;
}

export interface ErpCompany {
  id: string;
  company_name: string;
  code: string | null;
  status: 'Active' | 'Inactive';
}

// Mirrors the `status` values returned by the erp_get_session() database function.
export type AuthStatus =
  | 'loading'
  | 'signed_out'
  | 'authorized'
  | 'not_registered'
  | 'inactive'
  | 'company_inactive'
  | 'not_google'
  | 'account_conflict'
  | 'error';

interface AuthContextValue {
  status: AuthStatus;
  /** Email of the Google account currently signed in to Supabase (may be unregistered). */
  email: string | null;
  profile: ErpProfile | null;
  /** The company whose data is currently visible. Null only for a Super Admin viewing all companies. */
  company: ErpCompany | null;
  /** Companies the Super Admin can switch between (empty for everyone else). */
  companies: ErpCompany[];
  isSuperAdmin: boolean;
  isCompanyAdmin: boolean;
  /** Technical support team: switches between the companies open to support, never the administration pages. */
  isSupport: boolean;
  /** Super Admin or support team: may pick the company in the top bar. */
  canSwitchCompany: boolean;
  /** Demo company this person may open for reference (Company / User Management), and whether it is open now. */
  demo: ErpDemo | null;
  setDemoMode: (on: boolean) => Promise<void>;
  errorMessage: string | null;
  /** Effective module/action matrix (single permission system). Empty until loaded. */
  permissions: PermMatrix | null;
  permsLoading: boolean;
  /** Module visible in navigation/views (dashboard is always visible). */
  /** Platform switches of the company (Company Management). A Super Admin always has both. */
  biEnabled: boolean;
  retailEnabled: boolean;
  attendanceEnabled: boolean;
  /** False until the switches have been read, so a company with BI off never flashes the BI screens. */
  platformsReady: boolean;
  canView: (moduleKey: string) => boolean;
  /** Action allowed within a module. */
  canDo: (moduleKey: string, action: PermAction) => boolean;
  refreshPermissions: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  /** TEMPORARY (local dev only): password sign-in. Remove once Google OAuth is configured locally. */
  signInWithPassword: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  setActiveCompany: (companyId: string | null) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface ErpDemo { id: string; company_name: string; active: boolean; read_only: boolean }

interface SessionPayload {
  demo?: ErpDemo | null;
  status: AuthStatus;
  email?: string | null;
  user?: ErpProfile | null;
  company?: ErpCompany | null;
  companies?: ErpCompany[] | null;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [email, setEmail] = useState<string | null>(null);
  const [profile, setProfile] = useState<ErpProfile | null>(null);
  const [company, setCompany] = useState<ErpCompany | null>(null);
  const [companies, setCompanies] = useState<ErpCompany[]>([]);
  const [demo, setDemo] = useState<ErpDemo | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<PermMatrix | null>(null);
  const [permsLoading, setPermsLoading] = useState(false);
  const loadedForUser = useRef<string | null>(null);
  const [platforms, setPlatforms] = useState({ bi: true, retail: true, attendance: true, ready: false });
  const platformsRef = useRef({ bi: true, retail: true, attendance: true });
  // in a demo the menus are the person's own company's (its menu access and platform switches), not the demo company's
  const menusCompanyRef = useRef<string | null>(null);

  // Which platforms (BI / Retail Store / Attendance) the user's company has switched on. Unknown or unreadable = on (nothing is hidden by mistake).
  // A Super Admin who picked one company sees it the way that company's people do (its switches and its menus);
  // with "All companies" everything is on.
  const loadPlatforms = useCallback(async (companyId: string | null | undefined, role: ErpRole | null | undefined) => {
    let bi = true, retail = true, attendance = true;
    if (role && companyId) {
      try {
        const { data, error } = await supabase.from('companies').select('bi_enabled, retail_enabled, attendance_enabled').eq('id', companyId).maybeSingle();
        if (!error && data) { bi = (data as any).bi_enabled !== false; retail = (data as any).retail_enabled !== false; attendance = (data as any).attendance_enabled !== false; }
      } catch { /* the switches are optional until the database script is applied */ }
    }
    platformsRef.current = { bi, retail, attendance };
    setPlatforms({ bi, retail, attendance, ready: true });
  }, []);

  const clear = useCallback(() => {
    loadedForUser.current = null;
    setEmail(null);
    setProfile(null);
    setCompany(null);
    setCompanies([]);
    setDemo(null);
    setPermissions(null);
    setPermsLoading(false);
    setErrorMessage(null);
    platformsRef.current = { bi: true, retail: true, attendance: true };
    setPlatforms({ bi: true, retail: true, attendance: true, ready: false });
  }, []);

  // Effective permissions always come from the database (erp_get_permissions),
  // never from client state. Admins resolve to full access by role.
  const loadPermissions = useCallback(async (role: ErpRole | null) => {
    setPermsLoading(true);
    try {
      const { data, error } = await supabase.rpc('erp_get_permissions');
      if (error) {
        console.error('erp_get_permissions failed:', error);
        setPermissions(null);
        return;
      }
      const payload = data as { role?: ErpRole | null; support_read_only?: boolean; demo?: { read_only?: boolean; modules?: string[] | null } | null; permissions?: { module_key: string; can_view: boolean; can_create: boolean; can_edit: boolean; can_delete: boolean; can_approve: boolean; can_export: boolean }[] };
      // modules switched fully off for the company (Access Management > Full off) are removed for everyone
      const off = await fetchDisabledModules(menusCompanyRef.current);
      // a company with the Retail Store switched off also loses the BI pages linked to it (Digital Store, Retail Orders, Partner & Online Sales)
      if (!platformsRef.current.retail) RETAIL_LINKED_MODULES.forEach((k) => { if (!off.includes(k)) off.push(k); });
      if (!platformsRef.current.attendance) ATTENDANCE_LINKED_MODULES.forEach((k) => { if (!off.includes(k)) off.push(k); });
      (window as unknown as { __fullOff?: string[] }).__fullOff = off;   // for support: type __fullOff in the browser console
      setPermissions(applyDisabledModules(effectiveMatrix(payload.role ?? role ?? null, payload.permissions, { readOnly: !!payload.support_read_only, demo: payload.demo ? { readOnly: payload.demo.read_only !== false, modules: payload.demo.modules ?? null } : null }), off));
    } catch (e) {
      console.error('erp_get_permissions failed:', e);
      setPermissions(null);
    } finally {
      setPermsLoading(false);
    }
  }, []);

  // Role, company and status always come from the database (erp_get_session), never from client state.
  const loadErpSession = useCallback(async () => {
    const { data, error } = await supabase.rpc('erp_get_session');
    if (error) {
      console.error('erp_get_session failed:', error);
      setErrorMessage(error.message);
      setStatus('error');
      return;
    }
    const payload = data as SessionPayload;
    setEmail(payload.email ?? null);
    setProfile(payload.user ?? null);
    setCompany(payload.company ?? null);
    setCompanies(payload.companies ?? []);
    setDemo(payload.demo ?? null);
    setErrorMessage(null);
    if (payload.status === 'authorized' && payload.user) { menusCompanyRef.current = payload.demo?.active ? payload.user.company_id ?? null : null; await loadPlatforms(menusCompanyRef.current ?? payload.company?.id, payload.user.role); }
    setStatus(payload.status);
    if (payload.status === 'authorized' && payload.user) {
      void loadPermissions(payload.user.role);
    } else {
      setPermissions(null);
    }
  }, [loadPermissions, loadPlatforms]);

  useEffect(() => {
    // The Retail Store keeps its own copy of "who is signed in" in this browser. It must never outlive the BI sign-in,
    // or the next person to sign in here would briefly see the previous user's Retail view.
    const forgetRetailSession = () => {
      try {
        localStorage.removeItem('cncforge_session');
        localStorage.removeItem('cncforge_cart');
        localStorage.removeItem('super_active_company');
        sessionStorage.removeItem('cncforge_gtoken');
      } catch { /* storage blocked: nothing to clear */ }
    };
    const handleSession = (userId: string | null) => {
      if (!userId) {
        forgetRetailSession();
        loadedForUser.current = null;
        clear();
        setStatus('signed_out');
        return;
      }
      if (loadedForUser.current === userId) return; // token refreshes don't need a reload
      if (loadedForUser.current) forgetRetailSession(); // a different person signed in without signing out first
      loadedForUser.current = userId;
      setStatus('loading');
      loadErpSession();
    };

    supabase.auth.getSession().then(({ data: { session } }) => handleSession(session?.user.id ?? null));

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      // Defer: calling other supabase methods inside this callback can deadlock supabase-js.
      setTimeout(() => handleSession(session?.user.id ?? null), 0);
    });
    return () => subscription.unsubscribe();
  }, [clear, loadErpSession]);

  const signInWithGoogle = useCallback(async () => {
    if (isTauri()) {
      // Desktop shell: system browser + loopback redirect (Tauri blocks
      // top-level navigation of the main webview). The session is handed back
      // to supabase-js here; everything downstream (profile, permissions, RLS)
      // is identical to the web flow.
      try {
        await desktopGoogleSignIn();
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
        setStatus('error');
      }
      return;
    }
    if (isAndroidApp()) {
      // Android app: the system browser + a return link that opens this app (the page itself lives at https://localhost).
      try {
        await androidGoogleSignIn();
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
        setStatus('error');
      }
      return;
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin + '/',
        queryParams: { prompt: 'select_account' },
      },
    });
    if (error) {
      setErrorMessage(error.message);
      setStatus('error');
    }
  }, []);

  // TEMPORARY (local dev only): Google OAuth has no credentials configured locally, so this
  // lets you sign in against the local Supabase with a password instead. The onAuthStateChange
  // listener above picks the session up and loads the BI profile as usual.
  // TODO: delete this callback and the matching form in LoginScreen.tsx once
  // SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID/SECRET are set for local dev.
  const signInWithPassword = useCallback(async (emailAddress: string, password: string) => {
    setErrorMessage(null);
    setStatus('loading');
    const { error } = await supabase.auth.signInWithPassword({ email: emailAddress, password });
    if (error) {
      setErrorMessage(error.message);
      setStatus('error');
    }
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    clear();
    setStatus('signed_out');
  }, [clear]);

  const refresh = useCallback(async () => {
    await loadErpSession();
  }, [loadErpSession]);

  const refreshPermissions = useCallback(async () => {
    await loadPlatforms(menusCompanyRef.current ?? company?.id, profile?.role);
    await loadPermissions(profile?.role ?? null);
  }, [loadPermissions, loadPlatforms, company?.id, profile?.role]);

  const canView = useCallback((moduleKey: string) => {
    if (moduleKey === 'dashboard') return true;
    return permissions?.[moduleKey]?.view ?? false;
  }, [permissions]);

  const canDo = useCallback((moduleKey: string, action: PermAction) => {
    return permissions?.[moduleKey]?.[action] ?? false;
  }, [permissions]);

  const setActiveCompany = useCallback(async (companyId: string | null) => {
    const { error } = await supabase.rpc('erp_set_active_company', { p_company_id: companyId });
    if (error) {
      alert('Could not switch company: ' + error.message);
      return;
    }
    await loadErpSession();
  }, [loadErpSession]);

  const setDemoMode = useCallback(async (on: boolean) => {
    const { error } = await supabase.rpc('erp_set_demo_mode', { p_on: on });
    if (error) { alert((on ? 'Could not open the demo: ' : 'Could not go back: ') + error.message); return; }
    await loadErpSession();
  }, [loadErpSession]);

  const value: AuthContextValue = {
    status,
    email,
    profile,
    company,
    companies,
    isSuperAdmin: status === 'authorized' && profile?.role === 'SUPER_ADMIN',
    isCompanyAdmin: status === 'authorized' && profile?.role === 'COMPANY_ADMIN',
    isSupport: status === 'authorized' && profile?.role === 'SUPPORT',
    canSwitchCompany: status === 'authorized' && (profile?.role === 'SUPER_ADMIN' || profile?.role === 'SUPPORT'),
    demo,
    setDemoMode,
    errorMessage,
    permissions,
    permsLoading,
    biEnabled: platforms.bi,
    retailEnabled: platforms.retail,
    attendanceEnabled: platforms.attendance,
    platformsReady: platforms.ready,
    canView,
    canDo,
    refreshPermissions,
    signInWithGoogle,
    signInWithPassword,
    signOut,
    refresh,
    setActiveCompany,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
