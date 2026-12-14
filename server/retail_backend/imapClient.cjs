/* ======================================================================================
 * A small IMAP reader on Node's own sockets (no extra package): what the Email Integration page needs to show a real
 * mailbox - the newest mails, one mail, its attachments - and nothing else. Nothing it reads is stored on our side.
 *
 *   const box = await openMailbox({ host, port, user, pass, ssl, strictTls });
 *   try { await box.list({ folder: 'inbox', page: 0, q: '' }); } finally { box.close(); }
 * ====================================================================================== */
'use strict';

const tls = require('tls');
const net = require('net');

const STEP_MS = 20000;             // longest wait for one answer
const MAX_TEXT = 1500000;          // bytes of the message text that are read
const MAX_INLINE = 1200000;        // bytes (as sent) of pictures inside the message text, all together

// ------------------------------------------------------------------ decoding
function decodeCharset(buf, charset) {
  let cs = String(charset || 'utf-8').trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!cs || cs === 'us-ascii' || cs === 'ascii' || cs === 'utf8') cs = 'utf-8';
  try { return new TextDecoder(cs).decode(buf); } catch { return buf.toString('latin1'); }
}
function decodeQP(buf) {
  const s = buf.toString('latin1').replace(/[ \t]+(?=\r?\n)/g, '').replace(/=\r?\n/g, '');
  return Buffer.from(s.replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
}
function decodeTransfer(buf, encoding) {
  const e = String(encoding || '').toLowerCase();
  if (e === 'base64') return Buffer.from(buf.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (e === 'quoted-printable') return decodeQP(buf);
  return buf;
}
/** "=?UTF-8?B?...?=" in subjects, names and file names. Neighbouring pieces are joined as bytes (a letter may be cut in two). */
function decodeWords(value) {
  if (value == null) return '';
  const s = String(value).replace(/\r?\n[ \t]?/g, ' ').replace(/(=\?[^?]+\?[bBqQ]\?[^?]*\?=)\s+(?==\?[^?]+\?[bBqQ]\?)/g, '$1');
  const out = s.replace(/(?:=\?[^?]+\?[bBqQ]\?[^?]*\?=)+/g, (run) => {
    let text = '', bytes = [], last = '';
    const flush = () => { if (bytes.length) text += decodeCharset(Buffer.concat(bytes), last); bytes = []; };
    for (const m of run.matchAll(/=\?([^?*]+)(?:\*[^?]*)?\?([bBqQ])\?([^?]*)\?=/g)) {
      if (m[1].toLowerCase() !== last) { flush(); last = m[1].toLowerCase(); }
      bytes.push(m[2].toLowerCase() === 'b' ? Buffer.from(m[3], 'base64')
        : Buffer.from(m[3].replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1'));
    }
    flush();
    return text;
  });
  if (out !== s) return out;
  // raw 8-bit text (it was read byte by byte): show it as UTF-8 when it is UTF-8
  // eslint-disable-next-line no-control-regex
  if (/[\x80-\xff]/.test(s) && !/[^\x00-\xff]/.test(s)) { try { return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(s, 'latin1')); } catch { /* not UTF-8 */ } }
  return s;
}
/** name / filename, also in the RFC 2231 forms: filename*=UTF-8''a%20b.pdf and filename*0*=..., filename*1=... */
function paramValue(params, name) {
  if (params[name]) return decodeWords(params[name]);
  const pieces = Object.keys(params).filter((k) => k === `${name}*` || k.startsWith(`${name}*`))
    .sort((a, b) => (parseInt(a.split('*')[1], 10) || 0) - (parseInt(b.split('*')[1], 10) || 0));
  if (!pieces.length) return '';
  let charset = 'utf-8';
  const bytes = pieces.map((k, i) => {
    let v = params[k];
    if (!k.endsWith('*')) return Buffer.from(v, 'latin1');
    if (i === 0) { const m = v.match(/^([^']*)'[^']*'([\s\S]*)$/); if (m) { charset = m[1] || charset; v = m[2]; } }
    return Buffer.from(v.replace(/%([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
  });
  return decodeCharset(Buffer.concat(bytes), charset);
}

// ------------------------------------------------------------------ reading the server's answers
/** One answer (bytes, with {n} pieces already included) -> nested lists of strings; pieces of mail stay Buffers. */
function parseAnswer(chunks) {
  const root = []; const stack = [root];
  const push = (v) => stack[stack.length - 1].push(v);
  for (const c of chunks) {
    if (c.literal) { push(c.literal); continue; }
    const s = c.text; let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === ' ') { i += 1; continue; }
      if (ch === '(') { const l = []; push(l); stack.push(l); i += 1; continue; }
      if (ch === ')') { if (stack.length > 1) stack.pop(); i += 1; continue; }
      if (ch === '"') {
        let v = ''; i += 1;
        while (i < s.length && s[i] !== '"') { if (s[i] === '\\') i += 1; v += s[i] ?? ''; i += 1; }
        i += 1; push({ str: v }); continue;
      }
      let v = '';
      while (i < s.length && !' ()"'.includes(s[i])) {
        if (s[i] === '[') { const e = s.indexOf(']', i); const to = e < 0 ? s.length : e + 1; v += s.slice(i, to); i = to; } else { v += s[i]; i += 1; }
      }
      push(/^NIL$/i.test(v) ? null : v);
    }
  }
  return root;
}
const text = (v) => (v == null ? '' : Buffer.isBuffer(v) ? v.toString('latin1') : typeof v === 'object' && 'str' in v ? v.str : Array.isArray(v) ? '' : String(v));
const paramsOf = (l) => { const o = {}; if (Array.isArray(l)) for (let i = 0; i + 1 < l.length; i += 2) o[text(l[i]).toLowerCase()] = text(l[i + 1]); return o; };

/** BODYSTRUCTURE -> flat list of the mail's pieces, each with the number used to fetch it. */
function partsOf(node, number = '', out = []) {
  if (!Array.isArray(node)) return out;
  if (Array.isArray(node[0])) {
    const kids = []; let i = 0;
    while (Array.isArray(node[i])) { kids.push(node[i]); i += 1; }
    kids.forEach((k, n) => partsOf(k, number ? `${number}.${n + 1}` : String(n + 1), out));
    return out;
  }
  const type = text(node[0]).toLowerCase(), sub = text(node[1]).toLowerCase();
  const dispAt = type === 'text' ? 9 : type === 'message' && sub === 'rfc822' ? 11 : 8;
  const disp = Array.isArray(node[dispAt]) ? node[dispAt] : null;
  const params = paramsOf(node[2]), dispParams = disp ? paramsOf(disp[1]) : {};
  const part = {
    part: number || '1', type: `${type}/${sub}`, charset: params.charset || '', id: text(node[3]).replace(/^<|>$/g, ''), encoding: text(node[5]).toLowerCase(),
    octets: Number(text(node[6])) || 0, disposition: disp ? text(disp[0]).toLowerCase() : '', name: paramValue(dispParams, 'filename') || paramValue(params, 'name'),
  };
  if (!part.name && type === 'message') part.name = 'Forwarded mail.eml';
  out.push(part);
  return out;
}
const isBodyText = (p) => (p.type === 'text/plain' || p.type === 'text/html') && p.disposition !== 'attachment' && !(p.name && p.disposition);
const realSize = (p) => (p.encoding === 'base64' ? Math.round(p.octets * 0.73) : p.octets);
const attachmentsOf = (parts) => parts.filter((p) => !isBodyText(p) && !(p.type === 'application/pkcs7-signature' || p.type === 'application/pgp-signature'))
  .filter((p) => p.name || p.disposition === 'attachment' || (!p.id && !p.type.startsWith('text/')))
  .map((p) => ({ part: p.part, name: p.name || `attachment-${p.part}`, type: p.type, size: realSize(p), inline: p.disposition === 'inline' || (!!p.id && p.disposition !== 'attachment') }));

function peopleOf(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(Array.isArray).map((a) => ({ name: decodeWords(text(a[0])), address: a[3] == null ? '' : `${text(a[2])}@${text(a[3])}` })).filter((p) => p.address);
}
function envelopeOf(e) {
  if (!Array.isArray(e)) return { date: '', subject: '', from: [], reply_to: [], to: [], cc: [], message_id: '' };
  return { date: text(e[0]), subject: decodeWords(text(e[1])), from: peopleOf(e[2]), reply_to: peopleOf(e[4]), to: peopleOf(e[5]), cc: peopleOf(e[6]), message_id: text(e[9]).trim() };
}
function isoDate(...tries) {
  for (const t of tries) {
    const d = new Date(String(t || '').replace(/^\s*(\d{1,2})-([A-Za-z]{3})-(\d{4})/, '$1 $2 $3').replace(/\([^)]*\)\s*$/, ''));
    if (t && !Number.isNaN(d.getTime())) return d.toISOString();
  }
  return null;
}

// ------------------------------------------------------------------ the connection
class Imap {
  constructor() { this.buf = Buffer.alloc(0); this.chunks = []; this.tag = 0; this.wait = null; this.dead = null; this.caps = ''; }

  attach(sock) {
    this.sock = sock;
    sock.on('data', (d) => { this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d; this.pump(); });
    sock.on('error', (e) => this.fail(e));
    sock.on('close', () => this.fail(new Error('The mail server closed the connection.')));
  }
  fail(e) { if (!this.dead) this.dead = e; const w = this.wait; this.wait = null; if (w) { clearTimeout(w.timer); w.reject(e); } }
  close() { const s = this.sock; this.dead = this.dead || new Error('closed'); if (s) { try { s.write('zz LOGOUT\r\n'); } catch { /* gone already */ } s.end(); setTimeout(() => s.destroy(), 1000).unref(); } }

  pump() {
    for (;;) {
      if (this.need) {                                   // the rest of a {n} piece
        if (this.buf.length < this.need) return;
        this.chunks.push({ literal: Buffer.from(this.buf.subarray(0, this.need)) });
        this.buf = this.buf.subarray(this.need); this.need = 0;
      }
      const nl = this.buf.indexOf('\r\n');
      if (nl < 0) return;
      const line = this.buf.subarray(0, nl).toString('latin1');
      this.buf = this.buf.subarray(nl + 2);
      const lit = line.match(/\{(\d+)\+?\}$/);
      if (lit) {
        this.chunks.push({ text: line.slice(0, lit.index) });
        this.need = Number(lit[1]);
        if (!this.need) this.chunks.push({ literal: Buffer.alloc(0) });
        continue;
      }
      this.chunks.push({ text: line });
      const answer = this.chunks; this.chunks = [];
      if (this.wait) this.wait.take(answer);
    }
  }
  expect(take) {
    if (this.dead) return Promise.reject(this.dead);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.fail(new Error('The mail server did not answer in time.')); this.sock.destroy(); }, STEP_MS);
      const done = (v) => { clearTimeout(timer); this.wait = null; resolve(v); };
      this.wait = { timer, reject, take: (a) => take(a, done) };
      this.pump();
    });
  }
  /** A command made of plain text and (for anything with special letters) Buffers, which go out as {n} pieces. */
  async run(...bits) {
    const tag = `a${++this.tag}`;
    const untagged = [];
    let line = `${tag} `;
    for (const b of bits) {
      if (!Buffer.isBuffer(b)) { line += b; continue; }
      const first = line;
      const r = await this.expectAfter(`${first}{${b.length}}\r\n`, (a, done) => {
        const t = a[0].text || '';
        if (t.startsWith('+')) done(null); else if (t.startsWith(`${tag} `)) done(t); else untagged.push(a);
      });
      if (r) throw problem(r, tag);
      this.sock.write(b);
      line = '';
    }
    const end = await this.expectAfter(`${line}\r\n`, (a, done) => {
      const t = a[0].text || '';
      if (t.startsWith(`${tag} `)) done(t); else if (t.startsWith('* ')) untagged.push(a);
    });
    if (!new RegExp(`^${tag} OK`, 'i').test(end)) throw problem(end, tag);
    return untagged;
  }
  expectAfter(data, take) { const p = this.expect(take); if (!this.dead) this.sock.write(data, 'latin1'); return p; }

  async readCaps() {
    const r = await this.run('CAPABILITY');
    this.caps = ` ${r.map((a) => a[0].text).join(' ').toUpperCase()} `;
  }

  // ---------------------------------------------------------------- what the page asks for
  async openFolder(folder, write) {
    let name = 'INBOX';
    if (folder === 'sent') { name = await this.sentFolder(); if (!name) throw new Error('This mailbox has no Sent folder.'); }
    const r = await this.run(write ? 'SELECT ' : 'EXAMINE ', arg(name));
    const hit = r.map((a) => (a[0].text || '').match(/^\* (\d+) EXISTS/i)).find(Boolean);
    this.exists = hit ? Number(hit[1]) : 0;
  }
  async sentFolder() {
    const r = await this.run('LIST "" "*"');
    const rows = r.map(parseAnswer).filter((l) => text(l[1]).toUpperCase() === 'LIST').map((l) => ({ flags: (Array.isArray(l[2]) ? l[2] : []).map((f) => text(f).toLowerCase()), name: text(l[4]) }));
    const hit = rows.find((x) => x.flags.includes('\\sent')) || rows.find((x) => /(^|[./])(sent|sent items|sent mail|sent messages)$/i.test(x.name));
    return hit ? hit.name : '';
  }
  async fetchRows(set, what, byUid) {
    const r = await this.run(`${byUid ? 'UID ' : ''}FETCH ${set} (${what})`);
    const rows = [];
    for (const a of r) {
      const l = parseAnswer(a);
      if (text(l[2]).toUpperCase() !== 'FETCH' || !Array.isArray(l[3])) continue;
      const o = {};
      for (let i = 0; i + 1 < l[3].length; i += 2) o[text(l[3][i]).toUpperCase().replace(/<\d+>$/, '')] = l[3][i + 1];
      if (o.UID) rows.push(o);
    }
    return rows;
  }
  /** `only`: e-mail addresses or "@domain" a person may see (their mail rules); only mails from, to or copied to them are listed. */
  async list({ folder = 'inbox', page = 0, size = 30, q = '', only = [] }) {
    await this.openFolder(folder, false);
    const what = 'UID FLAGS INTERNALDATE ENVELOPE BODYSTRUCTURE';
    let rows = [], total = this.exists;
    if (q || only.length) {
      const term = q ? arg(q) : '', cs = Buffer.isBuffer(term) ? 'CHARSET UTF-8 ' : '';
      const rules = only.length ? ` ${anyOf(only)}` : '';
      const r = !q ? await this.run(`UID SEARCH${rules}`)
        : this.caps.includes(' X-GM-EXT-1 ') ? await this.run(`UID SEARCH ${cs}X-GM-RAW `, term, rules)   // Gmail: the same search as its own search box
        : await this.run(`UID SEARCH ${cs}OR OR FROM `, term, ' TO ', term, ' OR SUBJECT ', term, ' BODY ', term, rules);
      const ids = r.map((a) => (a[0].text || '').match(/^\* SEARCH(.*)$/i)).filter(Boolean).flatMap((m) => m[1].trim().split(/\s+/).map(Number).filter(Boolean)).sort((a, b) => b - a);
      total = ids.length;
      const cut = ids.slice(page * size, (page + 1) * size);
      if (cut.length) rows = await this.fetchRows(cut.join(','), what, true);
    } else {
      const to = this.exists - page * size, from = Math.max(1, to - size + 1);
      if (to >= 1) rows = await this.fetchRows(`${from}:${to}`, what, false);
    }
    const mails = rows.map((o) => {
      const env = envelopeOf(o.ENVELOPE);
      const flags = (Array.isArray(o.FLAGS) ? o.FLAGS : []).map((f) => text(f).toLowerCase());
      return { uid: Number(text(o.UID)), subject: env.subject, from: env.from, to: env.to, at: isoDate(text(o.INTERNALDATE), env.date), read: flags.includes('\\seen'), answered: flags.includes('\\answered'),
        attachments: attachmentsOf(partsOf(o.BODYSTRUCTURE)).filter((x) => !x.inline).length };
    }).sort((a, b) => b.uid - a.uid);
    return { mails, total, more: (page + 1) * size < total };
  }
  async piece(uid, part, limit) {
    const rows = await this.fetchRows(uid, `UID BODY.PEEK[${part}]${limit ? `<0.${limit}>` : ''}`, true);
    const v = rows[0] && rows[0][`BODY[${part}]`];
    return Buffer.isBuffer(v) ? v : Buffer.from(text(v), 'latin1');
  }
  /** One mail. Opening it marks it as read in the mailbox, like any mail program does. */
  async message({ folder = 'inbox', uid }) {
    await this.openFolder(folder, true);
    const [o] = await this.fetchRows(uid, 'UID FLAGS INTERNALDATE ENVELOPE BODYSTRUCTURE BODY.PEEK[HEADER.FIELDS (REFERENCES)]', true);
    if (!o) return null;
    const env = envelopeOf(o.ENVELOPE), parts = partsOf(o.BODYSTRUCTURE);
    const find = (t) => parts.find((p) => p.type === t && isBodyText(p));
    const read = async (p) => (p ? decodeCharset(decodeTransfer(await this.piece(uid, p.part, MAX_TEXT), p.encoding), p.charset) : '');
    const htmlPart = find('text/html'), plainPart = find('text/plain');
    let html = await read(htmlPart);
    const plain = await read(plainPart);
    const shown = new Set();
    if (html) {                                          // pictures that belong to the message text
      let left = MAX_INLINE;
      for (const p of parts) {
        if (!p.id || !/^image\/(png|jpe?g|gif|webp|bmp)$/.test(p.type) || p.octets > left || !html.includes(`cid:${p.id}`)) continue;
        left -= p.octets;
        const data = decodeTransfer(await this.piece(uid, p.part), p.encoding).toString('base64');
        html = html.split(`cid:${p.id}`).join(`data:${p.type};base64,${data}`);
        shown.add(p.part);
      }
    }
    await this.run(`UID STORE ${uid} +FLAGS.SILENT (\\Seen)`).catch(() => {});   // a read-only mailbox still opens
    const refKey = Object.keys(o).find((k) => k.startsWith('BODY[HEADER'));
    const references = (text(refKey && o[refKey]).match(/<[^<>\s]+>/g) || []).slice(-20);
    return {
      uid: Number(uid), subject: env.subject, from: env.from, reply_to: env.reply_to, to: env.to, cc: env.cc, at: isoDate(text(o.INTERNALDATE), env.date), message_id: env.message_id, references,
      html, text: plain, cut: Math.max(htmlPart?.octets || 0, html ? 0 : plainPart?.octets || 0) > MAX_TEXT,
      attachments: attachmentsOf(parts).filter((a) => !shown.has(a.part)),
    };
  }
  /** The companies (e-mail domains) in the newest `limit` mails of a folder, with how many mails each: for the rules list. */
  async domains({ folder = 'inbox', limit = 400 }) {
    await this.openFolder(folder, false);
    const counts = {};
    if (!this.exists) return counts;
    const from = Math.max(1, this.exists - limit + 1);
    for (const o of await this.fetchRows(`${from}:${this.exists}`, 'UID ENVELOPE', false)) {
      const env = envelopeOf(o.ENVELOPE);
      const seen = new Set([...env.from, ...env.to, ...env.cc].map((p) => (String(p.address).toLowerCase().split('@')[1] || '')).filter((d) => /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d)));
      for (const d of seen) counts[d] = (counts[d] || 0) + 1;
    }
    return counts;
  }
  /** Who a mail is from, to and copied to (to check a person's mail rules before an attachment is given). */
  async people({ folder = 'inbox', uid }) {
    await this.openFolder(folder, false);
    const [o] = await this.fetchRows(uid, 'UID ENVELOPE', true);
    if (!o) return null;
    const env = envelopeOf(o.ENVELOPE);
    return { from: env.from, to: env.to, cc: env.cc };
  }
  async attachment({ folder = 'inbox', uid, part, maxBytes }) {
    await this.openFolder(folder, false);
    const [o] = await this.fetchRows(uid, 'UID BODYSTRUCTURE', true);
    const p = o && partsOf(o.BODYSTRUCTURE).find((x) => x.part === part);
    if (!p) return null;
    const info = attachmentsOf([p])[0] || { name: p.name || 'attachment', type: p.type };
    if (maxBytes && realSize(p) > maxBytes) return { ...info, tooBig: true };
    return { ...info, data: decodeTransfer(await this.piece(uid, part), p.encoding) };
  }
  /** Puts a copy of a sent mail into the Sent folder (Gmail, Outlook and Zoho do that themselves). */
  async keepSent(raw) {
    const name = await this.sentFolder();
    if (name) await this.run('APPEND ', arg(name), ' (\\Seen) ', raw);
  }
}
/** IMAP search: mails from, to or copied to any of the addresses / "@domains" (plain letters only, checked by the caller). */
function anyOf(list) {
  const one = (r) => { const t = `"${String(r).replace(/[\\"]/g, '')}"`; return `(OR OR FROM ${t} TO ${t} CC ${t})`; };
  return list.map(one).reduce((acc, k) => (acc ? `(OR ${acc} ${k})` : k), '');
}
/** A word for the server: quoted, or as a {n} piece when it has letters a quoted word may not carry. */
function arg(v) {
  const s = String(v);
  // eslint-disable-next-line no-control-regex
  return /[^\x20-\x7e]/.test(s) ? Buffer.from(s, 'utf8') : `"${s.replace(/[\\"]/g, '\\$&')}"`;
}
function problem(line, tag) {
  const e = new Error(String(line).replace(new RegExp(`^${tag} (NO|BAD)\\s*`, 'i'), '').replace(/^\[[^\]]*\]\s*/, '').trim() || 'The mail server refused the request.');
  e.refused = true;
  return e;
}

async function openMailbox({ host, port, user, pass, ssl, strictTls }) {
  const p = Number(port) || 993;
  const opts = { host, port: p, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: !!strictTls };
  const im = new Imap();
  const direct = ssl !== false && p !== 143;
  const connected = (make) => new Promise((resolve, reject) => {
    const s = make(() => { clearTimeout(t); resolve(s); });
    const t = setTimeout(() => { s.destroy(); reject(new Error('The mail server could not be reached in time. Check the server name and port.')); }, 10000);
    s.once('error', (e) => { clearTimeout(t); reject(e); });
  });
  const greeting = () => im.expect((a, done) => done(a[0].text || ''));
  try {
    const sock = await connected((cb) => (direct ? tls.connect(opts, cb) : net.connect({ host, port: p }, cb)));
    im.attach(sock);
    await greeting();
    await im.readCaps();
    if (!direct) {                                       // never send the password unprotected
      if (!im.caps.includes(' STARTTLS ')) throw new Error('This mail server offers no protected (SSL/TLS) connection on this port. Use port 993.');
      await im.run('STARTTLS');
      sock.removeAllListeners('data'); sock.removeAllListeners('close');
      im.buf = Buffer.alloc(0);
      im.attach(await connected((cb) => tls.connect({ ...opts, socket: sock }, cb)));
      await im.readCaps();
    }
    try { await im.run('LOGIN ', arg(user), ' ', arg(pass)); } catch (e) { if (e.refused) e.signIn = true; throw e; }
    await im.readCaps();
    return im;
  } catch (e) { im.close(); throw e; }
}

/** The server's reason in words a person can act on. */
function imapProblem(e) {
  const m = String((e && e.message) || e || '');
  if (e && e.signIn) return `The mail provider did not accept the sign-in. Check the e-mail address and the app password (Gmail needs an App Password, not your normal password). ${m}`.trim().slice(0, 300);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ECONNRESET/.test(String((e && e.code) || m))) return 'Could not reach the incoming mail (IMAP) server. Check the server name and port.';
  return m.slice(0, 300) || 'The mailbox could not be opened.';
}

module.exports = { openMailbox, imapProblem, decodeWords, partsOf, parseAnswer, attachmentsOf };
