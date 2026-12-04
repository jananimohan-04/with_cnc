/**
 * Leads CRM → Social Inbox: Facebook Messenger and Instagram Direct through the Messenger Platform (official Meta API).
 *
 *   ingest(payload)  — called by the signed Meta webhook (routes.cjs) for entry[].messaging events: customer messages
 *                      and the Page's own replies (echoes) become crm_conversations / crm_messages rows.
 *   POST /api/crm/companies/:companyId/inbox/conversations/:conversationId/reply   { text }
 *                    — sends through Meta; stored only once Meta returns the message id. Meta allows a free reply
 *                      within 24 hours of the customer's last message; after that it refuses, and we say so first.
 *
 * Needs pages_messaging (Messenger) / instagram_manage_messages (Instagram), both behind Meta app review, and the
 * app subscribed to the "messages" webhook field (the Page is subscribed automatically on connect).
 */
'use strict';

const REPLY_ROLES = ['owner', 'admin', 'manager', 'marketing', 'salesperson'];
const WINDOW_MS = 24 * 3600 * 1000;

module.exports = function mountInbox(app, h) {
  const { db, P, CrmError, caller, decryptToken, pageToken, logEvent, send } = h;
  const G = () => `${P.GRAPH}/${P.META_VERSION()}`;

  /** Which company's connection owns a Page id or an Instagram business account id. */
  async function owner(accountId) {
    const { data } = await db().from('crm_social_connections').select('id, company_id, provider, page_id, access_token, permissions')
      .in('provider', ['facebook', 'instagram']).limit(500);
    for (const c of data || []) {
      if (String(c.page_id) === accountId) return { conn: c, channel: 'facebook', pageId: String(c.page_id) };
      const pages = (c.permissions && c.permissions.pages) || [];
      const p = pages.find((x) => x && (String(x.instagram_business_account || '') === accountId));
      if (p) return { conn: c, channel: 'instagram', pageId: String(p.id) };
      if (pages.some((x) => x && String(x.id) === accountId)) return { conn: c, channel: 'facebook', pageId: accountId };
    }
    return null;
  }

  async function customerName(token, pageId, customerId, channel) {
    try {
      const pt = await pageToken(token, pageId);
      const r = await P.httpGet(`${G()}/${customerId}`, { access_token: pt, fields: channel === 'instagram' ? 'name,username' : 'name' });
      return { name: r.name || null, handle: r.username ? `@${r.username}` : null };
    } catch { return { name: null, handle: null }; }
  }

  /** Store the messaging events of one webhook delivery. Returns how many messages were stored. */
  async function ingest(payload) {
    let stored = 0;
    for (const entry of (payload && payload.entry) || []) {
      const events = (entry && entry.messaging) || [];
      if (!events.length) continue;
      const accountId = String(entry.id || '');
      const o = await owner(accountId);
      if (!o) continue;
      const companyId = String(o.conn.company_id);
      const token = o.conn.access_token ? decryptToken(o.conn.access_token) : null;
      let here = 0;
      for (const ev of events) {
        const msg = ev && ev.message;
        if (!msg || !msg.mid) continue;   // reads, deliveries, reactions: not stored
        const echo = !!msg.is_echo;
        const customerId = String(echo ? (ev.recipient && ev.recipient.id) : (ev.sender && ev.sender.id) || '');
        if (!customerId || customerId === accountId) continue;
        const sentAt = ev.timestamp ? new Date(Number(ev.timestamp)).toISOString() : new Date().toISOString();
        const text = msg.text || (msg.attachments && msg.attachments.length ? `[${msg.attachments.map((a) => a.type).join(', ')}]` : '');

        let { data: conv } = await db().from('crm_conversations').select('id, unread_count, customer_name')
          .eq('company_id', companyId).eq('provider', o.channel).eq('external_id', customerId).limit(1);
        let convo = conv && conv[0];
        if (!convo) {
          const who = token ? await customerName(token, o.pageId, customerId, o.channel) : { name: null, handle: null };
          const r = await db().from('crm_conversations').insert({
            company_id: companyId, provider: o.channel, external_id: customerId, account_external_id: o.channel === 'instagram' ? accountId : o.pageId,
            customer_name: who.name, customer_handle: who.handle,
          }).select('id, unread_count, customer_name');
          if (r.error) {
            if (!/duplicate|23505/.test(r.error.message)) throw r.error;
            ({ data: conv } = await db().from('crm_conversations').select('id, unread_count, customer_name').eq('company_id', companyId).eq('provider', o.channel).eq('external_id', customerId).limit(1));
            convo = conv && conv[0];
          } else convo = r.data[0];
        }
        if (!convo) continue;
        const ins = await db().from('crm_messages').insert({
          company_id: companyId, conversation_id: convo.id, external_id: String(msg.mid), direction: echo ? 'out' : 'in',
          body: text || null, attachments: msg.attachments || null, sent_at: sentAt,
        });
        if (ins.error) {
          if (/duplicate|23505/.test(ins.error.message)) continue;   // our own reply coming back as an echo, or a resend
          throw ins.error;
        }
        stored++; here++;
        const up = await db().from('crm_conversations').update({
          last_message_at: sentAt, last_message_preview: (text || '').slice(0, 200),
          ...(echo ? {} : { unread_count: (convo.unread_count || 0) + 1 }),
        }).eq('id', convo.id);
        if (up.error) throw up.error;
      }
      if (here) await logEvent(companyId, o.channel, 'messages_received', `${here} message(s) stored in the Social Inbox.`, { connectionId: o.conn.id });
    }
    return stored;
  }

  app.post('/api/crm/companies/:companyId/inbox/conversations/:conversationId/reply', async (req, res) => {
    try {
      const me = await caller(req, REPLY_ROLES);
      const text = String((req.body && req.body.text) || '').trim();
      if (!text) throw new CrmError(422, 'validation_error', 'Write a message first.');
      if (text.length > 2000) throw new CrmError(422, 'validation_error', 'Messenger allows up to 2,000 characters.');
      const { data: rows, error } = await db().from('crm_conversations').select('*').eq('company_id', me.companyId).eq('id', req.params.conversationId).limit(1);
      if (error) throw error;
      const convo = rows && rows[0];
      if (!convo) throw new CrmError(404, 'not_found', 'Conversation not found.');
      if (!['facebook', 'instagram'].includes(convo.provider)) throw new CrmError(422, 'validation_error', 'This platform does not allow replies through its API.');
      if (me.role === 'salesperson' && convo.assigned_to && convo.assigned_to !== me.userId) throw new CrmError(403, 'forbidden', 'This conversation is assigned to someone else.');

      const { data: lastIn } = await db().from('crm_messages').select('sent_at').eq('conversation_id', convo.id).eq('direction', 'in').order('sent_at', { ascending: false }).limit(1);
      const last = lastIn && lastIn[0] ? new Date(lastIn[0].sent_at).getTime() : 0;
      if (!last || Date.now() - last > WINDOW_MS) {
        throw new CrmError(422, 'outside_window', 'Meta only allows a reply within 24 hours of the customer\'s last message. Answer in the Meta Business Suite app, or wait for the customer to write again.');
      }

      const { data: conns } = await db().from('crm_social_connections').select('id, page_id, access_token, permissions').eq('company_id', me.companyId).in('provider', ['facebook', 'instagram']).limit(2);
      const conn = (conns || []).find((c) => c.access_token);
      if (!conn) throw new CrmError(409, 'not_connected', 'Facebook is not connected any more. Reconnect it in Integrations.');
      let pageId = String(conn.page_id || '');
      if (convo.provider === 'instagram') {
        const p = ((conn.permissions && conn.permissions.pages) || []).find((x) => String(x.instagram_business_account || '') === String(convo.account_external_id));
        if (p) pageId = String(p.id);
      } else if (convo.account_external_id) pageId = String(convo.account_external_id);
      const pt = await pageToken(decryptToken(conn.access_token), pageId);

      let sent;
      try {
        sent = await P.call(`${G()}/${pageId}/messages?${new URLSearchParams({ access_token: pt })}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ recipient: { id: convo.external_id }, messaging_type: 'RESPONSE', message: { text } }),
        });
      } catch (e) {
        const code = Number(e && e.details && e.details.provider_code);
        if (code === 10 || code === 200 || /permission/i.test(e.message)) {
          throw new CrmError(403, 'permission_required', `Meta refused the reply: ${e.message}. The app needs ${convo.provider === 'instagram' ? 'instagram_manage_messages' : 'pages_messaging'} approved and Facebook reconnected.`);
        }
        throw new CrmError(502, 'upstream_error', `Meta refused the reply: ${e.message}`);
      }
      if (!sent || !sent.message_id) throw new CrmError(502, 'upstream_error', 'Meta did not confirm the message.');
      const now = new Date().toISOString();
      const ins = await db().from('crm_messages').insert({ company_id: me.companyId, conversation_id: convo.id, external_id: String(sent.message_id), direction: 'out', body: text, sent_by: me.userId, sent_at: now }).select('id, direction, body, sent_at');
      if (ins.error && !/duplicate|23505/.test(ins.error.message)) throw ins.error;
      await db().from('crm_conversations').update({ last_message_at: now, last_message_preview: text.slice(0, 200), unread_count: 0 }).eq('id', convo.id);
      res.json({ ok: true, message: ins.data ? ins.data[0] : null, message_id: sent.message_id });
    } catch (e) { send(res, e); }
  });

  return { ingest };
};
