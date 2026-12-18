// Web forms and landing pages (Phase 3): the company builds them here; the BI server shows them to the public and
// turns each submission into a normal lead (server/crm/webForms.cjs). Table: crm_web_forms
// (supabase/migrations/20261231000000_crm_web_forms.sql), under row security: owners, admins and Marketing Managers
// change forms, managers can look.
//
//   GET    /web-forms            -> { ready, base_url, data: WebForm[] (with leads / won when known) }
//   GET    /web-forms/:id        -> WebForm
//   POST   /web-forms            -> WebForm
//   PATCH  /web-forms/:id        -> WebForm
//   DELETE /web-forms/:id        -> { deleted: true }   (the leads it brought stay)
import { API_BASE } from '@/retail/api';
import { PERMISSIONS } from '../lib/permissions';
import {
  SLUG_PATTERN, WEB_FIELD_MAPS, WEB_FIELD_TYPES, slugify,
  type WebField, type WebForm, type WebFormPage, type WebFormSettings,
} from '../lib/webForms';
import { dbError, fail, requirePerm, socialHubReady, type Ctx, type Route } from './core';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TABLE = 'crm_web_forms';
const SETUP = 'Web forms are not set up in the database yet. Please ask your administrator to run the SQL file 20261231000000_crm_web_forms.sql, then refresh this page.';
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

/** Where the public pages are: this site on the web, the website itself from the desktop / phone apps. */
export function publicBase(): string {
  const server = String(API_BASE || '').replace(/\/+$/, '');
  return server || (typeof window !== 'undefined' ? window.location.origin : '');
}

let probe: Promise<boolean> | null = null;
function ready(ctx: Ctx): Promise<boolean> {
  if (!probe) {
    const p: Promise<boolean> = Promise.resolve(ctx.db.from(TABLE).select('id').limit(1)).then(({ error }) => !error, () => false);
    probe = p;
    void p.then((ok) => { if (!ok) setTimeout(() => { if (probe === p) probe = null; }, 60_000); });
  }
  return probe;
}
async function gate(ctx: Ctx) {
  if (!(await ready(ctx))) fail(503, 'setup_needed', SETUP);
}

const read = (ctx: Ctx) => requirePerm(ctx, PERMISSIONS.INTEGRATION_READ, 'Web forms are looked after by owners, admins, managers and Marketing Managers.');
const manage = (ctx: Ctx) => requirePerm(ctx, PERMISSIONS.INTEGRATION_MANAGE, 'Web forms are changed by owners, admins and Marketing Managers.');

const text = (v: unknown, n: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, n) : '');
const isUrl = (v: string, httpsOnly = false) => (httpsOnly ? /^https:\/\/\S+$/i : /^https?:\/\/\S+$/i).test(v);

function cleanFields(list: unknown): WebField[] {
  if (!Array.isArray(list)) fail(422, 'validation_error', 'The form needs a list of fields.');
  if (list.length === 0) fail(422, 'validation_error', 'Add at least one field to the form.');
  if (list.length > 30) fail(422, 'validation_error', 'A form can have up to 30 fields.');
  const seen = new Set<string>();
  const out = (list as Row[]).map((f, i): WebField => {
    const label = text(f?.label, 120);
    if (!label) fail(422, 'validation_error', `Field ${i + 1} needs a label.`);
    const id = text(f?.id, 40).toLowerCase();
    if (!/^[a-z0-9][a-z0-9_]{0,39}$/.test(id)) fail(422, 'validation_error', `Field "${label}" has an invalid key.`);
    if (seen.has(id)) fail(422, 'validation_error', `Two fields use the key "${id}".`);
    seen.add(id);
    const type = (WEB_FIELD_TYPES as readonly string[]).includes(f?.type) ? f.type : 'text';
    const options = type === 'select'
      ? [...new Set((Array.isArray(f?.options) ? f.options : []).map((o: unknown) => text(o, 120)).filter(Boolean))].slice(0, 50) as string[]
      : [];
    if (type === 'select' && options.length < 2) fail(422, 'validation_error', `The drop-down "${label}" needs at least two choices.`);
    const maps = (WEB_FIELD_MAPS as readonly string[]).includes(f?.maps_to) ? f.maps_to : null;
    return { id, type, label, placeholder: text(f?.placeholder, 120) || undefined, required: !!f?.required, options: options.length ? options : undefined, maps_to: maps };
  });
  for (const m of WEB_FIELD_MAPS.filter((k) => k !== 'notes')) {
    if (out.filter((f) => f.maps_to === m).length > 1) fail(422, 'validation_error', 'Each lead field can be filled by one form field only (messages excepted).');
  }
  if (!out.some((f) => f.maps_to === 'full_name' || f.maps_to === 'email' || f.maps_to === 'phone')) {
    fail(422, 'validation_error', 'The form needs a field for the name, phone or e-mail, so each entry can become a lead.');
  }
  return out;
}

async function cleanSettings(ctx: Ctx, s: Row): Promise<WebFormSettings> {
  const out: WebFormSettings = {
    form_title: text(s.form_title, 120) || undefined,
    form_intro: text(s.form_intro, 400) || undefined,
    submit_label: text(s.submit_label, 60) || undefined,
    thank_you_title: text(s.thank_you_title, 120) || undefined,
    thank_you: text(s.thank_you, 1000) || undefined,
    campaign: text(s.campaign, 200) || undefined,
    consent_text: text(s.consent_text, 500) || undefined,
    tags: [...new Set((Array.isArray(s.tags) ? s.tags : []).map((t: unknown) => text(t, 40)).filter(Boolean))].slice(0, 10) as string[],
    priority: PRIORITIES.includes(s.priority) ? s.priority : 'medium',
    accent: /^#[0-9a-f]{6}$/i.test(String(s.accent ?? '')) ? String(s.accent) : '#4f46e5',
    assign_to: null,
  };
  const redirect = text(s.redirect_url, 1000);
  if (redirect) {
    if (!isUrl(redirect)) fail(422, 'validation_error', 'The page to open after sending must start with https:// (or http://).');
    out.redirect_url = redirect;
  }
  const assignee = text(s.assign_to, 36);
  if (assignee) {
    const { data, error } = await ctx.db.rpc('crm_role_for', { p_company_id: ctx.companyId, p_user: assignee });
    if (error) dbError(error);
    if (!data || data === 'viewer') fail(422, 'validation_error', 'New leads can only go to someone who works leads in this company.');
    out.assign_to = assignee;
  }
  return out;
}

function cleanPage(p: Row): WebFormPage {
  const image = text(p.image_url, 1000);
  if (image && !isUrl(image, true)) fail(422, 'validation_error', 'The picture address must start with https://.');
  return {
    enabled: !!p.enabled,
    headline: text(p.headline, 200) || undefined,
    subheadline: text(p.subheadline, 400) || undefined,
    body: text(p.body, 6000) || undefined,
    bullets: (Array.isArray(p.bullets) ? p.bullets : []).map((b: unknown) => text(b, 200)).filter(Boolean).slice(0, 12),
    image_url: image || undefined,
    show_company: p.show_company !== false,
    noindex: !!p.noindex,
  };
}

function cleanSlug(v: unknown): string {
  const slug = text(v, 64).toLowerCase();
  if (!SLUG_PATTERN.test(slug)) fail(422, 'validation_error', 'The web address may use small letters, numbers and dashes (5 to 64 characters), not starting or ending with a dash.');
  return slug;
}

async function one(ctx: Ctx, id: string): Promise<WebForm> {
  const res = await ctx.db.from(TABLE).select('*').eq('company_id', ctx.companyId).eq('id', id).maybeSingle();
  if (res.error) dbError(res.error);
  if (!res.data) fail(404, 'not_found', 'This form was not found.');
  return res.data as WebForm;
}

async function list(ctx: Ctx) {
  read(ctx);
  if (!(await ready(ctx))) return { ready: false, message: SETUP, base_url: publicBase(), data: [] };
  const res = await ctx.db.from(TABLE).select('*').eq('company_id', ctx.companyId).order('created_at', { ascending: false });
  if (res.error) dbError(res.error);
  const forms = (res.data ?? []) as WebForm[];
  // the leads each form brought (form_id is one of the SocialHub columns)
  if (forms.length && await socialHubReady(ctx)) {
    const leads = await ctx.db.from('crm_leads').select('form_id, status').eq('company_id', ctx.companyId).eq('source', 'website_form')
      .in('form_id', forms.map((f) => f.id)).is('deleted_at', null).limit(20000);
    if (!leads.error) {
      const by = new Map<string, { leads: number; won: number }>();
      for (const l of (leads.data ?? []) as Row[]) {
        const c = by.get(String(l.form_id)) ?? { leads: 0, won: 0 };
        c.leads += 1;
        if (l.status === 'converted') c.won += 1;
        by.set(String(l.form_id), c);
      }
      for (const f of forms) { f.leads = by.get(f.id)?.leads ?? 0; f.won = by.get(f.id)?.won ?? 0; }
    }
  }
  return { ready: true, base_url: publicBase(), data: forms };
}

async function create(ctx: Ctx, body: Row) {
  manage(ctx);
  await gate(ctx);
  const name = text(body.name, 120);
  if (!name) fail(422, 'validation_error', 'Give the form a name.');
  const row = {
    company_id: ctx.companyId,
    name,
    slug: body.slug ? cleanSlug(body.slug) : slugify(name),
    is_active: body.is_active !== false,
    fields: cleanFields(body.fields),
    settings: await cleanSettings(ctx, body.settings ?? {}),
    page: cleanPage(body.page ?? {}),
    created_by: ctx.userId,
  };
  const res = await ctx.db.from(TABLE).insert(row).select('*').single();
  if (res.error?.code === '23505') fail(409, 'conflict', 'That web address is already used by another form. Choose a different one.');
  if (res.error) dbError(res.error);
  return res.data;
}

async function update(ctx: Ctx, id: string, body: Row) {
  manage(ctx);
  await gate(ctx);
  await one(ctx, id);
  const patch: Row = {};
  if ('name' in body) { patch.name = text(body.name, 120); if (!patch.name) fail(422, 'validation_error', 'Give the form a name.'); }
  if ('slug' in body) patch.slug = cleanSlug(body.slug);
  if ('is_active' in body) patch.is_active = !!body.is_active;
  if ('fields' in body) patch.fields = cleanFields(body.fields);
  if ('settings' in body) patch.settings = await cleanSettings(ctx, body.settings ?? {});
  if ('page' in body) patch.page = cleanPage(body.page ?? {});
  if (!Object.keys(patch).length) return one(ctx, id);
  const res = await ctx.db.from(TABLE).update(patch).eq('company_id', ctx.companyId).eq('id', id).select('*').single();
  if (res.error?.code === '23505') fail(409, 'conflict', 'That web address is already used by another form. Choose a different one.');
  if (res.error) dbError(res.error);
  return res.data;
}

async function remove(ctx: Ctx, id: string) {
  manage(ctx);
  await gate(ctx);
  await one(ctx, id);
  const res = await ctx.db.from(TABLE).delete().eq('company_id', ctx.companyId).eq('id', id);
  if (res.error) dbError(res.error);
  return { deleted: true };
}

export const webFormRoutes: Route[] = [
  { method: 'GET', path: '/web-forms', handler: (ctx) => list(ctx) },
  { method: 'POST', path: '/web-forms', handler: (ctx, req) => create(ctx, req.body ?? {}) },
  { method: 'GET', path: '/web-forms/:id', handler: async (ctx, req) => { read(ctx); await gate(ctx); return one(ctx, req.params.id); } },
  { method: 'PATCH', path: '/web-forms/:id', handler: (ctx, req) => update(ctx, req.params.id, req.body ?? {}) },
  { method: 'DELETE', path: '/web-forms/:id', handler: (ctx, req) => remove(ctx, req.params.id) },
];
