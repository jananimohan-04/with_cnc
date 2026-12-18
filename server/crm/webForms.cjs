/**
 * Leads CRM web forms and landing pages, public side (independent module, additive).
 *
 * A company builds a form (and optionally a landing page around it) in the CRM; the rows live in crm_web_forms
 * (supabase/migrations/20261231000000_crm_web_forms.sql). Here the public sees and submits it:
 *
 *   GET  /api/crm/f/:slug             the landing page (or just the form when the page is switched off)
 *   GET  /api/crm/f/:slug?embed=1     only the form, for an <iframe> on the company's own website
 *   GET  /api/crm/f/:slug/embed.js    a script that puts that iframe on a page and keeps its height right
 *   POST /api/crm/f/:slug             a submission: a normal form post (answers with a page) or JSON (answers JSON)
 *
 * Each submission becomes one ordinary crm_leads row with source 'website_form', through the same storeLead() the
 * website-form webhook uses, so duplicates, automations, assignment and notifications behave exactly as for any
 * other lead. Nothing here touches the Meta / Google / LinkedIn code.
 */
'use strict';
const crypto = require('crypto');

const SLUG = /^[a-z0-9][a-z0-9-]{3,62}[a-z0-9]$/;
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'li_fat_id'];
const MAPS = ['full_name', 'email', 'phone', 'organization', 'job_title', 'website', 'interested_in', 'city', 'notes'];
const TYPES = ['text', 'email', 'tel', 'textarea', 'select', 'checkbox', 'number', 'date'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const esc = (v) => String(v === null || v === undefined ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const str = (v, n) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim().slice(0, n));
const httpsUrl = (v) => { const s = str(v, 1000); return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : ''; };
const anyUrl = (v) => { const s = str(v, 1000); return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : ''; };
const colour = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : '#4f46e5');

/** The stored field list, cleaned (a bad entry is skipped, never trusted). */
function cleanFields(list) {
  const out = [];
  const seen = new Set();
  for (const f of Array.isArray(list) ? list.slice(0, 30) : []) {
    if (!f || typeof f !== 'object') continue;
    const id = str(f.id, 40).toLowerCase();
    if (!/^[a-z0-9_]{1,40}$/.test(id) || seen.has(id) || id.startsWith('_') || UTM_KEYS.includes(id)) continue;
    seen.add(id);
    const type = TYPES.includes(f.type) ? f.type : 'text';
    out.push({
      id,
      type,
      label: str(f.label, 120) || id,
      placeholder: str(f.placeholder, 120),
      required: !!f.required,
      options: type === 'select' && Array.isArray(f.options) ? f.options.map((o) => str(o, 120)).filter(Boolean).slice(0, 50) : [],
      maps_to: MAPS.includes(f.maps_to) ? f.maps_to : null,
    });
  }
  return out;
}

/** Answers -> { values, errors } checked against the form's own fields. */
function checkAnswers(fields, body, consentText) {
  const values = {};
  const errors = {};
  for (const f of fields) {
    const raw = body[f.id];
    if (f.type === 'checkbox') {
      const on = raw === true || ['on', 'true', 'yes', '1'].includes(String(raw || '').toLowerCase());
      values[f.id] = on ? 'Yes' : '';
      if (f.required && !on) errors[f.id] = 'Please tick this box.';
      continue;
    }
    const v = str(raw, f.type === 'textarea' ? 4000 : 300);
    values[f.id] = v;
    if (!v) { if (f.required) errors[f.id] = 'Please fill this in.'; continue; }
    if (f.type === 'email' && !EMAIL.test(v)) errors[f.id] = 'Please enter a valid e-mail address.';
    if (f.type === 'tel' && (v.replace(/\D/g, '').length < 7 || v.replace(/\D/g, '').length > 15 || /[^\d+\-\s().]/.test(v))) errors[f.id] = 'Please enter a valid phone number.';
    if (f.type === 'number' && !Number.isFinite(Number(v))) errors[f.id] = 'Please enter a number.';
    if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors[f.id] = 'Please choose a date.';
    if (f.type === 'select' && f.options.length && !f.options.includes(v)) errors[f.id] = 'Please choose one of the options.';
  }
  if (consentText) {
    const c = body._consent;
    if (!(c === true || ['on', 'true', 'yes', '1'].includes(String(c || '').toLowerCase()))) errors._consent = 'Please tick this box to continue.';
  }
  const named = fields.filter((f) => ['full_name', 'email', 'phone'].includes(f.maps_to));
  if (!Object.keys(errors).length && named.length && !named.some((f) => values[f.id])) {
    errors[named[0].id] = 'Please give your name, phone number or e-mail address.';
  }
  return { values, errors };
}

// ------------------------------------------------------------------------------------------------ HTML
const CSS = `
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;background:#f8fafc;line-height:1.5}
.wrap{max-width:1080px;margin:0 auto;padding:32px 20px}
.top{display:flex;align-items:center;gap:10px;font-weight:700;font-size:15px;color:#334155;margin-bottom:24px}
.dot{width:12px;height:12px;border-radius:50%;background:var(--a)}
.grid{display:grid;grid-template-columns:1.1fr .9fr;gap:36px;align-items:start}
@media(max-width:820px){.grid{grid-template-columns:1fr}}
h1{font-size:clamp(28px,4vw,42px);line-height:1.15;margin:0 0 12px;letter-spacing:-.02em}
.sub{font-size:18px;color:#475569;margin:0 0 18px}
.body p{margin:0 0 12px;color:#334155}
.ticks{list-style:none;padding:0;margin:16px 0}.ticks li{padding-left:28px;position:relative;margin:8px 0;color:#1e293b}
.ticks li:before{content:"\\2713";position:absolute;left:0;top:1px;width:20px;height:20px;border-radius:50%;background:var(--a);color:#fff;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center}
.hero{width:100%;border-radius:14px;margin:8px 0 16px;display:block;max-height:380px;object-fit:cover}
.card{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:22px;box-shadow:0 10px 30px -12px rgba(15,23,42,.18)}
.embed body,.embed{background:transparent}.embed .card{box-shadow:none}
.card h2{margin:0 0 4px;font-size:20px}.card .intro{margin:0 0 14px;color:#475569;font-size:14px}
label.f{display:block;margin:0 0 12px;font-size:14px;font-weight:600;color:#1e293b}
label.f span.req{color:#e11d48}
input[type=text],input[type=email],input[type=tel],input[type=number],input[type=date],select,textarea{display:block;width:100%;margin-top:5px;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font:inherit;font-weight:400;background:#fff;color:#0f172a}
textarea{min-height:96px;resize:vertical}
input:focus,select:focus,textarea:focus{outline:2px solid var(--a);outline-offset:1px;border-color:transparent}
.chk{display:flex;gap:8px;align-items:flex-start;font-weight:500}.chk input{margin-top:4px}
.err{display:block;color:#e11d48;font-size:12.5px;font-weight:500;margin-top:4px}
.bad input,.bad select,.bad textarea{border-color:#e11d48}
button{width:100%;padding:12px 16px;border:0;border-radius:10px;background:var(--a);color:#fff;font:inherit;font-weight:700;font-size:16px;cursor:pointer}
button:hover{filter:brightness(.95)}
.hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.done{text-align:center;padding:18px 6px}.done .big{width:56px;height:56px;border-radius:50%;background:var(--a);color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:30px;margin-bottom:10px}
.foot{margin-top:28px;font-size:12px;color:#94a3b8;text-align:center}
.formonly{max-width:560px;margin:0 auto}
`;

const RESIZE = (slug) => `<script>(function(){var s=${JSON.stringify(slug)};function h(){try{parent.postMessage({argusForm:s,height:document.documentElement.scrollHeight},"*")}catch(e){}}
addEventListener("load",h);addEventListener("resize",h);setInterval(h,800)})();</script>`;

function shell({ title, accent, embed, slug, inner, noindex }) {
  return `<!DOCTYPE html><html lang="en"${embed ? ' class="embed"' : ''}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
${noindex ? '<meta name="robots" content="noindex">' : ''}
<style>:root{--a:${colour(accent)}}${CSS}</style></head><body${embed ? ' style="background:transparent"' : ''}>${inner}${embed ? RESIZE(slug) : ''}</body></html>`;
}

function fieldHtml(f, value, error) {
  const req = f.required ? ' required' : '';
  const star = f.required ? ' <span class="req">*</span>' : '';
  const ph = f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : '';
  const err = error ? `<span class="err">${esc(error)}</span>` : '';
  const cls = `f${error ? ' bad' : ''}`;
  const name = esc(f.id);
  if (f.type === 'checkbox') {
    return `<label class="${cls} chk"><input type="checkbox" name="${name}"${value ? ' checked' : ''}${req}> <span>${esc(f.label)}${star}</span></label>${err}`;
  }
  if (f.type === 'textarea') {
    return `<label class="${cls}">${esc(f.label)}${star}<textarea name="${name}"${ph}${req} maxlength="4000">${esc(value)}</textarea>${err}</label>`;
  }
  if (f.type === 'select') {
    const opts = [`<option value="">${esc(f.placeholder || 'Choose…')}</option>`]
      .concat(f.options.map((o) => `<option${o === value ? ' selected' : ''}>${esc(o)}</option>`)).join('');
    return `<label class="${cls}">${esc(f.label)}${star}<select name="${name}"${req}>${opts}</select>${err}</label>`;
  }
  const auto = { full_name: 'name', email: 'email', phone: 'tel', organization: 'organization', job_title: 'organization-title', city: 'address-level2', website: 'url' }[f.maps_to] || 'off';
  return `<label class="${cls}">${esc(f.label)}${star}<input type="${f.type}" name="${name}" value="${esc(value)}"${ph}${req} maxlength="300" autocomplete="${auto}">${err}</label>`;
}

function formHtml(form, { values = {}, errors = {}, hidden = {}, embed }) {
  const s = form.settings || {};
  const fields = cleanFields(form.fields);
  const consent = str(s.consent_text, 500);
  const hiddenHtml = Object.entries({ ...hidden, _t: String(Date.now()) })
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  // with a page to go to afterwards, an embedded form leaves the iframe so that page opens in the whole window
  const target = embed && anyUrl(s.redirect_url) ? ' target="_top"' : '';
  return `<div class="card"><form method="post" action="${esc(`/api/crm/f/${form.slug}${embed ? '?embed=1' : ''}`)}"${target} novalidate>
${s.form_title ? `<h2>${esc(s.form_title)}</h2>` : ''}${s.form_intro ? `<p class="intro">${esc(s.form_intro)}</p>` : ''}
${fields.map((f) => fieldHtml(f, values[f.id] || '', errors[f.id])).join('\n')}
${consent ? `<label class="f chk${errors._consent ? ' bad' : ''}"><input type="checkbox" name="_consent" required${values._consent ? ' checked' : ''}> <span>${esc(consent)} <span class="req">*</span></span></label>${errors._consent ? `<span class="err">${esc(errors._consent)}</span>` : ''}` : ''}
<div class="hp" aria-hidden="true"><label>Leave this empty<input type="text" name="_hp" tabindex="-1" autocomplete="off"></label></div>
${hiddenHtml}
<button type="submit">${esc(str(s.submit_label, 60) || 'Send')}</button>
</form></div>`;
}

function landingHtml(form, companyName, formBlock) {
  const p = form.page || {};
  if (!p.enabled) {
    return `<div class="wrap"><div class="formonly">${companyName && p.show_company !== false ? `<div class="top"><span class="dot"></span>${esc(companyName)}</div>` : ''}${formBlock}</div></div>`;
  }
  const paras = str(p.body, 6000).split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean).map((t) => `<p>${esc(t).replace(/\n/g, '<br>')}</p>`).join('');
  const bullets = (Array.isArray(p.bullets) ? p.bullets : []).map((b) => str(b, 200)).filter(Boolean).slice(0, 12);
  const img = httpsUrl(p.image_url);
  return `<div class="wrap">
${p.show_company === false ? '' : `<div class="top"><span class="dot"></span>${esc(companyName || '')}</div>`}
<div class="grid"><div>
<h1>${esc(str(p.headline, 200) || form.name)}</h1>
${p.subheadline ? `<p class="sub">${esc(str(p.subheadline, 400))}</p>` : ''}
${img ? `<img class="hero" src="${esc(img)}" alt="">` : ''}
<div class="body">${paras}</div>
${bullets.length ? `<ul class="ticks">${bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
</div><div>${formBlock}</div></div>
<div class="foot">${esc(companyName || '')}</div></div>`;
}

function thanksHtml(form) {
  const s = form.settings || {};
  return `<div class="card done"><div class="big">&#10003;</div><h2>${esc(str(s.thank_you_title, 120) || 'Thank you!')}</h2>
<p class="intro">${esc(str(s.thank_you, 1000) || 'We have your details and will get in touch with you soon.')}</p></div>`;
}

const EMBED_JS = (base, slug) => `(function(){var s=document.currentScript;if(!s)return;var q=new URLSearchParams(location.search),p=new URLSearchParams({embed:"1"});
${JSON.stringify(UTM_KEYS)}.forEach(function(k){var v=q.get(k);if(v)p.set(k,v.slice(0,300))});p.set("_page",location.href.slice(0,500));
var f=document.createElement("iframe");f.src=${JSON.stringify(base)}+"?"+p.toString();f.title="Form";f.loading="lazy";
f.style.cssText="width:100%;border:0;display:block;min-height:420px;background:transparent";f.setAttribute("allowtransparency","true");
s.parentNode.insertBefore(f,s.nextSibling);
addEventListener("message",function(e){if(e.source===f.contentWindow&&e.data&&e.data.argusForm===${JSON.stringify(slug)}&&e.data.height>0){f.style.minHeight="0";f.style.height=Math.ceil(e.data.height)+"px"}});})();`;

module.exports = function mountWebForms(app, { db, P, CrmError, send, logEvent, storeLead, attribution }) {
  // ------------------------------------------------------------------ small helpers
  const hits = new Map();   // ip|slug -> recent submission times (per server instance: a speed bump, not a wall)
  function tooMany(key) {
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < 10 * 60_000);
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) for (const k of [...hits.keys()].slice(0, 1000)) hits.delete(k);
    return list.length > 8;
  }
  const ipOf = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || '';

  let interestReady = null;
  let interestCheckedAt = 0;
  async function hasInterestColumn() {
    if (interestReady === true || (interestReady === false && Date.now() - interestCheckedAt < 60_000)) return interestReady;
    const { error } = await db().from('crm_leads').select('interested_in').limit(1);
    interestReady = !error;
    interestCheckedAt = Date.now();
    return interestReady;
  }

  async function loadForm(slug) {
    if (!db()) throw new CrmError(503, 'unavailable', 'The server is not connected to the database.');
    if (!SLUG.test(slug)) return null;
    const { data, error } = await db().from('crm_web_forms').select('id, company_id, name, slug, is_active, fields, settings, page').eq('slug', slug).limit(1);
    if (error) {
      if (/crm_web_forms/.test(error.message || '') && /does not exist|schema cache|42P01/i.test(error.message || '')) return null;
      throw error;
    }
    return (data && data[0]) || null;
  }
  async function companyName(id) {
    const { data } = await db().from('companies').select('company_name').eq('id', id).limit(1);
    return (data && data[0] && data[0].company_name) || '';
  }
  async function bump(id, submission) {
    try { await db().rpc('crm_web_form_bump', { p_id: id, p_submission: submission }); } catch { /* counters never fail a page */ }
  }
  const sendHtml = (res, status, html) => {
    res.status(status).set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Content-Type-Options': 'nosniff' }).send(html);
  };
  const closedPage = (res, status, msg) => sendHtml(res, status, shell({ title: 'Form', accent: null, embed: false, slug: '', noindex: true,
    inner: `<div class="wrap"><div class="formonly"><div class="card done"><h2>${esc(msg)}</h2></div></div></div>` }));

  /** The hidden attribution fields a page carries into its own submission. */
  function hiddenFrom(req) {
    const q = req.query || {};
    const out = {};
    for (const k of UTM_KEYS) { const v = str(q[k], 300); if (v) out[k] = v; }
    const page = anyUrl(q._page) || anyUrl(req.headers.referer);
    if (page) out._page = page.slice(0, 500);
    return out;
  }

  async function render(req, res, form, extra = {}) {
    const embed = String((req.query && req.query.embed) || '') === '1';
    const name = await companyName(form.company_id);
    const block = extra.thanks ? thanksHtml(form) : formHtml(form, { values: extra.values, errors: extra.errors, hidden: extra.hidden || hiddenFrom(req), embed });
    const inner = embed ? `<div style="padding:2px">${block}</div>` : landingHtml(form, name, block);
    const title = (form.page && form.page.enabled && str(form.page.headline, 200)) || form.name;
    sendHtml(res, extra.status || 200, shell({ title: name ? `${title} · ${name}` : title, accent: form.settings && form.settings.accent, embed, slug: form.slug, inner, noindex: form.page && form.page.noindex }));
  }

  // ------------------------------------------------------------------ the page
  app.get('/api/crm/f/:slug', async (req, res) => {
    try {
      const form = await loadForm(String(req.params.slug || '').toLowerCase());
      if (!form) return closedPage(res, 404, 'This form could not be found.');
      if (!form.is_active) return closedPage(res, 410, 'This form is not taking entries at the moment.');
      if (String((req.query && req.query.preview) || '') !== '1') await bump(form.id, false);
      await render(req, res, form);
    } catch (e) { send(res, e); }
  });

  app.get('/api/crm/f/:slug/embed.js', async (req, res) => {
    try {
      const slug = String(req.params.slug || '').toLowerCase();
      const form = await loadForm(slug);
      res.set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
      if (!form) return res.status(404).send('/* Argus form not found */');
      res.send(EMBED_JS(`${P.PUBLIC_URL()}/api/crm/f/${slug}`, slug));
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ a submission
  app.post('/api/crm/f/:slug', async (req, res) => {
    const wantsJson = String(req.headers['content-type'] || '').toLowerCase().includes('application/json');
    try {
      const form = await loadForm(String(req.params.slug || '').toLowerCase());
      if (!form) {
        if (wantsJson) throw new CrmError(404, 'not_found', 'This form could not be found.');
        return closedPage(res, 404, 'This form could not be found.');
      }
      if (!form.is_active) {
        if (wantsJson) throw new CrmError(410, 'closed', 'This form is not taking entries at the moment.');
        return closedPage(res, 410, 'This form is not taking entries at the moment.');
      }
      const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
      const s = form.settings || {};
      const redirect = anyUrl(s.redirect_url);
      const done = (leadId) => {
        if (wantsJson) return res.json({ received: true, lead_id: leadId || null });
        if (redirect) return res.redirect(303, redirect);
        return render(req, res, form, { thanks: true });
      };

      // bots: the hidden box filled in, or sent faster than a person can type. They get "thank you" and nothing is stored.
      const started = Number(body._t);
      if (str(body._hp, 200) || (Number.isFinite(started) && started > 0 && Date.now() - started < 2500)) return done(null);
      if (tooMany(`${ipOf(req)}|${form.slug}`)) {
        if (wantsJson) throw new CrmError(429, 'too_many', 'Too many entries from here. Please try again in a few minutes.');
        return closedPage(res, 429, 'Too many entries from here. Please try again in a few minutes.');
      }

      const fields = cleanFields(form.fields);
      const consentText = str(s.consent_text, 500);
      const { values, errors } = checkAnswers(fields, body, consentText);
      if (Object.keys(errors).length) {
        if (wantsJson) throw new CrmError(422, 'validation_error', 'Some answers need another look.', { errors });
        const hidden = {};
        for (const k of [...UTM_KEYS, '_page']) { const v = str(body[k], 500); if (v) hidden[k] = v; }
        return render(req, res, form, { values: { ...values, _consent: body._consent ? 'on' : '' }, errors, hidden, status: 422 });
      }

      // answers -> lead
      const m = {};
      const lines = [`Web form: ${form.name}`];
      let interest = '';
      let city = '';
      for (const f of fields) {
        const v = values[f.id];
        if (!v) continue;
        if (['full_name', 'email', 'phone', 'organization', 'job_title', 'website'].includes(f.maps_to) && !m[f.maps_to]) m[f.maps_to] = v;
        else if (f.maps_to === 'interested_in' && !interest) interest = v;
        else if (f.maps_to === 'city' && !city) city = v;
        else if (f.maps_to === 'notes') lines.push(v);
        else lines.push(`${f.label}: ${v}`);
      }
      if (interest) lines.push(`Interested in: ${interest}`);
      if (city) lines.push(`City: ${city}`);
      if (consentText) lines.push(`Agreed: ${consentText}`);
      const page = anyUrl(body._page);
      if (page) lines.push(`Page: ${page.slice(0, 500)}`);
      m.notes = lines.join('\n');
      const utm = {};
      for (const k of UTM_KEYS) { const v = str(body[k], 300); if (v) utm[k] = v; }
      m.campaign = str(s.campaign, 200) || utm.utm_campaign || null;
      // the same person sending the same form twice on one day is one lead
      const who = [m.email, (m.phone || '').replace(/\D/g, ''), m.full_name].map((x) => String(x || '').toLowerCase()).join('|');
      m.external_id = `wf:${form.id.slice(0, 8)}:${crypto.createHash('sha1').update(who).digest('hex').slice(0, 20)}:${new Date().toISOString().slice(0, 10)}`;

      const row = P.leadRow(form.company_id, 'website_form', m);
      if (PRIORITIES.includes(s.priority)) row.priority = s.priority;
      const tags = (Array.isArray(s.tags) ? s.tags : []).map((t) => str(t, 40)).filter(Boolean).slice(0, 10);
      if (tags.length) row.tags = tags;
      if (interest && await hasInterestColumn()) row.interested_in = interest.slice(0, 300);
      if (s.assign_to && /^[0-9a-f-]{36}$/i.test(String(s.assign_to))) {
        // only someone who can still work leads in this company
        const { data: role } = await db().rpc('crm_role_for', { p_company_id: form.company_id, p_user: s.assign_to });
        if (role && role !== 'viewer') row.assigned_to = s.assign_to;
      }
      row._attribution = attribution({ form_id: form.id, form_name: form.name, lead_received_at: new Date().toISOString(), location: city || null, utm });

      const r = await storeLead(row);
      if (r.outcome === 'failed') throw new CrmError(500, 'internal_error', 'Your details could not be saved. Please try again.');
      if (r.outcome === 'created') {
        await bump(form.id, true);
        await logEvent(form.company_id, 'website_form', 'lead_received', `Web form "${form.name}": lead from ${m.full_name || m.email || m.phone}.`, { payload: { form_id: form.id } });
      }
      return done(r.lead ? r.lead.id : null);
    } catch (e) {
      if (wantsJson) return send(res, e);
      if (!(e instanceof CrmError)) console.warn('crm web form:', e && e.message ? e.message : e);
      return closedPage(res, e instanceof CrmError ? e.status : 500, e instanceof CrmError ? e.message : 'Your details could not be saved. Please try again.');
    }
  });
};

module.exports.cleanFields = cleanFields;
module.exports.checkAnswers = checkAnswers;
// shared with the customer portal page (customerPortal.cjs): same look, same escaping
module.exports.esc = esc;
module.exports.shell = shell;
