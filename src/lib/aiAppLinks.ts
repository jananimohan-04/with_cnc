// AI apps (ChatGPT, Claude) the person approved to use Argus BI (Supabase OAuth 2.1 server, connector /api/mcp).
// BI records them from the person's own Google-signed-in session, so the database accepts those apps' sign-ins
// (SQL 20270106000000_ai_app_links.sql). Apps the person no longer approves are dropped.
import { supabase } from '@/lib/supabase';

/** Records the approved AI apps; returns how many, or null when it could not (OAuth server off, SQL not run yet). */
export async function syncAiAppLinks(): Promise<number | null> {
  try {
    const { data, error } = await supabase.auth.oauth.listGrants();
    if (error || !Array.isArray(data)) return null;
    const apps = data.map((g) => ({ id: g.client?.id, name: g.client?.name })).filter((a) => a.id);
    const r = await supabase.rpc('erp_ai_app_links_sync' as never, { p_apps: apps } as never);
    return r.error ? null : Number(r.data) || 0;
  } catch { return null; }
}

/** Once per browser session after signing in to BI (keeps ChatGPT / Claude working without opening the consent page again). */
export function syncAiAppLinksOnce() {
  try {
    if (sessionStorage.getItem('bi-ai-links-synced')) return;
    sessionStorage.setItem('bi-ai-links-synced', '1');
  } catch { /* storage blocked: sync anyway */ }
  void syncAiAppLinks();
}
