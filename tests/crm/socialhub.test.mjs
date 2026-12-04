// Leads CRM / SocialHub tests: webhook signature checks, platform lead mapping, duplicate keys and role permissions.
// Run: npm run test:crm   (Node's own test runner; permissions.ts is loaded with Node's TypeScript type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const P = require('../../server/crm/providers.cjs');
const { can, PERMISSIONS, mayTouchLead } = await import('../../src/crm/lib/permissions.ts');

const hmac = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('hex');

// ------------------------------------------------------------------ webhook verification
test('Meta webhook: a correct X-Hub-Signature-256 is accepted', () => {
  const body = Buffer.from('{"object":"page","entry":[]}');
  assert.equal(P.verifyMetaSignature(body, `sha256=${hmac('app-secret', body)}`, 'app-secret'), true);
});

test('Meta webhook: wrong secret, changed body, missing prefix or no header are rejected', () => {
  const body = Buffer.from('{"object":"page"}');
  const good = hmac('app-secret', body);
  assert.equal(P.verifyMetaSignature(body, `sha256=${hmac('other', body)}`, 'app-secret'), false);
  assert.equal(P.verifyMetaSignature(Buffer.from('{"object":"PAGE"}'), `sha256=${good}`, 'app-secret'), false);
  assert.equal(P.verifyMetaSignature(body, good, 'app-secret'), false);
  assert.equal(P.verifyMetaSignature(body, undefined, 'app-secret'), false);
  assert.equal(P.verifyMetaSignature(body, `sha256=${good}`, ''), false);
});

test('Website form webhook: X-Argus-Signature is checked against the company secret', () => {
  const body = Buffer.from('{"email":"a@b.co"}');
  assert.equal(P.verifyFormSignature('s3cret', body, `sha256=${hmac('s3cret', body)}`), true);
  assert.equal(P.verifyFormSignature('s3cret', body, `sha256=${hmac('nope', body)}`), false);
  assert.equal(P.verifyFormSignature('', body, `sha256=${hmac('', body)}`), false);
});

// ------------------------------------------------------------------ lead mapping and duplicate keys
test('Meta lead: answers map to lead columns, other answers are kept in the notes', () => {
  const m = P.metaToLead(P.metaFields([
    { name: 'full_name', values: ['Asha Kumar'] }, { name: 'email', values: ['asha@x.in'] },
    { name: 'phone_number', values: ['+91 98400 12345'] }, { name: 'city', values: ['Chennai'] },
  ]));
  assert.equal(m.full_name, 'Asha Kumar');
  assert.equal(m.email, 'asha@x.in');
  assert.equal(m.phone, '+91 98400 12345');
  assert.deepEqual(m.extra, { city: 'Chennai' });
  m.external_id = '1234567890';
  const row = P.leadRow('company-1', 'facebook', m);
  assert.equal(row.source, 'facebook');
  assert.equal(row.status, 'new');
  assert.equal(row.external_id, '1234567890', 'the platform lead id is the duplicate key (with company and source)');
  assert.match(row.notes, /city=Chennai/);
});

test('Lead row: a lead without a name uses the e-mail, values are trimmed to the column limits', () => {
  const row = P.leadRow('c', 'linkedin', { email: 'x@y.com', job_title: 'a'.repeat(500), external_id: 'e'.repeat(400) });
  assert.equal(row.full_name, 'x@y.com');
  assert.equal(row.job_title.length, 200);
  assert.equal(row.external_id.length, 255);
});

test('LinkedIn: only lead events become leads', () => {
  assert.equal(P.linkedinToLead({ eventType: 'SOMETHING_ELSE' }), null);
  const m = P.linkedinToLead({ eventType: 'LEAD_GEN_NEW_LEAD', formResponse: { fields: [{ name: 'email', value: 'p@q.com' }, { name: 'first-name', value: 'Ravi' }, { name: 'last-name', value: 'S' }] } });
  assert.equal(m.email, 'p@q.com');
  assert.equal(m.full_name, 'Ravi S');
});

test('Website form: a posted status / owner / external id is ignored (cannot place a lead where it did not earn)', () => {
  const m = P.formToLead({ name: 'Meena', email: 'm@n.com', status: 'converted', assigned_to: 'someone', external_id: 'x', priority: 'urgent' });
  assert.equal(m.full_name, 'Meena');
  assert.equal(m.status, undefined);
  assert.equal(m.assigned_to, undefined);
  assert.equal(m.external_id, undefined);
  assert.equal(m.priority, undefined);
  assert.equal(P.formToLead({ message: 'no name or mail' }), null);
});

// ------------------------------------------------------------------ permissions
test('Sales Executive (salesperson): works leads, cannot manage campaigns, automations, integrations or read the audit log', () => {
  assert.equal(can('salesperson', PERMISSIONS.LEAD_CREATE), true);
  assert.equal(can('salesperson', PERMISSIONS.INBOX_REPLY), true);
  assert.equal(can('salesperson', PERMISSIONS.CAMPAIGN_READ), true);
  assert.equal(can('salesperson', PERMISSIONS.CAMPAIGN_MANAGE), false);
  assert.equal(can('salesperson', PERMISSIONS.CAMPAIGN_PUBLISH), false);
  assert.equal(can('salesperson', PERMISSIONS.AUTOMATION_MANAGE), false);
  assert.equal(can('salesperson', PERMISSIONS.INTEGRATION_MANAGE), false);
  assert.equal(can('salesperson', PERMISSIONS.AUDIT_READ), false);
});

test('Sales Manager: works every lead and runs automations; sees campaigns and connections but cannot change them', () => {
  assert.equal(can('manager', PERMISSIONS.LEAD_UPDATE_ANY), true);
  assert.equal(can('manager', PERMISSIONS.FOLLOW_UP_UPDATE_ANY), true);
  assert.equal(can('manager', PERMISSIONS.AUTOMATION_MANAGE), true);
  assert.equal(can('manager', PERMISSIONS.INBOX_REPLY), true);
  assert.equal(can('manager', PERMISSIONS.CAMPAIGN_READ), true);
  assert.equal(can('manager', PERMISSIONS.INTEGRATION_READ), true);
  assert.equal(can('manager', PERMISSIONS.CAMPAIGN_MANAGE), false);
  assert.equal(can('manager', PERMISSIONS.INTEGRATION_MANAGE), false);
  assert.equal(can('manager', PERMISSIONS.CAMPAIGN_PUBLISH), false);
  assert.equal(can('manager', PERMISSIONS.AUDIT_READ), false);
});

test('Marketing Manager: drafts campaigns, connects platforms and runs automations, reads leads without editing them', () => {
  assert.equal(can('marketing', PERMISSIONS.CAMPAIGN_MANAGE), true);
  assert.equal(can('marketing', PERMISSIONS.INTEGRATION_MANAGE), true);
  assert.equal(can('marketing', PERMISSIONS.AUTOMATION_MANAGE), true);
  assert.equal(can('marketing', PERMISSIONS.INBOX_REPLY), true);
  assert.equal(can('marketing', PERMISSIONS.LEAD_READ), true);
  assert.equal(can('marketing', PERMISSIONS.LEAD_CREATE), false);
  assert.equal(can('marketing', PERMISSIONS.LEAD_UPDATE_ANY), false);
  assert.equal(can('marketing', PERMISSIONS.TEAM_MANAGE), false);
  assert.equal(can('marketing', PERMISSIONS.CAMPAIGN_PUBLISH), false);
  assert.equal(mayTouchLead('marketing', { assigned_to: 'u1', created_by: 'u1' }, 'u1'), false);
});

test('Organization Admin and Owner: everything in SocialHub; viewer: read only', () => {
  for (const role of ['admin', 'owner']) {
    assert.equal(can(role, PERMISSIONS.CAMPAIGN_PUBLISH), true, role);
    assert.equal(can(role, PERMISSIONS.AUDIT_READ), true, role);
  }
  assert.equal(can('viewer', PERMISSIONS.LEAD_READ), true);
  assert.equal(can('viewer', PERMISSIONS.LEAD_CREATE), false);
  assert.equal(can('viewer', PERMISSIONS.INBOX_REPLY), false);
  assert.equal(can(null, PERMISSIONS.LEAD_READ), false);
});

test('A salesperson may only change leads assigned to them or created by them', () => {
  const lead = { assigned_to: 'u2', created_by: 'u3' };
  assert.equal(mayTouchLead('salesperson', lead, 'u1'), false);
  assert.equal(mayTouchLead('salesperson', lead, 'u2'), true);
  assert.equal(mayTouchLead('salesperson', lead, 'u3'), true);
  assert.equal(mayTouchLead('manager', lead, 'u1'), true);
});

// ------------------------------------------------------------------ Google Ads lead form webhook
test('Google Ads lead: columns map to the lead, other answers go to the notes, the lead id is the duplicate key', () => {
  const m = P.googleToLead({
    lead_id: 'TeSter-123', form_id: 9, campaign_id: 77, google_key: 'k', is_test: false,
    user_column_data: [
      { column_id: 'FULL_NAME', string_value: 'Priya N' }, { column_id: 'EMAIL', string_value: 'priya@x.in' },
      { column_id: 'PHONE_NUMBER', string_value: '+919840000000' }, { column_id: 'CITY', string_value: 'Coimbatore' },
      { column_id: 'COMPANY_NAME', string_value: 'Kovai Tools' },
    ],
  });
  assert.equal(m.full_name, 'Priya N');
  assert.equal(m.email, 'priya@x.in');
  assert.equal(m.phone, '+919840000000');
  assert.equal(m.organization, 'Kovai Tools');
  assert.deepEqual(m.extra, { city: 'Coimbatore' });
  const row = P.leadRow('c', 'google_ads', m);
  assert.equal(row.source, 'google_ads');
  assert.equal(row.external_id, 'TeSter-123');
});

test('Google Ads lead: first + last name are joined; a payload without a lead id or any contact is ignored', () => {
  const m = P.googleToLead({ lead_id: 'x', user_column_data: [{ column_id: 'FIRST_NAME', string_value: 'Arun' }, { column_id: 'LAST_NAME', string_value: 'K' }, { column_id: 'WORK_EMAIL', string_value: 'a@k.co' }] });
  assert.equal(m.full_name, 'Arun K');
  assert.equal(m.email, 'a@k.co');
  assert.deepEqual(m.extra, {});
  assert.equal(P.googleToLead({ user_column_data: [{ column_id: 'EMAIL', string_value: 'a@b.c' }] }), null);
  assert.equal(P.googleToLead({ lead_id: 'y', user_column_data: [{ column_id: 'CITY', string_value: 'Madurai' }] }), null);
});

test('Google Ads OAuth asks for offline access (refresh token) with the adwords scope', () => {
  const p = P.getProvider('google_ads');
  const url = new URL(p.authorizeUrl({ redirect: 'https://x/cb', state: 's' }));
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'consent');
  assert.match(url.searchParams.get('scope'), /auth\/adwords/);
  assert.deepEqual(P.missingScopes(p, ['https://www.googleapis.com/auth/adwords']), []);
});

test('LinkedIn: advertising scopes are asked for only after the Advertising API is switched on (LinkedIn refuses the sign-in otherwise)', () => {
  const li = P.getProvider('linkedin');
  const scopeOf = () => new URL(li.authorizeUrl({ redirect: 'https://x/cb', state: 's' })).searchParams.get('scope');
  delete process.env.LINKEDIN_ADS_API;
  assert.doesNotMatch(scopeOf(), /r_ads/);
  process.env.LINKEDIN_ADS_API = 'yes';
  try { assert.match(scopeOf(), /r_ads_reporting/); assert.match(scopeOf(), /rw_ads/); }
  finally { delete process.env.LINKEDIN_ADS_API; }
});
