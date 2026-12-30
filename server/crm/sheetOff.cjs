'use strict';
/**
 * Leads of a Google Sheet that is switched off (CRM > Leads > Google Sheets) show nowhere. For signed-in people the
 * database hides them itself (20270120000000_crm_sheet_switch.sql); the server reads past those rules, so what it
 * counts or shows is filtered with this. Before that database update no sheet can be off: an empty set.
 */
async function hiddenLeads(db, companyId) {
  const hidden = new Set();
  for (let at = 0; ; at += 1000) {
    let q = db.from('crm_sheet_leads').select('lead_id').eq('off', true);
    if (companyId) q = q.eq('company_id', companyId);
    const { data, error } = await q.order('lead_id').range(at, at + 999);
    if (error) {
      if (/crm_sheet_leads/.test(error.message || '')) return hidden; // the update is not there yet
      throw new Error(error.message);
    }
    for (const r of data || []) hidden.add(r.lead_id);
    if ((data || []).length < 1000) return hidden;
  }
}
module.exports = { hiddenLeads };
