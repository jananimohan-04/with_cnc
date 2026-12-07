/**
 * ADDITIONAL CHANNELS — Telegram (Bot API). A company connects a bot made with @BotFather by pasting its token.
 * The server points the bot's webhook here (with a random secret Telegram sends back on every update):
 *   https://<site>/api/crm/additional/webhooks/telegram/<company id>
 * A Telegram Business account can link the bot (Settings -> Telegram Business -> Chatbots) so customer chats with the
 * business account arrive too ("business_message"). Customers write first; each new customer becomes a CRM lead
 * (name / @username as Telegram sent them; a phone number only when the customer shares their own contact).
 * A normal personal account cannot be connected: Telegram only gives bots an API for this.
 */
'use strict';
const crypto = require('crypto');

module.exports = (P) => {
  async function tg(token, method, body) {
    let res;
    try {
      res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(20000),
      });
    } catch { throw new P.CrmError(502, 'upstream_unreachable', 'Could not reach Telegram.'); }
    let j = {};
    try { j = await res.json(); } catch { /* not JSON */ }
    if (!j.ok) throw new P.CrmError(502, 'upstream_error', j.description || `Telegram refused the request (${res.status}).`, { status: res.status === 401 ? 401 : res.status });
    return j.result;
  }

  const typeOf = (m) => (m.photo ? 'photo' : m.document ? 'document' : m.voice ? 'voice message' : m.video ? 'video' : m.sticker ? 'sticker' : m.location ? 'location' : m.contact ? 'contact' : 'message');

  return {
    uniqueAccount: true,   // a bot has one webhook: it can serve one company only
    credentials: {
      fields: [{ key: 'bot_token', label: 'Bot token', secret: true, help: 'From @BotFather: /newbot (or /token for an existing bot). Looks like 123456789:AA...' }],
      async connect({ input, webhookUrl }) {
        if (!/^\d{5,15}:[\w-]{30,}$/.test(input.bot_token)) throw new P.CrmError(422, 'validation_error', 'That does not look like a bot token (123456789:AA...).');
        const me = await tg(input.bot_token, 'getMe');
        if (!me.is_bot) throw new P.CrmError(422, 'validation_error', 'That token does not belong to a bot.');
        const secret = crypto.randomBytes(32).toString('hex');
        await tg(input.bot_token, 'setWebhook', { url: webhookUrl, secret_token: secret, allowed_updates: ['message', 'business_connection', 'business_message'] });
        return {
          id: String(me.id), name: `@${me.username}`, access_token: input.bot_token, secret,
          settings: { username: me.username, can_connect_to_business: !!me.can_connect_to_business },
          accounts: [{ kind: 'bot', external_id: String(me.id), name: `@${me.username}` }],
          scopes: ['bot'],
        };
      },
    },

    async onDisconnect({ token }) { await tg(token, 'deleteWebhook', {}); },

    replyWindowHours: null,

    async reply({ token, msg, text }) {
      const conv = String(msg.conversation_id);
      const b = /^b:([^:]+):(-?\d+)$/.exec(conv);
      const r = await tg(token, 'sendMessage', b ? { business_connection_id: b[1], chat_id: Number(b[2]), text } : { chat_id: Number(conv), text });
      return { external_id: `${conv}:${r.message_id}` };
    },

    webhook: {
      verify: ({ headers, secret }) => !!secret && typeof secret === 'string' && P.safeEqual(String(headers['x-telegram-bot-api-secret-token'] || ''), secret),
      parse: (u) => {
        const m = u && (u.message || u.business_message);
        if (!m || !m.chat || m.chat.type !== 'private' || !m.from || m.from.is_bot) return [];
        if (u.business_message && m.from.id !== m.chat.id) return [];   // written by the business itself
        const conv = u.business_message ? `b:${m.business_connection_id}:${m.chat.id}` : String(m.chat.id);
        const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ') || null;
        const ownPhone = m.contact && m.contact.user_id === m.from.id ? m.contact.phone_number : null;
        const phone = ownPhone ? (String(ownPhone).startsWith('+') ? ownPhone : `+${ownPhone}`) : null;
        const body = m.text || m.caption || (ownPhone ? `[shared their phone number ${phone}]` : `[${typeOf(m)}]`);
        return [{
          event_key: `u:${u.update_id}`, type: 'message', raw: { update_id: u.update_id, business: !!u.business_message },
          message: { external_id: `${conv}:${m.message_id}`, conversation_id: conv, author_name: name, author_handle: m.from.username || null, contact_phone: phone, body, sent_at: new Date((m.date || Date.now() / 1000) * 1000).toISOString() },
          contact: { key: `tg:${m.from.id}`, name, handle: m.from.username || null, phone },
        }];
      },
    },
  };
};
