/**
 * Leads CRM customer portal, public side (independent module, additive; the ERP portal at /portal is separate).
 *
 * A salesperson makes a private link for a lead in the CRM (only its SHA-256 hash is stored, in crm_portal_links:
 * supabase/migrations/20270101000000_crm_customer_portal.sql). With it the customer, without signing up:
 *
 *   GET  /api/crm/p/:token    sees how the enquiry is going, the next appointment and who looks after them
 *   POST /api/crm/p/:token    sends a message, asks for a call back, raises a service request, gives feedback or
 *                             refers someone (kind = message | callback | service | feedback | referral)
 *
 * Each request is stored in crm_portal_requests, put on the lead as a note, and the lead's salesperson is notified.
 * A referral becomes a new lead (source 'referral') through the same storeLead() every other lead uses.
 */
'use strict';
const crypto = require('crypto');
const { esc, shell } = require('./webForms.cjs');

const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const KINDS = ['message', 'callback', 'service', 'feedback', 'referral'];
const KIND_LABEL = { message: 'Message', callback: 'Call-back request', service: 'Service request', feedback: 'Feedback', referral: 'Referral' };
const str = (v, n) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim().slice(0, n));

/** Where the enquiry stands, in the customer's words (internal stage names are never shown). */
const STEPS = ['Received', 'In touch', 'In discussion', 'Quotation', 'Confirmed'];
function stepOf(status) {
  if (['new', 'assigned'].includes(status)) return 0;
  if (['contacted', 'interested', 'follow_up'].includes(status)) return 1;
  if (['qualified', 'demo'].includes(status)) return 2;
  if (['quotation', 'proforma', 'proposal', 'negotiation'].includes(status)) return 3;
  if (['paid', 'converted'].includes(status)) return 4;
  return -1;   // lost
}

const PORTAL_CSS = `<style>
.pw{max-width:760px;margin:0 auto;padding:28px 18px}
.steps{display:flex;gap:6px;margin:14px 0 4px}.steps div{flex:1;text-align:center;font-size:12px;color:#64748b}
.steps div i{display:block;height:6px;border-radius:4px;background:#e2e8f0;margin-bottom:6px}
.steps div.on i{background:var(--a)}.steps div.now{color:#0f172a;font-weight:700}
.row{display:flex;gap:12px;flex-wrap:wrap;margin-top:12px}.row .card{flex:1;min-width:200px;padding:14px}
.k{font-size:12px;color:#64748b;text-transform:uppercase;letter-spacing:.04em;font-weight:700}.v{font-size:16px;font-weight:600;margin-top:2px}
details.card{padding:0;margin-top:12px}details.card summary{cursor:pointer;padding:14px 18px;font-weight:700;list-style:none;display:flex;justify-content:space-between}
details.card summary:after{content:"+";color:var(--a);font-size:20px;line-height:1}details[open].card summary:after{content:"–"}
details.card form{padding:0 18px 18px}
.ok{background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;border-radius:12px;padding:12px 14px;margin-top:12px;font-weight:600}
.bad{background:#fff1f2;border:1px solid #fecdd3;color:#9f1239;border-radius:12px;padding:12px 14px;margin-top:12px;font-weight:600}
.stars{display:flex;flex-direction:row-reverse;justify-content:flex-end;gap:4px;margin:6px 0 12px}
.stars input{display:none}.stars label{font-size:30px;color:#cbd5e1;cursor:pointer;line-height:1}
.stars input:checked~label,.stars label:hover,.stars label:hover~label{color:#f59e0b}
</style>`;

module.exports = function mountCustomerPortal(app, { db, P, CrmError, send, storeLead }) {
  const hits = new Map();
  function tooMany(key) {
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < 60 * 60_000);
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) for (const k of [...hits.keys()].slice(0, 1000)) hits.delete(k);
    return list.length > 20;
  }
  const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');

  async function linkFor(token) {
    if (!db()) throw new CrmError(503, 'unavailable', 'The server is not connected to the database.');
    if (!TOKEN.test(token)) return null;
    const { data, error } = await db().from('crm_portal_links').select('id, company_id, lead_id, expires_at, revoked_at').eq('token_hash', hash(token)).limit(1);
    if (error) {
      if (/crm_portal_links/.test(error.message || '') && /does not exist|schema cache|42P01/i.test(error.message || '')) return null;
      throw error;
    }
    const link = data && data[0];
    if (!link || link.revoked_at || Date.parse(link.expires_at) < Date.now()) return null;
    const lead = await db().from('crm_leads').select('id, company_id, full_name, status, interested_in, assigned_to, deleted_at, created_at')
      .eq('id', link.lead_id).eq('company_id', link.company_id).limit(1);
    // the interest column is optional (20261227): without it, ask again without that column
    let row = lead.data && lead.data[0];
    if (lead.error) {
      const again = await db().from('crm_leads').select('id, company_id, full_name, status, assigned_to, deleted_at, created_at').eq('id', link.lead_id).eq('company_id', link.company_id).limit(1);
      row = again.data && again.data[0];
    }
    if (!row || row.deleted_at) return null;
    return { link, lead: row };
  }

  const sendHtml = (res, status, html) => res.status(status).set({
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex',
  }).send(html);
  const gone = (res) => sendHtml(res, 404, shell({ title: 'Link not valid', accent: null, embed: false, slug: '', noindex: true,
    inner: '<div class="pw"><div class="card done"><h2>This link is not valid any more</h2><p class="intro">It may have expired or been replaced. Please ask your contact for a new one.</p></div></div>' }));

  async function render(res, token, { lead }, notice) {
    const [company, person, next] = await Promise.all([
      db().from('companies').select('company_name, timezone').eq('id', lead.company_id).limit(1),
      lead.assigned_to ? db().from('company_users').select('full_name').eq('auth_user_id', lead.assigned_to).limit(1) : Promise.resolve({ data: [] }),
      db().from('crm_follow_ups').select('type, scheduled_at').eq('company_id', lead.company_id).eq('lead_id', lead.id).eq('status', 'pending')
        .in('type', ['call', 'meeting', 'demo']).gte('scheduled_at', new Date().toISOString()).order('scheduled_at', { ascending: true }).limit(1),
    ]);
    const co = (company.data && company.data[0]) || {};
    const tz = co.timezone || 'Asia/Kolkata';
    const contact = person.data && person.data[0] && person.data[0].full_name;
    const fu = next.data && next.data[0];
    let when = '';
    if (fu) {
      try {
        when = new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(fu.scheduled_at));
      } catch { when = new Date(fu.scheduled_at).toUTCString(); }
    }
    const step = stepOf(lead.status);
    const first = String(lead.full_name || '').split(/\s+/)[0];
    const won = step === 4;
    const action = `/api/crm/p/${token}`;
    const hp = '<div class="hp" aria-hidden="true"><input type="text" name="_hp" tabindex="-1" autocomplete="off"></div>';
    const formOf = (kind, title, inner, open) => `<details class="card"${open ? ' open' : ''}><summary>${esc(title)}</summary>
<form method="post" action="${esc(action)}"><input type="hidden" name="kind" value="${kind}">${hp}${inner}<button type="submit">Send</button></form></details>`;

    const inner = `<div class="pw">
<div class="top"><span class="dot"></span>${esc(co.company_name || '')}</div>
<div class="card"><h2>Hello ${esc(first || 'there')}</h2>
<p class="intro">${lead.interested_in ? `Your enquiry about <b>${esc(lead.interested_in)}</b>` : 'Your enquiry'}${step < 0 ? ' is closed. If you still need something, send us a message below.' : '.'}</p>
${step >= 0 ? `<div class="steps">${STEPS.map((s, i) => `<div class="${i <= step ? 'on' : ''}${i === step ? ' now' : ''}"><i></i>${esc(s)}</div>`).join('')}</div>` : ''}
</div>
${notice ? `<div class="${notice.ok ? 'ok' : 'bad'}">${esc(notice.text)}</div>` : ''}
<div class="row">
<div class="card"><div class="k">Next appointment</div><div class="v">${fu ? `${esc({ call: 'Call', meeting: 'Meeting', demo: 'Demo' }[fu.type] || 'Appointment')} · ${esc(when)}` : 'None planned yet'}</div></div>
<div class="card"><div class="k">Your contact</div><div class="v">${esc(contact || co.company_name || 'Our team')}</div></div>
</div>
${formOf('message', 'Send us a message', '<label class="f">Your message<textarea name="body" required maxlength="4000"></textarea></label>')}
${formOf('callback', 'Ask for a call back', '<label class="f">When suits you?<input type="text" name="body" maxlength="200" placeholder="e.g. tomorrow after 4 pm"></label>')}
${won ? formOf('service', 'Raise a service request', '<label class="f">What is it about?<input type="text" name="subject" required maxlength="200"></label><label class="f">Details<textarea name="body" required maxlength="4000"></textarea></label>') : ''}
${formOf('feedback', 'Give us feedback', `<div class="k">How happy are you with us?</div><div class="stars">${[5, 4, 3, 2, 1].map((n) => `<input type="radio" name="rating" id="r${n}" value="${n}" required><label for="r${n}" title="${n} of 5">&#9733;</label>`).join('')}</div>
<label class="f">Anything to add?<textarea name="body" maxlength="4000"></textarea></label>`)}
${formOf('referral', 'Refer someone who needs us', `<label class="f">Their name <span class="req">*</span><input type="text" name="ref_name" required maxlength="200"></label>
<label class="f">Their phone<input type="tel" name="ref_phone" maxlength="50"></label><label class="f">Their e-mail<input type="email" name="ref_email" maxlength="300"></label>
<label class="f">What do they need?<textarea name="body" maxlength="2000"></textarea></label>`)}
<div class="foot">This page is private to you. Please do not share the link.</div></div>`;
    sendHtml(res, 200, shell({ title: co.company_name ? `Your enquiry · ${co.company_name}` : 'Your enquiry', accent: null, embed: false, slug: '', noindex: true, inner: PORTAL_CSS + inner }));
  }

  app.get('/api/crm/p/:token', async (req, res) => {
    try {
      const token = String(req.params.token || '');
      const found = await linkFor(token);
      if (!found) return gone(res);
      try { await db().rpc('crm_portal_link_opened', { p_id: found.link.id }); } catch { /* a counter never fails the page */ }
      const sent = String((req.query && req.query.sent) || '');
      await render(res, token, found, KINDS.includes(sent) ? { ok: true, text: sent === 'feedback' ? 'Thank you for your feedback!' : sent === 'referral' ? 'Thank you! We will get in touch with them.' : 'Thank you, we have it and will get back to you soon.' } : null);
    } catch (e) { send(res, e); }
  });

  app.post('/api/crm/p/:token', async (req, res) => {
    const token = String(req.params.token || '');
    try {
      const found = await linkFor(token);
      if (!found) return gone(res);
      const { link, lead } = found;
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const kind = String(b.kind || '');
      if (!KINDS.includes(kind)) return render(res, token, found, { ok: false, text: 'Please choose what you want to send.' });
      if (str(b._hp, 200)) return res.redirect(303, `/api/crm/p/${token}?sent=${kind}`);   // a bot: say thanks, keep nothing
      if (tooMany(link.id)) return render(res, token, found, { ok: false, text: 'You have sent a lot in a short time. Please try again in a while.' });

      const body = str(b.body, 4000);
      const subject = str(b.subject, 200);
      const rating = kind === 'feedback' ? Number(b.rating) : null;
      const payload = {};
      let problem = '';
      if (kind === 'message' && !body) problem = 'Please write your message.';
      if (kind === 'service' && (!subject || !body)) problem = 'Please say what the request is about and give the details.';
      if (kind === 'service' && stepOf(lead.status) !== 4) problem = 'Service requests are for confirmed orders. Please send a message instead.';
      if (kind === 'feedback' && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) problem = 'Please choose from 1 to 5 stars.';
      if (kind === 'referral') {
        payload.name = str(b.ref_name, 200);
        payload.phone = str(b.ref_phone, 50);
        payload.email = str(b.ref_email, 300);
        if (!payload.name) problem = 'Please give their name.';
        else if (!payload.phone && !payload.email) problem = 'Please give their phone number or e-mail address.';
        else if (payload.email && !EMAIL.test(payload.email)) problem = 'That e-mail address does not look right.';
        else if (payload.phone && (payload.phone.replace(/\D/g, '').length < 7 || /[^\d+\-\s().]/.test(payload.phone))) problem = 'That phone number does not look right.';
      }
      if (subject) payload.subject = subject;
      if (problem) return render(res, token, found, { ok: false, text: problem });

      const ins = await db().from('crm_portal_requests').insert({
        company_id: lead.company_id, lead_id: lead.id, link_id: link.id, kind, body: body || null, rating, payload,
      }).select('id').single();
      if (ins.error) throw ins.error;
      const requestId = ins.data.id;

      // a referral is a new lead, looked after by the same salesperson
      let referralLeadId = null;
      if (kind === 'referral') {
        const row = P.leadRow(lead.company_id, 'referral', {
          full_name: payload.name, phone: payload.phone || null, email: payload.email || null,
          notes: [`Referred by ${lead.full_name} through the customer portal.`, body].filter(Boolean).join('\n'),
          external_id: `portal-ref:${requestId}`,
        });
        if (lead.assigned_to) row.assigned_to = lead.assigned_to;
        const r = await storeLead(row);
        if (r.outcome === 'created' && r.lead) {
          referralLeadId = r.lead.id;
          await db().from('crm_portal_requests').update({ referral_lead_id: referralLeadId }).eq('id', requestId);
        }
      }

      // on the lead's timeline, and a bell notification for its salesperson
      const label = KIND_LABEL[kind];
      const text = [
        `Customer portal · ${label}${kind === 'feedback' ? ` (${rating} of 5 stars)` : ''}`,
        subject ? `Subject: ${subject}` : '',
        kind === 'callback' ? `Please call back${body ? `: ${body}` : '.'}` : body,
        kind === 'referral' ? `Referred: ${payload.name}${payload.phone ? `, ${payload.phone}` : ''}${payload.email ? `, ${payload.email}` : ''}` : '',
      ].filter(Boolean).join('\n');
      await db().from('crm_lead_notes').insert({ company_id: lead.company_id, lead_id: lead.id, author_id: null, body: text.slice(0, 10000) });
      if (lead.assigned_to) {
        await db().from('crm_notifications').insert({
          company_id: lead.company_id, user_id: lead.assigned_to, type: 'lead',
          title: `${label} from ${lead.full_name}`.slice(0, 200), body: (subject || body || (kind === 'feedback' ? `${rating} of 5 stars` : '')).slice(0, 500) || null,
          link: `/crm/leads/${referralLeadId || lead.id}`, metadata: { kind: 'portal_request', request_id: requestId, portal_kind: kind },
        });
      }
      return res.redirect(303, `/api/crm/p/${token}?sent=${kind}`);
    } catch (e) {
      console.warn('crm portal:', e && e.message ? e.message : e);
      if (e instanceof CrmError) return send(res, e);
      return sendHtml(res, 500, shell({ title: 'Not sent', accent: null, embed: false, slug: '', noindex: true,
        inner: '<div class="pw"><div class="card done"><h2>Sorry, that did not go through</h2><p class="intro">Please go back and try again in a moment.</p></div></div>' }));
    }
  });
};
