/**
 * Which Facebook Page a company's Meta connection works with (leads, Inbox, lead forms).
 *   GET  /api/crm/companies/:companyId/integrations/:provider/pages   { page_id, pages: [{ id, name, instagram }] } (read live from Meta)
 *   POST /api/crm/companies/:companyId/integrations/:provider/page    { page_id }
 * The Page used before is remembered (permissions.lead_pages): new leads of ads still running on it keep coming in,
 * as long as the person's Facebook sign-in still covers that Page.
 */
const idsOf = (list) => (Array.isArray(list) ? list : []).map((x) => String((x && x.id) || x || '')).filter(Boolean);
const stored = (p) => ({ id: String(p.id), name: p.name || null, instagram_business_account: (p.instagram_business_account && p.instagram_business_account.id) || p.instagram_business_account || null });

/** Earlier Pages of a connection that the sign-in still covers. */
function earlierPages(permissions, pages, current, previous) {
  const allowed = new Set(idsOf(pages));
  return [...new Set([...idsOf(permissions && permissions.lead_pages), String(previous || '')])]
    .filter((id) => id && id !== String(current) && allowed.has(id));
}

/** After a reconnect: stay on the Page in use when the new sign-in still covers it (otherwise the first one). */
function keepPage(previous, token) {
  const pages = token.pages || [];
  const same = previous && previous.page_id ? pages.find((p) => String(p.id) === String(previous.page_id)) : null;
  const page = same || pages.find((p) => String(p.id) === String(token.accountId)) || null;
  return {
    accountId: page ? String(page.id) : token.accountId,
    accountName: page ? page.name || null : token.accountName,
    leadPages: earlierPages(previous && previous.permissions, pages, page ? page.id : token.accountId, previous && previous.page_id),
  };
}

function mount(app, h) {
  const { db, P, CrmError, caller, readRoles, manageRoles, findConnection, upsertConnection, decryptToken, subscribePage, logEvent, send } = h;
  const base = '/api/crm/companies/:companyId/integrations/:provider';

  async function load(companyId, provider) {
    if (!['facebook', 'instagram'].includes(provider)) throw new CrmError(404, 'not_found', 'Pages are chosen for Facebook and Instagram only.');
    const conn = await findConnection(companyId, provider, 'id, page_id, access_token, permissions');
    const token = conn && decryptToken(conn.access_token);
    if (!token) throw new CrmError(409, 'not_connected', 'Connect Facebook first.');
    const r = await P.httpGet(`${P.GRAPH}/${P.META_VERSION()}/me/accounts`, { access_token: token, limit: '100', fields: 'id,name,instagram_business_account{id,username}' });
    return { conn, token, pages: (r.data || []).filter((p) => p && p.id) };
  }

  app.get(`${base}/pages`, async (req, res) => {
    try {
      const me = await caller(req, readRoles);
      const { conn, pages } = await load(me.companyId, req.params.provider);
      res.json({
        page_id: conn.page_id || null,
        pages: pages.map((p) => ({ id: String(p.id), name: p.name || String(p.id), instagram: p.instagram_business_account ? p.instagram_business_account.username || String(p.instagram_business_account.id) : null })),
      });
    } catch (e) { send(res, e); }
  });

  app.post(`${base}/page`, async (req, res) => {
    try {
      const me = await caller(req, manageRoles);
      const provider = req.params.provider;
      const pageId = String((req.body && req.body.page_id) || '');
      if (!/^\d+$/.test(pageId)) throw new CrmError(422, 'validation_error', 'Choose a Page.');
      const { conn, token, pages } = await load(me.companyId, provider);
      const page = pages.find((p) => String(p.id) === pageId);
      if (!page) throw new CrmError(422, 'validation_error', 'Your Facebook sign-in does not cover this Page. Press Reconnect and tick it in Facebook.');
      const list = pages.map(stored);
      await upsertConnection(me.companyId, provider, me.userId, { status: undefined, extra: {
        page_id: pageId, external_account_id: pageId, external_account_name: page.name || null,
        permissions: { ...(conn.permissions || {}), pages: list, lead_pages: earlierPages(conn.permissions, list, pageId, conn.page_id) },
        // the next Sync reads this Page's leads from the start (known leads are skipped)
        ...(String(conn.page_id || '') !== pageId ? { last_sync_at: null, last_sync_status: null } : {}),
      } });
      const warnings = await subscribePage(me.companyId, provider, token, pageId, page.name, conn.id);
      await logEvent(me.companyId, provider, 'page_selected', `Page changed to ${page.name || pageId}.`, { connectionId: conn.id, createdBy: me.userId, payload: { page_id: pageId, previous_page_id: conn.page_id || null } });
      res.json({ ok: true, page: { id: pageId, name: page.name || pageId }, warnings });
    } catch (e) { send(res, e); }
  });

  /** A Page no connection uses now, but one company used before: its leads still belong to that company. */
  async function earlierOwner(pageId) {
    const { data } = await db().from('crm_social_connections').select('company_id, provider, permissions').in('provider', ['facebook', 'instagram']).limit(500);
    const mine = (data || []).filter((c) => idsOf(c.permissions && c.permissions.lead_pages).includes(String(pageId)));
    if (new Set(mine.map((c) => String(c.company_id))).size !== 1) return null; // never guess between companies
    const c = mine.find((x) => x.provider === 'facebook') || mine[0];
    return { companyId: String(c.company_id), provider: c.provider };
  }
  return { earlierOwner };
}

module.exports = { mount, keepPage, earlierPages };
