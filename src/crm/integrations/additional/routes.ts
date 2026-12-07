// Additional Channels: browser routes. Everything that needs a platform secret runs on the BI server
// (server/crm/additional/); these forward the page's calls there with the person's sign-in token.
import { PERMISSIONS } from '../../lib/permissions';
import { ApiError } from '../../lib/api';
import { requirePerm, type Ctx, type Route } from '../../backend/core';
import { server } from '../../backend/integrations';

const read = (ctx: Ctx) => requirePerm(ctx, PERMISSIONS.INTEGRATION_READ, 'Channels are seen by owners, admins and managers.');
const manage = (ctx: Ctx) => requirePerm(ctx, PERMISSIONS.INTEGRATION_MANAGE, 'Channels are connected by owners, admins and Marketing Managers.');
const enc = encodeURIComponent;

const SETUP = 'Additional Channels are not set up in the database yet. Please ask your administrator to run the SQL file 20261220000000_crm_additional_channels.sql, then refresh this page.';

/** The shared forwarder names the original lead-capture SQL for every "setup needed": name this module's file instead. */
async function call<T>(ctx: Ctx, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  try {
    return await server<T>(ctx, method, path, body);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'setup_needed') throw new ApiError(503, { code: 'setup_needed', message: SETUP } as never);
    throw e;
  }
}

export const additionalChannelRoutes: Route[] = [
  { method: 'GET', path: '/additional/channels', handler: async (ctx) => { read(ctx); return call(ctx, 'GET', '/additional/channels'); } },
  {
    method: 'POST', path: '/additional/channels/:provider/disconnect',
    handler: async (ctx, req) => { manage(ctx); return call(ctx, 'POST', `/additional/channels/${enc(req.params.provider)}/disconnect`, {}); },
  },
  {
    method: 'POST', path: '/additional/channels/:provider/connect',
    handler: async (ctx, req) => { manage(ctx); return call(ctx, 'POST', `/additional/channels/${enc(req.params.provider)}/connect`, req.body ?? {}); },
  },
  {
    method: 'POST', path: '/additional/channels/:provider/sync',
    handler: async (ctx, req) => { manage(ctx); return call(ctx, 'POST', `/additional/channels/${enc(req.params.provider)}/sync`, {}); },
  },
  {
    method: 'GET', path: '/additional/channels/:provider/detail',
    handler: async (ctx, req) => { read(ctx); return call(ctx, 'GET', `/additional/channels/${enc(req.params.provider)}/detail`); },
  },
  {
    method: 'POST', path: '/additional/channels/:provider/publish',
    handler: async (ctx, req) => { manage(ctx); return call(ctx, 'POST', `/additional/channels/${enc(req.params.provider)}/publish`, req.body ?? {}); },
  },
  {
    method: 'POST', path: '/additional/channels/:provider/accounts/:accountId/select',
    handler: async (ctx, req) => { manage(ctx); return call(ctx, 'POST', `/additional/channels/${enc(req.params.provider)}/accounts/${enc(req.params.accountId)}/select`, {}); },
  },
  {
    method: 'POST', path: '/additional/channels/:provider/reviews/:reviewId/reply',
    handler: async (ctx, req) => { manage(ctx); return call(ctx, 'POST', `/additional/channels/${enc(req.params.provider)}/reviews/${enc(req.params.reviewId)}/reply`, req.body ?? {}); },
  },
  {
    method: 'POST', path: '/additional/channels/:provider/credentials',
    handler: async (ctx, req) => { manage(ctx); return call(ctx, 'POST', `/additional/channels/${enc(req.params.provider)}/credentials`, req.body ?? {}); },
  },
  {
    method: 'GET', path: '/additional/channels/:provider/templates',
    handler: async (ctx, req) => { manage(ctx); return call(ctx, 'GET', `/additional/channels/${enc(req.params.provider)}/templates`); },
  },
  {
    // owners, admins, Marketing and Sales Managers answer customers (the server checks the role again)
    method: 'POST', path: '/additional/messages/:messageId/reply',
    handler: async (ctx, req) => { read(ctx); return call(ctx, 'POST', `/additional/messages/${enc(req.params.messageId)}/reply`, req.body ?? {}); },
  },
  {
    method: 'GET', path: '/additional/channels/:provider/ads',
    handler: async (ctx, req) => { read(ctx); return call(ctx, 'GET', `/additional/channels/${enc(req.params.provider)}/ads`); },
  },
  {
    // pause / start / budget: owners, admins and Marketing (the server also needs the platform's ads approval)
    method: 'POST', path: '/additional/channels/:provider/ads/campaigns/:campaignId',
    handler: async (ctx, req) => { manage(ctx); return call(ctx, 'POST', `/additional/channels/${enc(req.params.provider)}/ads/campaigns/${enc(req.params.campaignId)}`, req.body ?? {}); },
  },
  {
    method: 'POST', path: '/additional/messages/:messageId/lead',
    handler: async (ctx, req) => { read(ctx); return call(ctx, 'POST', `/additional/messages/${enc(req.params.messageId)}/lead`, {}); },
  },
];
