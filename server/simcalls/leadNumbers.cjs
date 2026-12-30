'use strict';
// The daily call report is about the CRM leads only: which calls were with the phone number of a lead.
// (Same rule as leadKey in src/lib/simcalls/leadCalls.ts, which counts them on the page.)

/** Last 10 digits of a phone number; '' when it is too short to be one. */
function leadKey(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 7 ? digits.slice(-10) : '';
}

/** { list: the calls with a lead's number, leadOf: number key -> lead } */
function onlyLeadCalls(calls, leads) {
  const leadOf = new Map();
  for (const l of leads || []) {
    const k = leadKey(l.phone);
    if (k && !leadOf.has(k)) leadOf.set(k, l);
  }
  return { list: (calls || []).filter((c) => leadOf.has(leadKey(c.number))), leadOf };
}

module.exports = { leadKey, onlyLeadCalls };
