/**
 * ADDITIONAL CHANNELS — WhatsApp Business Platform (Cloud API). Separate from the Facebook / Instagram connection.
 * Server settings: WHATSAPP_APP_SECRET (the Meta app's secret, checks event signatures) and WHATSAPP_VERIFY_TOKEN
 * (any long random text, typed again in the Meta app). In the Meta app: WhatsApp -> Configuration -> Webhook
 *   Callback URL  https://<site>/api/crm/additional/webhooks/whatsapp     Verify token = WHATSAPP_VERIFY_TOKEN
 *   then subscribe to the "messages" field.
 * A company connects with its phone number ID, WhatsApp Business Account ID and a permanent (system user) token.
 * Customers write first: their messages arrive here and become CRM leads (their WhatsApp number, as WhatsApp sent it).
 * Replies are free text inside 24 hours of the customer's last message; after that only an approved template, one
 * conversation at a time. No bulk sending.
 */
'use strict';
const crypto = require('crypto');
const GRAPH = 'https://graph.facebook.com';

module.exports = (P, H) => {
  const ver = () => P.env('WHATSAPP_GRAPH_VERSION') || 'v21.0';
  const STATUS = { sent: 'sent', delivered: 'delivered', read: 'read', failed: 'failed' };

  function textOf(m) {
    switch (m.type) {
      case 'text': return (m.text && m.text.body) || '';
      case 'button': return (m.button && m.button.text) || '[button]';
      case 'interactive': {
        const i = m.interactive || {};
        return (i.button_reply && i.button_reply.title) || (i.list_reply && i.list_reply.title) || '[reply]';
      }
      case 'image': case 'video': case 'document': case 'audio': case 'sticker': {
        const media = m[m.type] || {};
        return `[${m.type}]${media.caption ? ` ${media.caption}` : ''}${media.filename ? ` ${media.filename}` : ''}`;
      }
      case 'location': return `[location] ${m.location ? `${m.location.latitude}, ${m.location.longitude}${m.location.name ? ` ${m.location.name}` : ''}` : ''}`;
      case 'contacts': return '[contact card]';
      case 'reaction': return `[reaction] ${(m.reaction && m.reaction.emoji) || ''}`;
      default: return `[${m.type || 'message'}]`;
    }
  }

  return {
    credentials: {
      fields: [
        { key: 'phone_number_id', label: 'Phone number ID', help: 'Meta app -> WhatsApp -> API Setup (a long number, not the phone number itself).' },
        { key: 'waba_id', label: 'WhatsApp Business Account ID', help: 'Same page, "WhatsApp Business Account ID".' },
        { key: 'access_token', label: 'Permanent access token', secret: true, help: 'Meta Business Settings -> System users -> Generate token with whatsapp_business_messaging and whatsapp_business_management.' },
      ],
      async connect({ input }) {
        if (!/^\d{5,30}$/.test(input.phone_number_id) || !/^\d{5,30}$/.test(input.waba_id)) throw new P.CrmError(422, 'validation_error', 'The phone number ID and account ID are numbers only.');
        const num = await H.get(`${GRAPH}/${ver()}/${input.phone_number_id}`, input.access_token, { fields: 'display_phone_number,verified_name,quality_rating' });
        let warning = null;
        try { await H.json('POST', `${GRAPH}/${ver()}/${input.waba_id}/subscribed_apps`, input.access_token, {}); }
        catch (e) { warning = `Connected, but WhatsApp could not subscribe the app to this account's messages: ${e.message}`; }
        return {
          id: input.phone_number_id,
          name: `${num.verified_name || 'WhatsApp'} (${num.display_phone_number || input.phone_number_id})`,
          access_token: input.access_token,
          settings: { waba_id: input.waba_id, display_phone_number: num.display_phone_number || null },
          accounts: [{ kind: 'phone_number', external_id: input.phone_number_id, name: num.display_phone_number || input.phone_number_id, metadata: { verified_name: num.verified_name || null, quality_rating: num.quality_rating || null } }],
          scopes: ['whatsapp_business_messaging'],
          warning,
        };
      },
    },

    replyWindowHours: 24,

    /** Approved templates without fill-in fields (those need values this screen does not collect). */
    async templates({ token, conn }) {
      const r = await H.get(`${GRAPH}/${ver()}/${(conn.settings || {}).waba_id}/message_templates`, token, { fields: 'name,language,status,category,components', limit: '200' });
      return (r.data || [])
        .filter((t) => t.status === 'APPROVED' && !JSON.stringify(t.components || []).includes('{{'))
        .map((t) => ({ name: t.name, language: t.language, category: t.category }));
    },

    async reply({ token, conn, msg, text, template }) {
      const to = msg.conversation_id;
      const body = template
        ? { messaging_product: 'whatsapp', to, type: 'template', template: { name: template.name, language: { code: template.language } } }
        : { messaging_product: 'whatsapp', to, type: 'text', text: { body: text, preview_url: true } };
      const r = await H.json('POST', `${GRAPH}/${ver()}/${conn.external_account_id}/messages`, token, body);
      return { external_id: r.messages && r.messages[0] && r.messages[0].id };
    },

    webhook: {
      global: true,
      note: 'Set this as the Callback URL in the Meta app (WhatsApp -> Configuration), with the verify token from the server settings, and subscribe to "messages".',
      challenge: (q) => {
        const want = P.env('WHATSAPP_VERIFY_TOKEN');
        if (q['hub.mode'] !== 'subscribe' || !want || !P.safeEqual(String(q['hub.verify_token'] || ''), want)) return null;
        return { text: String(q['hub.challenge'] || '') };
      },
      verify: ({ raw, headers }) => {
        const secret = P.env('WHATSAPP_APP_SECRET');
        const sig = String(headers['x-hub-signature-256'] || '');
        if (!secret || !sig.startsWith('sha256=')) return false;
        return P.safeEqual(sig.slice(7), crypto.createHmac('sha256', secret).update(raw).digest('hex'));
      },
      parse: (payload) => {
        const groups = [];
        for (const entry of (payload && payload.entry) || []) {
          for (const change of entry.changes || []) {
            if (change.field !== 'messages' || !change.value) continue;
            const v = change.value;
            const account = v.metadata && v.metadata.phone_number_id;
            if (!account) continue;
            const names = new Map((v.contacts || []).map((c) => [c.wa_id, c.profile && c.profile.name]));
            const events = [];
            for (const m of v.messages || []) {
              const name = names.get(m.from) || null;
              const at = m.timestamp ? new Date(Number(m.timestamp) * 1000).toISOString() : new Date().toISOString();
              events.push({
                event_key: `msg:${m.id}`, type: 'message', raw: { id: m.id, type: m.type },
                message: { external_id: m.id, conversation_id: m.from, author_name: name, contact_phone: `+${m.from}`, body: textOf(m), sent_at: at },
                contact: { key: `wa:${m.from}`, name, phone: `+${m.from}` },
              });
            }
            for (const st of v.statuses || []) {
              if (!STATUS[st.status]) continue;
              events.push({ event_key: `st:${st.id}:${st.status}`, type: 'status', raw: { id: st.id, status: st.status }, status: { external_id: st.id, status: STATUS[st.status] } });
            }
            if (events.length) groups.push({ account, events });
          }
        }
        return groups;
      },
    },
  };
};
