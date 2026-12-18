/**
 * Automation outbox: sends the WhatsApp templates and e-mails that automation rules queued in crm_automation_outbox
 * (migration 20261229000000_crm_automations_v2.sql). The database queues them, with one unique key per rule + lead
 * (+ follow-up) + action, so a message is never queued twice; this module claims each row before sending, so two
 * runs at the same time cannot send it twice either.
 *
 * WhatsApp goes through the company's connected WhatsApp channel (Additional Channels); e-mail through the company
 * e-mail account set up in BI (the same one the Digital Store uses), or the server's SMTP_* fallback.
 *
 *   POST /api/crm/companies/:companyId/automations/run           any CRM member, at most every few minutes per company:
 *                                                                 runs the scheduled rules of that company, then sends its outbox
 *   POST /api/crm/companies/:companyId/automations/outbox/:id/retry   owner / admin / manager / marketing: send a failed one again
 * The daily cron (/api/crm/cron/automations) calls runOutbox() for every company.
 */
'use strict';

const MANAGE = ['owner', 'admin', 'manager', 'marketing'];
const MAX_ATTEMPTS = 3;
const THROTTLE_MS = 5 * 60 * 1000;

module.exports = function mountAutomationOutbox(app, { db, CrmError, caller, send, must, sendTemplate, mailer }) {
  const base = '/api/crm/companies/:companyId/automations';
  const nowIso = () => new Date().toISOString();
  const lastRun = new Map(); // companyId -> time (per server instance; the database rules themselves are idempotent)
  const missing = (e) => /crm_automation_outbox|crm_run_scheduled_automations|schema cache|PGRST20[25]|42P01|42883|does not exist/i.test(String(e && e.message));

  async function logResult(row, status, message) {
    try {
      await db().from('crm_automation_logs').insert({
        company_id: row.company_id, rule_id: row.rule_id, rule_name: row.rule_name, lead_id: row.lead_id,
        follow_up_id: row.follow_up_id, status, message: String(message).slice(0, 1000),
      });
    } catch { /* the log never blocks sending */ }
  }

  async function deliver(row) {
    if (row.channel === 'whatsapp') {
      if (!sendTemplate) throw Object.assign(new Error('WhatsApp sending is not available on this server.'), { permanent: true });
      try {
        return await sendTemplate(row.company_id, 'whatsapp', row.recipient, { name: row.template_name, language: row.template_language || 'en' }, row.lead_id);
      } catch (e) {
        // not connected / not allowed / bad template: trying again will not help
        if (e && (e.status === 409 || e.status === 422 || e.status === 403 || e.status === 404 || e.status === 501)) e.permanent = true;
        throw e;
      }
    }
    if (row.channel === 'email') {
      const cfg = mailer && mailer.loadMailCfg ? await mailer.loadMailCfg(row.company_id) : null;
      if (!cfg) throw Object.assign(new Error('No company e-mail account is set up (BI: Digital Store mail setup).'), { permanent: true });
      const from = cfg.fromName ? `"${String(cfg.fromName).replace(/"/g, '')}" <${cfg.user}>` : cfg.user;
      const text = String(row.body || '');
      const html = text.split(/\n{2,}/).map((p) => `<p>${p.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/\n/g, '<br>')}</p>`).join('');
      try {
        const info = await mailer.mailTransport(cfg).sendMail({ from, to: row.recipient, subject: row.subject || '', text, html, ...(cfg.bcc ? { bcc: cfg.bcc } : {}) });
        return { external_id: info && info.messageId ? String(info.messageId) : null };
      } catch (e) {
        const msg = mailer.mailProblem ? mailer.mailProblem(e) : String((e && e.message) || e);
        throw Object.assign(new Error(msg), { permanent: !!(e && (e.code === 'EAUTH' || e.responseCode === 535 || (e.responseCode >= 500 && e.responseCode < 600))) });
      }
    }
    throw Object.assign(new Error(`Unknown channel ${row.channel}`), { permanent: true });
  }

  /** Sends queued messages (one company, or all). Returns counts. */
  async function runOutbox(companyId, limit = 30) {
    const out = { sent: 0, failed: 0, retry: 0 };
    let q = db().from('crm_automation_outbox').select('*').eq('status', 'queued').order('created_at').limit(limit);
    if (companyId) q = q.eq('company_id', companyId);
    const { data: rows, error } = await q;
    if (error) { if (missing(error)) return out; throw error; }
    for (const row of rows || []) {
      // claim it: only one run may move it from queued to sending
      const claim = await db().from('crm_automation_outbox').update({ status: 'sending', attempts: (row.attempts || 0) + 1, updated_at: nowIso() })
        .eq('id', row.id).eq('status', 'queued').select('id');
      if (claim.error || !claim.data || !claim.data.length) continue;
      try {
        const r = await deliver(row);
        await db().from('crm_automation_outbox').update({ status: 'sent', sent_at: nowIso(), external_id: (r && r.external_id) || null, error: null, updated_at: nowIso() }).eq('id', row.id);
        await logResult(row, 'success', row.channel === 'whatsapp' ? `WhatsApp template ${row.template_name} sent to +${row.recipient}` : `E-mail sent to ${row.recipient}`);
        out.sent += 1;
      } catch (e) {
        const msg = String((e && e.message) || e).slice(0, 1000);
        const again = !e.permanent && (row.attempts || 0) + 1 < MAX_ATTEMPTS;
        await db().from('crm_automation_outbox').update({ status: again ? 'queued' : 'failed', error: msg, updated_at: nowIso() }).eq('id', row.id);
        if (again) out.retry += 1;
        else { out.failed += 1; await logResult(row, 'failed', `${row.channel === 'whatsapp' ? 'WhatsApp' : 'E-mail'} not sent: ${msg}`); }
      }
    }
    return out;
  }

  app.post(`${base}/run`, async (req, res) => {
    try {
      const me = await caller(req);
      const last = lastRun.get(me.companyId) || 0;
      if (Date.now() - last < THROTTLE_MS) return res.json({ skipped: true });
      lastRun.set(me.companyId, Date.now());
      let ran = 0;
      const r = await db().rpc('crm_run_scheduled_automations', { p_company: me.companyId });
      if (r.error) { if (!missing(r.error)) throw r.error; } else ran = r.data || 0;
      const sent = await runOutbox(me.companyId);
      res.json({ ran, ...sent });
    } catch (e) { send(res, e); }
  });

  app.post(`${base}/outbox/:id/retry`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE);
      const rows = must(await db().from('crm_automation_outbox').update({ status: 'queued', error: null, attempts: 0, updated_at: nowIso() })
        .eq('company_id', me.companyId).eq('id', String(req.params.id)).in('status', ['failed', 'cancelled']).select('id'));
      if (!rows || !rows.length) throw new CrmError(404, 'not_found', 'Only a failed message can be sent again.');
      const sent = await runOutbox(me.companyId);
      res.json({ ok: true, ...sent });
    } catch (e) { send(res, e); }
  });

  app.post(`${base}/outbox/:id/cancel`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE);
      const rows = must(await db().from('crm_automation_outbox').update({ status: 'cancelled', updated_at: nowIso() })
        .eq('company_id', me.companyId).eq('id', String(req.params.id)).eq('status', 'queued').select('id'));
      if (!rows || !rows.length) throw new CrmError(404, 'not_found', 'Only a waiting message can be cancelled.');
      res.json({ ok: true });
    } catch (e) { send(res, e); }
  });

  return { runOutbox };
};
