/**
 * WhatsApp menu: talks to a self-hosted OpenWA gateway (github.com/rmyndharis/OpenWA).
 * The gateway address and key stay on this server (OPENWA_URL, OPENWA_API_KEY); the app
 * only ever calls these routes with the signed-in user's token.
 *
 * A company can link several numbers. Each is one gateway session named
 * "argus-<companyId>" (the main number) or "argus-<companyId>-<line>" (extra numbers, line = up to 7
 * letters/digits: the gateway allows 50 characters, letters, digits and hyphens);
 * every route takes `line` ('' = main number).
 *
 *   GET  /api/whatsapp/status       -> { configured, session }                [view]
 *   GET  /api/whatsapp/numbers      -> the company's numbers                    [view]
 *   POST /api/whatsapp/connect      { line }  creates + starts the session     [approve]
 *   GET  /api/whatsapp/qr                                                      [approve]
 *   POST /api/whatsapp/logout | remove-number                                  [approve]
 *   GET  /api/whatsapp/chats | messages?chatId=                                [view]
 *   GET  /api/whatsapp/media?chatId=&messageId=  (the file itself)             [view]
 *   GET  /api/whatsapp/search?q=                                               [view]
 *   POST /api/whatsapp/send | send-document                                    [create]
 *   POST /api/whatsapp/do  { action, ...params }  (allow-listed gateway calls, see ACTIONS)
 *   GET/POST/PUT/DELETE /api/whatsapp/templates                                [view / edit]
 *   POST /api/whatsapp/bulk, GET /api/whatsapp/batch                           [approve]
 *
 * Permissions ('whatsapp' module): View = read, Create = send and act on messages/chats,
 * Edit = templates and auto-replies, Approve = numbers, groups admin, contacts block, bulk send.
 */
const { createClient } = require('@supabase/supabase-js');

module.exports = function mountWhatsApp(app, SB) {
  const SB_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const SB_PUB = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
  const gwUrl = () => String(process.env.OPENWA_URL || '').trim().replace(/\/+$/, '');
  const gwKey = () => String(process.env.OPENWA_API_KEY || '').trim();
  const configured = () => !!(gwUrl() && gwKey());

  const fail = (res, e, code = 500) => res.status(e && e.status ? e.status : code).json({ ok: false, error: e && e.message ? e.message : String(e) });
  const err = (status, message) => Object.assign(new Error(message), { status });
  const enc = encodeURIComponent;

  // ---------------------------------------------------------------- the gateway
  async function gwFetch(method, path, body) {
    if (!configured()) throw err(503, 'WhatsApp is not set up on the server yet. Ask your administrator.');
    try {
      return await fetch(`${gwUrl()}/api${path}`, {
        method,
        headers: { 'X-API-Key': gwKey(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (_e) {
      throw err(502, 'The WhatsApp service is not reachable. Make sure it is running.');
    }
  }
  async function gw(method, path, body) {
    const r = await gwFetch(method, path, body);
    const text = await r.text();
    let j = null;
    try { j = text ? JSON.parse(text) : null; } catch (_e) { j = text; }
    if (!r.ok) {
      const m = (j && (j.message || (j.error && (j.error.message || j.error)))) || `WhatsApp service error ${r.status}`;
      const msg = Array.isArray(m) ? m.join('; ') : String(m);
      throw err(r.status === 401 || r.status === 403 || r.status >= 500 ? 502 : r.status, r.status === 401 ? 'The WhatsApp service key is not valid. Ask your administrator.' : msg);
    }
    return j;
  }

  // the company's sessions on the gateway (looked up by name, remembered here)
  const sessionIds = new Map();
  const sessionName = (companyId, line) => `argus-${companyId}${line ? `-${line}` : ''}`;
  async function listSessions() {
    const list = await gw('GET', '/sessions?limit=1000');
    return Array.isArray(list) ? list : (list && (list.data || list.sessions || list.items)) || [];
  }
  async function findSession(companyId, line) {
    const key = `${companyId}|${line}`;
    const known = sessionIds.get(key);
    if (known) {
      try { return await gw('GET', `/sessions/${enc(known)}`); } catch (e) { if (e.status !== 404) throw e; sessionIds.delete(key); }
    }
    // ask by name first (exact), then fall back to the whole list
    let s = null;
    try { const byName = await gw('GET', `/sessions?name=${enc(sessionName(companyId, line))}`); const rows = Array.isArray(byName) ? byName : (byName && (byName.data || byName.sessions || byName.items)) || []; s = rows.find((x) => x && x.name === sessionName(companyId, line)) || null; } catch (_e) { /* fall back below */ }
    if (!s) s = (await listSessions()).find((x) => x && x.name === sessionName(companyId, line)) || null;
    if (s) sessionIds.set(key, s.id);
    return s || null;
  }
  async function needSession(companyId, line) {
    const s = await findSession(companyId, line);
    if (!s) throw err(409, 'No WhatsApp number is linked yet. Open WhatsApp → WhatsApp number.');
    return s;
  }

  // ---------------------------------------------------------------- who is asking
  async function who(req, action) {
    if (!SB_URL || !SB_PUB || !SB || !SB.authUserFromToken) throw err(503, 'Not available');
    const h = String(req.headers.authorization || '');
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    const user = token ? await SB.authUserFromToken(token) : null;
    if (!user) throw err(401, 'Your BI session has ended. Sign in again.');
    const companyId = String((req.body && req.body.companyId) || req.query.companyId || '');
    if (!/^[0-9a-f-]{36}$/i.test(companyId)) throw err(400, 'Choose a company first.');
    const line = String((req.body && req.body.line) || req.query.line || '').toLowerCase();
    if (!/^[a-z0-9]{0,7}$/.test(line)) throw err(400, 'Unknown WhatsApp number.');
    const asUser = createClient(SB_URL, SB_PUB, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
    // the database's own rules decide whether this person may open the company and the menu
    const { data: co } = await asUser.from('companies').select('id').eq('id', companyId).maybeSingle();
    if (!co) throw err(403, 'You cannot open this company.');
    const { data: allowed, error } = await asUser.rpc('erp_has_perm', { p_module: 'whatsapp', p_action: action });
    if (error || !allowed) {
      const what = { view: 'open WhatsApp', create: 'send or change WhatsApp messages', edit: 'change WhatsApp templates and auto-replies', approve: 'manage numbers, groups and bulk sends' }[action] || 'use WhatsApp';
      throw err(403, `You do not have permission to ${what}. Ask your Company Admin.`);
    }
    return { user, companyId, line };
  }

  /** "98765 43210" / "+91 98765-43210" / "919876543210@c.us" -> "919876543210@c.us" */
  const chatIdOf = (to) => {
    const t = String(to || '').trim();
    if (/^[\w.:-]+@(c\.us|g\.us|lid|s\.whatsapp\.net|newsletter|broadcast)$/.test(t)) return t;
    let d = t.replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    if (d.length === 10) d = '91' + d;            // Indian mobile without country code
    if (d.length < 11 || d.length > 15) throw err(400, `"${t}" is not a valid WhatsApp number.`);
    return `${d}@c.us`;
  };
  const people = (list) => (Array.isArray(list) ? list : String(list || '').split(/[\n,;]+/)).map((x) => String(x).trim()).filter(Boolean).map(chatIdOf);
  const str = (v, max = 4096) => String(v == null ? '' : v).slice(0, max);
  const b64 = (v) => {
    const s = String(v || '').replace(/^data:[^,]+,/, '');
    if (!s) throw err(400, 'No file to send.');
    if (s.length > 4.4e6) throw err(413, 'The file is too large to send (3 MB at most).');
    return s;
  };

  const route = (method, path, action, handler) => {
    app[method](`/api/whatsapp/${path}`, async (req, res) => {
      try {
        const me = await who(req, action);
        const out = await handler(req, me, res);
        if (out !== undefined && !res.headersSent) res.json({ ok: true, ...out });
      } catch (e) {
        if (!e.status) console.error('[whatsapp]', path, e && e.message);
        if (!res.headersSent) fail(res, e);
      }
    });
  };

  // ---------------------------------------------------------------- numbers
  const pub = (s) => ({ status: s.status, phone: s.phone || '', name: s.pushName || '', error: s.lastError || '' });
  route('get', 'status', 'view', async (_req, { companyId, line }) => {
    if (!configured()) return { configured: false, session: null };
    const s = await findSession(companyId, line);
    return { configured: true, session: s ? pub(s) : null };
  });

  route('get', 'numbers', 'view', async (_req, { companyId }) => {
    if (!configured()) return { configured: false, numbers: [] };
    const main = sessionName(companyId, '');
    const numbers = (await listSessions())
      .filter((s) => s && (s.name === main || (String(s.name).startsWith(`${main}-`) && /^[a-z0-9]{1,7}$/.test(String(s.name).slice(main.length + 1)))))
      .map((s) => ({ line: s.name === main ? '' : String(s.name).slice(main.length + 1), ...pub(s) }))
      .sort((a, b) => a.line.localeCompare(b.line));
    return { configured: true, numbers };
  });

  route('post', 'connect', 'approve', async (_req, { companyId, line }) => {
    let s = await findSession(companyId, line);
    if (!s) {
      try {
        s = await gw('POST', '/sessions', { name: sessionName(companyId, line) });
      } catch (e) {
        // made a moment ago (another tab, a retry): use that one
        if (!/already exists/i.test(e.message)) throw e;
        sessionIds.delete(`${companyId}|${line}`);
        s = await findSession(companyId, line);
        if (!s) throw e;
      }
      sessionIds.set(`${companyId}|${line}`, s.id);
    }
    // start only a stopped number; one that is starting or showing a QR is left to carry on
    if (['created', 'disconnected', 'failed', 'stopped', 'action_required'].includes(s.status)) {
      try { s = await gw('POST', `/sessions/${enc(s.id)}/start`); }
      catch (e) { if (!/already|running|started|in progress/i.test(e.message)) throw e; s = (await findSession(companyId, line)) || s; }
    }
    return { session: pub(s) };
  });

  route('get', 'qr', 'approve', async (_req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    if (s.status === 'ready') return { status: 'ready', qrCode: '' };
    try {
      const q = await gw('GET', `/sessions/${enc(s.id)}/qr`);
      return { status: q.status || s.status, qrCode: q.qrCode || '' };
    } catch (e) {
      if (e.status === 404 || e.status === 400 || e.status === 409) return { status: s.status, qrCode: '' }; // not generated yet
      throw e;
    }
  });

  route('post', 'logout', 'approve', async (_req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    await gw('POST', `/sessions/${enc(s.id)}/logout`);
    return {};
  });

  route('post', 'remove-number', 'approve', async (_req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    try { await gw('POST', `/sessions/${enc(s.id)}/logout`); } catch (_e) { /* may not be linked */ }
    await gw('DELETE', `/sessions/${enc(s.id)}`);
    sessionIds.delete(`${companyId}|${line}`);
    return {};
  });

  // ---------------------------------------------------------------- inbox
  route('get', 'chats', 'view', async (req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 150));
    const chats = await gw('GET', `/sessions/${enc(s.id)}/chats?limit=${limit}`);
    return { chats: Array.isArray(chats) ? chats : [] };
  });

  route('get', 'messages', 'view', async (req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    const chatId = chatIdOf(req.query.chatId);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 60));
    const base = `/sessions/${enc(s.id)}`;
    const [msgs, stored] = await Promise.all([
      gw('GET', `${base}/messages/${enc(chatId)}/history?limit=${limit}`),
      // the stored copy carries sent / delivered / read for our own messages
      gw('GET', `${base}/messages?chatId=${enc(chatId)}&direction=outgoing&limit=200`).catch(() => null),
    ]);
    const status = new Map();
    for (const m of (stored && stored.messages) || []) if (m && m.waMessageId) status.set(m.waMessageId, m.status);
    if (req.query.markRead !== '0') { try { await gw('POST', `${base}/chats/read`, { chatId }); } catch (_e) { /* best effort */ } }
    return {
      messages: (Array.isArray(msgs) ? msgs : []).map((m) => ({
        id: m.id,
        fromMe: !!m.fromMe,
        body: m.body || '',
        type: m.type || 'text',
        timestamp: m.timestamp || 0,
        author: m.author || '',
        senderPhone: m.senderPhone || '',
        isForwarded: !!m.isForwarded,
        hasMedia: !!m.media || ['image', 'video', 'audio', 'voice', 'document', 'sticker'].includes(m.type),
        mimetype: (m.media && m.media.mimetype) || '',
        filename: (m.media && m.media.filename) || '',
        // small media comes inline; larger is fetched from /media when shown
        mediaData: m.media && m.media.data && String(m.media.data).length < 400000 ? m.media.data : '',
        quoted: m.quotedMessage ? { id: m.quotedMessage.id || '', body: m.quotedMessage.body || '' } : null,
        location: m.location || null,
        poll: m.poll || null,
        contact: m.contact || null,
        status: m.fromMe ? (status.get(m.id) || '') : '',
      })),
    };
  });

  // the file of one message (images, voice notes, documents), streamed to the app
  route('get', 'media', 'view', async (req, { companyId, line }, res) => {
    const s = await needSession(companyId, line);
    const chatId = chatIdOf(req.query.chatId);
    const messageId = str(req.query.messageId, 300);
    if (!messageId) throw err(400, 'Message not found.');
    const r = await gwFetch('GET', `/sessions/${enc(s.id)}/messages/${enc(chatId)}/${enc(messageId)}/media`);
    if (!r.ok) throw err(r.status === 404 ? 404 : 502, r.status === 404 ? 'This file is no longer available.' : 'The file could not be loaded.');
    res.setHeader('Content-Type', r.headers.get('content-type') || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.end(Buffer.from(await r.arrayBuffer()));
    return undefined;
  });

  route('get', 'search', 'view', async (req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    const q = str(req.query.q, 200).trim();
    if (q.length < 2) throw err(400, 'Type at least 2 letters to search.');
    const params = new URLSearchParams({ q, sessionId: s.id, limit: '50' });   // always this company's number only
    if (req.query.chatId) params.set('chatId', chatIdOf(req.query.chatId));
    const r = await gw('GET', `/search?${params}`);
    return { hits: (r && r.hits) || [], total: (r && r.total) || 0 };
  });

  // ---------------------------------------------------------------- sending
  route('post', 'send', 'create', async (req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    const text = str(req.body.text).trim();
    if (!text) throw err(400, 'Type a message.');
    return await gw('POST', `/sessions/${enc(s.id)}/messages/send-text`, { chatId: chatIdOf(req.body.to), text });
  });

  route('post', 'send-document', 'create', async (req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    return await gw('POST', `/sessions/${enc(s.id)}/messages/send-document`, {
      chatId: chatIdOf(req.body.to),
      base64: b64(req.body.base64),
      mimetype: str(req.body.mimetype || 'application/pdf', 100),
      filename: str(req.body.filename || 'document.pdf', 120),
      caption: str(req.body.caption, 1000),
    });
  });

  // ---------------------------------------------------------------- everything else: an allow-list
  // name: [permission, method, path(params), body(params)?]
  const C = (p) => chatIdOf(p.chatId);
  const M = (p) => str(p.messageId, 300);
  const ACTIONS = {
    // messages
    'message.reply': ['create', 'POST', () => '/messages/reply', (p) => ({ chatId: C(p), quotedMessageId: M(p), text: str(p.text) })],
    'message.react': ['create', 'POST', () => '/messages/react', (p) => ({ chatId: C(p), messageId: M(p), emoji: str(p.emoji, 16) })],
    'message.forward': ['create', 'POST', () => '/messages/forward', (p) => ({ fromChatId: C(p), toChatId: chatIdOf(p.toChatId), messageId: M(p) })],
    'message.edit': ['create', 'POST', () => '/messages/edit', (p) => ({ chatId: C(p), messageId: M(p), body: str(p.text) })],
    'message.delete': ['create', 'POST', () => '/messages/delete', (p) => ({ chatId: C(p), messageId: M(p), forEveryone: !!p.forEveryone })],
    'message.pin': ['create', 'POST', () => '/messages/pin', (p) => ({ chatId: C(p), messageId: M(p), durationSeconds: Number(p.durationSeconds) || 7 * 86400 })],
    'message.unpin': ['create', 'POST', () => '/messages/unpin', (p) => ({ chatId: C(p), messageId: M(p) })],
    'message.star': ['create', 'POST', () => '/messages/star', (p) => ({ chatId: C(p), messageId: M(p), star: !!p.star })],
    'message.receipts': ['view', 'GET', (p) => `/messages/${enc(C(p))}/${enc(M(p))}/receipts`],
    'message.reactions': ['view', 'GET', (p) => `/messages/${enc(C(p))}/${enc(M(p))}/reactions`],
    'message.vote': ['create', 'POST', () => '/messages/vote-poll', (p) => ({ chatId: C(p), pollMessageId: M(p), options: (p.options || []).map((o) => str(o, 100)) })],
    // other kinds of message
    'send.image': ['create', 'POST', () => '/messages/send-image', (p) => ({ chatId: C(p), base64: b64(p.base64), mimetype: str(p.mimetype, 100), filename: str(p.filename, 120), caption: str(p.caption, 1000) })],
    'send.video': ['create', 'POST', () => '/messages/send-video', (p) => ({ chatId: C(p), base64: b64(p.base64), mimetype: str(p.mimetype, 100), filename: str(p.filename, 120), caption: str(p.caption, 1000) })],
    'send.audio': ['create', 'POST', () => '/messages/send-audio', (p) => ({ chatId: C(p), base64: b64(p.base64), mimetype: str(p.mimetype, 100), filename: str(p.filename, 120), ptt: !!p.ptt })],
    'send.sticker': ['create', 'POST', () => '/messages/send-sticker', (p) => ({ chatId: C(p), base64: b64(p.base64), mimetype: str(p.mimetype, 100) })],
    'send.location': ['create', 'POST', () => '/messages/send-location', (p) => ({ chatId: C(p), latitude: Number(p.latitude), longitude: Number(p.longitude), description: str(p.description, 200), address: str(p.address, 300) })],
    'send.contact': ['create', 'POST', () => '/messages/send-contact', (p) => ({ chatId: C(p), contactName: str(p.contactName, 100), contactNumber: chatIdOf(p.contactNumber).split('@')[0] })],
    'send.poll': ['create', 'POST', () => '/messages/send-poll', (p) => ({ chatId: C(p), name: str(p.name, 255), options: (p.options || []).map((o) => str(o, 100)).filter(Boolean).slice(0, 12), allowMultipleAnswers: !!p.allowMultipleAnswers })],
    // chats
    'chat.archive': ['create', 'POST', () => '/chats/archive', (p) => ({ chatId: C(p), archive: !!p.archive })],
    'chat.mute': ['create', 'POST', () => '/chats/mute', (p) => ({ chatId: C(p), muteUntil: p.muteUntil ? Number(p.muteUntil) : null })],
    'chat.pin': ['create', 'POST', () => '/chats/pin', (p) => ({ chatId: C(p), pin: !!p.pin })],
    'chat.unread': ['create', 'POST', () => '/chats/unread', (p) => ({ chatId: C(p) })],
    'chat.typing': ['create', 'POST', () => '/chats/typing', (p) => ({ chatId: C(p), state: p.state === 'recording' ? 'recording' : p.state === 'paused' ? 'paused' : 'typing' })],
    'chat.delete': ['approve', 'POST', () => '/chats/delete', (p) => ({ chatId: C(p) })],
    'chat.clear': ['approve', 'DELETE', (p) => `/chats/${enc(C(p))}/messages`],
    // contacts
    'contacts.list': ['view', 'GET', () => '/contacts?limit=1000'],
    'contacts.check': ['view', 'GET', (p) => `/contacts/check/${enc(chatIdOf(p.number).split('@')[0])}`],
    'contacts.picture': ['view', 'GET', (p) => `/contacts/${enc(C(p))}/profile-picture`],
    'contacts.blocked': ['view', 'GET', () => '/contacts/blocked'],
    'contacts.block': ['approve', 'POST', (p) => `/contacts/${enc(C(p))}/block`],
    'contacts.unblock': ['approve', 'DELETE', (p) => `/contacts/${enc(C(p))}/block`],
    // groups
    'groups.list': ['view', 'GET', () => '/groups?limit=500'],
    'groups.get': ['view', 'GET', (p) => `/groups/${enc(C(p))}`],
    'groups.create': ['approve', 'POST', () => '/groups', (p) => ({ name: str(p.name, 100), participants: people(p.participants) })],
    'groups.add': ['approve', 'POST', (p) => `/groups/${enc(C(p))}/participants`, (p) => ({ participants: people(p.participants) })],
    'groups.remove': ['approve', 'DELETE', (p) => `/groups/${enc(C(p))}/participants`, (p) => ({ participants: people(p.participants) })],
    'groups.promote': ['approve', 'POST', (p) => `/groups/${enc(C(p))}/participants/promote`, (p) => ({ participants: people(p.participants) })],
    'groups.demote': ['approve', 'POST', (p) => `/groups/${enc(C(p))}/participants/demote`, (p) => ({ participants: people(p.participants) })],
    'groups.subject': ['approve', 'PUT', (p) => `/groups/${enc(C(p))}/subject`, (p) => ({ subject: str(p.subject, 100) })],
    'groups.description': ['approve', 'PUT', (p) => `/groups/${enc(C(p))}/description`, (p) => ({ description: str(p.description, 1024) })],
    'groups.settings': ['approve', 'PUT', (p) => `/groups/${enc(C(p))}/settings`, (p) => ({ announce: !!p.announce, locked: !!p.locked })],
    'groups.invite': ['approve', 'GET', (p) => `/groups/${enc(C(p))}/invite-code`],
    'groups.leave': ['approve', 'POST', (p) => `/groups/${enc(C(p))}/leave`],
    // labels (WhatsApp Business numbers only)
    'labels.list': ['view', 'GET', () => '/labels'],
    'labels.chat': ['view', 'GET', (p) => `/labels/chat/${enc(C(p))}`],
    'labels.add': ['create', 'POST', (p) => `/labels/chat/${enc(C(p))}`, (p) => ({ labelId: str(p.labelId, 100) })],
    'labels.remove': ['create', 'DELETE', (p) => `/labels/chat/${enc(C(p))}/${enc(str(p.labelId, 100))}`],
    // auto-replies
    'rules.list': ['view', 'GET', () => '/automation-rules'],
    'rules.create': ['edit', 'POST', () => '/automation-rules', (p) => ruleBody(p)],
    'rules.update': ['edit', 'PUT', (p) => `/automation-rules/${enc(str(p.id, 100))}`, (p) => ruleBody(p)],
    'rules.delete': ['edit', 'DELETE', (p) => `/automation-rules/${enc(str(p.id, 100))}`],
  };
  // an auto-reply: "message contains <word or phrase>" (OpenWA joins conditions with AND, so one keyword per rule),
  // or every message when no keyword is given
  function ruleBody(p) {
    const keyword = str(p.keyword, 200).trim();
    const conditions = [];
    if (keyword) conditions.push({ field: 'body', operator: 'contains', value: keyword, caseSensitive: false });
    if (!p.includeGroups) conditions.push({ field: 'isGroup', operator: 'is', value: false });
    const name = str(p.name, 100).trim();
    const replyText = str(p.replyText).trim();
    if (!name || !replyText) throw err(400, 'Give the auto-reply a name and a reply.');
    return { name, replyText, conditions: { conditions }, cooldownSeconds: Math.min(86400, Math.max(60, Number(p.cooldownSeconds) || 3600)), enabled: p.enabled !== false };
  }

  for (const perm of ['view', 'create', 'edit', 'approve']) {
    route('post', `do/${perm}`, perm, async (req, { companyId, line }) => {
      const a = ACTIONS[String(req.body.action || '')];
      if (!a || a[0] !== perm) throw err(400, 'Unknown WhatsApp action.');
      const s = await needSession(companyId, line);
      const p = req.body.params || {};
      const data = await gw(a[1], `/sessions/${enc(s.id)}${a[2](p)}`, a[3] ? a[3](p) : undefined);
      return { data };
    });
  }

  // ---------------------------------------------------------------- templates
  route('get', 'templates', 'view', async (_req, { companyId, line }) => {
    const s = await findSession(companyId, line);
    if (!s) return { templates: [] };
    const t = await gw('GET', `/sessions/${enc(s.id)}/templates`);
    return { templates: Array.isArray(t) ? t : [] };
  });
  route('post', 'templates', 'edit', async (req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    const name = str(req.body.name, 100).trim();
    const body = str(req.body.body).trim();
    if (!name || !body) throw err(400, 'Give the template a name and a message.');
    return { template: await gw('POST', `/sessions/${enc(s.id)}/templates`, { name, body }) };
  });
  route('put', 'templates', 'edit', async (req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    const id = str(req.body.id, 100);
    if (!id) throw err(400, 'Template not found.');
    return { template: await gw('PUT', `/sessions/${enc(s.id)}/templates/${enc(id)}`, { name: str(req.body.name, 100).trim(), body: str(req.body.body).trim() }) };
  });
  route('delete', 'templates', 'edit', async (req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    const id = str(req.body.id || req.query.id, 100);
    if (!id) throw err(400, 'Template not found.');
    await gw('DELETE', `/sessions/${enc(s.id)}/templates/${enc(id)}`);
    return {};
  });

  // ---------------------------------------------------------------- bulk
  route('post', 'bulk', 'approve', async (req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    if (s.status !== 'ready') throw err(409, 'The WhatsApp number is not connected. Link it again first.');
    const text = str(req.body.text).trim();
    if (!text) throw err(400, 'Type the message to send.');
    const seen = new Set();
    const items = [];
    const skipped = [];
    for (const r of Array.isArray(req.body.recipients) ? req.body.recipients : []) {
      try {
        const chatId = chatIdOf(r && r.phone);
        if (seen.has(chatId)) continue;
        seen.add(chatId);
        items.push({ chatId, type: 'text', content: { text }, variables: { name: String((r && r.name) || '').trim() || 'Sir/Madam', phone: chatId.split('@')[0] } });
      } catch (_e) { skipped.push(String((r && (r.name || r.phone)) || '')); }
    }
    if (!items.length) throw err(400, 'No valid WhatsApp numbers in the list.');
    if (items.length > 500) throw err(400, 'Send to at most 500 people at a time.');
    // slow and a little random between messages: bursts get numbers blocked
    const delay = Math.min(60000, Math.max(5000, Number(req.body.delayMs) || 8000));
    const batches = [];
    for (let i = 0; i < items.length; i += 100) {
      const b = await gw('POST', `/sessions/${enc(s.id)}/messages/send-bulk`, {
        messages: items.slice(i, i + 100),
        options: { delayBetweenMessages: delay, randomizeDelay: true, stopOnError: false },
      });
      batches.push(b.batchId);
    }
    return { batches, total: items.length, skipped };
  });

  route('get', 'batch', 'approve', async (req, { companyId, line }) => {
    const s = await needSession(companyId, line);
    const id = str(req.query.id, 255);
    if (!id) throw err(400, 'Batch not found.');
    const b = await gw('GET', `/sessions/${enc(s.id)}/messages/batch/${enc(id)}`);
    return { status: b.status, progress: b.progress };
  });
};
