// Additional Channels: browser routes. Everything that needs a platform secret runs on the BI server
// (server/crm/additional/); these forward the page's calls there with the person's sign-in token.
import { PERMISSIONS } from '../../lib/permissions';
import { requirePerm, type Ctx, type Route } from '../../backend/core';
import { server } from '../../backend/integrations';

const read = (ctx: Ctx) => requirePerm(ctx, PERMISSIONS.INTEGRATION_READ, 'Channels are seen by owners, admins and managers.');
const manage = (ctx: Ctx) => requirePerm(ctx, PERMISSIONS.INTEGRATION_MANAGE, 'Channels are connected by owners, admins and Marketing Managers.');

export const additionalChannelRoutes: Route[] = [
  { method: 'GET', path: '/additional/channels', handler: async (ctx) => { read(ctx); return server(ctx, 'GET', '/additional/channels'); } },
  {
    method: 'POST', path: '/additional/channels/:provider/disconnect',
    handler: async (ctx, req) => { manage(ctx); return server(ctx, 'POST', `/additional/channels/${encodeURIComponent(req.params.provider)}/disconnect`, {}); },
  },
];
