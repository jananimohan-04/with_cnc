// Leads CRM inside BI: lead capture (Facebook / Instagram lead ads, LinkedIn lead-gen forms, website form) —
// originally routers/integrations.py. Everything that needs a provider secret runs on the BI server
// (server/crm/routes.cjs, /api/crm/...): these handlers forward the page's calls there with the person's sign-in
// token, so the Meta / LinkedIn secrets and the token encryption key never reach the browser. The activity log is
// read straight from crm_integration_logs (row security: owner / admin / manager).

import { supabase } from '@/lib/supabase';
import { API_BASE } from '@/retail/api';
import { PERMISSIONS } from '../lib/permissions';
import { dbError, fail, pageParams, pageResult, requirePerm, type Ctx, type Route } from './core';

/** The BI server: same site on the web, the website itself from the desktop / phone apps. */
const SERVER = String(API_BASE || '').replace(/\/+$/, '');

const SETUP_SQL_MESSAGE = 'Lead capture is not set up in the database yet. Please ask your administrator to run the SQL file 20261203000000_crm_integrations.sql, then refresh this page.';

export const server = <T,>(ctx: Ctx, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> =>
  serverAt<T>(`/api/crm/companies/${encodeURIComponent(ctx.companyId)}${path}`, method, body);

async function serverAt<T>(url: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) fail(401, 'unauthenticated', 'Your BI session has ended. Sign in again.');
  let res: Response;
  try {
    res = await fetch(`${SERVER}${url}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    return fail(503, 'unavailable', 'Could not reach the BI server. Check your internet connection.');
  }
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (!res.ok) {
    if (!json || typeof json.message !== 'string') {
      // an HTML page or nothing at all: the server does not have lead capture yet
      fail(res.status === 404 ? 503 : res.status, 'unavailable', 'Lead capture is not available on the BI server yet. Please try again after the next update.');
    }
    if (json.code === 'setup_needed') fail(503, 'setup_needed', /20261204/.test(String(json.message)) ? String(json.message) : SETUP_SQL_MESSAGE);
    fail(res.status, String(json.code || 'error'), json.message as string, (json.details as Record<string, unknown>) || undefined);
  }
  return json as T;
}

const marketing = (ctx: Ctx) => requirePerm(ctx, PERMISSIONS.CAMPAIGN_MANAGE, 'Campaigns are managed by owners, admins and Marketing Managers.');
const publisher = (ctx: Ctx) => requirePerm(ctx, PERMISSIONS.CAMPAIGN_PUBLISH, 'Only owners and admins can publish campaigns or change what runs on the ad platform.');
const read = (ctx: Ctx) => requirePerm(ctx, PERMISSIONS.INTEGRATION_READ, 'Platform connections are changed by owners, admins and Marketing Managers.');
const manage = (ctx: Ctx) => requirePerm(ctx, PERMISSIONS.INTEGRATION_MANAGE, 'Platform connections are changed by owners, admins and Marketing Managers.');

export const integrationRoutes: Route[] = [
  // ---- Campaign Manager: Meta Marketing API (server/crm/metaAds.cjs). Writes are confirmed by Meta before they show.
  { method: 'GET', path: '/meta/assets', handler: async (ctx) => { marketing(ctx); return server(ctx, 'GET', '/meta/assets'); } },
  // targeting places (countries, states, cities, PIN codes) and the ad account's billing state, both read from Meta
  { method: 'GET', path: '/meta/geo-search', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'GET', `/meta/geo-search?${new URLSearchParams({ q: String(req.query.get('q') ?? '').slice(0, 80), country: String(req.query.get('country') ?? '').slice(0, 2) })}`); } },
  { method: 'GET', path: '/meta/ad-accounts/:account_id/billing', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'GET', `/meta/ad-accounts/${encodeURIComponent(req.params.account_id)}/billing`); } },
  { method: 'POST', path: '/meta/sync-ads', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'POST', '/meta/sync-ads', req.body ?? {}); } },
  { method: 'POST', path: '/meta/ad-accounts/select', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'POST', '/meta/ad-accounts/select', req.body ?? {}); } },
  // what Meta has now, for the edit form; only the people who may save it (publisher) open it
  { method: 'GET', path: '/meta/objects/:object_id/edit', handler: async (ctx, req) => { publisher(ctx); return server(ctx, 'GET', `/meta/objects/${encodeURIComponent(req.params.object_id)}/edit`); } },
  {
    method: 'POST', path: '/meta/objects/:object_id/:change',
    handler: async (ctx, req) => {
      publisher(ctx);
      if (!['status', 'budget', 'edit'].includes(req.params.change)) fail(404, 'not_found', 'Not found.');
      return server(ctx, 'POST', `/meta/objects/${encodeURIComponent(req.params.object_id)}/${req.params.change}`, req.body ?? {});
    },
  },
  { method: 'POST', path: '/meta/lead-forms', handler: async (ctx, req) => { publisher(ctx); return server(ctx, 'POST', '/meta/lead-forms', req.body ?? {}); } },
  { method: 'POST', path: '/meta/media', handler: async (ctx, req) => { publisher(ctx); return server(ctx, 'POST', '/meta/media', req.body ?? {}); } },
  {
    method: 'GET', path: '/meta/media-library',
    handler: async (ctx, req) => {
      marketing(ctx);
      const qs = new URLSearchParams();
      for (const k of ['ad_account_id', 'page_id', 'ig_id']) {
        const v = String(req.query.get(k) ?? '').trim();
        if (v) qs.set(k, v);
      }
      const q = qs.toString();
      return server(ctx, 'GET', `/meta/media-library${q ? `?${q}` : ''}`);
    },
  },
  { method: 'POST', path: '/meta/preview', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'POST', '/meta/preview', req.body ?? {}); } },
  { method: 'POST', path: '/meta/publish', handler: async (ctx, req) => { publisher(ctx); return server(ctx, 'POST', '/meta/publish', req.body ?? {}); } },
  // ---- Create Post (Social Content Studio, server/crm/socialPublisher.cjs): organic posts, photos, videos, Reels & Stories
  { method: 'GET', path: '/posts/channels', handler: async (ctx) => { requirePerm(ctx, PERMISSIONS.CAMPAIGN_READ, 'Ask a manager to view publishing channels.'); return server(ctx, 'GET', '/posts/channels'); } },
  { method: 'POST', path: '/posts/upload-url', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'POST', '/posts/upload-url', req.body ?? {}); } },
  {
    method: 'GET', path: '/posts/media-sign',
    handler: async (ctx, req) => {
      requirePerm(ctx, PERMISSIONS.CAMPAIGN_READ, 'Ask a manager to preview media.');
      return server(ctx, 'GET', `/posts/media-sign?${new URLSearchParams({ path: String(req.query.get('path') ?? ''), bucket: String(req.query.get('bucket') ?? '') })}`);
    },
  },
  { method: 'POST', path: '/posts/publish', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'POST', '/posts/publish', req.body ?? {}); } },
  // ---- LinkedIn Marketing API (server/crm/linkedinAds.cjs)
  { method: 'GET', path: '/linkedin-ads/accounts', handler: async (ctx) => { marketing(ctx); return server(ctx, 'GET', '/linkedin-ads/accounts'); } },
  { method: 'POST', path: '/linkedin-ads/accounts/select', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'POST', '/linkedin-ads/accounts/select', req.body ?? {}); } },
  { method: 'POST', path: '/linkedin-ads/sync', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'POST', '/linkedin-ads/sync', req.body ?? {}); } },
  { method: 'GET', path: '/linkedin-ads/setup', handler: async (ctx) => { marketing(ctx); return server(ctx, 'GET', '/linkedin-ads/setup'); } },
  { method: 'GET', path: '/linkedin-ads/geo', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'GET', `/linkedin-ads/geo?q=${encodeURIComponent(req.query.get('q') ?? '')}`); } },
  { method: 'POST', path: '/linkedin-ads/publish', handler: async (ctx, req) => { publisher(ctx); return server(ctx, 'POST', '/linkedin-ads/publish', req.body ?? {}); } },
  {
    method: 'POST', path: '/linkedin-ads/campaigns/:campaign_id/:change',
    handler: async (ctx, req) => {
      publisher(ctx);
      if (!['status', 'budget'].includes(req.params.change)) fail(404, 'not_found', 'Not found.');
      return server(ctx, 'POST', `/linkedin-ads/campaigns/${encodeURIComponent(req.params.campaign_id)}/${req.params.change}`, req.body ?? {});
    },
  },
  // ---- Social Inbox replies (server/crm/inbox.cjs): sent through Meta, stored once Meta confirms
  {
    method: 'POST', path: '/inbox/conversations/:conversation_id/reply',
    handler: async (ctx, req) => {
      requirePerm(ctx, PERMISSIONS.INBOX_REPLY, 'Viewers cannot reply to customers.');
      return server(ctx, 'POST', `/inbox/conversations/${encodeURIComponent(req.params.conversation_id)}/reply`, req.body ?? {});
    },
  },
  {
    // load the existing Messenger / Instagram chats (read only); owners, admins and both managers
    method: 'POST', path: '/inbox/sync',
    handler: async (ctx) => {
      requirePerm(ctx, PERMISSIONS.INTEGRATION_READ, 'Ask a manager to sync the chats.');
      return server(ctx, 'POST', '/inbox/sync', {});
    },
  },
  // ---- Google Ads API (server/crm/googleAds.cjs)
  { method: 'GET', path: '/google-ads/customers', handler: async (ctx) => { marketing(ctx); return server(ctx, 'GET', '/google-ads/customers'); } },
  { method: 'POST', path: '/google-ads/customers/select', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'POST', '/google-ads/customers/select', req.body ?? {}); } },
  { method: 'POST', path: '/google-ads/sync', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'POST', '/google-ads/sync', req.body ?? {}); } },
  { method: 'POST', path: '/google-ads/geo-suggest', handler: async (ctx, req) => { marketing(ctx); return server(ctx, 'POST', '/google-ads/geo-suggest', req.body ?? {}); } },
  { method: 'POST', path: '/google-ads/publish', handler: async (ctx, req) => { publisher(ctx); return server(ctx, 'POST', '/google-ads/publish', req.body ?? {}); } },
  {
    method: 'POST', path: '/google-ads/campaigns/:campaign_id/:change',
    handler: async (ctx, req) => {
      publisher(ctx);
      if (!['status', 'budget'].includes(req.params.change)) fail(404, 'not_found', 'Not found.');
      return server(ctx, 'POST', `/google-ads/campaigns/${encodeURIComponent(req.params.campaign_id)}/${req.params.change}`, req.body ?? {});
    },
  },
  {
    method: 'GET', path: '/integrations',
    handler: async (ctx) => { read(ctx); return server(ctx, 'GET', '/integrations'); },
  },
  {
    method: 'GET', path: '/integrations/logs',
    handler: async (ctx, req) => {
      read(ctx);
      const { page, page_size, from, to } = pageParams(req.query, 50);
      let q = ctx.db.from('crm_integration_logs')
        .select('id, company_id, connection_id, provider, level, event, message, status_code, duration_ms, payload, created_at', { count: 'exact' })
        .eq('company_id', ctx.companyId);
      const provider = req.query.get('provider');
      const level = req.query.get('level');
      if (provider) q = q.eq('provider', provider);
      if (level) q = q.eq('level', level);
      const { data, error, count } = await q.order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to);
      if (error) {
        if (/crm_integration_logs|PGRST205|42P01|schema cache|does not exist/i.test(`${error.code ?? ''} ${error.message ?? ''}`)) fail(503, 'setup_needed', SETUP_SQL_MESSAGE);
        dbError(error);
      }
      return pageResult(data ?? [], count ?? 0, page, page_size);
    },
  },
  {
    // Meta / LinkedIn app keys (the same for every company; only a BI Super Admin may change them)
    method: 'GET', path: '/integrations/app-keys',
    handler: async (ctx) => { read(ctx); return serverAt('/api/crm/app-keys', 'GET'); },
  },
  {
    method: 'POST', path: '/integrations/app-keys',
    handler: async (ctx, req) => { manage(ctx); return serverAt('/api/crm/app-keys', 'POST', req.body ?? {}); },
  },
  {
    method: 'GET', path: '/integrations/:provider',
    handler: async (ctx, req) => { read(ctx); return server(ctx, 'GET', `/integrations/${encodeURIComponent(req.params.provider)}`); },
  },
  {
    method: 'POST', path: '/integrations/:provider/oauth/start',
    handler: async (ctx, req) => {
      manage(ctx);
      // after the provider sends the browser back, the server returns it to this site's /crm/integrations
      return server(ctx, 'POST', `/integrations/${encodeURIComponent(req.params.provider)}/oauth/start`, { return_origin: window.location.origin });
    },
  },
  {
    // the provider sent the browser back: the server checks this signed-in person started the sign-in, then hands
    // back the callback address with a short ticket (server/crm/oauthHandoff.cjs)
    method: 'POST', path: '/oauth/confirm',
    handler: async (ctx, req) => {
      const body = (req.body ?? {}) as { state?: unknown; q?: unknown };
      return server(ctx, 'POST', '/oauth/confirm', { state: String(body.state ?? ''), q: String(body.q ?? '') });
    },
  },
  // the Facebook Page the connection works with (server/crm/metaPage.cjs)
  {
    method: 'GET', path: '/integrations/:provider/pages',
    handler: async (ctx, req) => { read(ctx); return server(ctx, 'GET', `/integrations/${encodeURIComponent(req.params.provider)}/pages`); },
  },
  {
    method: 'POST', path: '/integrations/:provider/page',
    handler: async (ctx, req) => { manage(ctx); return server(ctx, 'POST', `/integrations/${encodeURIComponent(req.params.provider)}/page`, { page_id: String(req.body?.page_id ?? '') }); },
  },
  {
    method: 'POST', path: '/integrations/:provider/disconnect',
    handler: async (ctx, req) => { manage(ctx); return server(ctx, 'POST', `/integrations/${encodeURIComponent(req.params.provider)}/disconnect`, {}); },
  },
  {
    method: 'POST', path: '/integrations/:provider/sync',
    handler: async (ctx, req) => { manage(ctx); return server(ctx, 'POST', `/integrations/${encodeURIComponent(req.params.provider)}/sync`, {}); },
  },
];
