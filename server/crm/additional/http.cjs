/** ADDITIONAL CHANNELS — small HTTP helpers for the platform adapters (errors come back as readable CrmErrors via P.call). */
'use strict';

module.exports = function httpHelpers(P) {
  const bearer = (t) => ({ Authorization: `Bearer ${t}` });
  const qs = (params) => (params ? `?${new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null))}` : '');
  const H = {
    basic: (id, secret) => ({ Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` }),
    get: (url, token, params) => P.call(`${url}${qs(params)}`, { method: 'GET', headers: token ? bearer(token) : {} }),
    json: (method, url, token, body) => P.call(url, {
      method, headers: { ...(token ? bearer(token) : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
    }),
    form: (url, form, headers = {}) => P.call(url, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(form).toString(),
    }),
    scopes: (v) => (Array.isArray(v) ? v : String(v || '').split(/[\s,]+/)).map((s) => String(s).trim()).filter(Boolean),
    today: () => new Date().toISOString().slice(0, 10),
    /** Run an optional part of a sync: a refused sign-in (401) stops the sync, anything else becomes a warning. */
    soft: async (warnings, label, fn) => {
      try { return await fn(); } catch (e) {
        if (e && e.details && e.details.status === 401) throw e;
        warnings.push(`${label}: ${e && e.message}`);
        return null;
      }
    },
  };
  return H;
};
