/**
 * ADDITIONAL CHANNELS — Bluesky (AT Protocol). A company connects with its handle and an App Password made in Bluesky
 * (Settings -> Privacy and security -> App passwords), never the main password. Optional: its own PDS address
 * (default https://bsky.social). The server keeps the session tokens (encrypted) and renews them; the App Password is
 * not stored. Built: connect, publish (text with clickable links, max 300 characters), profile and post numbers,
 * mentions / replies / quotes -> Social Inbox store, mention -> CRM lead (by hand).
 */
'use strict';

module.exports = (P) => {
  const xrpc = async (pds, method, nsid, token, body, params) => {
    const url = `${pds}/xrpc/${nsid}${params ? `?${new URLSearchParams(params)}` : ''}`;
    return P.call(url, {
      method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const pdsOf = (conn) => (conn && conn.instance_url) || 'https://bsky.social';
  const SESSION_SECONDS = 90 * 60;   // access tokens last about two hours: renew a little early

  /** Bluesky needs "facets" (UTF-8 byte ranges) to make links clickable. */
  function linkFacets(text) {
    const out = [];
    const re = /https?:\/\/[^\s]+[^\s.,;:!?)\]'"]/g;
    let m;
    while ((m = re.exec(text))) {
      const byteStart = Buffer.byteLength(text.slice(0, m.index), 'utf8');
      out.push({ index: { byteStart, byteEnd: byteStart + Buffer.byteLength(m[0], 'utf8') }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: m[0] }] });
    }
    return out;
  }
  const graphemes = (s) => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)].length;

  return {
    credentials: {
      fields: [
        { key: 'handle', label: 'Handle', help: 'For example yourbrand.bsky.social (or your own domain handle).' },
        { key: 'app_password', label: 'App Password', secret: true, help: 'Bluesky -> Settings -> Privacy and security -> App passwords -> Add. Not your login password.' },
        { key: 'pds', label: 'PDS address (optional)', optional: true, help: 'Only for self-hosted accounts. Leave empty for bsky.social.' },
      ],
      async connect({ input }) {
        let pds = 'https://bsky.social';
        if (input.pds) {
          const u = new URL(/^https?:\/\//i.test(input.pds) ? input.pds : `https://${input.pds}`);
          if (u.protocol !== 'https:' || !/\.[a-z]{2,}$/i.test(u.hostname)) throw new P.CrmError(422, 'validation_error', 'The PDS address must be an https:// web address.');
          pds = `https://${u.hostname}`;
        }
        if (!/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i.test(input.app_password)) {
          throw new P.CrmError(422, 'validation_error', 'Use an App Password (xxxx-xxxx-xxxx-xxxx), not the account password.');
        }
        const s = await xrpc(pds, 'POST', 'com.atproto.server.createSession', null, { identifier: input.handle.replace(/^@/, ''), password: input.app_password });
        return {
          id: s.did, name: `@${s.handle}`, access_token: s.accessJwt, refresh_token: s.refreshJwt, expires_in: SESSION_SECONDS, instance_url: pds,
          settings: { handle: s.handle }, scopes: ['atproto'],
          accounts: [{ kind: 'profile', external_id: s.did, name: `@${s.handle}` }],
        };
      },
    },

    async refresh(refreshJwt, conn) {
      const s = await xrpc(pdsOf(conn), 'POST', 'com.atproto.server.refreshSession', refreshJwt);
      return { access_token: s.accessJwt, refresh_token: s.refreshJwt, expires_in: SESSION_SECONDS };
    },

    publishFields: { text: true, link: true, image_url: false, max_text: 300, kind: 'post' },

    async publish({ token, conn, input }) {
      const text = [input.text, input.link].filter(Boolean).join(' ');
      if (graphemes(text) > 300) throw new P.CrmError(422, 'validation_error', 'Bluesky allows at most 300 characters (the link counts).');
      const facets = linkFacets(text);
      const r = await xrpc(pdsOf(conn), 'POST', 'com.atproto.repo.createRecord', token, {
        repo: conn.external_account_id, collection: 'app.bsky.feed.post',
        record: { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), langs: ['en'], ...(facets.length ? { facets } : {}) },
      });
      const rkey = String(r.uri || '').split('/').pop();
      const handle = (conn.settings || {}).handle || conn.external_account_id;
      return { external_id: r.uri, url: `https://bsky.app/profile/${handle}/post/${rkey}` };
    },

    async sync({ token, conn, caps }) {
      const pds = pdsOf(conn);
      const did = conn.external_account_id;
      const handle = (conn.settings || {}).handle || did;
      const out = { posts: [], messages: [], metrics: [], warnings: [] };
      const ok = (c) => caps[c] === 'connected' || caps[c] === 'supported';
      const day = new Date().toISOString().slice(0, 10);
      const soft = async (label, fn) => { try { await fn(); } catch (e) { if (e.details && e.details.status === 401) throw e; out.warnings.push(`${label}: ${e.message}`); } };

      if (ok('analytics')) {
        await soft('Profile', async () => {
          const p = await xrpc(pds, 'GET', 'app.bsky.actor.getProfile', token, null, { actor: did });
          out.metrics.push({ object_type: 'account', object_id: did, date: day, metrics: { followers_count: p.followersCount || 0, follows_count: p.followsCount || 0, posts_count: p.postsCount || 0 }, account: did });
        });
      }
      await soft('Recent posts', async () => {
        const f = await xrpc(pds, 'GET', 'app.bsky.feed.getAuthorFeed', token, null, { actor: did, limit: '20', filter: 'posts_no_replies' });
        for (const item of f.feed || []) {
          const p = item.post;
          if (!p || p.author.did !== did) continue;
          out.posts.push({ external_id: p.uri, body: (p.record && p.record.text) || '', url: `https://bsky.app/profile/${handle}/post/${p.uri.split('/').pop()}`, published_at: p.indexedAt, account: did });
          if (ok('analytics')) out.metrics.push({ object_type: 'post', object_id: p.uri, date: day, metrics: { like_count: p.likeCount || 0, repost_count: p.repostCount || 0, reply_count: p.replyCount || 0, quote_count: p.quoteCount || 0 }, account: did });
        }
      });
      if (ok('interactions')) {
        await soft('Mentions and replies', async () => {
          const n = await xrpc(pds, 'GET', 'app.bsky.notification.listNotifications', token, null, { limit: '50' });
          for (const x of n.notifications || []) {
            if (!['mention', 'reply', 'quote'].includes(x.reason) || !x.record || x.author.did === did) continue;
            const root = x.record.reply && x.record.reply.root ? x.record.reply.root.uri : x.uri;
            out.messages.push({
              external_id: x.uri, conversation_id: root, kind: x.reason === 'reply' ? 'reply' : 'mention',
              author_name: x.author.displayName || null, author_handle: x.author.handle || null, body: x.record.text || '', sent_at: x.indexedAt, account: did,
            });
          }
        });
      }
      return out;
    },
  };
};
