/* BI Chat videos. A video is far too big for the chat tables, so it goes straight from the browser into a private
 * storage bucket with a one-time upload link, and is played with a link that stops working after a few hours.
 * Only the people of a conversation can add a video to it or open one from it (checked here on every call).
 * Path: <company id>/<conversation id>/<random>.<ext>      The bucket is created here the first time it is needed. */
'use strict';
const crypto = require('crypto');

const BUCKET = 'bi-chat-media';
/* 50 MB is what Supabase accepts per file unless the project's own limit is raised; then raise this one too */
const MAX_MB = Number(process.env.BI_CHAT_VIDEO_MAX_MB) || 50;
const LINK_SECONDS = 6 * 3600;
const TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  '3gp': 'video/3gpp', ogv: 'video/ogg', mpg: 'video/mpeg', mpeg: 'video/mpeg', wmv: 'video/x-ms-wmv',
};
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const IS_ID = new RegExp(`^${ID}$`, 'i');
const IS_PATH = new RegExp(`^${ID}/(${ID})/[0-9a-f]{32}\\.[a-z0-9]{2,4}$`, 'i');

module.exports = function chatMedia({ app, SB }) {
  let bucketReady = null;
  function ensureBucket() {
    bucketReady = bucketReady || (async () => {
      const { data } = await SB.admin.storage.getBucket(BUCKET);
      if (data) return;
      const { error } = await SB.admin.storage.createBucket(BUCKET, { public: false });
      if (error && !/already exists/i.test(error.message)) throw error;
    })().catch((e) => { bucketReady = null; throw e; });
    return bucketReady;
  }

  /** The caller's BI user ids, from the verified sign-in. Answers the request itself when there is none. */
  async function caller(req, res) {
    if (!SB.enabled || !SB.admin) { res.status(503).json({ error: 'Videos are not available right now: the server is not connected to the database.' }); return null; }
    const h = String(req.headers.authorization || '');
    const user = h.startsWith('Bearer ') ? await SB.authUserFromToken(h.slice(7).trim()) : null;
    if (!user || !user.email) { res.status(401).json({ error: 'Your sign-in has expired. Please sign in again.' }); return null; }
    const { data, error } = await SB.admin.from('company_users').select('id, status').eq('email', String(user.email).toLowerCase()).limit(5);
    if (error) throw error;
    const ids = (data || []).filter((r) => r.status === 'Active').map((r) => r.id);
    if (!ids.length) { res.status(403).json({ error: 'Your account is not active.' }); return null; }
    return ids;
  }

  /** Which of these conversations the caller takes part in. */
  async function myConversations(ids, conversationIds) {
    const { data, error } = await SB.admin.from('bi_chat_participants').select('conversation_id').in('user_id', ids).in('conversation_id', conversationIds);
    if (error) throw error;
    return new Set((data || []).map((r) => r.conversation_id));
  }
  const fail = (res, e) => { console.error('BI Chat video:', e.message || e); res.status(500).json({ error: 'The video could not be handled right now. Please try again.' }); };

  app.post('/api/bi-chat/media/upload', async (req, res) => {
    try {
      const ids = await caller(req, res); if (!ids) return;
      const { conversationId, fileName, fileSize } = req.body || {};
      if (!IS_ID.test(String(conversationId || ''))) return res.status(400).json({ error: 'This chat is not saved yet. Send a message first, then the video.' });
      const ext = (/\.([a-z0-9]{2,4})$/i.exec(String(fileName || '')) || [])[1];
      const type = ext && TYPES[ext.toLowerCase()];
      if (!type) return res.status(400).json({ error: 'This is not a video type that can be shared. Use MP4, MOV or WebM.' });
      const size = Number(fileSize) || 0;
      if (size <= 0) return res.status(400).json({ error: 'This video file is empty.' });
      if (size > MAX_MB * 1048576) return res.status(413).json({ maxMb: MAX_MB, error: `This video is ${Math.ceil(size / 1048576)} MB. A video can be up to ${MAX_MB} MB; please send a shorter or smaller one.` });
      if (!(await myConversations(ids, [conversationId])).has(conversationId)) return res.status(403).json({ error: 'You are not part of this conversation.' });
      const { data: conv, error } = await SB.admin.from('bi_chat_conversations').select('company_id').eq('id', conversationId).maybeSingle();
      if (error) throw error;
      if (!conv) return res.status(404).json({ error: 'This conversation was not found.' });
      await ensureBucket();
      const path = `${conv.company_id}/${conversationId}/${crypto.randomBytes(16).toString('hex')}.${ext.toLowerCase()}`;
      const up = await SB.admin.storage.from(BUCKET).createSignedUploadUrl(path);
      if (up.error) throw up.error;
      res.json({ url: up.data.signedUrl, ref: `storage://${BUCKET}/${path}`, type });
    } catch (e) { fail(res, e); }
  });

  /* body { refs: ["storage://bi-chat-media/..."] } -> { links: { ref: url }, seconds }. A video the caller may not open is left out. */
  app.post('/api/bi-chat/media/links', async (req, res) => {
    try {
      const ids = await caller(req, res); if (!ids) return;
      const prefix = `storage://${BUCKET}/`;
      const wanted = [...new Set((Array.isArray(req.body && req.body.refs) ? req.body.refs : []).map(String))].slice(0, 200)
        .filter((r) => r.startsWith(prefix)).map((r) => r.slice(prefix.length))
        .map((path) => ({ path, conv: (IS_PATH.exec(path) || [])[1] })).filter((x) => x.conv);
      const links = {};
      if (wanted.length) {
        const mine = await myConversations(ids, [...new Set(wanted.map((x) => x.conv))]);
        const paths = wanted.filter((x) => mine.has(x.conv)).map((x) => x.path);
        if (paths.length) {
          const { data, error } = await SB.admin.storage.from(BUCKET).createSignedUrls(paths, LINK_SECONDS);
          if (error) throw error;
          (data || []).forEach((d) => { if (d.path && d.signedUrl && !d.error) links[prefix + d.path] = d.signedUrl; });
        }
      }
      res.json({ links, seconds: LINK_SECONDS });
    } catch (e) { fail(res, e); }
  });
};
