/* ======================================================================================
 * Enterprise Mail Integration & Email Hub Backend Handler
 * Supports:
 * - Multi-Mail connections (Gmail, Outlook, Zoho, Custom)
 * - Sending (Outbound / SMTP / AI Dispatch)
 * - Receiving (read live from the mailbox over IMAP; received mail is never stored on our side)
 * - User-Wise and Company-Shared mailbox assignment
 * - Admin/Super Admin granular user self-setup permissions
 * - AI Email Composer & Reply generator
 * - Audit logging of all outbound and inbound email activity
 * ====================================================================================== */
'use strict';

const { openMailbox, imapProblem } = require('./imapClient.cjs');

module.exports = function mountMailIntegration({ app, SB, db, save, mailEnc, mailDec, mailTransport, mailProblem, uid }) {
  // Ensure DB collections exist
  if (!Array.isArray(db.email_accounts)) db.email_accounts = [];
  if (!Array.isArray(db.email_permissions)) db.email_permissions = [];
  if (!Array.isArray(db.received_emails)) db.received_emails = [];
  if (!Array.isArray(db.sent_emails)) db.sent_emails = [];

  // Authenticate user via Supabase Bearer token and fetch company user profile
  async function authUser(req, res) {
    if (!SB || !SB.enabled) {
      res.status(503).json({ ok: false, error: 'Database service is unavailable.' });
      return null;
    }
    const h = String(req.headers.authorization || '');
    const user = h.startsWith('Bearer ') ? await SB.authUserFromToken(h.slice(7).trim()) : null;
    if (!user || !user.id) {
      res.status(401).json({ ok: false, error: 'Please sign in again.' });
      return null;
    }

    const { data: rows } = await SB.admin
      .from('company_users')
      .select('id, email, full_name, role, status, company_id')
      .eq('email', String(user.email || '').toLowerCase())
      .limit(5);

    const bi = (rows || []).find((r) => r.status === 'Active') || (rows || [])[0];
    if (!bi || bi.status !== 'Active') {
      res.status(403).json({ ok: false, error: 'Your account is not active.' });
      return null;
    }

    const role = String(bi.role || 'USER').toUpperCase();
    const isSuper = role === 'SUPER_ADMIN';
    const isAdmin = isSuper || role === 'COMPANY_ADMIN';

    return {
      authUserId: user.id,
      userId: bi.id,
      email: String(bi.email || user.email || '').toLowerCase(),
      name: bi.full_name || '',
      role,
      companyId: bi.company_id,
      isSuper,
      isAdmin,
    };
  }

  // Get effective user permissions
  function getUserPerms(userId, role) {
    if (['SUPER_ADMIN', 'COMPANY_ADMIN'].includes(String(role).toUpperCase())) {
      return {
        can_connect_sending: true,
        can_connect_receiving: true,
        can_use_ai_composer: true,
        is_admin: true,
      };
    }
    const perm = (db.email_permissions || []).find((p) => p.user_id === userId);
    return {
      can_connect_sending: !!(perm && perm.can_connect_sending),
      can_connect_receiving: !!(perm && perm.can_connect_receiving),
      can_use_ai_composer: perm ? perm.can_use_ai_composer !== false : true,
      is_admin: false,
    };
  }

  // The big providers have proper certificates; a company's own server often has not, so there it is not insisted on
  const strictTls = (host) => /(^|\.)(gmail\.com|office365\.com|outlook\.com|zoho\.[a-z.]+)$/i.test(String(host || ''));
  const boxConfig = (acc, pass) => ({ host: acc.imap_host, port: acc.imap_port, user: acc.imap_user || acc.email, pass, ssl: acc.imap_ssl, strictTls: strictTls(acc.imap_host) });

  // Prove that the incoming mail (IMAP) sign-in works
  async function verifyImapConnection({ host, port, user, pass, ssl }) {
    try {
      const box = await openMailbox({ host, port, user, pass, ssl, strictTls: strictTls(host) });
      box.close();
      return { ok: true };
    } catch (e) { return { ok: false, error: imapProblem(e) }; }
  }

  /* Who may do what with a mailbox.
     - same company: a mailbox belongs to one company (the platform owner sees every company's)
     - use (send, and above all READ its mail): company-wide mailboxes, the people it was given to, and who connected it.
       An admin who is not one of them can still manage it, or give it to themselves under "Select Users". */
  const sameCompany = (a, u) => u.isSuper || (a.company_id ? a.company_id === u.companyId : a.created_by === u.userId);
  const mayUse = (a, u) => sameCompany(a, u) && (a.is_shared === true || (a.assigned_user_ids || []).includes(u.userId) || a.created_by === u.userId);
  const maySee = (a, u) => sameCompany(a, u) && (u.isAdmin || mayUse(a, u));
  const mayManage = (a, u) => sameCompany(a, u) && (u.isAdmin || a.created_by === u.userId);
  const canSend = (a) => (a.type === 'sending' || a.type === 'both') && !!a.smtp_pass_enc;
  const canReceive = (a) => (a.type === 'receiving' || a.type === 'both') && !!(a.imap_pass_enc || a.smtp_pass_enc);
  const findAccount = (id) => (db.email_accounts || []).find((a) => a.id === String(id || '').trim());

  /* Mail rules: a person given a mailbox may be limited to the mails of some companies ("@abc.com") or people
     ("buyer@abc.com"). Empty = every mail. The mail server itself filters the list, and a single mail or attachment
     outside the rules is refused too. */
  const RULE_RE = /^(@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}|[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,})$/;
  function cleanRules(list) {
    const out = [];
    for (const raw of (Array.isArray(list) ? list : String(list || '').split(/[\s,;]+/))) {
      let r = String(raw || '').trim().toLowerCase().replace(/^mailto:/, '');
      if (!r) continue;
      if (!r.includes('@')) r = `@${r}`;                       // "abc.com" -> "@abc.com"
      if (RULE_RE.test(r) && !out.includes(r)) out.push(r);
    }
    return out.slice(0, 30);
  }
  const rulesFor = (a, u) => (a.is_shared ? [] : ((a.user_rules || {})[u.userId] || []));
  const ruleHit = (address, rules) => { const x = String(address || '').toLowerCase(); return rules.some((r) => (r.startsWith('@') ? x.endsWith(r) : x === r)); };
  /* What a chosen person may do with the mailbox: 'read' (receive only), 'send' (send only) or 'both' (the default).
     Company-wide mailboxes and the person who connected it may always do both. */
  const ACCESS = ['read', 'send', 'both'];
  const accessOf = (a, u) => (a.is_shared || a.created_by === u.userId || !(a.assigned_user_ids || []).includes(u.userId) ? 'both' : (ACCESS.includes((a.user_access || {})[u.userId]) ? a.user_access[u.userId] : 'both'));
  const mayRead = (a, u) => mayUse(a, u) && accessOf(a, u) !== 'send';
  const maySend = (a, u) => accessOf(a, u) !== 'read';
  const mailAllowed = (people, rules) => !rules.length || !!people && [...(people.from || []), ...(people.to || []), ...(people.cc || [])].some((p) => ruleHit(p.address, rules));

  // Format account for client (strip encrypted secrets)
  function sanitizeAccount(a) {
    return {
      id: a.id,
      company_id: a.company_id,
      name: a.name,
      email: a.email,
      provider: a.provider || 'gmail',
      type: a.type || 'both',
      is_shared: !!a.is_shared,
      assigned_user_ids: Array.isArray(a.assigned_user_ids) ? a.assigned_user_ids : [],
      user_rules: a.user_rules && typeof a.user_rules === 'object' ? a.user_rules : {},
      user_access: a.user_access && typeof a.user_access === 'object' ? a.user_access : {},
      smtp_host: a.smtp_host || '',
      smtp_port: a.smtp_port || 587,
      smtp_user: a.smtp_user || '',
      has_smtp_pass: !!a.smtp_pass_enc,
      imap_host: a.imap_host || '',
      imap_port: a.imap_port || 993,
      imap_user: a.imap_user || '',
      has_imap_pass: !!a.imap_pass_enc,
      imap_ssl: a.imap_ssl !== false,
      from_name: a.from_name || '',
      status: a.status || 'connected',
      verified_at: a.verified_at || null,
      last_error: a.last_error || null,
      created_by: a.created_by,
      created_at: a.created_at,
      updated_at: a.updated_at,
    };
  }

  /** Opens the mailbox a request is about, after checking that this person may read it. Answers the request itself when not. */
  async function withMailbox(req, res, run) {
    const u = await authUser(req, res);
    if (!u) return;
    const b = { ...(req.query || {}), ...(req.body || {}) };
    const acc = findAccount(b.account_id);
    if (!acc || !maySee(acc, u)) return res.status(404).json({ ok: false, error: 'Mail account not found.' });
    if (!mayUse(acc, u)) return res.status(403).json({ ok: false, error: 'This mailbox is not given to you. Press "Select Users" to add yourself first.' });
    if (!mayRead(acc, u)) return res.status(403).json({ ok: false, error: 'You may only send mail with this mail ID, not read its mails.' });
    if (!canReceive(acc)) return res.status(400).json({ ok: false, error: 'This mail ID is connected for sending only, so its mails cannot be read here.' });
    let pass = '';
    try { pass = mailDec(acc.imap_pass_enc || acc.smtp_pass_enc); } catch { /* the key changed */ }
    if (!pass) return res.status(400).json({ ok: false, error: 'The saved password can no longer be read. Edit this mail ID and enter the app password again.' });
    let box;
    try {
      box = await openMailbox(boxConfig(acc, pass));
      await run({ box, acc, u, b, folder: b.folder === 'sent' ? 'sent' : 'inbox' });
    } catch (e) {
      if (!res.headersSent) res.status(502).json({ ok: false, error: imapProblem(e) });
    } finally { if (box) box.close(); }
  }

  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  const addressList = (v) => String(v || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
  const htmlOf = (t) => '<div style="font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;color:#1e293b">' +
    t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>') + '</div>';

  /** Sends from a connected mailbox and notes it in the sent log. `mail` is checked already (addresses, subject, body). */
  async function sendFrom(acc, u, mail) {
    let pass = '';
    try { pass = mailDec(acc.smtp_pass_enc); } catch { /* the key changed */ }
    if (!pass) throw new Error('The saved password can no longer be read. Edit this mail ID on the Email Integration page and enter the app password again.');
    const fromName = String(acc.from_name || u.name || '').replace(/["\r\n]/g, '');
    const message = {
      from: fromName ? `"${fromName}" <${acc.email}>` : acc.email,
      to: mail.to.join(', '),
      cc: mail.cc && mail.cc.length ? mail.cc.join(', ') : undefined,
      bcc: mail.bcc && mail.bcc.length ? mail.bcc.join(', ') : undefined,
      subject: mail.subject, text: mail.body, html: htmlOf(mail.body),
      attachments: mail.attachments, inReplyTo: mail.inReplyTo || undefined, references: mail.references && mail.references.length ? mail.references : undefined,
    };
    const info = await mailTransport({ host: acc.smtp_host, port: acc.smtp_port, user: acc.smtp_user, pass }).sendMail(message);

    // Gmail, Outlook and Zoho keep their own copy in Sent; a company's own mail server does not
    if (acc.provider === 'other' && canReceive(acc)) {
      let box;
      try {
        const MailComposer = require('nodemailer/lib/mail-composer');
        const raw = await new MailComposer({ ...message, messageId: info && info.messageId }).compile().build();
        box = await openMailbox(boxConfig(acc, mailDec(acc.imap_pass_enc || acc.smtp_pass_enc)));
        await box.keepSent(raw);
      } catch (e) { console.warn('Copy to the Sent folder failed:', imapProblem(e)); } finally { if (box) box.close(); }
    }

    const entry = {
      id: uid('SENT-', db.sent_emails), account_id: acc.id, account_email: acc.email, company_id: acc.company_id, sender_user_id: u.userId, sender_name: u.name,
      from_address: acc.email, to_addresses: mail.to, cc_addresses: mail.cc || [], bcc_addresses: mail.bcc || [], subject: mail.subject, body_text: mail.body,
      ai_generated: !!mail.ai, ai_prompt: mail.aiPrompt ? String(mail.aiPrompt).slice(0, 500) : null, message_id: info && info.messageId, status: 'sent', created_at: new Date().toISOString(),
    };
    db.sent_emails.unshift(entry);
    if (db.sent_emails.length > 500) db.sent_emails = db.sent_emails.slice(0, 500);
    db.received_emails = [];        // only ever held two invented sample mails; real mail is read live
    save();
    return entry;
  }

  // ------------------------------------------------------------------------------------
  // 1. GET /api/mail-integration/accounts - List accessible accounts
  // ------------------------------------------------------------------------------------
  app.get('/api/mail-integration/accounts', async (req, res) => {
    try {
      const u = await authUser(req, res);
      if (!u) return;

      const perms = getUserPerms(u.userId, u.role);
      const companyId = u.isSuper && req.query.company_id ? req.query.company_id : u.companyId;

      const accounts = (db.email_accounts || []).filter((a) => maySee(a, u) && (!companyId || !a.company_id || a.company_id === companyId));

      res.json({
        ok: true,
        accounts: accounts.map((a) => ({ ...sanitizeAccount(a), can_use: mayUse(a, u), can_read: mayRead(a, u), can_send: mayUse(a, u) && maySend(a, u), can_manage: mayManage(a, u) })),
        caller_permissions: perms,
        user_id: u.userId,
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) });
    }
  });

  // ------------------------------------------------------------------------------------
  // 2. POST /api/mail-integration/accounts/save - Connect or update an email account
  // ------------------------------------------------------------------------------------
  app.post('/api/mail-integration/accounts/save', async (req, res) => {
    try {
      const u = await authUser(req, res);
      if (!u) return;

      const b = req.body || {};
      const id = b.id || uid('MAIL-', db.email_accounts);
      const existing = (db.email_accounts || []).find((a) => a.id === id);
      if (existing && !mayManage(existing, u)) return res.status(403).json({ ok: false, error: 'Only administrators can modify this shared mail account.' });

      const perms = getUserPerms(u.userId, u.role);
      const type = ['sending', 'receiving', 'both'].includes(b.type) ? b.type : 'both';

      // Permission enforcement for non-admins
      if (!u.isAdmin) {
        if ((type === 'sending' || type === 'both') && !perms.can_connect_sending) {
          return res.status(403).json({ ok: false, error: 'You do not have permission to connect sending mail accounts.' });
        }
        if ((type === 'receiving' || type === 'both') && !perms.can_connect_receiving) {
          return res.status(403).json({ ok: false, error: 'You do not have permission to connect receiving mail accounts.' });
        }
      }

      const email = String(b.email || '').trim().toLowerCase();
      if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        return res.status(400).json({ ok: false, error: 'Please enter a valid e-mail address.' });
      }

      const name = String(b.name || '').trim() || (email.split('@')[0] + ' Mailbox');
      const provider = String(b.provider || 'gmail').toLowerCase();
      const fromName = String(b.from_name || u.name || '').trim();

      // SMTP validation & verification if type includes sending
      let smtpHost = String(b.smtp_host || '').trim();
      let smtpPort = Number(b.smtp_port) || 587;
      let smtpUser = String(b.smtp_user || email).trim();
      let smtpPass = String(b.smtp_pass || '').replace(/\s+/g, '');

      if (!smtpPass && existing && existing.smtp_pass_enc) {
        try { smtpPass = mailDec(existing.smtp_pass_enc); } catch (_) {}
      }

      if (type === 'sending' || type === 'both') {
        if (!smtpHost) {
          if (provider === 'gmail') smtpHost = 'smtp.gmail.com';
          else if (provider === 'outlook') smtpHost = 'smtp.office365.com';
          else if (provider === 'zoho') smtpHost = 'smtp.zoho.in';
          else return res.status(400).json({ ok: false, error: 'Enter the SMTP server address.' });
        }
        if (!smtpPass) {
          return res.status(400).json({ ok: false, error: 'Enter the SMTP app password for sending.' });
        }

        // Verify SMTP live
        try {
          await mailTransport({ host: smtpHost, port: smtpPort, user: smtpUser, pass: smtpPass }).verify();
        } catch (smtpErr) {
          return res.status(400).json({
            ok: false,
            error: `SMTP test failed: ${mailProblem(smtpErr)}`,
            stage: 'smtp_verification',
          });
        }
      }

      // IMAP validation & verification if type includes receiving
      let imapHost = String(b.imap_host || '').trim();
      let imapPort = Number(b.imap_port) || 993;
      let imapUser = String(b.imap_user || email).trim();
      let imapPass = String(b.imap_pass || b.smtp_pass || '').replace(/\s+/g, '');
      const imapSsl = b.imap_ssl !== false;

      if (!imapPass && existing && existing.imap_pass_enc) {
        try { imapPass = mailDec(existing.imap_pass_enc); } catch (_) {}
      }

      if (type === 'receiving' || type === 'both') {
        if (!imapHost) {
          if (provider === 'gmail') imapHost = 'imap.gmail.com';
          else if (provider === 'outlook') imapHost = 'outlook.office365.com';
          else if (provider === 'zoho') imapHost = 'imap.zoho.in';
          else return res.status(400).json({ ok: false, error: 'Enter the IMAP server address.' });
        }
        if (!imapPass) {
          return res.status(400).json({ ok: false, error: 'Enter the IMAP app password for receiving.' });
        }

        // Verify IMAP live
        const imapCheck = await verifyImapConnection({ host: imapHost, port: imapPort, user: imapUser, pass: imapPass, ssl: imapSsl });
        if (!imapCheck.ok) {
          return res.status(400).json({
            ok: false,
            error: `IMAP test failed: ${imapCheck.error}`,
            stage: 'imap_verification',
          });
        }
      }

      // User assignments
      const isShared = u.isAdmin ? !!b.is_shared : false;
      let assignedUserIds = [];
      if (u.isAdmin) {
        assignedUserIds = Array.isArray(b.assigned_user_ids) ? b.assigned_user_ids : [];
        if (!isShared && assignedUserIds.length === 0) assignedUserIds = [u.userId];
      } else {
        assignedUserIds = [u.userId];
      }

      const targetCompanyId = u.isSuper && b.company_id ? b.company_id : (existing?.company_id || u.companyId);

      const record = {
        id,
        company_id: targetCompanyId,
        name,
        email,
        provider,
        type,
        is_shared: isShared,
        assigned_user_ids: assignedUserIds,
        smtp_host: smtpHost || null,
        smtp_port: smtpPort,
        smtp_user: smtpUser,
        smtp_pass_enc: smtpPass ? mailEnc(smtpPass) : (existing?.smtp_pass_enc || null),
        imap_host: imapHost || null,
        imap_port: imapPort,
        imap_user: imapUser,
        imap_pass_enc: imapPass ? mailEnc(imapPass) : (existing?.imap_pass_enc || null),
        imap_ssl: imapSsl,
        from_name: fromName,
        status: 'connected',
        verified_at: new Date().toISOString(),
        last_error: null,
        created_by: existing?.created_by || u.userId,
        created_at: existing?.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const idx = (db.email_accounts || []).findIndex((a) => a.id === id);
      if (idx >= 0) db.email_accounts[idx] = record;
      else db.email_accounts.push(record);

      save();

      res.json({
        ok: true,
        account: sanitizeAccount(record),
        message: 'Mail account verified and connected successfully!',
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) });
    }
  });

  // ------------------------------------------------------------------------------------
  // 2b. POST /api/mail-integration/accounts/assign-users - Update user assignments
  // ------------------------------------------------------------------------------------
  app.post('/api/mail-integration/accounts/assign-users', async (req, res) => {
    try {
      const u = await authUser(req, res);
      if (!u) return;
      if (!u.isAdmin) {
        return res.status(403).json({ ok: false, error: 'Only administrators can assign users to mail accounts.' });
      }
      const b = req.body || {};
      const id = b.id;
      const acc = (db.email_accounts || []).find((a) => a.id === id);
      if (!acc || !mayManage(acc, u)) return res.status(404).json({ ok: false, error: 'Mail account not found.' });

      acc.is_shared = !!b.is_shared;
      acc.assigned_user_ids = Array.isArray(b.assigned_user_ids) ? b.assigned_user_ids : [];
      // the mail rules of the chosen people (only kept for people who are given the mailbox)
      const given = b.user_rules && typeof b.user_rules === 'object' ? b.user_rules : (acc.user_rules || {});
      const rules = {};
      if (!acc.is_shared) for (const id of acc.assigned_user_ids) { const r = cleanRules(given[id]); if (r.length) rules[id] = r; }
      acc.user_rules = rules;
      // receive only / send only for the chosen people ('both' is not stored)
      const givenAccess = b.user_access && typeof b.user_access === 'object' ? b.user_access : (acc.user_access || {});
      const access = {};
      if (!acc.is_shared) for (const id of acc.assigned_user_ids) { const v = givenAccess[id]; if (v === 'read' || v === 'send') access[id] = v; }
      acc.user_access = access;
      for (const id of Object.keys(acc.user_rules)) if (access[id] === 'send') delete acc.user_rules[id];   // rules are about reading
      acc.updated_at = new Date().toISOString();
      save();

      return res.json({
        ok: true,
        account: sanitizeAccount(acc),
        message: 'Assigned users updated successfully.',
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e.message || e) });
    }
  });

  // ------------------------------------------------------------------------------------
  // 2c. POST /api/mail-integration/accounts/domains - The companies in this mailbox's mails (for the mail rules list)
  // ------------------------------------------------------------------------------------
  const domainCache = new Map();   // account id -> { at, list }
  app.post('/api/mail-integration/accounts/domains', async (req, res) => {
    try {
      const u = await authUser(req, res);
      if (!u) return;
      if (!u.isAdmin) return res.status(403).json({ ok: false, error: 'Only administrators can set mail rules.' });
      const acc = findAccount((req.body || {}).id);
      if (!acc || !mayManage(acc, u)) return res.status(404).json({ ok: false, error: 'Mail account not found.' });
      if (!canReceive(acc)) return res.json({ ok: true, domains: [] });
      const hit = domainCache.get(acc.id);
      if (hit && Date.now() - hit.at < 10 * 60000) return res.json({ ok: true, domains: hit.list });
      let pass = '';
      try { pass = mailDec(acc.imap_pass_enc || acc.smtp_pass_enc); } catch { /* the key changed */ }
      if (!pass) return res.json({ ok: true, domains: [] });
      const own = String(acc.email || '').toLowerCase().split('@')[1] || '';
      const counts = {};
      let box;
      try {
        box = await openMailbox(boxConfig(acc, pass));
        for (const folder of ['inbox', 'sent']) {
          let c = {};
          try { c = await box.domains({ folder, limit: 400 }); } catch { /* no Sent folder */ }
          for (const [d, n] of Object.entries(c)) counts[d] = (counts[d] || 0) + n;
        }
      } finally { if (box) box.close(); }
      // the mailbox's own company is in nearly every mail: it would only get in the way (unless it is a public mail service)
      if (own && !/^(gmail|googlemail|yahoo|outlook|hotmail|live|zoho|rediffmail|icloud)\./.test(own)) delete counts[own];
      const list = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 300).map(([domain, mails]) => ({ domain: `@${domain}`, mails }));
      domainCache.set(acc.id, { at: Date.now(), list });
      res.json({ ok: true, domains: list });
    } catch (e) { res.status(502).json({ ok: false, error: imapProblem(e) }); }
  });

  // ------------------------------------------------------------------------------------
  // 3. POST /api/mail-integration/accounts/test - Test connection
  // ------------------------------------------------------------------------------------
  app.post('/api/mail-integration/accounts/test', async (req, res) => {
    try {
      const u = await authUser(req, res);
      if (!u) return;

      const b = req.body || {};
      let host = b.host, port = Number(b.port), user = b.user, pass = b.pass;
      const testType = b.test_type || 'smtp'; // 'smtp' or 'imap'

      // If an existing account id is given, pull credentials from storage
      if (b.id) {
        const acc = (db.email_accounts || []).find((a) => a.id === b.id);
        if (!acc || !maySee(acc, u)) return res.status(404).json({ ok: false, error: 'Account not found.' });
        if (testType === 'smtp') {
          host = acc.smtp_host;
          port = acc.smtp_port;
          user = acc.smtp_user;
          pass = acc.smtp_pass_enc ? mailDec(acc.smtp_pass_enc) : '';
        } else {
          host = acc.imap_host;
          port = acc.imap_port;
          user = acc.imap_user;
          pass = acc.imap_pass_enc ? mailDec(acc.imap_pass_enc) : '';
        }
      }

      if (!host || !user || !pass) {
        return res.status(400).json({ ok: false, error: 'Missing host, username or password for testing.' });
      }

      if (testType === 'smtp') {
        try {
          await mailTransport({ host, port: port || 587, user, pass }).verify();
          return res.json({ ok: true, message: 'SMTP connection test succeeded! Outbound mail sending is ready.' });
        } catch (e) {
          return res.status(400).json({ ok: false, error: mailProblem(e) });
        }
      } else {
        const check = await verifyImapConnection({ host, port: port || 993, user, pass, ssl: true });
        if (!check.ok) {
          return res.status(400).json({ ok: false, error: check.error });
        }
        return res.json({ ok: true, message: 'IMAP connection test succeeded! Mailbox synchronization is ready.' });
      }
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) });
    }
  });

  // ------------------------------------------------------------------------------------
  // 4. POST /api/mail-integration/accounts/delete - Delete / disconnect an account
  // ------------------------------------------------------------------------------------
  app.post('/api/mail-integration/accounts/delete', async (req, res) => {
    try {
      const u = await authUser(req, res);
      if (!u) return;

      const id = String(req.body?.id || '').trim();
      const idx = (db.email_accounts || []).findIndex((a) => a.id === id);
      if (idx === -1) return res.status(404).json({ ok: false, error: 'Account not found.' });

      const acc = db.email_accounts[idx];
      if (!mayManage(acc, u)) {
        return res.status(403).json({ ok: false, error: 'You are not allowed to delete this mail account.' });
      }

      db.email_accounts.splice(idx, 1);
      save();

      res.json({ ok: true, message: 'Mailbox disconnected successfully.' });
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) });
    }
  });

  // ------------------------------------------------------------------------------------
  // 5. GET /api/mail-integration/permissions - User permission matrix (Admins only)
  // ------------------------------------------------------------------------------------
  app.get('/api/mail-integration/permissions', async (req, res) => {
    try {
      const u = await authUser(req, res);
      if (!u) return;
      if (!u.isAdmin) return res.status(403).json({ ok: false, error: 'Only administrators can view permissions.' });

      const companyId = u.isSuper && req.query.company_id ? req.query.company_id : u.companyId;

      // Fetch company users from Supabase
      let q = SB.admin.from('company_users').select('id, full_name, email, role, status, company_id').order('full_name');
      if (companyId) q = q.eq('company_id', companyId);
      const { data: users, error } = await q;

      if (error) return res.status(500).json({ ok: false, error: error.message });

      const permissions = (users || []).map((usr) => {
        const p = (db.email_permissions || []).find((x) => x.user_id === usr.id);
        const isAdm = ['SUPER_ADMIN', 'COMPANY_ADMIN'].includes(String(usr.role).toUpperCase());
        return {
          user_id: usr.id,
          full_name: usr.full_name || 'Unnamed User',
          email: usr.email,
          role: usr.role,
          status: usr.status,
          can_connect_sending: isAdm ? true : !!(p && p.can_connect_sending),
          can_connect_receiving: isAdm ? true : !!(p && p.can_connect_receiving),
          can_use_ai_composer: isAdm ? true : (p ? p.can_use_ai_composer !== false : true),
          is_admin: isAdm,
        };
      });

      res.json({ ok: true, users: permissions });
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) });
    }
  });

  // ------------------------------------------------------------------------------------
  // 6. POST /api/mail-integration/permissions/save - Update user permissions (Admins only)
  // ------------------------------------------------------------------------------------
  app.post('/api/mail-integration/permissions/save', async (req, res) => {
    try {
      const u = await authUser(req, res);
      if (!u) return;
      if (!u.isAdmin) return res.status(403).json({ ok: false, error: 'Only administrators can configure permissions.' });

      const b = req.body || {};
      const targetUserId = String(b.user_id || '').trim();
      if (!targetUserId) return res.status(400).json({ ok: false, error: 'Missing target user ID.' });

      const idx = (db.email_permissions || []).findIndex((p) => p.user_id === targetUserId);
      const entry = {
        user_id: targetUserId,
        company_id: b.company_id || u.companyId,
        can_connect_sending: !!b.can_connect_sending,
        can_connect_receiving: !!b.can_connect_receiving,
        can_use_ai_composer: b.can_use_ai_composer !== false,
        updated_at: new Date().toISOString(),
      };

      if (idx >= 0) db.email_permissions[idx] = entry;
      else db.email_permissions.push(entry);

      save();
      res.json({ ok: true, permission: entry, message: 'User mail setup permissions updated.' });
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) });
    }
  });

  // ------------------------------------------------------------------------------------
  // 7. POST /api/mail-integration/send - Outbound email dispatch (manual or AI-drafted)
  // ------------------------------------------------------------------------------------
  app.post('/api/mail-integration/send', async (req, res) => {
    try {
      const u = await authUser(req, res);
      if (!u) return;

      const b = req.body || {};
      if (!b.account_id) return res.status(400).json({ ok: false, error: 'Please select a connected sending mail account.' });
      const acc = findAccount(b.account_id);
      if (!acc || !maySee(acc, u)) return res.status(404).json({ ok: false, error: 'Selected mail account not found.' });
      if (!canSend(acc)) return res.status(400).json({ ok: false, error: 'The selected account is configured for receiving only.' });
      if (!maySend(acc, u)) return res.status(403).json({ ok: false, error: 'You may only read the mails of this mail ID, not send from it.' });

      const to = addressList(b.to), cc = addressList(b.cc), bcc = addressList(b.bcc);
      if (!to.length) return res.status(400).json({ ok: false, error: 'Enter recipient e-mail address (To).' });
      const bad = [...to, ...cc, ...bcc].filter((x) => !EMAIL_RE.test(x));
      if (bad.length) return res.status(400).json({ ok: false, error: `Invalid recipient address: ${bad.join(', ')}` });
      if (to.length + cc.length + bcc.length > 50) return res.status(400).json({ ok: false, error: 'At most 50 people per e-mail.' });

      const attachments = (Array.isArray(b.attachments) ? b.attachments : []).slice(0, 10).map((f) => ({
        filename: String(f.name || 'file').replace(/[\\/\r\n"]/g, '_').slice(0, 150), content: Buffer.from(String(f.data || ''), 'base64'), contentType: /^[\w.+-]+\/[\w.+-]+$/.test(String(f.type || '')) ? f.type : undefined,
      }));
      const msgId = (v) => (/^<[^<>\s]{1,400}>$/.test(String(v || '')) ? String(v) : '');

      const subject = String(b.subject || '').trim().slice(0, 300);
      const body = String(b.body || '').trim().slice(0, 50000);
      if (!subject || !body) return res.status(400).json({ ok: false, error: 'Email subject and message body are required.' });

      const logEntry = await sendFrom(acc, u, {
        to, cc, bcc, subject, body, attachments, ai: !!b.is_ai_generated, aiPrompt: b.ai_prompt,
        inReplyTo: msgId(b.in_reply_to), references: (Array.isArray(b.references) ? b.references : []).map(msgId).filter(Boolean).slice(-20),
      });

      res.json({
        ok: true,
        messageId: logEntry.message_id,
        sent_at: logEntry.created_at,
        to,
        subject,
        message: 'Email dispatched successfully!',
      });
    } catch (e) {
      res.status(502).json({ ok: false, error: mailProblem(e) });
    }
  });

  // ------------------------------------------------------------------------------------
  // 8. The mailbox itself, read live: a page of mails, one mail, an attachment
  // ------------------------------------------------------------------------------------
  const uidOf = (v) => (/^[1-9]\d{0,9}$/.test(String(v || '')) ? String(v) : '');
  app.post('/api/mail-integration/mailbox/list', (req, res) => withMailbox(req, res, async ({ box, acc, u, b, folder }) => {
    const page = Math.min(1000, Math.max(0, Math.floor(Number(b.page)) || 0));
    const only = rulesFor(acc, u);
    res.json({ ok: true, rules: only, ...(await box.list({ folder, page, only, q: String(b.q || '').replace(/[\r\n]/g, ' ').trim().slice(0, 200) })) });
  }));
  app.post('/api/mail-integration/mailbox/message', (req, res) => withMailbox(req, res, async ({ box, acc, u, b, folder }) => {
    const id = uidOf(b.uid);
    const rules = rulesFor(acc, u);
    // outside the rules: checked before the mail is opened, so it is not marked as read either
    if (id && rules.length && !mailAllowed(await box.people({ folder, uid: id }), rules)) return res.status(404).json({ ok: false, error: 'This mail is no longer in the mailbox.' });
    const mail = id && await box.message({ folder, uid: id });
    if (!mail) return res.status(404).json({ ok: false, error: 'This mail is no longer in the mailbox.' });
    res.json({ ok: true, mail });
  }));
  app.post('/api/mail-integration/mailbox/attachment', (req, res) => withMailbox(req, res, async ({ box, acc, u, b, folder }) => {
    const id = uidOf(b.uid), part = /^\d+(\.\d+)*$/.test(String(b.part || '')) ? String(b.part) : '';
    const rules = rulesFor(acc, u);
    if (id && rules.length && !mailAllowed(await box.people({ folder, uid: id }), rules)) return res.status(404).json({ ok: false, error: 'This attachment could not be found.' });
    const file = id && part && await box.attachment({ folder, uid: id, part, maxBytes: 4000000 });   // the host passes on at most 4.5 MB per answer
    if (!file) return res.status(404).json({ ok: false, error: 'This attachment could not be found.' });
    if (file.tooBig) return res.status(413).json({ ok: false, error: 'This attachment is larger than 4 MB. Please open it in your mail app.' });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.data);
  }));

  // ------------------------------------------------------------------------------------
  // 10. POST /api/mail-integration/ai-compose - AI-Assisted Email Drafting
  // ------------------------------------------------------------------------------------
  app.post('/api/mail-integration/ai-compose', async (req, res) => {
    try {
      const u = await authUser(req, res);
      if (!u) return;

      const b = req.body || {};
      const prompt = String(b.prompt || '').trim();
      const purpose = String(b.purpose || 'general').toLowerCase();
      const tone = String(b.tone || 'professional').toLowerCase();
      const recipientName = String(b.recipient_name || 'Customer').trim();
      const context = String(b.context || '').trim();
      const originalMessage = String(b.original_message || '').trim();

      const perms = getUserPerms(u.userId, u.role);
      if (!perms.can_use_ai_composer) {
        return res.status(403).json({ ok: false, error: 'You do not have permission to use the AI Email Composer.' });
      }

      // Check if OpenAI key is present on server for live LLM drafting
      const openAiKey = String(process.env.OPENAI_API_KEY || '').trim();
      if (openAiKey) {
        try {
          const sysPrompt = `You are an executive business correspondence assistant for an advanced precision CNC manufacturing company called "Argus Technologies".
Your goal is to write a high-impact, polite, crystal-clear business email in ${tone} tone.
Sender Name: ${u.name || 'Argus Team'}
Recipient Name: ${recipientName}
Purpose: ${purpose}
Context & Guidelines: ${context || 'None'}
User Request / Custom Instructions: ${prompt}
${originalMessage ? `Original Incoming Email to Reply to:\n"""${originalMessage}"""\n` : ''}

Respond with a JSON object ONLY:
{
  "subject": "Clear concise subject line",
  "body": "Complete email body including greeting, well-spaced paragraphs, bullet points if appropriate, and formal sign-off."
}`;

          const resp = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${openAiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: process.env.OPENAI_MODEL || 'gpt-4o',
              messages: [{ role: 'system', content: sysPrompt }, { role: 'user', content: prompt || 'Draft this business correspondence.' }],
              temperature: 0.4,
              response_format: { type: 'json_object' },
            }),
          });

          if (resp.ok) {
            const data = await resp.json();
            const text = data?.choices?.[0]?.message?.content;
            if (text) {
              const parsed = JSON.parse(text);
              return res.json({ ok: true, subject: parsed.subject, body: parsed.body, source: 'openai' });
            }
          }
        } catch (llmErr) {
          console.warn('OpenAI composition fallback:', llmErr.message);
        }
      }

      // Rule-based high-quality template generator (zero latency, guaranteed 100% reliable)
      let subject = 'Business Update from Argus Technologies';
      let body = '';

      if (purpose === 'quotation_followup' || /quote|quotation|estimate/i.test(prompt)) {
        subject = `Follow-Up: Quotation & Technical Proposal - ${recipientName}`;
        body = `Dear ${recipientName},

I hope this email finds you well.

I am writing to follow up on the precision machining quotation and technical proposal we shared with your team recently. 

Our engineering team has thoroughly reviewed your specifications and CAD drawings to ensure optimal cycle times, stringent surface finish tolerances (up to ±0.005 mm), and reliable delivery schedules.

Could you please let us know if you require any adjustments to batch quantities, material grades, or heat-treatment certifications? We would be delighted to schedule a brief 10-minute call this week to finalize details.

Looking forward to your favorable response.

Warm regards,

${u.name || 'Argus Sales Engineering'}
Argus Technologies | Precision CNC Manufacturing
Phone: +91 98400 12345 | Web: arguscnc.com`;
      } else if (purpose === 'payment_reminder' || /payment|invoice|overdue/i.test(prompt)) {
        subject = `Friendly Reminder: Pending Invoice Status - ${recipientName}`;
        body = `Dear ${recipientName},

Greetings from Argus Technologies.

We hope you are satisfied with the recent dispatch of machined components and inspection documentation.

This is a gentle reminder regarding the outstanding balance for the recently processed invoice. As per our agreed credit terms, the payment is now due for settlement.

Details for reference:
- Purpose: Precision CNC Machined Components Supply
- Supporting Docs: Tax Invoice, Delivery Challan & Inspection Reports available on your portal

Kindly verify with your accounts department and let us know the expected NEFT/RTGS transfer date or UTR number. Should you need another copy of the invoice, please let us know.

Thank you for your valued partnership and continued trust.

Sincerely,

${u.name || 'Accounts & Finance Team'}
Argus Technologies`;
      } else if (purpose === 'delivery_update' || /delivery|dispatch|tracking|challan/i.test(prompt)) {
        subject = `Dispatch Confirmation: Delivery Challan & Tracking Details - ${recipientName}`;
        body = `Dear ${recipientName},

We are pleased to inform you that your production batch has successfully passed 100% Quality Assurance (CMM inspection & dimensional sign-off) and has been dispatched from our facility.

Shipment Highlights:
- Consignment: Machined Components & Precision Assemblies
- Documentation: Delivery Challan (DC), Material Test Certificate (MTC) & Inspection Reports enclosed with shipment
- Packaging: VCI Anti-rust protective wrapping & heavy-duty industrial wooden crates

Our logistics carrier will deliver the consignment to your designated receiving dock shortly. Please let us know if your stores team requires advance unloading arrangements.

Best regards,

${u.name || 'Logistics & Dispatch Operations'}
Argus Technologies`;
      } else if (purpose === 'rfq_dispatch' || /rfq|purchase order|requisition|supplier/i.test(prompt)) {
        subject = `Request for Quotation (RFQ) - Material Supply & Specifications`;
        body = `Dear Partner,

Argus Technologies invites your best competitive quotation for the supply of certified engineering materials as detailed below.

Specifications Required:
- Standard: Aerospace & Precision Industrial Grade
- Certifications: Mill Test Certificate (MTC) with chemical & mechanical test data required with delivery
- Target Lead Time: Urgent / Within 7-10 business days

Please review the attached material grades and provide your lowest unit rate including GST, freight charges, and confirmed delivery schedule.

Thank you,

${u.name || 'Purchasing & Supply Chain Management'}
Argus Technologies`;
      } else if (originalMessage) {
        subject = `Re: Customer Inquiry Resolution - ${recipientName}`;
        body = `Dear ${recipientName},

Thank you for contacting Argus Technologies.

Regarding your recent query:
"${originalMessage.slice(0, 180)}..."

Our engineering and production team has reviewed your request. Everything is in order, and we are actively facilitating the required steps to fulfill your specifications smoothly.

Please do not hesitate to contact us directly if you have any further questions or immediate requirements.

Warm regards,

${u.name || 'Customer Operations Team'}
Argus Technologies`;
      } else {
        subject = prompt.slice(0, 80) ? `Update: ${prompt.slice(0, 60)}` : 'Communication from Argus Technologies';
        body = `Dear ${recipientName},

${prompt || 'Please review the business update from Argus Technologies.'}

Should you have any questions or require additional technical documentation, please feel free to reach out to us directly.

Best regards,

${u.name || 'Argus Technologies Team'}
Argus Technologies | Precision Engineering`;
      }

      res.json({
        ok: true,
        subject,
        body,
        source: 'template_engine',
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) });
    }
  });

  // ------------------------------------------------------------------------------------
  // 11. GET /api/mail-integration/logs - Audit & activity history
  // ------------------------------------------------------------------------------------
  app.get('/api/mail-integration/logs', async (req, res) => {
    try {
      const u = await authUser(req, res);
      if (!u) return;

      const sent = (db.sent_emails || []).map((s) => ({ ...s, direction: 'outbound' }));
      const combined = sent.filter((item) => (u.isAdmin ? u.isSuper || item.company_id === u.companyId : item.sender_user_id === u.userId));

      combined.sort((a, b) => new Date(b.created_at || b.received_at).getTime() - new Date(a.created_at || a.received_at).getTime());

      res.json({
        ok: true,
        logs: combined.slice(0, 100),
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) });
    }
  });

  // ------------------------------------------------------------------------------------
  // For the Adviser: the mailboxes connected here that this person may send from, the one given to them first
  // ------------------------------------------------------------------------------------
  function sendersFor(u, companyId) {
    const rank = (a) => ((a.assigned_user_ids || []).includes(u.userId) && !a.is_shared ? 0 : a.created_by === u.userId ? 1 : 2);
    return (db.email_accounts || []).filter((a) => canSend(a) && mayUse(a, u) && maySend(a, u) && (!u.isSuper || !companyId || !a.company_id || a.company_id === companyId)).sort((a, b) => rank(a) - rank(b));
  }
  return { sendersFor, sendFrom };
};
