/**
 * Leads CRM → Social Inbox: Facebook Messenger and Instagram Direct through the Messenger Platform (official Meta API).
 *
 *   ingest(payload)  — called by the signed Meta webhook (routes.cjs) for entry[].messaging events: customer messages
 *                      and the Page's own replies (echoes) become crm_conversations / crm_messages rows.
 *   POST /api/crm/companies/:companyId/inbox/sync   — loads the latest existing chats through the Graph API (read only)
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

  // ------------------------------------------------------------------ load existing chats (Graph API conversations)
  // The webhook only brings messages sent after the Page was subscribed. This reads the latest conversations of the
  // connected Page (Messenger) and its Instagram professional account with the stored Facebook sign-in (read only;
  // the connection itself is not changed), and re-asks Meta to deliver new messages to the webhook.
  const SYNC_ROLES = ['owner', 'admin', 'manager', 'marketing'];
  const refused = (e) => {
    const code = Number(e && e.details && e.details.provider_code);
    return code === 10 || code === 200 || code === 230 || code === 3 || /permission|not allowed|capability/i.test(String(e && e.message));
  };

  async function storeConversation(companyId, channel, accountId, pageId, c) {
    const parts = (c.participants && c.participants.data) || [];
    const customer = parts.find((p) => p && String(p.id) !== accountId && String(p.id) !== pageId);
    if (!customer || !customer.id) return 0;
    const customerId = String(customer.id);
    const msgs = ((c.messages && c.messages.data) || []).filter((m) => m && m.id).reverse();   // oldest first
    if (!msgs.length) return 0;

    let { data: conv } = await db().from('crm_conversations').select('id').eq('company_id', companyId).eq('provider', channel).eq('external_id', customerId).limit(1);
    let convo = conv && conv[0];
    if (!convo) {
      const r = await db().from('crm_conversations').insert({
        company_id: companyId, provider: channel, external_id: customerId, account_external_id: channel === 'instagram' ? accountId : pageId,
        customer_name: customer.name || customer.username || null, customer_handle: customer.username ? `@${customer.username}` : null,
      }).select('id');
      if (r.error) {
        if (!/duplicate|23505/.test(r.error.message)) throw r.error;
        ({ data: conv } = await db().from('crm_conversations').select('id').eq('company_id', companyId).eq('provider', channel).eq('external_id', customerId).limit(1));
        convo = conv && conv[0];
      } else convo = r.data[0];
    }
    if (!convo) return 0;
    const ids = msgs.map((m) => String(m.id));
    const { data: have } = await db().from('crm_messages').select('external_id').eq('conversation_id', convo.id).in('external_id', ids);
    const known = new Set((have || []).map((m) => m.external_id));
    const rows = msgs.filter((m) => !known.has(String(m.id))).map((m) => {
      const out = m.from && (String(m.from.id) === accountId || String(m.from.id) === pageId);
      const files = (m.attachments && m.attachments.data) || [];
      return {
        company_id: companyId, conversation_id: convo.id, external_id: String(m.id), direction: out ? 'out' : 'in',
        body: m.message || (files.length ? `[${files.map((f) => f.mime_type || f.name || 'attachment').join(', ')}]` : null),
        attachments: files.length ? files : null, sent_at: m.created_time ? new Date(m.created_time).toISOString() : new Date().toISOString(),
      };
    });
    if (rows.length) {
      const ins = await db().from('crm_messages').insert(rows);
      if (ins.error && !/duplicate|23505/.test(ins.error.message)) throw ins.error;
    }
    const last = msgs[msgs.length - 1];
    await db().from('crm_conversations').update({
      last_message_at: last.created_time ? new Date(last.created_time).toISOString() : null,
      last_message_preview: String(last.message || '').slice(0, 200) || null,
    }).eq('id', convo.id);
    return rows.length;
  }

  async function readConversations(pt, pageId, platform) {
    return P.httpGet(`${G()}/${pageId}/conversations`, {
      platform, limit: '25', access_token: pt,
      fields: 'id,updated_time,participants,messages.limit(25){id,created_time,from,message,attachments{mime_type,name}}',
    });
  }

  app.post('/api/crm/companies/:companyId/inbox/sync', async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES);
      const { data: conns, error } = await db().from('crm_social_connections').select('id, provider, page_id, access_token, permissions, status')
        .eq('company_id', me.companyId).in('provider', ['facebook', 'instagram']);
      if (error) throw error;
      const live = (conns || []).filter((c) => c.access_token && c.page_id);
      if (!live.length) throw new CrmError(409, 'not_connected', 'Connect Facebook (and Instagram) on the Integrations page first.');

      const out = { facebook: null, instagram: null, page: null };
      const notes = [];
      for (const c of live) {
        const pages = (c.permissions && c.permissions.pages) || [];
        // the Instagram connection may hold the Instagram account id: use the Page it belongs to
        const page = pages.find((p) => p && String(p.id) === String(c.page_id))
          || pages.find((p) => p && String(p.instagram_business_account || '') === String(c.page_id)) || { id: c.page_id };
        const pageId = String(page.id);
        if (!out.page) out.page = { id: pageId, name: page.name || null, instagram: page.instagram_username || null };
        const pt = await pageToken(decryptToken(c.access_token), pageId);
        if (c.provider === 'facebook' && out.facebook === null) {
          // ask Meta again to send new Messenger messages here (harmless when already subscribed)
          try {
            await P.call(`${G()}/${pageId}/subscribed_apps?${new URLSearchParams({ subscribed_fields: 'leadgen,messages,message_echoes', access_token: pt })}`, { method: 'POST' });
          } catch (e) { notes.push(`New Messenger messages are not delivered yet: ${e.message}`); }
          try {
            const r = await readConversations(pt, pageId, 'messenger');
            let n = 0; let convs = 0;
            for (const cv of r.data || []) { const k = await storeConversation(me.companyId, 'facebook', pageId, pageId, cv); n += k; convs++; }
            out.facebook = { conversations: convs, new_messages: n };
            if (!convs) notes.push(`Facebook Messenger: Meta returned no chats for the Page "${page.name || pageId}". If customers write to another Page, choose it under "Page" on the Facebook card in Integrations. While the Meta app is in Development mode, Meta only shows chats with people who have a role on the app.`);
          } catch (e) {
            out.facebook = { error: true };
            notes.push(refused(e)
              ? `Facebook Messenger: Meta refused (${e.message}). The app needs the pages_messaging permission: reconnect Facebook and allow it; for customers outside your app team Meta must approve it (App Review).`
              : `Facebook Messenger: ${e.message}`);
          }
        }
        const igId = String(page.instagram_business_account || '');
        if (igId && out.instagram === null) {
          try {
            const r = await readConversations(pt, pageId, 'instagram');
            let n = 0; let convs = 0;
            for (const cv of r.data || []) { const k = await storeConversation(me.companyId, 'instagram', igId, pageId, cv); n += k; convs++; }
            out.instagram = { conversations: convs, new_messages: n };
          } catch (e) {
            out.instagram = { error: true };
            notes.push(refused(e)
              ? `Instagram: Meta refused (${e.message}). The app needs instagram_manage_messages, and in the Instagram app turn on Settings > Messages > Connected tools > "Allow access to messages".`
              : `Instagram: ${e.message}`);
          }
        }
      }
      if (out.instagram === null) notes.push('Instagram: no Instagram professional account is linked to the connected Facebook Page.');
      await logEvent(me.companyId, 'facebook', 'inbox_synced', `Social Inbox sync: ${JSON.stringify(out)}${notes.length ? ` · ${notes.join(' ')}` : ''}`.slice(0, 2000), { level: notes.length ? 'warn' : 'info', createdBy: me.userId });
      res.json({ ok: true, ...out, notes });
    } catch (e) { send(res, e); }
  });

  return { ingest };
};
