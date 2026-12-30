/**
 * ADDITIONAL CHANNELS — Channel Inbox and Channel Analytics (phase E). Reads only additional_* tables and crm_leads.
 * Separate from the original Social Inbox (server/crm/inbox.cjs, crm_conversations), which it does not touch.
 *
 * Signed in (Leads CRM role):
 *   GET  /api/crm/companies/:companyId/additional/inbox                   conversations (?provider=&filter=all|unread|mine|unassigned&q=)
 *   GET  /api/crm/companies/:companyId/additional/inbox/thread            ?provider=&conversation=  -> messages, lead, how to reply
 *   POST /api/crm/companies/:companyId/additional/inbox/thread/assign     { provider, conversation_id, user_id | null }
 *   POST /api/crm/companies/:companyId/additional/inbox/thread/read       { provider, conversation_id, read }
 *   POST /api/crm/companies/:companyId/additional/inbox/thread/link       { provider, conversation_id, lead_id | null }
 *   GET  /api/crm/companies/:companyId/additional/analytics               ?days=30  -> per channel: leads, replies, posts, spend
 * Owners, admins, both managers see everything; a salesperson sees conversations assigned to them or to nobody.
 */
'use strict';
const { hiddenLeads } = require('../sheetOff.cjs');

const INBOX_ROLES = ['owner', 'admin', 'manager', 'marketing', 'salesperson'];
const ASSIGN_ROLES = ['owner', 'admin', 'manager', 'marketing'];
const WORK_ROLES = ['owner', 'admin', 'manager', 'marketing', 'salesperson'];

module.exports = function mountChannelInbox(app, ctx, adapters) {
  const { db, P, CrmError, caller, send, R, log, countryOf, missingTables, setupNeeded, base } = ctx;
  const must = ({ data, error }) => { if (error) { if (missingTables(error)) throw setupNeeded(); throw error; } return data; };
  const providerOk = (p) => { if (!R.PROVIDERS[p]) throw new CrmError(422, 'validation_error', 'Unknown channel.'); return p; };
  const usable = (s) => s === 'connected' || s === 'supported';

  /** A salesperson only sees conversations assigned to them or to nobody (same rule as the table's row security). */
  const visibleTo = (me, conv) => me.role !== 'salesperson' || !conv.assigned_to || conv.assigned_to === me.userId;

  // ------------------------------------------------------------------ conversation list
  app.get(`${base}/inbox`, async (req, res) => {
    try {
      const me = await caller(req, INBOX_ROLES);
      const q = req.query || {};
      const since = new Date(Date.now() - 90 * 86400000).toISOString();
      let query = db().from('additional_social_messages')
        .select('id, provider, conversation_id, channel_kind, direction, author_name, author_handle, contact_phone, body, sent_at, lead_id, assigned_to, is_read')
        .eq('company_id', me.companyId).gte('sent_at', since).order('sent_at', { ascending: false }).limit(3000);
      if (q.provider) query = query.eq('provider', providerOk(String(q.provider)));
      const rows = must(await query) || [];

      const convs = new Map();
      for (const m of rows) {
        const k = `${m.provider}|${m.conversation_id}`;
        let c = convs.get(k);
        if (!c) {
          c = { provider: m.provider, conversation_id: m.conversation_id, last_at: m.sent_at, last_body: m.body, last_direction: m.direction,
            kind: m.channel_kind, name: null, handle: null, phone: null, unread: 0, count: 0, lead_id: null, assigned_to: null };
          convs.set(k, c);
        }
        c.count++;
        if (m.direction === 'in') {
          if (!m.is_read) c.unread++;
          if (!c.name && m.author_name) c.name = m.author_name;
          if (!c.handle && m.author_handle) c.handle = m.author_handle;
          if (!c.phone && m.contact_phone) c.phone = m.contact_phone;
          if (m.channel_kind !== 'message') c.kind = m.channel_kind;
        }
        if (!c.lead_id && m.lead_id) c.lead_id = m.lead_id;
        if (!c.assigned_to && m.assigned_to) c.assigned_to = m.assigned_to;
      }
      const filter = String(q.filter || 'all');
      const text = String(q.q || '').trim().toLowerCase();
      const list = [...convs.values()].filter((c) => visibleTo(me, c)
        && (filter !== 'unread' || c.unread > 0)
        && (filter !== 'mine' || c.assigned_to === me.userId)
        && (filter !== 'unassigned' || !c.assigned_to)
        && (!text || [c.name, c.handle, c.phone, c.last_body].some((v) => v && String(v).toLowerCase().includes(text))));
      const unread = [...convs.values()].filter((c) => visibleTo(me, c) && c.unread > 0).length;
      res.json({ conversations: list.slice(0, 300), unread });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ one conversation
  app.get(`${base}/inbox/thread`, async (req, res) => {
    try {
      const me = await caller(req, INBOX_ROLES);
      const provider = providerOk(String((req.query || {}).provider || ''));
      const conversation = String((req.query || {}).conversation || '');
      if (!conversation) throw new CrmError(422, 'validation_error', 'Which conversation?');
      const messages = must(await db().from('additional_social_messages')
        .select('id, external_id, channel_kind, direction, status, author_name, author_handle, contact_phone, body, sent_at, lead_id, assigned_to, is_read')
        .eq('company_id', me.companyId).eq('provider', provider).eq('conversation_id', conversation).order('sent_at', { ascending: true }).limit(300)) || [];
      if (!messages.length) throw new CrmError(404, 'not_found', 'Conversation not found.');
      const assigned = (messages.find((m) => m.assigned_to) || {}).assigned_to || null;
      if (!visibleTo(me, { assigned_to: assigned })) throw new CrmError(403, 'forbidden', 'This conversation is assigned to someone else.');
      const leadId = (messages.find((m) => m.lead_id) || {}).lead_id || null;
      let lead = null;
      if (leadId) {
        const { data } = await db().from('crm_leads').select('id, full_name, status, phone, email').eq('id', leadId).eq('company_id', me.companyId).limit(1);
        lead = data && data[0] && !(await hiddenLeads(db(), me.companyId)).has(data[0].id) ? data[0] : null;
      }
      const a = adapters[provider];
      const { data: connRows } = await db().from('additional_social_connections').select('status, scopes, approved_capabilities').eq('company_id', me.companyId).eq('provider', provider).limit(1);
      const conn = connRows && connRows[0];
      const country = await countryOf(me.companyId);
      const caps = {};
      for (const c of ['messaging', 'leads']) caps[c] = R.capabilityStatus(provider, c, { country, conn, env: (k) => P.env(k) });
      const canReply = !!(a && a.reply && conn && conn.status !== 'disconnected' && usable(caps.messaging)
        && (me.role !== 'salesperson' || assigned === me.userId) && me.role !== 'viewer');
      const lastIn = messages.filter((m) => m.direction === 'in').reduce((t, m) => Math.max(t, new Date(m.sent_at).getTime()), 0);
      res.json({
        provider, name: R.PROVIDERS[provider].name, conversation_id: conversation, messages, lead, assigned_to: assigned,
        reply: canReply ? { window_hours: a.replyWindowHours || null, templates: !!a.templates && me.role !== 'salesperson', last_in_at: lastIn ? new Date(lastIn).toISOString() : null } : null,
        can_make_lead: !lead && usable(caps.leads) && me.role !== 'viewer',
        reply_note: canReply ? null : a && a.reply ? (me.role === 'salesperson' && assigned !== me.userId ? 'Assign this conversation to yourself to reply.' : `${R.PROVIDERS[provider].name} is not connected for messaging.`)
          : 'Mentions and comments are answered on the platform itself.',
      });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ assign (or take) a conversation
  app.post(`${base}/inbox/thread/assign`, async (req, res) => {
    try {
      const me = await caller(req, INBOX_ROLES);
      const b = req.body || {};
      const provider = providerOk(String(b.provider || ''));
      const conversation = String(b.conversation_id || '');
      const to = b.user_id ? String(b.user_id) : null;
      // a salesperson may only take an unassigned conversation for themselves; managers assign anyone
      if (!ASSIGN_ROLES.includes(me.role) && to !== me.userId) throw new CrmError(403, 'forbidden', 'Only managers assign conversations to others.');
      const cur = must(await db().from('additional_social_messages').select('assigned_to').eq('company_id', me.companyId).eq('provider', provider)
        .eq('conversation_id', conversation).not('assigned_to', 'is', null).limit(1)) || [];
      if (!ASSIGN_ROLES.includes(me.role) && cur.length && cur[0].assigned_to !== me.userId) throw new CrmError(403, 'forbidden', 'This conversation is already assigned.');
      if (to) {
        const { data: role, error } = await db().rpc('crm_role_for', { p_company_id: me.companyId, p_user: to });
        if (error) throw error;
        if (!role || !WORK_ROLES.includes(role)) throw new CrmError(422, 'validation_error', 'That person cannot work conversations in this company.');
      }
      const done = must(await db().from('additional_social_messages').update({ assigned_to: to }).eq('company_id', me.companyId).eq('provider', provider).eq('conversation_id', conversation).select('id')) || [];
      if (!done.length) throw new CrmError(404, 'not_found', 'Conversation not found.');
      await log(me.companyId, provider, 'conversation_assigned', to ? 'A conversation was assigned.' : 'A conversation was unassigned.', { createdBy: me.userId, payload: { conversation_id: conversation, user_id: to } });
      res.json({ ok: true });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ link (or unlink) a conversation to an existing lead
  app.post(`${base}/inbox/thread/link`, async (req, res) => {
    try {
      const me = await caller(req, WORK_ROLES);
      const b = req.body || {};
      const provider = providerOk(String(b.provider || ''));
      const conversation = String(b.conversation_id || '');
      const leadId = b.lead_id ? String(b.lead_id) : null;
      if (!conversation) throw new CrmError(422, 'validation_error', 'Which conversation?');
      const cur = must(await db().from('additional_social_messages').select('assigned_to').eq('company_id', me.companyId).eq('provider', provider)
        .eq('conversation_id', conversation).not('assigned_to', 'is', null).limit(1)) || [];
      if (!visibleTo(me, { assigned_to: cur[0] ? cur[0].assigned_to : null })) throw new CrmError(403, 'forbidden', 'This conversation is assigned to someone else.');
      if (leadId) {
        const found = must(await db().from('crm_leads').select('id').eq('id', leadId).eq('company_id', me.companyId).is('deleted_at', null).limit(1)) || [];
        if (!found.length) throw new CrmError(404, 'not_found', 'Lead not found.');
      }
      const done = must(await db().from('additional_social_messages').update({ lead_id: leadId }).eq('company_id', me.companyId).eq('provider', provider)
        .eq('conversation_id', conversation).select('id')) || [];
      if (!done.length) throw new CrmError(404, 'not_found', 'Conversation not found.');
      await log(me.companyId, provider, leadId ? 'conversation_linked' : 'conversation_unlinked', leadId ? 'A conversation was linked to a lead.' : 'A conversation was unlinked from its lead.', { createdBy: me.userId, payload: { conversation_id: conversation, lead_id: leadId } });
      res.json({ ok: true, lead_id: leadId });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ read / unread
  app.post(`${base}/inbox/thread/read`, async (req, res) => {
    try {
      const me = await caller(req, INBOX_ROLES);
      const b = req.body || {};
      const provider = providerOk(String(b.provider || ''));
      const conversation = String(b.conversation_id || '');
      const cur = must(await db().from('additional_social_messages').select('assigned_to').eq('company_id', me.companyId).eq('provider', provider)
        .eq('conversation_id', conversation).not('assigned_to', 'is', null).limit(1)) || [];
      if (!visibleTo(me, { assigned_to: cur[0] ? cur[0].assigned_to : null })) throw new CrmError(403, 'forbidden', 'This conversation is assigned to someone else.');
      let upd = db().from('additional_social_messages').update({ is_read: b.read !== false }).eq('company_id', me.companyId).eq('provider', provider)
        .eq('conversation_id', conversation).eq('direction', 'in');
      if (b.read === false) {
        // "mark unread": only the latest customer message
        const last = must(await db().from('additional_social_messages').select('id').eq('company_id', me.companyId).eq('provider', provider)
          .eq('conversation_id', conversation).eq('direction', 'in').order('sent_at', { ascending: false }).limit(1)) || [];
        if (!last.length) return res.json({ ok: true });
        upd = db().from('additional_social_messages').update({ is_read: false }).eq('id', last[0].id);
      }
      must(await upd);
      res.json({ ok: true });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ analytics
  app.get(`${base}/analytics`, async (req, res) => {
    try {
      const me = await caller(req, ['owner', 'admin', 'manager', 'marketing']);
      const days = Math.min(365, Math.max(7, Number((req.query || {}).days) || 30));
      const sinceIso = new Date(Date.now() - days * 86400000).toISOString();
      const sinceDay = sinceIso.slice(0, 10);
      const keys = Object.keys(R.PROVIDERS);
      const c = me.companyId;

      const [allLeads, msgs, posts, metrics, conns, hidden] = await Promise.all([
        db().from('crm_leads').select('id, source, status, created_at').eq('company_id', c).in('source', keys).is('deleted_at', null).gte('created_at', sinceIso).limit(20000).then(must),
        db().from('additional_social_messages').select('provider, conversation_id, direction, sent_at').eq('company_id', c).gte('sent_at', sinceIso).order('sent_at', { ascending: true }).limit(20000).then(must),
        db().from('additional_social_posts').select('id, provider, body, url, status, published_at, created_at').eq('company_id', c).gte('created_at', sinceIso).limit(5000).then(must),
        db().from('additional_social_metrics').select('provider, object_type, object_id, metric_date, metrics').eq('company_id', c).gte('metric_date', sinceDay).limit(20000).then(must),
        db().from('additional_social_connections').select('provider, status, external_account_name, last_sync_at').eq('company_id', c).then(must),
        hiddenLeads(db(), c),
      ]);
      const leads = (allLeads || []).filter((l) => !hidden.has(l.id)); // not those of a switched-off Google Sheet

      // website-form leads that came through a tracked link in a post (utm_source = channel, utm_content = post id)
      let tracked = [];
      {
        const { data, error } = await db().from('crm_leads').select('utm, status, created_at').eq('company_id', c).eq('source', 'website_form')
          .is('deleted_at', null).gte('created_at', sinceIso).not('utm', 'is', null).limit(20000);
        if (!error) tracked = (data || []).filter((l) => l.utm && keys.includes(String(l.utm.utm_source || '')));
      }

      const per = {};
      const row = (k) => per[k] || (per[k] = {
        provider: k, name: R.PROVIDERS[k].name, connected: false, account: null,
        leads: 0, leads_converted: 0, leads_from_links: 0, conversations: 0, messages_in: 0, messages_out: 0,
        median_first_reply_minutes: null, posts_published: 0, followers: null, ad_spend: 0, ad_impressions: 0, cost_per_lead: null,
      });
      for (const cn of conns || []) { if (cn.status !== 'disconnected') { const r = row(cn.provider); r.connected = cn.status === 'connected' || cn.status === 'partially_supported'; r.account = cn.external_account_name; } }
      for (const l of leads || []) { const r = row(l.source); r.leads++; if (l.status === 'converted') r.leads_converted++; }
      for (const l of tracked) row(l.utm.utm_source).leads_from_links++;

      // first-reply time per conversation: customer's first message -> the business's first answer after it
      const firstIn = new Map();
      const replied = new Map();
      for (const m of msgs || []) {
        const r = row(m.provider);
        const k = `${m.provider}|${m.conversation_id}`;
        if (m.direction === 'in') { r.messages_in++; if (!firstIn.has(k)) { firstIn.set(k, new Date(m.sent_at).getTime()); r.conversations++; } }
        else { r.messages_out++; if (firstIn.has(k) && !replied.has(k)) replied.set(k, (new Date(m.sent_at).getTime() - firstIn.get(k)) / 60000); }
      }
      const byProv = {};
      for (const [k, mins] of replied) { const p = k.split('|')[0]; (byProv[p] = byProv[p] || []).push(mins); }
      for (const [p, list] of Object.entries(byProv)) { list.sort((x, y) => x - y); row(p).median_first_reply_minutes = Math.round(list[Math.floor(list.length / 2)]); }

      for (const p of posts || []) if (p.status === 'published' || p.status === 'scheduled') row(p.provider).posts_published++;

      const latestFollowers = {};
      for (const m of metrics || []) {
        const r = row(m.provider);
        const v = m.metrics || {};
        if (m.object_type === 'account' && typeof v.followers_count === 'number') {
          if (!latestFollowers[m.provider] || latestFollowers[m.provider] < m.metric_date) { latestFollowers[m.provider] = m.metric_date; r.followers = v.followers_count; }
        }
        if (m.object_type === 'campaign') { r.ad_spend += Number(v.spend) || 0; r.ad_impressions += Number(v.impressions) || 0; }
      }
      for (const r of Object.values(per)) {
        r.ad_spend = Math.round(r.ad_spend * 100) / 100;
        r.cost_per_lead = r.ad_spend > 0 && r.leads > 0 ? Math.round((r.ad_spend / r.leads) * 100) / 100 : null;
      }

      // posts that brought website leads through their tracked link
      const byPost = new Map();
      for (const l of tracked) { const id = String(l.utm.utm_content || ''); if (id) byPost.set(id, (byPost.get(id) || 0) + 1); }
      const top_posts = (posts || []).filter((p) => byPost.has(p.id)).map((p) => ({ id: p.id, provider: p.provider, body: String(p.body || '').slice(0, 160), url: p.url, leads: byPost.get(p.id) }))
        .sort((x, y) => y.leads - x.leads).slice(0, 10);

      // leads per day (all additional channels together) for a small chart
      const daily = {};
      for (const l of leads || []) { const d = String(l.created_at).slice(0, 10); daily[d] = (daily[d] || 0) + 1; }

      res.json({
        days,
        channels: Object.values(per).sort((x, y) => y.leads - x.leads || y.messages_in - x.messages_in),
        totals: {
          leads: (leads || []).length, leads_from_links: tracked.length,
          conversations: firstIn.size, messages_in: (msgs || []).filter((m) => m.direction === 'in').length,
        },
        daily: Object.entries(daily).sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, count]) => ({ date, count })),
        top_posts,
      });
    } catch (e) { send(res, e); }
  });
};
