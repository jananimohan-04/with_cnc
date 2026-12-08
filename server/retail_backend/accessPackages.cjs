'use strict';

const crypto = require('crypto');

const MAX_NAME_LEN = 80;
const MAX_DESC_LEN = 400;

function normalizeStringArray(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of arr) {
    const v = String(raw || '').trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

/** Validates and normalizes an incoming Access Package payload (pure). */
function normalizeAccessPackage(raw, actorName) {
  const b = raw && typeof raw === 'object' ? raw : {};
  const name = String(b.name || '').trim().slice(0, MAX_NAME_LEN);
  if (!name) return { error: 'Package name is required.' };

  const description = String(b.description || '').trim().slice(0, MAX_DESC_LEN);
  const biEnabled = b.bi_enabled !== false;
  const retailEnabled = b.retail_enabled !== false;
  if (!biEnabled && !retailEnabled) {
    return { error: 'Keep at least one platform (Argus BI or Retail Store) enabled in a package.' };
  }

  const now = new Date().toISOString();
  const idRaw = String(b.id || '').trim();
  const id = idRaw && /^[a-zA-Z0-9_-]{4,64}$/.test(idRaw) ? idRaw : crypto.randomUUID();

  return {
    error: null,
    value: {
      id,
      name,
      description,
      bi_enabled: biEnabled,
      retail_enabled: retailEnabled,
      attendance_enabled: b.attendance_enabled !== false,
      support_open: b.support_open !== false,
      bi_modules: normalizeStringArray(b.bi_modules),
      retail_menus: normalizeStringArray(b.retail_menus),
      updated_by: String(actorName || b.updated_by || 'Super Admin').trim().slice(0, 120),
      created_at: String(b.created_at || now),
      updated_at: now,
    },
  };
}

function isMissingPackagesTable(err) {
  const msg = String((err && err.message) || err || '');
  return /erp_access_packages|PGRST205|42P01|schema cache|does not exist/i.test(msg);
}

function sortByName(list) {
  return [...list].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

module.exports = function mountAccessPackages(app, { ok, db, save, audit, SB }) {
  if (!Array.isArray(db.accessPackages)) db.accessPackages = [];

  async function listPackages() {
    if (!Array.isArray(db.accessPackages)) db.accessPackages = [];
    if (SB && SB.enabled && SB.admin) {
      try {
        const { data, error } = await SB.admin.from('erp_access_packages').select('*').order('name');
        if (!error && Array.isArray(data)) {
          return sortByName(data.map((row) => normalizeAccessPackage(row, row.updated_by).value).filter(Boolean));
        }
        if (error && !isMissingPackagesTable(error)) {
          console.warn('Supabase erp_access_packages read failed:', error.message);
        }
      } catch (e) {
        if (!isMissingPackagesTable(e)) console.warn('Supabase erp_access_packages read error:', e.message);
      }
    }
    return sortByName(db.accessPackages);
  }

  app.get('/api/admin/access-packages', async (req, res) => {
    if (req.ctx.role !== 'super_admin' && req.ctx.role !== 'company_admin') {
      return res.status(403).json({ error: 'Only admins can view access packages' });
    }
    const list = await listPackages();
    return ok(res, list);
  });

  app.post('/api/admin/access-packages', async (req, res) => {
    if (req.ctx.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only Super Admin can save access packages' });
    }
    const checked = normalizeAccessPackage(req.body, req.ctx.name);
    if (checked.error) return res.status(400).json({ error: checked.error });

    const existingList = await listPackages();
    const pkg = checked.value;
    const isUpdate = Boolean(req.body && req.body.id && existingList.some((x) => x.id === pkg.id));
    if (isUpdate) {
      const prev = existingList.find((x) => x.id === pkg.id);
      if (prev && prev.created_at) pkg.created_at = prev.created_at;
    }
    const dup = existingList.find(
      (x) => x.id !== pkg.id && String(x.name || '').trim().toLowerCase() === pkg.name.toLowerCase(),
    );
    if (dup) {
      return res.status(409).json({ error: `A package named "${dup.name}" already exists.` });
    }

    if (SB && SB.enabled && SB.admin) {
      try {
        const { error } = await SB.admin.from('erp_access_packages').upsert(pkg, { onConflict: 'id' });
        if (error && !isMissingPackagesTable(error)) {
          return res.status(500).json({ error: error.message });
        }
      } catch (e) {
        if (!isMissingPackagesTable(e)) return res.status(500).json({ error: e.message });
      }
    }

    if (!Array.isArray(db.accessPackages)) db.accessPackages = [];
    const idx = db.accessPackages.findIndex((x) => x.id === pkg.id);
    if (idx >= 0) db.accessPackages[idx] = pkg;
    else db.accessPackages.push(pkg);
    save();

    audit(
      req,
      'permissions.package_save',
      'access_package',
      pkg.id,
      '',
      `${isUpdate ? 'Updated' : 'Created'} package "${pkg.name}" (${pkg.bi_modules.length} BI, ${pkg.retail_menus.length} Retail)`,
    );
    return ok(res, pkg);
  });

  app.delete('/api/admin/access-packages/:id', async (req, res) => {
    if (req.ctx.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only Super Admin can delete access packages' });
    }
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ error: 'Package ID required' });

    const existingList = await listPackages();
    const target = existingList.find((x) => x.id === id);
    if (!target) return res.status(404).json({ error: 'Package not found' });

    if (SB && SB.enabled && SB.admin) {
      try {
        const { error } = await SB.admin.from('erp_access_packages').delete().eq('id', id);
        if (error && !isMissingPackagesTable(error)) {
          return res.status(500).json({ error: error.message });
        }
      } catch (e) {
        if (!isMissingPackagesTable(e)) return res.status(500).json({ error: e.message });
      }
    }

    db.accessPackages = (db.accessPackages || []).filter((x) => x.id !== id);
    save();
    audit(req, 'permissions.package_delete', 'access_package', id, '', `Deleted package "${target.name}"`);
    return ok(res, { deleted: id });
  });
};

module.exports.normalizeAccessPackage = normalizeAccessPackage;
module.exports.normalizeStringArray = normalizeStringArray;
