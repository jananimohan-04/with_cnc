// /oauth/consent: an AI app (ChatGPT, Claude, ...) asks to use Argus BI as the signed-in person.
// Supabase Auth's OAuth 2.1 server sends the person here with ?authorization_id=...; they sign in to BI if needed,
// see which app is asking and what it may do, and Allow or Deny. The app then works with their own BI access only
// (their companies, menus and database rules); the connector (server/mcp/routes.cjs) only reads.
import { useEffect, useState } from 'react';
import { CheckCircle2, Eye, Lock, ShieldCheck, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { LoginScreen } from '@/components/LoginScreen';
import { PENDING } from './pendingConsent';
import { syncAiAppLinks } from '@/lib/aiAppLinks';

type Details = { authorization_id: string; redirect_uri: string; scope: string; client: { name: string; uri: string; logo_uri: string }; user: { email: string } };

export function OAuthConsentPage() {
  const { status, company, profile } = useAuth();
  const id = new URLSearchParams(window.location.search).get('authorization_id') || '';
  const [details, setDetails] = useState<Details | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'' | 'allow' | 'deny'>('');

  // remember the request while the person signs in
  useEffect(() => {
    if (id && status === 'signed_out') { try { sessionStorage.setItem(PENDING, JSON.stringify({ id, at: Date.now() })); } catch { /* not kept */ } }
  }, [id, status]);

  useEffect(() => {
    if (!id || status !== 'authorized') return;
    try { sessionStorage.removeItem(PENDING); } catch { /* nothing kept */ }
    let gone = false;
    (async () => {
      const { data, error: err } = await supabase.auth.oauth.getAuthorizationDetails(id);
      if (gone) return;
      if (err || !data) { setError(err?.message || 'This request is no longer valid. Start the connection again from the AI app.'); return; }
      if (!('authorization_id' in data)) { await syncAiAppLinks(); window.location.href = data.redirect_url; return; }   // allowed before: record it, straight back to the app
      setDetails(data as Details);
    })();
    return () => { gone = true; };
  }, [id, status]);

  const decide = async (allow: boolean) => {
    setBusy(allow ? 'allow' : 'deny');
    const { data, error: err } = allow
      ? await supabase.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true });
    if (err || !data?.redirect_url) { setBusy(''); setError(err?.message || 'Could not send your answer. Try again from the AI app.'); return; }
    // record the approval from this Google-signed-in session, so the database accepts the app's sign-in
    if (allow && (await syncAiAppLinks()) === null) {
      setBusy('');
      setError('The app was allowed, but BI could not record it (the SQL file 20270106000000_ai_app_links.sql may not be run yet). Ask your administrator, then connect again.');
      return;
    }
    window.location.href = data.redirect_url;
  };

  if (!id) return <Shell><p className="text-sm text-slate-600">This page opens when an AI app such as ChatGPT asks to connect to Argus BI. Start the connection from the app.</p></Shell>;
  if (status === 'signed_out') return <LoginScreen />;
  if (status === 'loading') return <Shell><Spinner /></Shell>;
  if (status !== 'authorized') return <Shell><p className="text-sm text-rose-700">Your sign-in has no access to Argus BI, so it cannot be connected to an AI app. Ask your administrator.</p></Shell>;
  if (error) return <Shell><p className="text-sm text-rose-700">{error}</p></Shell>;
  if (!details) return <Shell><Spinner /></Shell>;

  const app = details.client.name || 'An AI app';
  let host = '';
  try { host = new URL(details.redirect_uri).host; } catch { host = details.redirect_uri; }
  return (
    <Shell>
      <div className="flex items-center gap-3">
        {details.client.logo_uri
          ? <img src={details.client.logo_uri} alt="" className="h-11 w-11 rounded-xl border border-slate-200 object-contain bg-white" />
          : <div className="h-11 w-11 rounded-xl bg-slate-900 text-white flex items-center justify-center font-black">{app.slice(0, 1).toUpperCase()}</div>}
        <div className="min-w-0">
          <h1 className="text-lg font-black text-slate-900 leading-tight">{app} wants to use Argus BI</h1>
          <p className="text-xs text-slate-500 truncate">as {profile?.full_name || details.user.email} · returns to {host}</p>
        </div>
      </div>

      <ul className="mt-5 space-y-2.5 text-sm text-slate-700">
        <li className="flex gap-2.5"><Eye size={17} className="text-orange-600 shrink-0 mt-0.5" /><span><b>Read</b> your BI data to answer you: enquiries, quotations, orders, delivery challans, invoices and payments, stock, work orders and job cards, purchase orders, customers, Leads CRM leads and calls.</span></li>
        <li className="flex gap-2.5"><Lock size={17} className="text-orange-600 shrink-0 mt-0.5" /><span><b>Only what you can see</b> in BI: {company ? <>the company <b>{company.company_name}</b>, </> : null}your menus and your rights. Nothing more.</span></li>
        <li className="flex gap-2.5"><ShieldCheck size={17} className="text-orange-600 shrink-0 mt-0.5" /><span><b>It can add, edit and delete</b> records only within your menus and your Create / Edit / Delete rights. Every action is recorded in the Audit Log.</span></li>
      </ul>

      <p className="mt-4 text-[11px] text-slate-500">You can remove this connection any time in the AI app's settings (Apps / Connectors).</p>
      <div className="mt-5 grid grid-cols-2 gap-2.5">
        <button type="button" disabled={!!busy} onClick={() => void decide(false)} className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
          <XCircle size={16} /> {busy === 'deny' ? 'Saying no…' : 'Deny'}
        </button>
        <button type="button" disabled={!!busy} onClick={() => void decide(true)} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white shadow hover:bg-orange-700 disabled:opacity-60">
          <CheckCircle2 size={16} /> {busy === 'allow' ? 'Connecting…' : 'Allow'}
        </button>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-white to-orange-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="mb-5 flex items-center gap-2">
          <img src="/argus-logo.png" alt="Argus" className="h-6 w-auto" />
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Connect an AI app</span>
        </div>
        {children}
      </div>
    </div>
  );
}

const Spinner = () => <div className="flex justify-center py-6"><div className="h-8 w-8 rounded-full border-4 border-orange-500 border-t-transparent animate-spin" /></div>;
