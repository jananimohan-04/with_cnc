/* Auth — mirrors legacy js/auth.js + loginAs behavior exactly. */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { supabase as biSupabase } from '@/lib/supabase';
import { getSession, setSession, setGoogleToken, googleToken, api, API_BASE, resolveUrl, universalFetch } from './api';

const apiUrl = (p) => resolveUrl(p);

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

const DEMO = {
  super_admin: { role: 'super_admin', name: 'Janani Mohan', companyId: null, email: 'jananimohan44@gmail.com' },
  super_admin_argus: { role: 'super_admin', name: 'Technologies Argus', companyId: null, email: 'technologiesargus@gmail.com' },
  company_admin: { role: 'company_admin', name: 'argus', companyId: 'C-ARGUS', email: 'argushexadoc2021@gmail.com' },
  content_writer: { role: 'content_writer', name: 'Content Writer', companyId: 'C-ARGUS', email: 'content.writer@arguscnc.com' },
  finance: { role: 'finance', name: 'Finance Reviewer', companyId: 'C-ARGUS', email: 'finance@arguscnc.com' },
  sales_regional_partner: { role: 'sales_regional_partner', name: 'Regional Partner (+10%)', companyId: 'C-ARGUS', email: 'regional.partner@arguscnc.com', markupPct: 10, salesTier: 'Regional Partner' },
  sales_channel_partner: { role: 'sales_channel_partner', name: 'Channel Partner (+15%)', companyId: 'C-ARGUS', email: 'channel.partner@arguscnc.com', markupPct: 15, salesTier: 'Channel Partner' },
  sales_referral_partner: { role: 'sales_referral_partner', name: 'Referral Partner (+5%)', companyId: 'C-ARGUS', email: 'referral.partner@arguscnc.com', markupPct: 5, salesTier: 'Referral Partner' },
  sales_user: { role: 'sales_user', name: 'janani (Direct Sales)', companyId: 'C-ARGUS', email: 'jananimohan1604@gmail.com', markupPct: 0 }
};

export function AuthProvider({ children }) {
  const [me, setMe] = useState(() => getSession());
  const [ready, setReady] = useState(false);   // not ready until the sign-in lookup has finished
  const [oauth, setOauth] = useState(null); // supabase client or null
  const resolved = useRef(false);

  const refreshPermissions = useCallback(async () => {
    try {
      const cur = getSession();
      if (!cur) return;
      let t = googleToken();
      if (!t) {
        try {
          const { data: biData } = await biSupabase.auth.getSession();
          t = biData?.session?.access_token || null;
          if (t) setGoogleToken(t);
        } catch { /* noop */ }
      }
      const cid = cur.role === 'super_admin' ? (cur.companyId || '') : (cur.companyId || 'C-ARGUS');
      const r = await universalFetch(apiUrl('/api/me'), {
        headers: {
          'Content-Type': 'application/json',
          'x-role': cur.role || 'sales_user',
          'x-company-id': cid,
          'x-user-name': cur.name || '',
          'x-user-email': cur.email || '',
          'x-user-id': cur.id || '',
          ...(t ? { Authorization: 'Bearer ' + t } : {})
        }
      });
      const j = await r.json().catch(() => ({}));
      const u = (j && j.data) || {};
      if (u && u.role) {
        setMe(prev => {
          const updated = {
            ...(prev || cur),
            ...u,
            effectivePermissions: u.effectivePermissions || [],
            menuOverrides: u.menuOverrides || {},
            globalDisabledMenus: u.globalDisabledMenus || []
          };
          setSession(updated);
          return updated;
        });
      }
    } catch (e) {
      console.warn('refreshPermissions error', e);
    }
  }, []);

  const resolveMe = useCallback(async (token) => {
    // the Retail server can be busy or waking up on the first request after the page opens: try a few times before giving up
    let u = {};
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const r = await universalFetch(apiUrl('/api/me'), { headers: { Authorization: 'Bearer ' + (token || '') } });
        const j = await r.json().catch(() => ({}));
        u = (j && j.data) || {};
        if (u.role) break;
      } catch { /* network hiccup: retry */ }
      await new Promise((res) => setTimeout(res, 600 * (attempt + 1)));
    }
    if (!u.role) throw new Error('no role');
    const s = {
      id: u.id,
      role: u.role,
      companyId: u.companyId,
      name: u.name || 'User',
      email: u.email || '',
      google: true,
      salesTier: u.salesTier,
      markupPct: u.markupPct,
      termsAccepted: u.termsAccepted,
      effectivePermissions: u.effectivePermissions || [],
      menuOverrides: u.menuOverrides || {},
      globalDisabledMenus: u.globalDisabledMenus || [],
      retailOff: !!u.retailOff,   // the company's switch (Company Management)
      biOff: !!u.biOff,
      storeOff: !!u.storeOff      // this person's switch (Access Management)
    };
    setSession(s);
    setMe(s);
    return s;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        // 1. Check if the parent BI application already has an active Supabase session
        let biToken = null;
        try {
          const { data: biData } = await biSupabase.auth.getSession();
          if (biData?.session?.access_token) {
            biToken = biData.session.access_token;
            setGoogleToken(biToken);
          }
        } catch { /* noop */ }

        // 2. Query Retail server configuration
        let cfg = {};
        try {
          const r = await universalFetch(apiUrl('/api/config'));
          const j = await r.json();
          cfg = (j && j.data) || {};
        } catch (e) {
          console.warn('Could not load /api/config', e);
        }

        if (cfg.googleEnabled && cfg.supabaseUrl && cfg.publishableKey) {
          const client = createClient(cfg.supabaseUrl, cfg.publishableKey);
          setOauth(client);
          const { data } = await client.auth.getSession();
          const token = data?.session?.access_token || biToken;
          if (token) {
            setGoogleToken(token);
            if (!resolved.current) {
              resolved.current = true;
              // the signed-in BI user decides who this is; a stale/demo session must never survive a failed lookup
              await resolveMe(token).catch(() => { if (!getSession()?.google) { setSession(null); setMe(null); } });
            }
          } else {
            const cur = getSession();
            if (cur && !cur.google) { setSession(null); setMe(null); }   // leftover demo session while nobody is signed in
          }
          client.auth.onAuthStateChange(async (ev, sess) => {
            if ((ev === 'SIGNED_IN' || ev === 'INITIAL_SESSION') && sess) {
              setGoogleToken(sess.access_token);
              if (resolved.current && ev === 'INITIAL_SESSION') return;   // already being resolved by the start-up lookup
              resolved.current = true;
              await resolveMe(sess.access_token).catch(() => { if (!getSession()?.google) { setSession(null); setMe(null); } });
            }
            if (ev === 'TOKEN_REFRESHED' && sess) setGoogleToken(sess.access_token);   // the token expires hourly; keep the new one
            if (ev === 'SIGNED_OUT') {
              setGoogleToken(null); setSession(null); setMe(null); resolved.current = false;
            }
          });
        } else if (biToken) {
          // If server config didn't supply custom keys or /api/config timed out, resolve via active BI session token
          if (!resolved.current) {
            resolved.current = true;
            await resolveMe(biToken).catch(() => { if (!getSession()?.google) { setSession(null); setMe(null); } });
          }
        } else {
          // Live site without Google/Supabase on the Retail server: a saved demo session must not pass for a real user
          if (import.meta.env.PROD) { setSession(null); setMe(null); setReady(true); return; }
          // If in demo/local mode and we have a session, refresh permissions from server
          await refreshPermissions();
        }
      } catch (err) {
        console.warn('Retail auth initialization error:', err);
        // Fallback attempt with BI token
        try {
          const { data: biData } = await biSupabase.auth.getSession();
          const fallbackToken = biData?.session?.access_token;
          if (fallbackToken && !resolved.current) {
            resolved.current = true;
            setGoogleToken(fallbackToken);
            await resolveMe(fallbackToken);
          }
        } catch { /* offline demo continues */ }
      }
      setReady(true);
    })();
  }, [resolveMe, refreshPermissions]);

  const loginAs = useCallback(async (role) => {
    const s = { ...DEMO[role] };
    setSession(s);
    setMe(s);
    try {
      const res = await universalFetch(apiUrl('/api/me'), {
        headers: {
          'x-role': s.role,
          'x-company-id': s.role === 'super_admin' ? '' : (s.companyId || 'C-ARGUS'),
          'x-user-name': s.name || '',
          'x-user-email': s.email || ''
        }
      });
      const j = await res.json().catch(() => ({}));
      if (j && j.data) {
        const full = { ...s, ...j.data };
        setSession(full);
        setMe(full);
        return full;
      }
    } catch {}
    return s;
  }, []);

  const googleLogin = useCallback(async () => {
    if (!oauth) throw new Error('Google login not configured yet');
    const redirectUrl = window.location.origin + window.location.pathname;
    const { error } = await oauth.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirectUrl } });
    if (error) throw error;
  }, [oauth]);

  const logout = useCallback(async () => {
    try { if (oauth) await oauth.auth.signOut(); } catch { /* noop */ }
    setGoogleToken(null);
    setSession(null);
    setMe(null);
    resolved.current = false;
  }, [oauth]);

  const loginAsEmail = useCallback(async (email) => {
    email = (email || '').trim().toLowerCase();
    try {
      const res = await universalFetch(apiUrl('/api/me'), {
        headers: {
          'x-user-email': email
        }
      });
      const j = await res.json().catch(() => ({}));
      if (j && j.data && j.data.role) {
        const full = { ...j.data, google: false };
        setSession(full);
        setMe(full);
        return full;
      }
    } catch (e) {
      console.warn('loginAsEmail error', e);
    }
    return null;
  }, []);

  return <AuthCtx.Provider value={{ me, ready, oauthReady: !!oauth, loginAs, loginAsEmail, googleLogin, logout, resolveMe, setMe, refreshPermissions }}>{children}</AuthCtx.Provider>;
}
