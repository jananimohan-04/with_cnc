/* CNCFORGE Industrial Store — local backend (Express + JSON file DB).
   Runs frontend + API together: http://localhost:4000
   Inventory source of truth: db.products[].stock + atomic deduct in POST /api/orders.
   Swap JSON layer for Supabase (tables + RLS + Storage) later — API shape stays.
   Exposes {app, db, save, seed} when required (migration script); listens only when run directly. */
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const SB = require('./supabase.cjs'); // Google OAuth bridge; secret key never leaves the server

const PORT = process.env.PORT || 4000;
const ROOT = path.join(__dirname, '..');           // serves index.html / css / js
const DB_FILE = path.join(__dirname, 'db.json');
const UP_DIR = process.env.VERCEL ? path.join(require('os').tmpdir(), 'uploads') : path.join(__dirname, 'uploads');
try { if (!fs.existsSync(UP_DIR)) fs.mkdirSync(UP_DIR, { recursive: true }); } catch (e) {}

/* ---------- industrial dev seed (controlled replacement for old consumer demo catalog) ---------- */
function seed() {
  return {
    categories: [
      { id: 'cnc-machines', name: 'CNC Machines', icon: '🏭', desc: 'Turning, milling & machining centers' },
      { id: 'cutting-tools', name: 'Cutting Tools', icon: '🔩', desc: 'Inserts, end mills, drills & taps' },
      { id: 'spares', name: 'Machine Spare Parts', icon: '⚙️', desc: 'Bearings, ball screws & hydraulics' },
      { id: 'workholding', name: 'Workholding & Accessories', icon: '🗜️', desc: 'Chucks, collets & fixtures' },
      { id: 'electrical', name: 'Control & Electrical', icon: '🎛️', desc: 'Servo, drives & sensors' },
      { id: 'raw-materials', name: 'Raw Materials', icon: '🧱', desc: 'Bars, rods, sheets & plastics' },
      { id: 'consumables', name: 'Industrial Consumables', icon: '🛢️', desc: 'Coolants, lubricants & abrasives' },
      { id: 'measuring', name: 'Measuring & Inspection', icon: '📏', desc: 'Calipers, micrometers & gauges' },
      { id: 'safety', name: 'Safety & Maintenance', icon: '🦺', desc: 'PPE, filters & maintenance kits' }
    ],
    companies: [
      { id: 'C-ARGUS', name: 'Argus', logo: '🏭', city: 'Pune', status: 'active', plan: 'Scale', orders: 0, revenue: 0, products: 5, users: 4, email: 'argushexadoc2021@gmail.com', industry: 'CNC Manufacturing' }
    ],
    users: [
      { id: 'U-super-janani', name: 'Janani Mohan', role: 'super_admin', companyId: null, email: 'jananimohan44@gmail.com', active: true },
      { id: 'U-argus', name: 'argus', role: 'company_admin', companyId: 'C-ARGUS', email: 'argushexadoc2021@gmail.com', active: true },
      { id: 'U-tech-argus', name: 'Technologies Argus', role: 'super_admin', companyId: null, email: 'technologiesargus@gmail.com', active: true },
      { id: 'U-prod-argus', name: 'Production Argus', role: 'sales_user', companyId: 'C-ARGUS', email: 'productionargus@gmail.com', active: true },
      { id: 'U-janani-1604', name: 'janani', role: 'sales_user', companyId: 'C-ARGUS', email: 'jananimohan1604@gmail.com', mobile: '', active: true }
    ],
    products: [
      { id: 'P-MVCLL5E3UF', sku: 'ARG-PRECISION-8891', companyId: 'C-ARGUS', name: 'High Precision CNC Milling Bit 10mm', brand: 'ArgusCNC', price: 1850, uom: 'Pc', moq: 1, stock: 45, category: 'cutting-tools', visible: true, featured: true, sold: 0, created: '2026-10-16', desc: 'High precision 10mm carbide milling bit for industrial CNC machining.', specs: { 'Diameter': '10mm', 'Material': 'Solid Carbide' }, images: [], video: '' },
      { id: 'P-MVCIQHM6IG', sku: 'ARG-PRECISION-9901', companyId: 'C-ARGUS', name: 'High Precision CNC Milling Bit 6mm', brand: 'ArgusCNC', price: 1450, uom: 'Pc', moq: 1, stock: 60, category: 'cutting-tools', visible: true, featured: false, sold: 0, created: '2026-10-16', desc: 'High precision 6mm carbide milling bit for industrial CNC machining.', specs: { 'Diameter': '6mm', 'Material': 'Solid Carbide' }, images: [], video: '' },
      { id: 'P-MVCI09EQA7', sku: 'ARG-TEST-002', companyId: 'C-ARGUS', name: 'Precision Collet Chuck Updated', brand: 'ArgusCNC', price: 3200, uom: 'Pc', moq: 1, stock: 25, category: 'workholding', visible: true, featured: false, sold: 0, created: '2026-10-16', desc: 'Precision industrial collet chuck.', specs: {}, images: [], video: '' },
      { id: 'P-MVCHP97CXZ', sku: 'ARG-TEST-001', companyId: 'C-ARGUS', name: 'Precision Test Carbide End Mill 10mm', brand: 'ArgusCNC', price: 1600, uom: 'Pc', moq: 1, stock: 30, category: 'cutting-tools', visible: true, featured: false, sold: 0, created: '2026-10-16', desc: 'Precision test carbide end mill.', specs: {}, images: [], video: '' },
      { id: 'P-MVCEPL6DHG', sku: 'ARG-CH20-01', companyId: 'C-ARGUS', name: 'Argus High-Precision Collet CH-20', brand: 'ArgusCNC', price: 2400, uom: 'Pc', moq: 1, stock: 50, category: 'workholding', visible: true, featured: true, sold: 0, created: '2026-10-16', desc: 'High-precision collet CH-20.', specs: {}, images: [], video: '' }
    ],
    orders: [],
    quotations: [],
    product_media: [],
    settings: { 'C-ARGUS': { storeName: 'Argus Industrial Store', taxPct: 18, deliveryFee: 0, freeAbove: 0, orderPrefix: 'ORD-', announcement: 'GST invoice on all orders • Precision tooling by Argus' } }
  };
}

/* ---------------- Menu Catalog & Dynamic Access Control ---------------- */
const MENU_CATALOG = [
  {
    id: 'overview',
    label: 'Overview',
    description: 'Executive dashboard and high-level KPIs',
    items: [
      { id: 'super_dashboard', label: 'Platform Dashboard', path: '/super/dashboard', icon: 'LayoutDashboard', defaultRoles: ['super_admin'] },
      { id: 'admin_dashboard', label: 'Company Dashboard', path: '/admin/dashboard', icon: 'LayoutDashboard', defaultRoles: ['company_admin'] }
    ]
  },
  {
    id: 'organizations',
    label: 'Organizations',
    description: 'Companies, multi-tenant workspaces, and admins',
    items: [
      { id: 'super_companies', label: 'Company Hub', path: '/super/companies', icon: 'Building2', defaultRoles: ['super_admin'] }
    ]
  },
  {
    id: 'global_catalog',
    label: 'Global Catalog',
    description: 'Global master SKUs, universal categories, and media',
    items: [
      { id: 'super_catalog', label: 'Master Catalog', path: '/super/catalog', icon: 'Boxes', defaultRoles: ['super_admin'] },
      { id: 'super_categories', label: 'Categories', path: '/super/categories', icon: 'FolderTree', defaultRoles: ['super_admin'] },
      { id: 'super_media', label: 'Product Media', path: '/super/media', icon: 'ImageIcon', defaultRoles: ['super_admin'] }
    ]
  },
  {
    id: 'operations',
    label: 'Operations',
    description: 'Tenant inventory, category mapping, sales reps, and store settings',
    items: [
      { id: 'admin_products', label: 'Stock Library', path: '/admin/products', icon: 'Boxes', defaultRoles: ['company_admin'] },
      { id: 'admin_media', label: 'Product Media', path: '/admin/media', icon: 'ImageIcon', defaultRoles: ['company_admin'] },
      { id: 'admin_categories', label: 'Custom Categories', path: '/admin/categories', icon: 'FolderTree', defaultRoles: ['company_admin'] },
      { id: 'admin_users', label: 'Business Development Executive', path: '/admin/users', icon: 'User', defaultRoles: ['company_admin'] },
      { id: 'admin_invoice_profile', label: 'Invoice & QR Profile', path: '/admin/settings?tab=invoice', icon: 'Receipt', defaultRoles: ['company_admin'] },
      { id: 'admin_settings', label: 'Store Settings', path: '/admin/settings', icon: 'Settings', defaultRoles: ['company_admin'] }
    ]
  },
  {
    id: 'commerce',
    label: 'Commerce',
    description: 'Customer orders, platform-wide fulfillment, and RFQ quotations',
    items: [
      { id: 'super_orders', label: 'Platform Orders', path: '/super/orders', icon: 'Receipt', defaultRoles: ['super_admin'] },
      { id: 'super_quotes', label: 'RFQ Quotations', path: '/super/quotes', icon: 'FileText', defaultRoles: ['super_admin'] },
      { id: 'admin_orders', label: 'Customer Orders', path: '/admin/orders', icon: 'Receipt', defaultRoles: ['company_admin'] },
      { id: 'admin_quotes', label: 'RFQ Inquiries', path: '/admin/quotes', icon: 'FileText', defaultRoles: ['company_admin'] }
    ]
  },
  {
    id: 'governance',
    label: 'Governance',
    description: 'Menu access permissions, global settings, and audit logs',
    items: [
      { id: 'super_access', label: 'Menu Access Management', path: '/super/access', icon: 'ShieldCheck', defaultRoles: ['super_admin'] },
      { id: 'super_invoice_profile', label: 'Company Invoice & QR Profiles', path: '/admin/settings?tab=invoice', icon: 'Receipt', defaultRoles: ['super_admin'] },
      { id: 'super_settings', label: 'Global Settings', path: '/super/settings', icon: 'Settings', defaultRoles: ['super_admin'] },
      { id: 'super_audit', label: 'Audit Logs', path: '/super/audit', icon: 'ShieldCheck', defaultRoles: ['super_admin'] }
    ]
  },
  {
    id: 'publishing',
    label: 'Publishing',
    description: 'Copywriting queue and finance pricing approval',
    items: [
      { id: 'content_writer', label: 'Content Writer', path: '/content', icon: 'PenLine', defaultRoles: ['super_admin', 'company_admin', 'content_writer'] },
      { id: 'finance_review', label: 'Finance Review', path: '/finance', icon: 'IndianRupee', defaultRoles: ['super_admin', 'company_admin', 'finance'] }
    ]
  },
  {
    id: 'storefront',
    label: 'Storefront',
    description: 'Retail catalog browsing, order placement, and customer account',
    items: [
      { id: 'store_home', label: 'Store Home / Live', path: '/store/home', icon: 'Store', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'store_listing', label: 'All Products', path: '/store/listing', icon: 'Boxes', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'store_cart', label: 'My Cart', path: '/store/cart', icon: 'ShoppingCart', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'store_quotes', label: 'My Quotations', path: '/store/quotes', icon: 'FileText', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'store_orders', label: 'My Orders', path: '/store/orders', icon: 'Package', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'store_invoices', label: 'Invoice History', path: '/store/invoices', icon: 'Receipt', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'store_profile', label: 'My Profile', path: '/store/profile', icon: 'User', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] }
    ]
  },
  {
    id: 'browse_categories',
    label: 'Browse Categories',
    description: 'Category navigation and storefront product filters',
    items: [
      { id: 'cat_cnc_machines', label: 'CNC Machines', path: '/store/listing?cat=cnc-machines', icon: 'Boxes', emoji: '🏭', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'cat_cutting_tools', label: 'Cutting Tools', path: '/store/listing?cat=cutting-tools', icon: 'Boxes', emoji: '🔩', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'cat_spares', label: 'Machine Spare Parts', path: '/store/listing?cat=spares', icon: 'Boxes', emoji: '⚙️', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'cat_workholding', label: 'Workholding & Accessories', path: '/store/listing?cat=workholding', icon: 'Boxes', emoji: '🗜️', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'cat_electrical', label: 'Control & Electrical', path: '/store/listing?cat=electrical', icon: 'Boxes', emoji: '🎛️', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'cat_raw_materials', label: 'Raw Materials', path: '/store/listing?cat=raw-materials', icon: 'Boxes', emoji: '🧱', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'cat_consumables', label: 'Industrial Consumables', path: '/store/listing?cat=consumables', icon: 'Boxes', emoji: '🛢️', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'cat_measuring', label: 'Measuring & Inspection', path: '/store/listing?cat=measuring', icon: 'Boxes', emoji: '📏', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] },
      { id: 'cat_safety', label: 'Safety & Maintenance', path: '/store/listing?cat=safety', icon: 'Boxes', emoji: '🦺', defaultRoles: ['super_admin', 'company_admin', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'] }
    ]
  }
];

function defaultPermissionsForRole(roleId) {
  const perms = [];
  for (const cat of MENU_CATALOG) {
    for (const item of cat.items) {
      if (item.defaultRoles.includes(roleId) || (roleId && roleId.startsWith('sales_') && item.defaultRoles.includes('sales_user'))) {
        perms.push(item.id);
      }
    }
  }
  return perms;
}

function defaultRoles() {
  return [
    { id: 'sales_regional_partner', name: 'Regional Partner', category: 'sales_partner', markupPct: 10, requireTerms: true, terms: 'By registering as an ARGUS CNC Regional Partner, you agree to uphold our brand pricing guidelines, maintain active territory coverage, and adhere to our confidentiality and customer service standards. All orders are subject to regional quota allocations.', description: 'Authorized regional distribution partner with territory rights and 10% markup tier.', isSystem: true, active: true, menuPermissions: defaultPermissionsForRole('sales_regional_partner') },
    { id: 'sales_channel_partner', name: 'Channel Partner', category: 'sales_partner', markupPct: 15, requireTerms: true, terms: 'By registering as an ARGUS CNC Channel Partner, you agree to our resale terms, minimum advertised price (MAP) policies, and prompt payment settlements. Commercial warranty and return terms apply.', description: 'Certified industrial channel sales partner with 15% markup tier.', isSystem: true, active: true, menuPermissions: defaultPermissionsForRole('sales_channel_partner') },
    { id: 'sales_referral_partner', name: 'Referral Partner', category: 'sales_partner', markupPct: 5, requireTerms: true, terms: 'By registering as an ARGUS CNC Referral Partner, you agree that referrals must be bona fide commercial inquiries. Commission entitlements are calculated on the 5% tier basis upon order delivery.', description: 'Registered commercial referral agent with 5% markup tier.', isSystem: true, active: true, menuPermissions: defaultPermissionsForRole('sales_referral_partner') },
    { id: 'sales_user', name: 'Direct Sales User', category: 'sales_partner', markupPct: 0, requireTerms: true, terms: 'Standard direct sales representative agreement: confidential catalog pricing, customer order processing, and quotation terms apply.', description: 'Standard sales representative with base retail catalog pricing (0% markup).', isSystem: true, active: true, menuPermissions: defaultPermissionsForRole('sales_user') },
    { id: 'company_admin', name: 'Company Admin', category: 'internal', markupPct: 0, requireTerms: false, terms: '', description: 'Full company administration: manages catalog, inventory, users, and orders.', isSystem: true, active: true, menuPermissions: defaultPermissionsForRole('company_admin') },
    { id: 'content_writer', name: 'Content Writer', category: 'internal', markupPct: 0, requireTerms: false, terms: '', description: 'Prepares product marketing copy, technical specifications, and media.', isSystem: true, active: true, menuPermissions: defaultPermissionsForRole('content_writer') },
    { id: 'finance', name: 'Finance / Accounts', category: 'internal', markupPct: 0, requireTerms: false, terms: '', description: 'Sets selling price, review margins, and publishes products live.', isSystem: true, active: true, menuPermissions: defaultPermissionsForRole('finance') },
    { id: 'super_admin', name: 'Super Admin', category: 'internal', markupPct: 0, requireTerms: false, terms: '', description: 'Platform super administrator with cross-company governance.', isSystem: true, active: true, menuPermissions: defaultPermissionsForRole('super_admin') }
  ];
}

const PARTNER_ROLE_IDS = ['sales_user', 'sales_partner', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'];
const CATEGORY_PERM_IDS = [
  'cat_cnc_machines', 'cat_cutting_tools', 'cat_spares', 'cat_workholding',
  'cat_electrical', 'cat_raw_materials', 'cat_consumables', 'cat_measuring', 'cat_safety'
];

function ensureRolePermissions() {
  if (!Array.isArray(db.roles)) db.roles = defaultRoles();
  db.roles.forEach(r => {
    if (!Array.isArray(r.menuPermissions) || r.menuPermissions.length === 0) {
      r.menuPermissions = defaultPermissionsForRole(r.id);
    }
    // Auto-migrate new category permissions to roles that have store_listing
    if (r.menuPermissions.includes('store_listing')) {
      CATEGORY_PERM_IDS.forEach(cId => {
        if (!r.menuPermissions.includes(cId)) r.menuPermissions.push(cId);
      });
    }
    if (r.id === 'super_admin' && !r.menuPermissions.includes('super_access')) {
      r.menuPermissions.push('super_access');
    }
    if (r.id === 'company_admin') {
      if (!r.menuPermissions.includes('admin_invoice_profile')) r.menuPermissions.push('admin_invoice_profile');
      if (!r.menuPermissions.includes('admin_settings')) r.menuPermissions.push('admin_settings');
    }
    if (r.id === 'super_admin') {
      r.menuPermissions = r.menuPermissions.filter(p => p !== 'admin_invoice_profile' && p !== 'admin_settings');
      if (!r.menuPermissions.includes('super_invoice_profile')) r.menuPermissions.push('super_invoice_profile');
      if (!r.menuPermissions.includes('super_settings')) r.menuPermissions.push('super_settings');
    }
  });

  // Keep partner role permissions in sync across all sales partner sub-tiers
  const canonicalPartner = db.roles.find(r => r.id === 'sales_user') || db.roles.find(r => PARTNER_ROLE_IDS.includes(r.id));
  if (canonicalPartner && Array.isArray(canonicalPartner.menuPermissions)) {
    db.roles.forEach(r => {
      if (PARTNER_ROLE_IDS.includes(r.id) || (r.id && r.id.startsWith('sales_')) || r.category === 'sales_partner') {
        r.menuPermissions = [...canonicalPartner.menuPermissions];
      }
    });
  }

  if (Array.isArray(db.users)) {
    const superEmails = (SB.superEmails || ['jananimohan44@gmail.com', 'technologiesargus@gmail.com']).map(e => e.toLowerCase());
    db.users.forEach(u => {
      if (u.role === 'super_admin' && u.email) {
        const em = String(u.email).toLowerCase();
        if (!superEmails.includes(em)) superEmails.push(em);
        if (SB.superEmails && !SB.superEmails.includes(em)) SB.superEmails.push(em);
      }
      if (u.email && superEmails.includes(String(u.email).toLowerCase())) {
        u.role = 'super_admin';
        u.companyId = null;
      }
      if (!u.menuOverrides || typeof u.menuOverrides !== 'object') {
        u.menuOverrides = {};
      }
    });
  }
}

function getEffectivePermissionsForUser(uOrCtx) {
  if (!uOrCtx) return [];
  const email = (uOrCtx.email || '').toLowerCase();
  const u = email ? (db.users || []).find(x => (x.email || '').toLowerCase() === email) : (uOrCtx.id ? (db.users || []).find(x => x.id === uOrCtx.id) : null);
  const roleId = (u && u.role) || uOrCtx.role || 'sales_user';
  
  const isPartner = PARTNER_ROLE_IDS.includes(roleId) || (typeof roleId === 'string' && roleId.startsWith('sales_'));
  let roleObj = (db.roles || []).find(r => r.id === roleId);
  if ((!roleObj || !Array.isArray(roleObj.menuPermissions) || roleObj.menuPermissions.length === 0) && isPartner) {
    roleObj = (db.roles || []).find(r => r.id === 'sales_user') || (db.roles || []).find(r => PARTNER_ROLE_IDS.includes(r.id));
  }

  // 1. Base role permissions
  const rolePerms = new Set(roleObj && Array.isArray(roleObj.menuPermissions) && roleObj.menuPermissions.length > 0
    ? roleObj.menuPermissions
    : defaultPermissionsForRole(roleId));

  // The Digital Store page is open to every role that can open the store home (roles saved earlier do not list it)
  if (rolePerms.has('store_home') || rolePerms.has('store_listing')) rolePerms.add('store_digital');

  // 2. User-specific overrides ('allow' | 'deny' | 'inherit')
  const overrides = (u && u.menuOverrides) || (uOrCtx && uOrCtx.menuOverrides) || {};
  const effective = new Set(rolePerms);

  for (const [pageId, state] of Object.entries(overrides)) {
    if (state === 'allow') {
      effective.add(pageId);
    } else if (state === 'deny') {
      // Super admin critical safeguard: can never deny super_access or super_dashboard
      if (roleId === 'super_admin' && (pageId === 'super_access' || pageId === 'super_dashboard')) {
        continue;
      }
      effective.delete(pageId);
    }
  }

  // 2.5 Company-Specific Menu Access (Tenant company restrictions)
  const userCo = (u && u.companyId) || (uOrCtx && uOrCtx.companyId);
  if (userCo && roleId !== 'super_admin') {
    const coObj = companyById(userCo);
    if (coObj) {
      if (Array.isArray(coObj.disabledMenus) && coObj.disabledMenus.length > 0) {
        for (const p of coObj.disabledMenus) {
          effective.delete(p);
        }
      }
      if (Array.isArray(coObj.menuPermissions) && coObj.menuPermissions.length > 0) {
        for (const p of Array.from(effective)) {
          if (!coObj.menuPermissions.includes(p)) {
            effective.delete(p);
          }
        }
      }
    }
  }

  // 3. Global Disabled Menus - HIGHEST PRECEDENCE (Global Disabled > User Overrides > Role Defaults)
  const globalDisabled = Array.isArray(db.globalDisabledMenus) ? db.globalDisabledMenus : [];
  for (const pageId of globalDisabled) {
    // Critical safeguard: never disable super_access or administrative settings for super_admin
    const superSafeguards = ['super_access', 'super_dashboard', 'super_settings', 'admin_settings', 'admin_invoice_profile', 'super_invoice_profile'];
    if (roleId === 'super_admin' && superSafeguards.includes(pageId)) {
      continue;
    }
    effective.delete(pageId);
  }

  // 4. Absolute system safety: Super Admin role ALWAYS has core administrative pages
  if (roleId === 'super_admin') {
    effective.add('super_access');
    effective.add('super_dashboard');
    effective.add('super_settings');
    effective.add('super_invoice_profile');
    effective.delete('admin_invoice_profile');
    effective.delete('admin_settings');
  }

  return Array.from(effective);
}

let db;
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
catch { db = seed(); try { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); } catch(e){} }
if (!Array.isArray(db.quotations)) { db.quotations = []; }
if (!Array.isArray(db.roles)) { db.roles = defaultRoles(); }
if (!Array.isArray(db.globalDisabledMenus)) { db.globalDisabledMenus = []; }
if (!Array.isArray(db.accessPackages)) { db.accessPackages = []; }
if (!Array.isArray(db.email_accounts)) { db.email_accounts = []; }
if (!Array.isArray(db.email_permissions)) { db.email_permissions = []; }
if (!Array.isArray(db.received_emails)) { db.received_emails = []; }
if (!Array.isArray(db.sent_emails)) { db.sent_emails = []; }
ensureRolePermissions();

let lastSyncTime = 0;
let pendingSave = null;
let syncPromise = null;

async function syncFromStorage(force = false) {
  if (!SB.enabled || !SB.admin) return;
  if (!force && (Date.now() - lastSyncTime < 2500)) return;
  if (syncPromise) return syncPromise;

  syncPromise = (async () => {
    try {
      const { data, error } = await SB.admin.storage.from('retail-data').download('db.json');
      if (error && /not found|does not exist|no such/i.test(String(error.message || ''))) {
        try { await uploadDb(JSON.stringify(db, null, 2)); lastSyncTime = Date.now(); persist.ok = true; persist.error = null; persist.at = new Date().toISOString(); }
        catch (e) { persist.ok = false; persist.error = e.message; persist.at = new Date().toISOString(); }
      }
      if (data && !error) {
        const text = await data.text();
        const remoteDb = JSON.parse(text);
        if (remoteDb && Array.isArray(remoteDb.products)) {
          Object.assign(db, remoteDb);
          if (!Array.isArray(db.accessPackages)) { db.accessPackages = []; }
          ensureRolePermissions();
          lastSyncTime = Date.now();
        }
      }
    } catch (err) {
      console.warn('Sync from Supabase storage warning:', err.message);
    } finally {
      syncPromise = null;
    }
  })();
  return syncPromise;
}

/* Where the data really lives on Vercel: one file in Supabase storage. The upload call reports a failure by RETURNING an error (it does not
   throw), which used to be ignored - so a missing bucket meant nothing was ever saved and each server copy kept its own private data. */
const persist = { enabled: !!(SB.enabled && SB.admin), ok: null, error: null, at: null };
async function uploadDb(content) {
  const put = () => SB.admin.storage.from('retail-data').upload('db.json', content, { contentType: 'application/json', upsert: true });
  let r = await put();
  if (r.error && /bucket not found|not found/i.test(String(r.error.message || ''))) {
    await SB.admin.storage.createBucket('retail-data', { public: false }).catch(() => {});   // private bucket for the data file
    r = await put();
  }
  if (r.error) throw new Error(r.error.message || 'upload failed');
}
const save = () => {
  try { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); } catch(e){}
  if (SB.enabled && SB.admin) {
    const content = JSON.stringify(db, null, 2);
    pendingSave = uploadDb(content).then(() => {
      lastSyncTime = Date.now();
      persist.ok = true; persist.error = null; persist.at = new Date().toISOString();
    }).catch(err => {
      persist.ok = false; persist.error = err.message; persist.at = new Date().toISOString();
      console.warn('Failed to persist db to Supabase storage:', err.message);
    });
  }
};

/* versioned migrations (backend/migrations/): additive only, never drop tables */
const { runMigrations } = require('./migrate.cjs');
const MIGRATED = runMigrations(db, save);
if (MIGRATED.length) console.log('Migrations applied:', MIGRATED.join(', '));

/* audit log for important administrative actions (no secrets) */
function audit(req, action, entity, entityId, companyId, summary) {
  db.audit_logs.unshift({ id: 'A-' + Date.now() + Math.floor(Math.random() * 90 + 10), ts: new Date().toISOString(), actor: req.ctx.name, role: req.ctx.role, action, entity, entityId: entityId || '', companyId: companyId || '', summary: summary || '' });
  if (db.audit_logs.length > 500) db.audit_logs.length = 500;
  save();
}
/* server-side pagination helper (?page&limit, defaults 1/50, max 200) */
function pageOf(list, req) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
  const total = list.length;
  return { rows: list.slice((page - 1) * limit, page * limit), total, page, limit };
}
const companyById = id => db.companies.find(x => x.id === id);
const usersOf = cid => db.users.filter(u => u.companyId === cid);
const productsOf = cid => db.products.filter(p => p.companyId === cid);
const ordersOf = cid => db.orders.filter(o => o.companyId === cid);

const app = express();
app.use(cors());
/* Leads CRM webhooks (server/crm/routes.cjs) check an HMAC over the exact bytes the sender signed: keep them */
const keepRawBody = (req, _res, buf) => { const u = String(req.url || ''); if (u.startsWith('/api/crm/webhooks/') || u.startsWith('/api/crm/additional/webhooks/')) req.rawBody = Buffer.from(buf); };
app.use(express.json({ limit: '10mb', verify: keepRawBody }));
// Express 5 leaves req.body undefined when a request has no body (every GET); handlers read req.body.companyId, so give them an object.
app.use((req, _res, next) => { if (req.body === undefined) req.body = {}; next(); });
/* Argus BI as an app in ChatGPT / Claude (MCP, /api/mcp): mounted before the Retail Store's own sign-in and storage steps;
   it checks the person's BI sign-in itself and reads only with their own access (server/mcp/routes.cjs) */
require('../mcp/routes.cjs')(app);
app.use(express.urlencoded({ limit: '10mb', extended: true, verify: keepRawBody }));

/* The Windows installer: always the NEWEST "Argus Business Intelligence" setup (read from the same latest.json the
   installed apps update from). Old download links (/downloads/cncforge-erp-setup.exe, business-intelligence-setup.exe)
   are redirected here in vercel.json, so nobody installs an old version under an old name any more.
   GET /api/desktop/setup        -> 302 to the newest installer
   GET /api/desktop/setup-old    -> 302 to the newest installer for old Windows (8.1, and any 32-bit Windows)
   GET /api/desktop/latest       -> { version, url, notes, oldUrl }                                             */
async function latestDesktop(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const sources = [
    host ? `${proto}://${host}/downloads/latest.json` : '',
    'https://raw.githubusercontent.com/jananimohan-04/with_cnc/main/public/downloads/latest.json',
  ].filter(Boolean);
  for (const src of sources) {
    try {
      const r = await fetch(src, { headers: { 'cache-control': 'no-cache' } });
      if (!r.ok) continue;
      const j = await r.json();
      const p = (j.platforms || {})['windows-x86_64-nsis'] || (j.platforms || {})['windows-x86_64'];
      const old = (j.platforms || {})['windows-i686-nsis'] || (j.platforms || {})['windows-i686'];
      if (p && p.url) return { version: String(j.version || ''), url: String(p.url), notes: String(j.notes || ''), oldUrl: String((old && old.url) || '') };
    } catch { /* try the next source */ }
  }
  return null;
}
app.get('/api/desktop/latest', async (req, res) => {
  const l = await latestDesktop(req);
  res.setHeader('Cache-Control', 'no-store');
  if (!l) return res.status(503).json({ error: 'The latest version could not be found. Please try again in a minute.' });
  res.json(l);
});
app.get('/api/desktop/setup', async (req, res) => {
  const l = await latestDesktop(req);
  res.setHeader('Cache-Control', 'no-store');
  if (!l) return res.redirect(302, 'https://github.com/jananimohan-04/with_cnc/releases/latest');
  res.redirect(302, l.url);
});
app.get('/api/desktop/setup-old', async (req, res) => {
  const l = await latestDesktop(req);
  res.setHeader('Cache-Control', 'no-store');
  if (!l || !l.oldUrl) return res.status(503).type('text/plain').send('The installer for old Windows is not ready yet. Please open this website in Chrome or Edge instead.');
  res.redirect(302, l.oldUrl);
});

// Middleware: keep db synchronized across Vercel serverless instances and ensure saves complete
app.use(async (req, res, next) => {
  if (req.path.startsWith('/api') && req.path !== '/api/health' && req.path !== '/api/config' && !req.path.startsWith('/api/bi-chat/')) {
    const isMutation = ['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method);
    await syncFromStorage(isMutation);
  }
  const origJson = res.json.bind(res);
  const origSend = res.send.bind(res);
  res.json = async function(body) {
    if (pendingSave) {
      try { await pendingSave; } catch(e){}
      pendingSave = null;
    }
    return origJson(body);
  };
  res.send = async function(body) {
    if (pendingSave) {
      try { await pendingSave; } catch(e){}
      pendingSave = null;
    }
    return origSend(body);
  };
  next();
});

/* auth context: Google (Supabase Auth) Bearer token verified server-side;
   falls back to demo headers only when no token is supplied (offline demo) */
/* Roles are kept in Business Intelligence (public.retail_roles); db.roles is a cache of them.
   - read: refreshed from BI at most every 20 s; when BI has none yet, the roles held here are copied into BI once
   - write: every role change made through this API is written to BI as well */
const roleFromBI = x => ({ id: x.id, name: x.name, category: x.category || 'sales_partner', markupPct: Number(x.markup_pct) || 0, requireTerms: !!x.require_terms, terms: x.terms || '', description: x.description || '', isSystem: !!x.is_system, active: x.active !== false, menuPermissions: Array.isArray(x.menu_permissions) ? x.menu_permissions : [], updatedAt: x.updated_at });
const roleToBI = x => ({ id: x.id, name: x.name, category: x.category || 'sales_partner', markup_pct: Math.max(0, Number(x.markupPct) || 0), require_terms: !!x.requireTerms, terms: x.terms || '', description: x.description || '', is_system: !!x.isSystem, active: x.active !== false, menu_permissions: Array.isArray(x.menuPermissions) ? x.menuPermissions : [], updated_at: new Date().toISOString() });
let rolesSyncedAt = 0;
async function syncRolesFromBI() {
  if (!SB.enabled || Date.now() - rolesSyncedAt < 20000) return;
  rolesSyncedAt = Date.now();
  try {
    const { data, error } = await SB.admin.from('retail_roles').select('*');
    if (error) return; // table not created yet: keep working with the roles held here
    if (!data.length) {
      if ((db.roles || []).length) await SB.admin.from('retail_roles').upsert(db.roles.map(roleToBI));
      return;
    }
    db.roles = data.map(roleFromBI);
    ensureRolePermissions();
  } catch (e) { console.warn('Roles sync from BI failed:', e.message); }
}
function pushRolesToBI(list) {
  if (!SB.enabled) return;
  rolesSyncedAt = Date.now();
  Promise.resolve(SB.admin.from('retail_roles').upsert((list || []).map(roleToBI))).then(({ error }) => { if (error) console.warn('Role write to BI failed:', error.message); }).catch(() => {});
}
function deleteRoleFromBI(id) {
  if (!SB.enabled) return;
  rolesSyncedAt = Date.now();
  Promise.resolve(SB.admin.from('retail_roles').delete().eq('id', id)).catch(() => {});
}

/* Business Intelligence is the master for who a person is: every sign-in re-reads their BI record (throttled) and the Retail account follows it
   (role, company, name, mobile, active/inactive, and a suspended company). Retail-only people with no BI record are left alone. */
const biSyncedAt = {};
const BI_USER_COLS = 'full_name, role, status, mobile, retail_role, terms_accepted_at, company_id, companies!company_users_company_id_fkey(company_name, code, status, industry, email, phone, address, city, state, pin, pan, cin, plan, description)';
function retailRoleFromBI(bi) {
  if (bi.role === 'SUPER_ADMIN') return 'super_admin';
  if (bi.role === 'COMPANY_ADMIN') return 'company_admin';
  return ['super_admin', 'company_admin'].includes(bi.retail_role) ? null : (bi.retail_role || null);
}
function retailCompanyFromBI(co) {
  if (!co) return null;
  const coId = co.code || ('C-' + String(co.company_name || 'CO').slice(0, 3).toUpperCase());
  const today = new Date().toISOString().slice(0, 10);
  let rc = companyById(coId);
  if (!rc) {
    rc = { id: coId, code: coId, name: co.company_name, logo: '🏭', industry: co.industry || 'CNC Manufacturing', email: co.email || '', phone: co.phone || '', address: co.address || '', city: co.city || 'Default', state: co.state || '', pin: co.pin || '', gstin: co.code || '', pan: co.pan || '', cin: co.cin || '', description: co.description || '', status: 'active', storeStatus: 'active', plan: co.plan || 'Starter', orders: 0, revenue: 0, products: 0, users: 1, createdAt: today, updatedAt: today, menuPermissions: [], disabledMenus: [] };
    db.companies.unshift(rc);
  } else {
    if (co.company_name) rc.name = co.company_name;
    rc.status = co.status === 'Active' ? 'active' : 'suspended';
  }
  return coId;
}
/* Retail sales partners with their own BI company (companies.partner_of / partner_type / partner_parent_id, set in BI Company Management).
   Their BI login sees only their own company. In the Retail Store they work in the MAIN company's store with the role of their
   partner type, and see only their own orders / quotations / invoices plus those of the partners under them. */
const PARTNER_ROLE_OF = { regional: 'sales_regional_partner', channel: 'sales_channel_partner', referral: 'sales_referral_partner' };
const PARTNER_TYPE_LABEL = { regional: 'Regional Partner', channel: 'Channel Partner', referral: 'Referral Partner' };
const BI_COMPANY_COLS = 'id, company_name, code, status, industry, email, phone, address, city, state, pin, pan, cin, plan, description';
const retailCoIdOf = co => co.code || ('C-' + String(co.company_name || 'CO').slice(0, 3).toUpperCase());
let partnerCache = { at: 0, byId: new Map() };
async function partnerCompanies() {
  if (!SB.enabled || Date.now() - partnerCache.at < 30000) return partnerCache.byId;
  partnerCache.at = Date.now();
  try {
    const { data, error } = await SB.admin.from('companies').select('id, company_name, status, partner_of, partner_type, partner_parent_id').not('partner_of', 'is', null);
    if (!error) partnerCache.byId = new Map((data || []).map(c => [c.id, c]));   // error = migration not applied yet: no partners
  } catch (e) { console.warn('Partner list from BI failed:', e.message); }
  return partnerCache.byId;
}
/* the partner company itself and every partner below it */
function partnerTeamOf(map, id) {
  const team = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of map.values()) if (c.partner_parent_id && team.has(c.partner_parent_id) && !team.has(c.id)) { team.add(c.id); grew = true; }
  }
  return team;
}
/* null = the person's BI company is not a retail partner */
async function partnerTargetFromBI(bi) {
  if (!bi || bi.role === 'SUPER_ADMIN' || !bi.company_id) return null;
  const me = (await partnerCompanies()).get(bi.company_id);
  if (!me || !me.partner_of || !PARTNER_ROLE_OF[me.partner_type]) return null;
  const { data: main } = await SB.admin.from('companies').select(BI_COMPANY_COLS).eq('id', me.partner_of).maybeSingle();
  if (!main) return null;
  return { role: PARTNER_ROLE_OF[me.partner_type], main, mainCoId: retailCoIdOf(main), partnerCompanyId: me.id, partnerCompanyName: me.company_name, partnerType: me.partner_type };
}
const partnerFieldsOf = pt => ({ partnerCompanyId: pt ? pt.partnerCompanyId : null, partnerCompanyName: pt ? pt.partnerCompanyName : null, partnerType: pt ? pt.partnerType : null });

async function syncPersonFromBI(person, email) {
  if (!person || person.role === 'super_admin' || Date.now() - (biSyncedAt[email] || 0) < 30000) return;
  biSyncedAt[email] = Date.now();
  try {
    const { data: bi, error } = await SB.admin.from('company_users').select(BI_USER_COLS).eq('email', email).maybeSingle();
    if (error || !bi) return;   // no BI record (or BI unreachable): keep the Retail account as it is
    const pt = await partnerTargetFromBI(bi);
    const role = pt ? pt.role : retailRoleFromBI(bi);
    const companyActive = (!bi.companies || bi.companies.status === 'Active') && (!pt || pt.main.status === 'Active');
    const wantCo = role === 'super_admin' ? null : pt ? pt.mainCoId : (bi.companies ? retailCoIdOf(bi.companies) : person.companyId);
    const wantCoName = pt ? pt.main.company_name : (bi.companies && bi.companies.company_name);
    const pf = partnerFieldsOf(pt);
    const differs = (p) => (role && (p.role !== role || p.companyId !== wantCo)) || (bi.full_name && p.name !== bi.full_name) || (p.mobile || '') !== (bi.mobile || '')
      || p.active !== (bi.status === 'Active' && companyActive && !!role) || (bi.terms_accepted_at && !p.termsAccepted)
      || Object.keys(pf).some(k => (p[k] || null) !== pf[k])
      || (wantCoName && (!companyById(wantCo) || (companyById(wantCo).name !== wantCoName)));
    if (!differs(person)) return;
    // something must change: take the newest data first, so this save cannot overwrite what another server copy just saved
    await syncFromStorage(true);
    const fresh = (db.users || []).find(x => (x.email || '').toLowerCase() === email) || person;
    let changed = false;
    const set = (k, v) => { if (v !== undefined && fresh[k] !== v) { fresh[k] = v; changed = true; } };
    if (role) {
      set('role', role);
      set('companyId', role === 'super_admin' ? null : retailCompanyFromBI(pt ? pt.main : bi.companies));
    }
    for (const [k, v] of Object.entries(pf)) if ((fresh[k] || null) !== v) { fresh[k] = v; changed = true; }
    if (bi.full_name) set('name', bi.full_name);
    set('mobile', bi.mobile || '');
    set('active', bi.status === 'Active' && companyActive && !!role);   // a BI user with no Retail role has no Retail access
    if (bi.terms_accepted_at && !fresh.termsAccepted) { fresh.termsAccepted = true; fresh.termsAcceptedAt = bi.terms_accepted_at; changed = true; }
    Object.assign(person, fresh);   // this request keeps working with the updated account
    if (changed) save();
  } catch (e) { console.warn('BI sync failed:', e.message); }
}

app.use(async (req, _res, next) => {
  await syncRolesFromBI();
  const h = req.headers['authorization'] || '';
  if (h.startsWith('Bearer ') && SB.enabled) {
    try {
      const u = await SB.authUserFromToken(h.slice(7).trim());
      if (u && u.email) {
        const email = String(u.email).toLowerCase();
        let person = (db.users || []).find(x => (x.email || '').toLowerCase() === email);
        const isSuper = SB.isSuperEmail ? SB.isSuperEmail(email) : (email === SB.superEmail);
        if (!person && isSuper) { // first-login bootstrap for the Super Admin
          person = { id: 'U-' + Date.now(), name: (u.user_metadata && u.user_metadata.full_name) || (email === 'technologiesargus@gmail.com' ? 'ARGUS TECHNOLOGIES' : 'Janani Mohan'), role: 'super_admin', companyId: null, email, active: true, createdAt: new Date().toISOString().slice(0, 10) };
          db.users.unshift(person); save();
        }
        if (person && isSuper && (person.role !== 'super_admin' || !person.active)) {
          person.role = 'super_admin';
          person.companyId = null;
          person.active = true;
          save();
        }
        /* Business Intelligence is the master for people and companies: a BI user with no Retail Store account yet is set up here
           (an admin, or a user that was given a Retail Store role in BI). The company is created from BI's company record when missing. */
        if (!person) {
          try {
            await syncFromStorage(true);   // newest data first: a stale copy must not overwrite newer products when this account is saved
            person = (db.users || []).find(x => (x.email || '').toLowerCase() === email);
            if (person) throw new Error('__exists__');
            const { data: bi } = await SB.admin.from('company_users')
              .select('full_name, role, status, mobile, retail_role, terms_accepted_at, company_id, companies!company_users_company_id_fkey(company_name, code, status, industry, email, phone, address, city, state, pin, pan, cin, plan, description)')
              .eq('email', email).maybeSingle();
            if (bi) {
              // a person of a retail partner company works in the main company's store with the role of the partner type
              const pt = await partnerTargetFromBI(bi);
              const retailRole = pt ? pt.role : bi.role === 'SUPER_ADMIN' ? 'super_admin' : bi.role === 'COMPANY_ADMIN' ? 'company_admin' : (['super_admin', 'company_admin'].includes(bi.retail_role) ? null : (bi.retail_role || null));
              if (retailRole) {
                let coId = null;
                const co = pt ? pt.main : bi.companies;
                if (bi.role !== 'SUPER_ADMIN' && co) coId = retailCompanyFromBI(co);
                person = { id: uid('U-', db.users), name: bi.full_name || (u.user_metadata && u.user_metadata.full_name) || email.split('@')[0], email, mobile: bi.mobile || '', role: retailRole, companyId: coId, termsAccepted: !!bi.terms_accepted_at, termsAcceptedAt: bi.terms_accepted_at || null, termsVersion: '1.0', active: bi.status === 'Active', createdAt: new Date().toISOString().slice(0, 10), source: 'bi', ...partnerFieldsOf(pt) };
                db.users.unshift(person); save();
              }
            }
          } catch (e) { if (e.message !== '__exists__') console.warn('BI user lookup failed:', e.message); }
        }
        if (person && !isSuper) await syncPersonFromBI(person, email);
        const display = (u.user_metadata && (u.user_metadata.full_name || u.user_metadata.name)) || (person && person.name) || email;
        if (person && person.active === false) { req.ctx = { role: 'disabled', companyId: person.companyId, name: display, email, google: true, id: person.id }; return next(); }
        if (person) {
          req.ctx = { role: person.role, companyId: person.companyId, name: display, email, google: true, id: person.id };
          if (person.partnerCompanyId) {
            // a partner sees its own documents and those of the partners under it
            req.ctx.partnerCompanyId = person.partnerCompanyId;
            req.ctx.partnerCompanyName = person.partnerCompanyName || '';
            req.ctx.partnerType = person.partnerType || null;
            req.ctx.partnerTeam = partnerTeamOf(await partnerCompanies(), person.partnerCompanyId);
          }
          return next();
        }
        req.ctx = { role: 'pending', companyId: null, name: display, email, google: true }; return next(); // Google OK, no ERP account yet
      }
    } catch (e) {
      console.warn('Bearer auth error in server middleware:', e.message);
      /* fall through to demo headers */
    }
  }
  /* With Supabase on (production) the role comes only from a verified sign-in. Browser-supplied x-role / x-user-email
     headers are demo-mode only; trusting them let anyone (or a stale browser session) act as Super Admin. */
  if (SB.enabled) {
    req.ctx = { role: 'pending', companyId: null, name: '', email: '', google: false };
    return next();
  }
  const userEmail = (req.headers['x-user-email'] || '').trim().toLowerCase();
  const userId = req.headers['x-user-id'] || '';
  let foundUser = null;
  if (userEmail) {
    foundUser = (db.users || []).find(x => (x.email || '').toLowerCase() === userEmail);
  }
  if (!foundUser && userId) {
    foundUser = (db.users || []).find(x => x.id === userId);
  }

  const isSuper = userEmail && (SB.isSuperEmail ? SB.isSuperEmail(userEmail) : (userEmail === SB.superEmail));
  const role = isSuper ? 'super_admin' : (foundUser ? foundUser.role : (req.headers['x-role'] || 'sales_user'));
  const companyId = isSuper ? null : (foundUser ? (foundUser.role === 'super_admin' ? null : foundUser.companyId) : (req.headers['x-company-id'] || 'C-ARGUS'));
  const name = foundUser ? foundUser.name : (req.headers['x-user-name'] || (isSuper ? (userEmail === 'technologiesargus@gmail.com' ? 'ARGUS TECHNOLOGIES' : 'Janani Mohan') : 'Argus User'));

  req.ctx = { 
    role, 
    companyId, 
    name,
    email: userEmail || (foundUser ? foundUser.email : ''),
    id: foundUser ? foundUser.id : userId
  };
  next();
});
/* platform switches: a company can have the Retail Store (and the BI pages linked to it) or BI itself turned off */
const retailOffFor = (companyId) => { const c = companyId ? (db.companies || []).find(x => x.id === companyId || x.code === companyId) : null; return !!c && c.retailEnabled === false; };
const biOffFor = (companyId) => { const c = companyId ? (db.companies || []).find(x => x.id === companyId || x.code === companyId) : null; return !!c && c.biEnabled === false; };
app.use((req, res, next) => {
  if (req.ctx && req.ctx.role !== 'super_admin' && req.path.startsWith('/api/') && !['/api/health', '/api/config', '/api/me'].includes(req.path)
      && !req.path.startsWith('/api/integrations/erp/') && !req.path.startsWith('/api/retail-sync/') && !req.path.startsWith('/api/quote-confirm/') && req.path !== '/api/quote/send-email' && !req.path.startsWith('/api/adviser-mail/') && !req.path.startsWith('/api/bi-chat/') && !req.path.startsWith('/api/adviser/') && !req.path.startsWith('/api/mail-integration/') && !req.path.startsWith('/api/attendance/')
      && !req.path.startsWith('/api/telecrm/') && !req.path.startsWith('/api/simcalls/') && !req.path.startsWith('/api/crm/') && !req.path.startsWith('/api/whatsapp/')
      && retailOffFor(req.ctx.companyId)) {
    return res.status(403).json({ error: 'The Retail Store is turned off for your company.', code: 'RETAIL_OFF' });
  }
  next();
});
/* pending/disabled Google users may only reach health, config and /api/me */
app.use((req, res, next) => {
  /* the ERP server-to-server calls carry x-erp-api-key (checked by verifyErpServerAuth), not a user sign-in */
  if (req.path.startsWith('/api/integrations/erp/') || req.path === '/api/digital-order-mail' || req.path.startsWith('/api/digital-mail/') || req.path.startsWith('/api/digital-pay/') || req.path.startsWith('/api/adviser/') || req.path.startsWith('/api/quote-confirm/') || req.path === '/api/quote/send-email' || req.path.startsWith('/api/adviser-mail/') || req.path.startsWith('/api/bi-chat/') || req.path.startsWith('/api/mail-integration/') || req.path.startsWith('/api/attendance/')
      /* Tele CRM (provider webhooks + its own sign-in check) and SIM Calls (the phone's SIM key) check access themselves */
      || req.path.startsWith('/api/telecrm/') || req.path.startsWith('/api/simcalls/') || req.path.startsWith('/api/whatsapp/')   /* WhatsApp: checks the BI sign-in and the whatsapp permission itself */
      /* Leads CRM lead capture: signed-in routes check the Leads CRM role themselves; webhooks / OAuth callback verify signatures and state */
      || req.path.startsWith('/api/crm/')) return next();   // the mail route checks the sign-in token itself
  if ((req.ctx.role === 'pending' || req.ctx.role === 'disabled') && req.path.startsWith('/api/') && !['/api/health', '/api/config', '/api/me'].includes(req.path)) {
    return res.status(403).json({ error: req.ctx.role === 'pending' ? 'Account pending approval by your administrator' : 'Account deactivated' });
  }
  next();
});
/* company isolation: non-super users locked to their own company */
function scopeCompany(req, res, next) {
  if (req.ctx.role === 'super_admin') {
    let co = req.query.companyId || (req.body && req.body.companyId);
    if (!co || co === 'all') {
      // no company chosen: work in the company of the product / order / quotation / media the request is about
      const ref = (req.body && (req.body.productId || req.body.pid)) || req.query.productId || (req.params && req.params.id);
      if (ref) {
        const hit = (db.products || []).find(x => x.id === ref) || (db.orders || []).find(x => x.id === ref)
          || (db.quotations || []).find(x => x.id === ref) || (db.product_media || []).find(x => x.id === ref);
        if (hit && hit.companyId) co = hit.companyId;
      }
    }
    req.companyId = (co && co !== 'all') ? co : ((db.companies || []).some(c => c.id === 'C-ARGUS') ? 'C-ARGUS' : ((db.companies || [])[0] || {}).id || 'C-ARGUS');
    return next();
  }
  const q = req.query.companyId || req.body.companyId;
  if (q && q !== req.ctx.companyId) return res.status(403).json({ error: 'Cross-company access denied' });
  req.companyId = req.ctx.companyId;
  next();
}
/* Retail partner companies (see partnerTargetFromBI): the store and their own team's orders / quotations / invoices only.
   Admin pages (users, audit, stats, settings, media, workflow, companies, permissions) and status changes are closed to them. */
const partnerSees = (req, doc) => !req.ctx || !req.ctx.partnerTeam || !!(doc && doc.partnerCompanyId && req.ctx.partnerTeam.has(doc.partnerCompanyId));
const partnerTagsOf = ctx => (ctx && ctx.partnerCompanyId ? { partnerCompanyId: ctx.partnerCompanyId, partnerCompanyName: ctx.partnerCompanyName || '', partnerType: ctx.partnerType || null, placedByEmail: ctx.email || '' } : {});
app.use((req, res, next) => {
  if (!req.ctx || !req.ctx.partnerTeam || !req.path.startsWith('/api/')) return next();
  const p = req.path;
  if (['/api/health', '/api/config', '/api/me'].includes(p) || /^\/api\/(bi-chat|adviser|adviser-mail|quote-confirm|quote|digital-mail|digital-pay|mail-integration)\//.test(p) || p === '/api/digital-order-mail') return next();   // these check the sign-in themselves
  if (req.method === 'GET' && /^\/api\/(products|categories|catalog|settings\/invoice-profile)(\/|$)/.test(p)) return next();
  const m = p.match(/^\/api\/(orders|quotations|invoices)(?:\/([^/]+)(\/.*)?)?$/);
  if (m) {
    const [, kind, rawId, rest] = m;
    if (!rawId) return next();
    let id = rawId;
    try { id = decodeURIComponent(rawId); } catch { return res.status(400).json({ error: 'Bad document number' }); }   // invoice numbers contain "/"   // lists (filtered in the routes) and new orders / quotations
    if ((kind === 'orders' && rest === '/status') || (kind === 'quotations' && !rest && req.method !== 'GET')) {
      return res.status(403).json({ error: 'Only the store admin can change the status of an order or quotation.', code: 'PARTNER_DENIED' });
    }
    const doc = kind === 'orders' ? (db.orders || []).find(x => x.id === id)
      : kind === 'quotations' ? (db.quotations || []).find(x => x.id === id)
      : ((db.orders || []).find(x => x.invoiceNo === id || x.id === id) || (db.quotations || []).find(x => x.invoiceNo === id || x.id === id));
    if (doc && !partnerSees(req, doc)) return res.status(403).json({ error: 'This document belongs to another partner.', code: 'PARTNER_DENIED' });
    return next();
  }
  return res.status(403).json({ error: 'This page is not available to sales partners.', code: 'PARTNER_DENIED' });
});
const ok = (res, data) => res.json({ data });
const isAdmin = req => req.ctx.role === 'company_admin' || req.ctx.role === 'super_admin';
/* --- publishing workflow roles: content_writer prepares, finance approves --- */
const isContentWriter = req => isAdmin(req) || req.ctx.role === 'content_writer';
const isFinance = req => isAdmin(req) || req.ctx.role === 'finance';
const isWorkflowStaff = req => isContentWriter(req) || isFinance(req);

const isSalesUser = req => {
  const r = (req.ctx && req.ctx.role) || '';
  if (r === 'sales_user' || r.startsWith('sales_')) return true;
  const roleObj = (db.roles || []).find(x => x.id === r);
  return !!(roleObj && roleObj.category === 'sales_partner');
};

function applyRolePricing(p, roleId) {
  if (!p || p.price == null) return p;
  const r = (db.roles || []).find(x => x.id === roleId);
  const markupPct = (r && typeof r.markupPct === 'number') ? r.markupPct : 0;
  if (markupPct > 0) {
    const adjustedPrice = Math.round(Number(p.price) * (1 + markupPct / 100));
    return {
      ...p,
      price: adjustedPrice,
      basePrice: p.price,
      appliedMarkupPct: markupPct,
      partnerTier: (r && r.name) || roleId
    };
  }
  return { ...p, basePrice: p.price, appliedMarkupPct: 0, partnerTier: (r && r.name) || null };
}

function attachTierBreakdown(p) {
  if (!p || p.price == null) return p;
  const roles = db.roles || [];
  const regRole = roles.find(r => r.id === 'sales_regional_partner');
  const chanRole = roles.find(r => r.id === 'sales_channel_partner');
  const refRole = roles.find(r => r.id === 'sales_referral_partner');

  const regPct = (regRole && typeof regRole.markupPct === 'number') ? regRole.markupPct : 10;
  const chanPct = (chanRole && typeof chanRole.markupPct === 'number') ? chanRole.markupPct : 15;
  const refPct = (refRole && typeof refRole.markupPct === 'number') ? refRole.markupPct : 5;

  return {
    ...p,
    basePrice: p.price,
    tierPricing: {
      base: p.price,
      regional: Math.round(Number(p.price) * (1 + regPct / 100)),
      channel: Math.round(Number(p.price) * (1 + chanPct / 100)),
      referral: Math.round(Number(p.price) * (1 + refPct / 100)),
      percentages: {
        regional: regPct,
        channel: chanPct,
        referral: refPct
      }
    }
  };
}

function attachProductMedia(p) {
  if (!p) return p;
  const media = (db.product_media || []).filter(m => m.productId === p.id && m.visible !== false)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  return { ...p, media };
}

/* --- product publishing workflow (ERP → Content Writer → Finance → Sales) --- */
const WF = {
  PENDING: 'content_pending',
  IN_PROGRESS: 'content_in_progress',
  SUBMITTED: 'submitted_to_finance',
  REVIEW: 'finance_review',
  RETURNED: 'returned_for_correction',
  PRICED: 'pricing_saved',
  PUBLISHED: 'published'
};
const WF_STAGES = [WF.PENDING, WF.IN_PROGRESS, WF.SUBMITTED, WF.REVIEW, WF.RETURNED, WF.PRICED, WF.PUBLISHED];
const WF_LABELS = {
  content_pending: 'Needs Content',
  content_in_progress: 'In Progress',
  submitted_to_finance: 'Waiting for Finance',
  finance_review: 'Waiting for Finance',
  returned_for_correction: 'Needs Correction',
  pricing_saved: 'Waiting for Finance',
  published: 'Published'
};
/* legacy aliases seen in existing data → canonical stage. Anything unrecognised
   falls back to PENDING so a product can never become un-actionable for every role. */
const WF_STAGE_ALIASES = {
  content_ready: WF.PENDING, pending_content: WF.PENDING, new: WF.PENDING, received: WF.PENDING,
  content: WF.IN_PROGRESS, in_progress: WF.IN_PROGRESS,
  submitted: WF.SUBMITTED, review: WF.REVIEW,
  pricing: WF.PRICED, priced: WF.PRICED,
  approved: WF.PUBLISHED, live: WF.PUBLISHED
};
const normalizeStage = s => (!s ? null : (WF_STAGES.includes(s) ? s : (WF_STAGE_ALIASES[s] || WF.PENDING)));
/* stages where content may still be edited by a Content Writer */
const WF_CONTENT_EDITABLE = [WF.PENDING, WF.IN_PROGRESS, WF.RETURNED];
/* legacy / admin-created products carry no workflow_stage and default based on visibility */
const stageOf = p => normalizeStage(p && (p.workflow_stage || (p.visible ? WF.PUBLISHED : WF.PENDING)));
const isPublishedProduct = p => stageOf(p) === WF.PUBLISHED;
/* the single rule that keeps unpublished workflow products out of the Sales catalog */
const salesVisible = p => p.visible !== false && !p.archived && isPublishedProduct(p);
const wfCounts = list => WF_STAGES.reduce((a, s) => (a[s] = list.filter(p => stageOf(p) === s).length, a), {});
/* append an auditable history entry; `to` of null keeps the current stage */
function pushWorkflow(p, req, action, to, note) {
  const from = p.workflow_stage || null;
  p.workflow_stage = to || from;
  p.workflow_updated_at = new Date().toISOString();
  if (!Array.isArray(p.workflow_history)) p.workflow_history = [];
  p.workflow_history.push({
    id: 'W' + (p.workflow_history.length + 1) + Date.now().toString(36).toUpperCase(),
    action,
    from,
    to: p.workflow_stage,
    stage: WF_LABELS[p.workflow_stage] || p.workflow_stage,
    by: req.ctx.name || '',
    byRole: req.ctx.role,
    companyId: p.companyId,
    ts: new Date().toISOString(),
    note: note ? String(note).slice(0, 1000) : ''
  });
  if (p.workflow_history.length > 120) p.workflow_history.splice(0, p.workflow_history.length - 120);
  return p;
}
/* resolve a workflow product with company isolation + workflow membership checks */
function wfFind(req, res) {
  const p = db.products.find(x => x.id === req.params.id);
  if (!p) { res.status(404).json({ error: 'Product not found' }); return null; }
  const co = req.companyId || req.ctx.companyId;
  if (req.ctx.role !== 'super_admin' && p.companyId !== co) { res.status(403).json({ error: 'Cross-company access denied' }); return null; }
  if (!p.workflow_stage) {
    p.workflow_stage = stageOf(p) || WF.PENDING;
    save();
  }
  return p;
}
const wfGuard = (req, res, roles) => {
  if (!roles(req)) { res.status(403).json({ error: 'Your role is not permitted to perform this action' }); return false; }
  return true;
};
const wfReject = (res, code, error, extra) => res.status(code).json({ error, ...(extra || {}) });
/* collision-free ids (random 4-digit ids used to clash and overwrite each other) */
function uid(prefix, list) {
  let id;
  do { id = prefix + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 1296).toString(36).toUpperCase(); } while (list.some(x => x.id === id));
  return id;
}

/* ---- Digital Store: e-mail the customer their order (product, amount, payment link set in Business Intelligence) ----
   Needs an outgoing mail account on the server: SMTP_HOST, SMTP_PORT (587), SMTP_USER, SMTP_PASS, SMTP_FROM (and optionally SMTP_BCC). */
/* ---- each company links its OWN mail account (stored encrypted; the password never goes back to a browser) ---- */
const MAIL_KEY = require('crypto').createHash('sha256').update('digital-mail:' + (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || 'local')).digest();
const mailEnc = (text) => { const c = require('crypto'); const iv = c.randomBytes(12); const k = c.createCipheriv('aes-256-gcm', MAIL_KEY, iv); const d = Buffer.concat([k.update(String(text), 'utf8'), k.final()]); return [iv, k.getAuthTag(), d].map(b => b.toString('base64')).join('.'); };
const mailDec = (blob) => { const c = require('crypto'); const [iv, tag, d] = String(blob).split('.').map(x => Buffer.from(x, 'base64')); const k = c.createDecipheriv('aes-256-gcm', MAIL_KEY, iv); k.setAuthTag(tag); return Buffer.concat([k.update(d), k.final()]).toString('utf8'); };
function mailProblem(e) {
  const m = String((e && e.message) || e || '');
  if ((e && (e.code === 'EAUTH' || e.responseCode === 535)) || /invalid login|authentication|username and password|535/i.test(m)) return 'The mail provider did not accept the sign-in. Check the e-mail address and the app password (Gmail needs an App Password, not your normal password).';
  if (e && /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNECTION|ESOCKET/.test(String(e.code || m))) return 'Could not reach the mail server. Check the server name and port.';
  return m.slice(0, 250) || 'The mail account could not be used.';
}
const mailTransport = (cfg) => require('nodemailer').createTransport({ host: cfg.host, port: cfg.port, secure: cfg.port === 465, auth: { user: cfg.user, pass: cfg.pass }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000 });
async function loadMailCfg(companyId) {
  const { data } = await SB.admin.from('digital_store_mail').select('*').eq('company_id', companyId).maybeSingle();
  if (data && data.smtp_pass_enc) {
    try { return { host: data.smtp_host, port: Number(data.smtp_port) || 587, user: data.smtp_user, pass: mailDec(data.smtp_pass_enc), fromName: data.from_name || '', bcc: data.bcc || '', own: true }; } catch { /* unreadable: treated as not linked */ }
  }
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {   // optional server-wide fallback
    return { host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), user: process.env.SMTP_USER, pass: process.env.SMTP_PASS, fromName: '', bcc: process.env.SMTP_BCC || '', own: false };
  }
  return null;
}
/* only an administrator of the company may link or change its mail account */
async function mailAdminFor(req, res) {
  if (!SB.enabled) { res.status(503).json({ ok: false, error: 'The server is not connected to the database.' }); return null; }
  const h = String(req.headers.authorization || '');
  const user = h.startsWith('Bearer ') ? await SB.authUserFromToken(h.slice(7).trim()) : null;
  if (!user) { res.status(401).json({ ok: false, error: 'Please sign in again.' }); return null; }
  const { data: bi } = await SB.admin.from('company_users').select('role, status, company_id').eq('email', String(user.email || '').toLowerCase()).maybeSingle();
  const role = String((bi && bi.role) || '').toUpperCase();
  if (!bi || bi.status !== 'Active' || !['SUPER_ADMIN', 'COMPANY_ADMIN'].includes(role)) { res.status(403).json({ ok: false, error: 'Only an administrator can set up the company e-mail.' }); return null; }
  const wanted = String((req.body || {}).company_id || '');
  const companyId = role === 'SUPER_ADMIN' ? (wanted || bi.company_id) : bi.company_id;
  if (!companyId) { res.status(400).json({ ok: false, error: 'Choose a company first.' }); return null; }
  return { user, companyId };
}
app.post('/api/digital-mail/status', async (req, res) => {
  try {
    const a = await mailAdminFor(req, res); if (!a) return;
    const { data } = await SB.admin.from('digital_store_mail').select('provider, smtp_host, smtp_port, smtp_user, from_name, bcc, verified_at, last_error').eq('company_id', a.companyId).maybeSingle();
    res.json({ ok: true, configured: !!data, mail: data || null, fallback: !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) });
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); }
});
app.post('/api/digital-mail/save', async (req, res) => {
  try {
    const a = await mailAdminFor(req, res); if (!a) return;
    const b = req.body || {};
    const host = String(b.host || '').trim(), user = String(b.user || '').trim(), port = Number(b.port) || 587;
    let pass = String(b.pass || '').replace(/\s+/g, '');   // app passwords are often shown with spaces
    if (!host || /\s/.test(host)) return res.status(400).json({ ok: false, error: 'Enter the mail server name (for example smtp.gmail.com).' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(user)) return res.status(400).json({ ok: false, error: 'Enter the e-mail address you want to send from.' });
    if (!pass) {   // blank = keep the saved password
      const old = await loadMailCfg(a.companyId);
      if (old && old.own && old.user === user) pass = old.pass;
    }
    if (!pass) return res.status(400).json({ ok: false, error: 'Enter the app password.' });
    try { await mailTransport({ host, port, user, pass }).verify(); }   // prove the sign-in works before saving it
    catch (e) { return res.status(400).json({ ok: false, error: mailProblem(e) }); }
    const row = { company_id: a.companyId, provider: String(b.provider || '').slice(0, 30) || null, smtp_host: host, smtp_port: port, smtp_user: user, smtp_pass_enc: mailEnc(pass),
      from_name: String(b.from_name || '').trim().slice(0, 80) || null, bcc: String(b.bcc || '').trim().slice(0, 120) || null, verified_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() };
    const { error } = await SB.admin.from('digital_store_mail').upsert(row, { onConflict: 'company_id' });
    if (error) return res.status(500).json({ ok: false, error: /digital_store_mail/.test(error.message) ? 'Apply database migration 20261110030000_digital_store_mail_accounts.sql first.' : error.message });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, error: mailProblem(e) }); }
});
app.post('/api/digital-mail/test', async (req, res) => {
  try {
    const a = await mailAdminFor(req, res); if (!a) return;
    const to = String((req.body || {}).to || a.user.email || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return res.status(400).json({ ok: false, error: 'Enter an e-mail address to send the test to.' });
    const cfg = await loadMailCfg(a.companyId);
    if (!cfg) return res.status(400).json({ ok: false, error: 'Link the e-mail account first.' });
    try {
      await mailTransport(cfg).sendMail({ from: `"${cfg.fromName || 'Digital Store'}" <${cfg.user}>`, to, subject: 'Test e-mail from your Digital Store', text: 'This is a test. Your Digital Store can now e-mail order confirmations to customers from this address.',
        html: '<div style="font-family:Segoe UI,Arial,sans-serif"><h3 style="color:#ea580c">It works ✅</h3><p>Your Digital Store can now e-mail order confirmations to customers from this address.</p></div>' });
    } catch (e) { return res.status(502).json({ ok: false, error: mailProblem(e) }); }
    res.json({ ok: true, to });
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); }
});
app.post('/api/digital-mail/remove', async (req, res) => {
  try {
    const a = await mailAdminFor(req, res); if (!a) return;
    await SB.admin.from('digital_store_mail').delete().eq('company_id', a.companyId);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); }
});

/* ---- Adviser e-mail: each person links their OWN account (inside the Adviser) and sends the e-mails the AI drafts ----
   The password is stored encrypted (same key as the Digital Store mail) and never goes back to a browser. Nothing is sent
   unless the person presses Send on the draft. */
async function adviserMailUser(req, res) {
  if (!SB.enabled) { res.status(503).json({ ok: false, error: 'The server is not connected to the database.' }); return null; }
  const h = String(req.headers.authorization || '');
  const user = h.startsWith('Bearer ') ? await SB.authUserFromToken(h.slice(7).trim()) : null;
  if (!user || !user.id) { res.status(401).json({ ok: false, error: 'Please sign in again.' }); return null; }
  const { data: rows } = await SB.admin.from('company_users').select('id, company_id, role, status, full_name').eq('email', String(user.email || '').toLowerCase()).limit(5);
  const bi = (rows || []).find((r) => r.status === 'Active') || (rows || [])[0];
  // the platform owner may have no company user row of their own: they act in the company they have open
  const owner = SB.isSuperEmail ? SB.isSuperEmail(String(user.email || '').toLowerCase()) : false;
  if (!bi && owner) {
    const co = String((req.body && req.body.company_id) || '');
    return { user, name: (user.user_metadata && user.user_metadata.full_name) || '', mailUser: { userId: user.id, name: (user.user_metadata && user.user_metadata.full_name) || '', companyId: /^[0-9a-f-]{36}$/i.test(co) ? co : null, isSuper: true, isAdmin: true } };
  }
  if (!bi || bi.status !== 'Active') { res.status(403).json({ ok: false, error: 'Your account is not active.' }); return null; }
  const role = String(bi.role || '').toUpperCase();
  return { user, name: bi.full_name || '', mailUser: { userId: bi.id, name: bi.full_name || '', companyId: bi.company_id, isSuper: role === 'SUPER_ADMIN', isAdmin: role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN' } };
}
const adviserMailMissing = (e) => /adviser_user_mail/.test(String((e && e.message) || e || '')) ? 'Apply database migration 20261114000000_adviser_user_mail.sql first.' : null;
async function adviserMailCfg(userId) {
  const { data, error } = await SB.admin.from('adviser_user_mail').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!data || !data.smtp_pass_enc) return null;
  try { return { host: data.smtp_host, port: Number(data.smtp_port) || 587, user: data.smtp_user, pass: mailDec(data.smtp_pass_enc), fromName: data.from_name || '', provider: data.provider || '' }; } catch { return null; }
}
app.post('/api/adviser-mail/status', async (req, res) => {
  try {
    const a = await adviserMailUser(req, res); if (!a) return;
    const { data, error } = await SB.admin.from('adviser_user_mail').select('provider, smtp_host, smtp_port, smtp_user, from_name, verified_at, last_error').eq('user_id', a.user.id).maybeSingle();
    // mail IDs connected on the Email Integration page work here too: nothing to connect a second time
    const mailboxes = mailHub.sendersFor(a.mailUser, req.body && req.body.company_id).map((m) => ({ id: m.id, email: m.email, name: m.from_name || a.name || '' }));
    if (error && !mailboxes.length) return res.status(500).json({ ok: false, error: adviserMailMissing(error) || error.message });
    res.json({ ok: true, connected: !!data || mailboxes.length > 0, mail: data || null, mailboxes, suggestedName: a.name });
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); }
});
app.post('/api/adviser-mail/save', async (req, res) => {
  try {
    const a = await adviserMailUser(req, res); if (!a) return;
    const b = req.body || {};
    const host = String(b.host || '').trim(), user = String(b.user || '').trim(), port = Number(b.port) || 587;
    let pass = String(b.pass || '').replace(/\s+/g, '');   // app passwords are often shown with spaces
    if (!host || /\s/.test(host)) return res.status(400).json({ ok: false, error: 'Enter the mail server name (for example smtp.gmail.com).' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(user)) return res.status(400).json({ ok: false, error: 'Enter the e-mail address you want to send from.' });
    if (!pass) { const old = await adviserMailCfg(a.user.id).catch(() => null); if (old && old.user === user) pass = old.pass; }
    if (!pass) return res.status(400).json({ ok: false, error: 'Enter the app password.' });
    try { await mailTransport({ host, port, user, pass }).verify(); }   // prove the sign-in works before saving it
    catch (e) { return res.status(400).json({ ok: false, error: mailProblem(e) }); }
    const row = { user_id: a.user.id, email_owner: String(a.user.email || '').toLowerCase(), provider: String(b.provider || '').slice(0, 30) || null, smtp_host: host, smtp_port: port, smtp_user: user,
      smtp_pass_enc: mailEnc(pass), from_name: String(b.from_name || a.name || '').trim().slice(0, 80) || null, verified_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() };
    const { error } = await SB.admin.from('adviser_user_mail').upsert(row, { onConflict: 'user_id' });
    if (error) return res.status(500).json({ ok: false, error: adviserMailMissing(error) || error.message });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, error: mailProblem(e) }); }
});
app.post('/api/adviser-mail/remove', async (req, res) => {
  try {
    const a = await adviserMailUser(req, res); if (!a) return;
    await SB.admin.from('adviser_user_mail').delete().eq('user_id', a.user.id);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); }
});
const adviserMailHits = new Map();   // person -> send times (a small limit against mistakes / runaway use)
// Mount enterprise multi-mailbox integration handler
const mailHub = require('./mailIntegrationHandler.cjs')({ app, SB, db, save, mailEnc, mailDec, mailTransport, mailProblem, uid });
require('./attendanceHandler.cjs')({ app, SB, db, save, uid });
// AI Attendance pages (src/attendance/v2) on /api/attendance/v1: they check the sign-in token themselves (see the two path lists above)
require('./attendanceV1.cjs')({ app, SB, db, save });

/* ---- Quotation e-mail (Send to Client): the PDF goes as an attachment from the signed-in person's OWN mail ----
   Only from a mailbox this person may use in their own company: the mail they linked in the Assistant, or a mail ID of
   their company on the Email Integration page (the one given to them first). Never another company's mailbox. */
app.post('/api/quote/send-email', async (req, res) => {
  try {
    const a = await adviserMailUser(req, res); if (!a) return;
    const b = req.body || {};
    const list = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/)).map((x) => String(x || '').trim()).filter(Boolean);
    const clean = (str) => { const m = /<([^>]+)>/.exec(str); return (m && m[1] ? m[1] : str).trim(); };
    const isMail = (em) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em);
    const to = [...new Set(list(b.to).map(clean))], cc = [...new Set(list(b.cc).map(clean))].filter((x) => !to.includes(x));
    const bad = [...to, ...cc].filter((x) => !isMail(x));
    if (!to.length) return res.status(400).json({ ok: false, error: 'Please choose at least one customer e-mail address (To).' });
    if (bad.length) return res.status(400).json({ ok: false, error: 'These addresses do not look right: ' + bad.join(', ') });
    if (to.length + cc.length > 20) return res.status(400).json({ ok: false, error: 'At most 20 people per e-mail.' });

    const senderName = String(b.companyName || b.orgName || a.name || '').trim().slice(0, 120);
    const subject = String(b.subject || ('Quotation from ' + (senderName || 'us'))).trim().slice(0, 300);
    const body = String(b.message || '').trim().slice(0, 30000) || 'Please find our quotation attached.';
    const filename = String(b.pdfFilename || 'Quotation.pdf').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 150);
    // noAttachment: a plain message (bulk e-mail to companies / CRM leads); otherwise the document's PDF is required
    const raw = String(b.pdfBase64 || '').replace(/^data:[^,]*,/, '');
    if (!raw && b.noAttachment !== true) return res.status(400).json({ ok: false, error: 'The quotation PDF is missing. Wait for the preview, then send again.' });
    if (b.noAttachment === true && !String(b.message || '').trim()) return res.status(400).json({ ok: false, error: 'Type the message.' });
    const pdf = raw ? Buffer.from(raw, 'base64') : null;
    if (pdf && pdf.length > 8 * 1024 * 1024) return res.status(400).json({ ok: false, error: 'The quotation PDF is too big to send (more than 8 MB).' });
    const attachments = pdf ? [{ filename: /\.pdf$/i.test(filename) ? filename : filename + '.pdf', content: pdf, contentType: 'application/pdf' }] : [];
    // files: Library images / videos shared by e-mail (each { filename, base64, contentType }), at most 8 MB together
    let fileBytes = 0;
    for (const f of Array.isArray(b.files) ? b.files.slice(0, 10) : []) {
      const data = String((f && f.base64) || '').replace(/^data:[^,]*,/, '');
      if (!data) continue;
      const buf = Buffer.from(data, 'base64');
      fileBytes += buf.length;
      if (fileBytes > 8 * 1024 * 1024) return res.status(400).json({ ok: false, error: 'The attached files are too big together (more than 8 MB).' });
      const name = String((f && f.filename) || 'file').replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 150) || 'file';
      attachments.push({ filename: name, content: buf, contentType: String((f && f.contentType) || 'application/octet-stream').slice(0, 100) });
    }

    const now = Date.now();
    const hits = (adviserMailHits.get(a.user.id) || []).filter((t) => now - t < 3600000);
    if (hits.length >= 60) return res.status(429).json({ ok: false, error: 'You have sent many e-mails in the last hour. Please wait a little.' });

    // 1) a mail ID of the company that this person may send from (Email Integration page): it also keeps the Sent log
    const boxes = mailHub.sendersFor(a.mailUser, b.company_id);
    const chosen = b.account_id ? boxes.find((m) => m.id === b.account_id) : null;
    if (b.account_id && !chosen) return res.status(400).json({ ok: false, error: 'This mail ID is no longer available to you. Choose another one to send from.' });
    // 2) otherwise the person's own mail linked in the Assistant
    let cfg = null;
    if (!chosen && !boxes.length) { try { cfg = await adviserMailCfg(a.user.id); } catch { cfg = null; } }
    const mailbox = chosen || boxes[0] || null;
    if (!mailbox && !cfg) {
      return res.status(200).json({ ok: false, needConnect: true, error: 'No e-mail is connected for you yet. Add your mail ID on the Email Integration page (or link it in the Assistant), or use Gmail / Outlook below.' });
    }
    try {
      if (mailbox) {
        const sent = await mailHub.sendFrom(mailbox, a.mailUser, { to, cc, subject, body, attachments });
        hits.push(now); adviserMailHits.set(a.user.id, hits);
        return res.json({ ok: true, success: true, from: mailbox.email, to, cc, messageId: sent && sent.message_id });
      }
      const html = '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.6;color:#1e293b">' + escHtml(body).replace(/\n/g, '<br>') + '</div>';
      const fromName = String(cfg.fromName || senderName || '').replace(/["\r\n]/g, '');
      const info = await mailTransport(cfg).sendMail({ from: fromName ? `"${fromName}" <${cfg.user}>` : cfg.user, to: to.join(', '), cc: cc.length ? cc.join(', ') : undefined, subject, text: body, html, attachments });
      hits.push(now); adviserMailHits.set(a.user.id, hits);
      return res.json({ ok: true, success: true, from: cfg.user, to, cc, messageId: info && info.messageId });
    } catch (e) {
      return res.status(502).json({ ok: false, error: mailProblem(e) });
    }
  } catch (err) {
    console.error('Error in /api/quote/send-email:', err);
    return res.status(500).json({ ok: false, error: (typeof mailProblem === 'function' ? mailProblem(err) : null) || String(err.message || err) });
  }
});


app.post('/api/adviser-mail/send', async (req, res) => {
  try {
    const a = await adviserMailUser(req, res); if (!a) return;
    const b = req.body || {};
    const list = (v) => String(v || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
    const to = list(b.to), cc = list(b.cc);
    const bad = [...to, ...cc].filter((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    if (!to.length) return res.status(400).json({ ok: false, error: 'Enter who the e-mail goes to.' });
    if (bad.length) return res.status(400).json({ ok: false, error: 'These addresses do not look right: ' + bad.join(', ') });
    if (to.length + cc.length > 20) return res.status(400).json({ ok: false, error: 'At most 20 people per e-mail.' });
    const subject = String(b.subject || '').trim().slice(0, 200);
    const body = String(b.body || '').trim().slice(0, 20000);
    if (!subject || !body) return res.status(400).json({ ok: false, error: 'The e-mail needs a subject and a message.' });
    // invoice / quotation PDFs made in the browser (base64), at most 5 files and about 8 MB together
    const attachments = (Array.isArray(b.attachments) ? b.attachments : []).slice(0, 5).map((f) => ({
      filename: String((f && f.name) || 'file.pdf').replace(/[\\/\r\n"]/g, '_').slice(0, 150),
      content: Buffer.from(String((f && f.data) || ''), 'base64'),
      contentType: /^[\w.+-]+\/[\w.+-]+$/.test(String((f && f.type) || '')) ? f.type : undefined,
    })).filter((f) => f.content.length > 0);
    if (attachments.reduce((t, f) => t + f.content.length, 0) > 8 * 1024 * 1024) return res.status(400).json({ ok: false, error: 'The attached files are too big to send (more than 8 MB together).' });
    const now = Date.now();
    const hits = (adviserMailHits.get(a.user.id) || []).filter((t) => now - t < 3600000);
    if (hits.length >= 60) return res.status(429).json({ ok: false, error: 'You have sent many e-mails in the last hour. Please wait a little.' });
    const boxes = mailHub.sendersFor(a.mailUser, b.company_id);
    const chosen = b.account_id ? boxes.find((m) => m.id === b.account_id) : null;
    if (b.account_id && !chosen) return res.status(400).json({ ok: false, error: 'This mail ID is no longer available to you. Choose another one to send from.' });
    let cfg = null;
    if (!chosen) { try { cfg = await adviserMailCfg(a.user.id); } catch (e) { if (!boxes.length) return res.status(500).json({ ok: false, error: adviserMailMissing(e) || String(e.message || e) }); } }
    const mailbox = chosen || (cfg ? null : boxes[0]);
    if (mailbox) {
      try {
        const sent = await mailHub.sendFrom(mailbox, a.mailUser, { to, cc, subject, body, attachments: attachments.length ? attachments : undefined, ai: true });
        hits.push(now); adviserMailHits.set(a.user.id, hits);
        return res.json({ ok: true, to, cc, from: mailbox.email, messageId: sent.message_id });
      } catch (e) { return res.status(502).json({ ok: false, error: mailProblem(e) }); }
    }
    if (!cfg) return res.status(400).json({ ok: false, error: 'Connect your e-mail first.', needConnect: true });
    const html = '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.55;color:#1e293b">' + escHtml(body).replace(/\n/g, '<br>') + '</div>';
    try {
      const info = await mailTransport(cfg).sendMail({ from: cfg.fromName ? `"${cfg.fromName.replace(/"/g, '')}" <${cfg.user}>` : cfg.user, to: to.join(', '), cc: cc.length ? cc.join(', ') : undefined, subject, text: body, html, attachments: attachments.length ? attachments : undefined });
      hits.push(now); adviserMailHits.set(a.user.id, hits);
      res.json({ ok: true, to, cc, messageId: info && info.messageId });
    } catch (e) {
      await SB.admin.from('adviser_user_mail').update({ last_error: mailProblem(e) }).eq('user_id', a.user.id);
      res.status(502).json({ ok: false, error: mailProblem(e) });
    }
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); }
});

const escHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '\u20B9' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
/* ---- each company links its OWN Razorpay account; payment links are created with it ---- */
async function loadPayCfg(biCompanyId) {
  try {
    const { data } = await SB.admin.from('digital_store_payment').select('*').eq('company_id', biCompanyId).maybeSingle();
    if (data && data.key_secret_enc) return { keyId: data.key_id, secret: mailDec(data.key_secret_enc) };
  } catch { /* not linked */ }
  return null;
}
const rzpAuth = (c) => 'Basic ' + Buffer.from(c.keyId + ':' + c.secret).toString('base64');
function rzpProblem(j, status) {
  const d = j && j.error && (j.error.description || j.error.reason);
  if (status === 401) return 'Razorpay did not accept these keys. Check the Key ID and Key Secret (and that they are from the same mode, Test or Live).';
  return d ? 'Razorpay: ' + String(d).slice(0, 200) : 'Razorpay could not be reached (' + status + ').';
}
async function rzpCall(cfg, method, path, body) {
  const resp = await fetch('https://api.razorpay.com/v1' + path, { method, headers: { Authorization: rzpAuth(cfg), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, j };
}
/* a payment link for an amount: the company's Razorpay if linked, otherwise its fixed link from Digital Store setup */
/* every Razorpay link made for a quotation / invoice is noted, so a payment on it can be put on that document (syncRzpPayments) */
function notePayLink(docRef, linkId, url, amount) {
  if (!docRef || !docRef.id || !linkId) return;
  db.payLinks = db.payLinks || [];
  db.payLinks.unshift({ id: linkId, url, type: docRef.type === 'order' ? 'order' : 'quotation', docId: docRef.id, companyId: docRef.companyId || null, amount: r2(amount), createdAt: new Date().toISOString() });
  if (db.payLinks.length > 5000) db.payLinks.length = 5000;
  save();
}
async function getPayLink({ biCompanyId, amount, ref, name, email, phone, desc, req, docRef }) {
  const amt = r2(amount);
  const manual = await payLinkFor(biCompanyId, amt, ref);
  const cfg = await loadPayCfg(biCompanyId);
  if (!cfg || !(amt >= 1)) return { link: manual.link, note: manual.note, source: manual.link ? 'manual' : '', error: cfg ? '' : '' };
  const digits = String(phone || '').replace(/\D/g, '');
  const contact = digits.length === 10 ? '+91' + digits : (digits.length > 10 && digits.length <= 15 ? '+' + digits : '');
  const base = publicBase(req);
  const body = { amount: Math.round(amt * 100), currency: 'INR', accept_partial: false, reference_id: (String(ref).replace(/[^\w-]/g, '').slice(0, 28) + '-' + Date.now().toString(36)).slice(0, 40),
    description: String(desc || ('Payment ' + ref)).slice(0, 200), customer: { name: String(name || '').slice(0, 60) || undefined, email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || '')) ? String(email) : undefined, contact: contact || undefined },
    notify: { sms: false, email: false }, reminder_enable: false };
  if (/^https:\/\//.test(base)) { body.callback_url = base; body.callback_method = 'get'; }
  try {
    const out = await rzpCall(cfg, 'POST', '/payment_links', body);
    if (out.ok && out.j.short_url) { notePayLink(docRef, out.j.id, out.j.short_url, amt); return { link: out.j.short_url, linkId: out.j.id, note: manual.note, source: 'razorpay', error: '' }; }
    return { link: manual.link, note: manual.note, source: manual.link ? 'manual' : '', error: rzpProblem(out.j, out.status) };
  } catch (e) { return { link: manual.link, note: manual.note, source: manual.link ? 'manual' : '', error: 'Razorpay could not be reached.' }; }
}
/* Payments made on the Razorpay links: read from Razorpay and recorded on the quotation / invoice they were made for
   (mode "Razorpay", reference = the Razorpay payment id, so each payment is recorded once). At most once a minute per company. */
const rzpSyncAt = {};
async function syncRzpPayments(biCompanyId, force) {
  if (!SB.enabled || !biCompanyId) return null;
  if (!force && Date.now() - (rzpSyncAt[biCompanyId] || 0) < 60000) return null;
  rzpSyncAt[biCompanyId] = Date.now();
  const cfg = await loadPayCfg(biCompanyId);
  if (!cfg) return { configured: false, links: [] };
  let out;
  try { out = await rzpCall(cfg, 'GET', '/payment_links'); } catch { return { configured: true, links: [], error: 'Razorpay could not be reached.' }; }
  if (!out.ok) return { configured: true, links: [], error: rzpProblem(out.j, out.status) };
  const links = Array.isArray(out.j.payment_links) ? out.j.payment_links : [];
  let changed = false;
  for (const l of links) {
    const reg = (db.payLinks || []).find(x => x.id === l.id);
    if (!reg || !Array.isArray(l.payments)) continue;
    let doc = reg.type === 'order' ? (db.orders || []).find(o => o.id === reg.docId) : (db.quotations || []).find(q => q.id === reg.docId);
    if (doc && reg.type === 'quotation' && doc.orderId) doc = (db.orders || []).find(o => o.id === doc.orderId) || doc;   // the invoice lives on the order
    if (!doc) continue;
    for (const pm of l.payments) {
      if (pm.status !== 'captured' || !pm.payment_id) continue;
      doc.payments = doc.payments || [];
      if (doc.payments.some(x => x.utr === pm.payment_id)) continue;
      doc.payments.push({
        id: uid('PAY-', doc.payments), amount: r2((Number(pm.amount) || 0) / 100),
        date: new Date((Number(pm.created_at) || Date.now() / 1000) * 1000).toISOString().slice(0, 10),
        mode: 'Razorpay' + (pm.method ? ' (' + String(pm.method).toUpperCase() + ')' : ''), utr: pm.payment_id,
        note: 'Paid online with the payment link ' + (l.short_url || ''), proof: '', recordedBy: 'Razorpay', recordedAt: new Date().toISOString()
      });
      changed = true;
    }
  }
  if (changed) save();
  return { configured: true, links };
}
/* the Retail lists call this so online payments show up without anyone recording them */
async function syncRzpForRetail(retailCompanyId) {
  if (!retailCompanyId || !SB.enabled) return;
  try { const co = await biCompanyOf(retailCompanyId); if (co) await syncRzpPayments(co.id); } catch {}
}
/* Business Intelligence > Digital Store > Payment: every payment link and what was paid on it */
app.post('/api/digital-pay/payments', async (req, res) => {
  try {
    const a = await mailAdminFor(req, res); if (!a) return;
    const r = await syncRzpPayments(a.companyId, true);
    if (!r || !r.configured) return res.json({ ok: true, configured: false, rows: [], summary: null });
    if (r.error) return res.status(502).json({ ok: false, error: r.error });
    const docNo = (reg) => {
      if (!reg) return '';
      if (reg.type === 'order') { const o = (db.orders || []).find(x => x.id === reg.docId); return o ? (o.invoiceNo || o.id) : reg.docId; }
      const q = (db.quotations || []).find(x => x.id === reg.docId);
      return q ? (q.invoiceNo ? q.invoiceNo + ' (quotation ' + q.id + ')' : 'Quotation ' + q.id) : reg.docId;
    };
    const rows = r.links.map(l => {
      const reg = (db.payLinks || []).find(x => x.id === l.id);
      const paid = (Array.isArray(l.payments) ? l.payments : []).filter(p => p.status === 'captured');
      return {
        id: l.id, url: l.short_url, status: l.status, amount: r2((Number(l.amount) || 0) / 100), amountPaid: r2((Number(l.amount_paid) || 0) / 100),
        document: docNo(reg) || l.description || l.reference_id || '', customer: (l.customer && (l.customer.name || l.customer.email || l.customer.contact)) || '',
        createdAt: l.created_at ? new Date(l.created_at * 1000).toISOString() : null,
        payments: paid.map(p => ({ id: p.payment_id, amount: r2((Number(p.amount) || 0) / 100), method: p.method || '', at: p.created_at ? new Date(p.created_at * 1000).toISOString() : null })),
      };
    }).sort((x, y) => String(y.createdAt || '').localeCompare(String(x.createdAt || '')));
    const paidRows = rows.filter(x => x.amountPaid > 0);
    res.json({ ok: true, configured: true, rows, summary: {
      links: rows.length, paid: paidRows.length, received: r2(paidRows.reduce((s2, x) => s2 + x.amountPaid, 0)),
      waiting: rows.filter(x => x.status === 'created' || x.status === 'partially_paid').length,
      waitingAmount: r2(rows.filter(x => x.status === 'created' || x.status === 'partially_paid').reduce((s2, x) => s2 + (x.amount - x.amountPaid), 0)),
    } });
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); }
});
/* "With payment link" when a quotation / invoice is sent (WhatsApp or e-mail): a link for the amount, made with the
   company's own Razorpay account. The same document and amount gives the same link again (found by its reference), so
   opening the window twice never makes two links a customer could pay twice. The company's fixed link is used only
   when no Razorpay account is linked. Any active person of the company may ask; the money always goes to the company. */
app.post('/api/digital-pay/link', async (req, res) => {
  try {
    const a = await adviserMailUser(req, res); if (!a) return;
    const b = req.body || {};
    const wanted = String(b.company_id || '');
    const companyId = a.mailUser.isSuper ? (wanted || a.mailUser.companyId) : a.mailUser.companyId;
    if (!companyId) return res.status(400).json({ ok: false, error: 'Choose a company first.' });
    if (wanted && wanted !== companyId) return res.status(403).json({ ok: false, error: 'This document belongs to another company.' });
    const amount = r2(Number(b.amount));
    if (!(amount >= 1) || amount > 100000000) return res.status(400).json({ ok: false, error: 'Enter an amount of at least \u20B91.' });
    const kind = String(b.kind || 'Invoice').trim().slice(0, 40), docNo = String(b.doc_no || '').trim().slice(0, 60);
    const cfg = await loadPayCfg(companyId);
    if (!cfg) {
      const manual = await payLinkFor(companyId, amount, docNo);
      if (manual.link) return res.json({ ok: true, link: manual.link, amount, source: 'manual' });
      return res.status(400).json({ ok: false, code: 'NOT_LINKED', error: 'No Razorpay account is linked for this company yet. Link it in Digital Store \u2192 Payment, then try again.' });
    }
    const ref = 'bi' + require('crypto').createHash('sha256').update([companyId, kind.toLowerCase(), docNo.toLowerCase(), amount].join('|')).digest('hex').slice(0, 24);
    let again = false;
    if (docNo) {
      const old = await rzpCall(cfg, 'GET', '/payment_links?reference_id=' + ref);
      const list = old.ok && Array.isArray(old.j.payment_links) ? old.j.payment_links.filter((l) => l.reference_id === ref) : [];
      if (list.some((l) => l.status === 'paid')) return res.status(409).json({ ok: false, code: 'PAID', error: `${kind} ${docNo} is already paid with its payment link. Send it without a link.` });
      const open = list.find((l) => l.status === 'created' && l.short_url);
      if (open) return res.json({ ok: true, link: open.short_url, amount, source: 'razorpay', test: cfg.keyId.startsWith('rzp_test_') });
      if (list.length) again = true;   // expired or cancelled: a reference is used only once
    }
    const digits = String(b.phone || '').replace(/\D/g, ''), email = String(b.email || '').trim();
    const contact = digits.length === 10 ? '+91' + digits : (digits.length > 10 && digits.length <= 15 ? '+' + digits : '');
    const out = await rzpCall(cfg, 'POST', '/payment_links', {
      amount: Math.round(amount * 100), currency: 'INR', accept_partial: false,
      reference_id: docNo && !again ? ref : ref + '-' + Date.now().toString(36),
      description: `${kind} ${docNo}`.trim(),
      customer: { name: String(b.name || '').trim().slice(0, 60) || undefined, email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : undefined, contact: contact || undefined },
      notify: { sms: false, email: false }, reminder_enable: false,
    });
    if (!out.ok || !out.j.short_url) return res.status(502).json({ ok: false, error: rzpProblem(out.j, out.status) });
    res.json({ ok: true, link: out.j.short_url, amount, source: 'razorpay', test: cfg.keyId.startsWith('rzp_test_') });
  } catch (e) {
    res.status(502).json({ ok: false, error: /fetch failed|network|timeout/i.test(String(e && e.message)) ? 'Razorpay could not be reached. Try again in a moment.' : String((e && e.message) || e) });
  }
});
app.post('/api/digital-pay/status', async (req, res) => {
  try {
    const a = await mailAdminFor(req, res); if (!a) return;
    const { data } = await SB.admin.from('digital_store_payment').select('provider, key_id, verified_at').eq('company_id', a.companyId).maybeSingle();
    res.json({ ok: true, configured: !!data, payment: data || null });
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); }
});
app.post('/api/digital-pay/save', async (req, res) => {
  try {
    const a = await mailAdminFor(req, res); if (!a) return;
    const b = req.body || {};
    const keyId = String(b.key_id || '').trim();
    let secret = String(b.key_secret || '').trim();
    if (!/^rzp_(test|live)_\w+$/.test(keyId)) return res.status(400).json({ ok: false, error: 'The Key ID looks like rzp_live_xxxxxxxx or rzp_test_xxxxxxxx. Copy it from Razorpay → Settings → Keys.' });
    if (!secret) { const old = await loadPayCfg(a.companyId); if (old && old.keyId === keyId) secret = old.secret; }
    if (!secret) return res.status(400).json({ ok: false, error: 'Enter the Key Secret.' });
    let out;
    try { out = await rzpCall({ keyId, secret }, 'GET', '/payment_links?count=1'); } catch { return res.status(502).json({ ok: false, error: 'Razorpay could not be reached. Try again in a moment.' }); }
    if (!out.ok) return res.status(400).json({ ok: false, error: rzpProblem(out.j, out.status) });
    const { error } = await SB.admin.from('digital_store_payment').upsert({ company_id: a.companyId, provider: 'razorpay', key_id: keyId, key_secret_enc: mailEnc(secret), verified_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: 'company_id' });
    if (error) return res.status(500).json({ ok: false, error: /digital_store_payment/.test(error.message) ? 'Apply database migration 20261110040000_digital_store_payment_gateway.sql first.' : error.message });
    res.json({ ok: true, mode: keyId.startsWith('rzp_live_') ? 'live' : 'test' });
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); }
});
app.post('/api/digital-pay/remove', async (req, res) => {
  try {
    const a = await mailAdminFor(req, res); if (!a) return;
    await SB.admin.from('digital_store_payment').delete().eq('company_id', a.companyId);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); }
});

app.post('/api/digital-order-mail', async (req, res) => {
  try {
    if (!SB.enabled) return res.status(503).json({ ok: false, error: 'The server is not connected to the database.' });
    const h = String(req.headers.authorization || '');
    const user = h.startsWith('Bearer ') ? await SB.authUserFromToken(h.slice(7).trim()) : null;
    if (!user) return res.status(401).json({ ok: false, error: 'Please sign in again.' });
    const { data: o } = await SB.admin.from('digital_store_orders').select('*').eq('id', String((req.body || {}).order_id || '')).maybeSingle();
    if (!o || o.ordered_by !== user.id) return res.status(404).json({ ok: false, error: 'Order not found.' });
    const payRes = await getPayLink({ biCompanyId: o.company_id, amount: o.total, ref: o.order_no, name: o.customer_name, email: o.customer_email, phone: o.phone, desc: `${o.item_name} x ${Number(o.qty)} (${o.order_no})`, req });
    const payUrl = payRes.link || '';
    if (o.mail_sent_at) return res.json({ ok: true, already: true, to: o.customer_email, payUrl });
    const note = async (patch) => { await SB.admin.from('digital_store_orders').update(patch).eq('id', o.id); };
    const mailCfg = await loadMailCfg(o.company_id);
    if (!mailCfg) {
      const msg = 'This company has not linked its e-mail account yet (Argus Business Intelligence > Digital Store > E-mail setup).';
      await note({ mail_error: msg });
      return res.status(503).json({ ok: false, error: msg, payUrl });
    }
    if (!o.customer_email) { await note({ mail_error: 'No e-mail address on the order.' }); return res.status(400).json({ ok: false, error: 'No e-mail address on the order.', payUrl }); }
    const [{ data: store }, { data: co }] = await Promise.all([
      SB.admin.from('digital_stores').select('name, payment_link, payment_note').eq('company_id', o.company_id).maybeSingle(),
      SB.admin.from('companies').select('company_name, email, phone').eq('id', o.company_id).maybeSingle(),
    ]);
    const company = (co && co.company_name) || (store && store.name) || 'Our store';
    const link = payUrl;
    const note2 = store && store.payment_note ? `<p style="margin:14px 0;color:#444">${escHtml(store.payment_note)}</p>` : '';
    const pay = link
      ? `<p style="margin:22px 0"><a href="${escHtml(link)}" style="background:#ea580c;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:10px;display:inline-block">Pay ${o.total != null ? escHtml(inr(o.total)) : ''} now</a></p>`
      : `<p style="margin:18px 0;color:#444">We will contact you on ${escHtml(o.phone)} with the payment details.</p>`;
    const html = `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;color:#1f2937">
      <h2 style="margin:0 0 4px;color:#ea580c">${escHtml(company)}</h2>
      <p style="margin:0 0 4px;color:#555">Thank you, ${escHtml(o.customer_name)}. Your order is confirmed.</p>
      <p style="margin:0 0 18px;color:#555"><b style="color:#ea580c">INVOICE</b> &nbsp;No. <b>${escHtml(o.order_no)}</b> &nbsp;&middot;&nbsp; ${escHtml(new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }))}</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        <tr style="background:#f3ece3"><th align="left" style="padding:9px">Product</th><th align="right" style="padding:9px">Qty</th><th align="right" style="padding:9px">Price</th><th align="right" style="padding:9px">Amount</th></tr>
        <tr><td style="padding:9px;border-bottom:1px solid #eee">${escHtml(o.item_name)}${o.sku ? `<br><span style="color:#888;font-size:12px">${escHtml(o.sku)}</span>` : ''}</td>
            <td align="right" style="padding:9px;border-bottom:1px solid #eee">${escHtml(Number(o.qty))} ${escHtml(o.unit || '')}</td>
            <td align="right" style="padding:9px;border-bottom:1px solid #eee">${o.unit_price != null ? escHtml(inr(o.unit_price)) : '-'}</td>
            <td align="right" style="padding:9px;border-bottom:1px solid #eee"><b>${o.total != null ? escHtml(inr(o.total)) : '-'}</b></td></tr>
        <tr><td colspan="3" align="right" style="padding:10px"><b>Invoice total</b></td><td align="right" style="padding:10px;font-size:16px"><b>${o.total != null ? escHtml(inr(o.total)) : 'To be confirmed'}</b></td></tr>
      </table>
      ${note2}${pay}
      <p style="margin:18px 0 4px;font-size:13px;color:#555"><b>Delivery address</b><br>${escHtml(o.address).replace(/\n/g, '<br>')}</p>
      <p style="margin:4px 0;font-size:13px;color:#555">Contact: ${escHtml(o.phone)}</p>
      <p style="margin-top:24px;font-size:12px;color:#888">${escHtml(company)}${co && co.phone ? ' \u00B7 ' + escHtml(co.phone) : ''}${co && co.email ? ' \u00B7 ' + escHtml(co.email) : ''}</p>
    </div>`;
    const tx = mailTransport(mailCfg);
    try {
      await tx.sendMail({
        from: `"${mailCfg.fromName || company}" <${mailCfg.user}>`, to: o.customer_email, bcc: mailCfg.bcc || undefined,
        subject: `Invoice ${o.order_no} - ${o.item_name}`, html,
        text: `Invoice ${o.order_no}\n${o.item_name} x ${Number(o.qty)} ${o.unit || ''}\nTotal: ${o.total != null ? inr(o.total) : 'to be confirmed'}\n${link ? 'Pay here: ' + link : 'We will contact you with payment details.'}\nDelivery: ${o.address}`,
      });
    } catch (e) {
      await note({ mail_error: mailProblem(e) });
      return res.status(502).json({ ok: false, error: 'The e-mail could not be sent: ' + mailProblem(e), payUrl });
    }
    await note({ mail_sent_at: new Date().toISOString(), mail_error: null });
    return res.json({ ok: true, to: o.customer_email, paymentLink: !!link, payUrl });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e.message || e) });
  }
});

/* ---- discount + totals shared by quotation, invoice and the e-mails ---- */
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
function discountOf(subtotal, type, value) {
  const v = Number(value) || 0;
  if (!(v > 0) || !(subtotal > 0)) return { type: 'none', value: 0, amount: 0 };
  const t = type === 'amount' ? 'amount' : 'percent';
  const amount = t === 'percent' ? r2(subtotal * Math.min(v, 100) / 100) : r2(Math.min(v, subtotal));
  return { type: t, value: t === 'percent' ? Math.min(v, 100) : amount, amount };
}
function totalsOf(items, type, value) {
  const subtotal = r2((items || []).reduce((a, it) => a + (Number(it.price) || 0) * (Number(it.qty) || 1), 0));
  const d = discountOf(subtotal, type, value);
  const taxable = r2(subtotal - d.amount);
  const gst = r2(taxable * 0.18);
  return { subtotal, discount: d, taxable, gst, total: r2(taxable + gst) };
}
const invDiscOf = (q) => (q.invDiscountType !== undefined ? { type: q.invDiscountType, value: q.invDiscountValue } : { type: q.discountType, value: q.discountValue });
const quoteSign = (id) => require('crypto').createHmac('sha256', MAIL_KEY).update('quote-confirm:' + id).digest('hex').slice(0, 32);
const publicBase = (req) => (process.env.PUBLIC_BASE_URL || ERP_API_BASE_URL || (req ? `${req.protocol}://${req.get('host')}` : '')).replace(/\/+$/, '');

/* the company (Business Intelligence side) a Retail company belongs to: its mail account and payment link live there */
async function biCompanyOf(retailId) {
  try {
    const { data } = await SB.admin.from('companies').select('id, company_name, email, phone, code, address, city, state, pin').eq('code', String(retailId)).maybeSingle();
    return data || null;
  } catch { return null; }
}
async function payLinkFor(biCompanyId, amount, docNo) {
  try {
    const { data: store } = await SB.admin.from('digital_stores').select('payment_link, payment_note').eq('company_id', biCompanyId).maybeSingle();
    let link = String((store && store.payment_link) || '').trim();
    link = link.replace(/\{amount\}/g, encodeURIComponent(String(amount))).replace(/\{order_no\}/g, encodeURIComponent(docNo));
    if (link && !/^https?:\/\//i.test(link)) link = '';
    return { link, note: (store && store.payment_note) || '' };
  } catch { return { link: '', note: '' }; }
}
/* one e-mail layout for both documents; the discount is highlighted so the customer sees what they save */
function docMailHtml({ kind, companyName, customer, docNo, items, t, link, note, confirmUrl, contact }) {
  const isInv = kind === 'invoice';
  const accent = isInv ? '#0369a1' : '#ea580c';
  const rows = items.map(it => `<tr><td style="padding:9px;border-bottom:1px solid #eee">${escHtml(it.name)}${it.sku ? `<br><span style="color:#888;font-size:12px">${escHtml(it.sku)}</span>` : ''}</td>
    <td align="right" style="padding:9px;border-bottom:1px solid #eee">${escHtml(Number(it.qty))} ${escHtml(it.uom || '')}</td>
    <td align="right" style="padding:9px;border-bottom:1px solid #eee">${escHtml(inr(it.price))}</td>
    <td align="right" style="padding:9px;border-bottom:1px solid #eee"><b>${escHtml(inr((Number(it.price) || 0) * (Number(it.qty) || 1)))}</b></td></tr>`).join('');
  const d = t.discount;
  const discLabel = d.type === 'percent' ? `Discount (${d.value}%)` : 'Discount';
  const saving = d.amount > 0
    ? `<div style="margin:16px 0;padding:12px 14px;border-radius:10px;background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46;font-weight:700">🎉 Special discount applied &mdash; you save ${escHtml(inr(d.amount))}${d.type === 'percent' ? ` (${escHtml(d.value)}% off)` : ''}</div>` : '';
  const discRow = d.amount > 0
    ? `<tr><td colspan="3" align="right" style="padding:6px 9px;color:#047857;font-weight:700;background:#ecfdf5">${escHtml(discLabel)}</td><td align="right" style="padding:6px 9px;color:#047857;font-weight:700;background:#ecfdf5">&minus; ${escHtml(inr(d.amount))}</td></tr>` : '';
  const sub = d.amount > 0 ? `<tr><td colspan="3" align="right" style="padding:6px 9px;color:#555">Subtotal</td><td align="right" style="padding:6px 9px">${escHtml(inr(t.subtotal))}</td></tr>` : '';
  const action = isInv
    ? (link ? `<p style="margin:22px 0"><a href="${escHtml(link)}" style="background:#ea580c;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:10px;display:inline-block">Pay ${escHtml(inr(t.total))} now</a></p>`
            : `<p style="margin:18px 0;color:#444">We will share the payment details with you shortly.</p>`)
    : `<p style="margin:22px 0"><a href="${escHtml(confirmUrl)}" style="background:#16a34a;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:10px;display:inline-block">Confirm this quotation</a>${link ? ` &nbsp; <a href="${escHtml(link)}" style="background:#ea580c;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:10px;display:inline-block">Pay ${escHtml(inr(t.total))} now</a>` : ''}</p>
       <p style="margin:0;font-size:12px;color:#777">When you confirm, your tax invoice is e-mailed to you automatically.${link ? ' If you pay now, the payment is adjusted against that invoice.' : ' The payment link comes with it.'}</p>`;
  return `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:auto;color:#1f2937">
    <h2 style="margin:0 0 4px;color:${accent}">${escHtml(companyName)}</h2>
    <p style="margin:0 0 6px;color:#555">Dear ${escHtml(customer)},</p>
    <p style="margin:0 0 14px;color:#555">${isInv ? `Thank you for confirming. Here is your tax invoice <b>${escHtml(docNo)}</b>.` : `Please find your quotation <b>${escHtml(docNo)}</b> below.`}</p>
    ${saving}
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <tr style="background:#f3ece3"><th align="left" style="padding:9px">Product</th><th align="right" style="padding:9px">Qty</th><th align="right" style="padding:9px">Rate</th><th align="right" style="padding:9px">Amount</th></tr>
      ${rows}${sub}${discRow}
      <tr><td colspan="3" align="right" style="padding:6px 9px;color:#555">Taxable value</td><td align="right" style="padding:6px 9px">${escHtml(inr(t.taxable))}</td></tr>
      <tr><td colspan="3" align="right" style="padding:6px 9px;color:#555">GST (18%)</td><td align="right" style="padding:6px 9px">${escHtml(inr(t.gst))}</td></tr>
      <tr><td colspan="3" align="right" style="padding:10px"><b>${isInv ? 'Amount payable' : 'Quotation total'}</b></td><td align="right" style="padding:10px;font-size:17px;color:${accent}"><b>${escHtml(inr(t.total))}</b></td></tr>
    </table>
    ${note ? `<p style="margin:14px 0;color:#444">${escHtml(note)}</p>` : ''}${action}
    <p style="margin:14px 0 0;font-size:12px;color:#777">The ${isInv ? 'tax invoice' : 'quotation'} is attached as a PDF.</p>
    <p style="margin-top:24px;font-size:12px;color:#888">${escHtml(companyName)}${contact && contact.phone ? ' &middot; ' + escHtml(contact.phone) : ''}${contact && contact.email ? ' &middot; ' + escHtml(contact.email) : ''}</p>
  </div>`;
}
/* The quotation / tax invoice as a PDF (attached to the e-mail). Company details: the Retail invoice profile when one was saved,
   otherwise the company record in Business Intelligence. Standard PDF fonts have no rupee sign, so amounts read "Rs." */
function docPdf({ kind, doc, co, items, t, link, paid }) {
  const { jsPDF } = require('jspdf');
  const autoTable = require('jspdf-autotable').default;
  const isInv = kind === 'invoice';
  const saved = (db.settings && db.settings[doc.companyId] && db.settings[doc.companyId].invoiceProfile) || null;
  const pf = saved || {};
  const rs = (n) => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const clean = (v) => String(v == null ? '' : v).replace(/\u20B9/g, 'Rs.').replace(/[^\x20-\x7E\n\u00A0-\u00FF\u2122]/g, '');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 14;
  const accent = isInv ? [3, 105, 161] : [234, 88, 12];
  const coName = clean(pf.companyName || (co && co.company_name) || 'Our company');
  let textX = M;
  if (typeof pf.logo === 'string' && /^data:image\/(png|jpe?g);base64,/i.test(pf.logo)) {
    try { pdf.addImage(pf.logo, /png/i.test(pf.logo.slice(0, 20)) ? 'PNG' : 'JPEG', M, 10, 22, 22); textX = M + 26; } catch {}
  }
  let y = 16;
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(15); pdf.setTextColor(...accent);
  pdf.text(pdf.splitTextToSize(coName, 110)[0], textX, y);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.5); pdf.setTextColor(70);
  const addr = [pf.regAddress || (co && co.address), [pf.city || (co && co.city), pf.state || (co && co.state), pf.pin || (co && co.pin)].filter(Boolean).join(', ')].filter(Boolean).map(clean);
  const gst = pf.gstin || (co && co.code);
  const ids = [gst ? 'GSTIN: ' + clean(gst) : '', pf.pan ? 'PAN: ' + clean(pf.pan) : ''].filter(Boolean).join('   ');
  const contact = [pf.phone || (co && co.phone), pf.email || (co && co.email)].filter(Boolean).map(clean).join('  |  ');
  for (const line of [...addr, ids, contact].filter(Boolean)) { y += 4.2; pdf.text(pdf.splitTextToSize(line, 110)[0], textX, y); }
  // title block on the right
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(16); pdf.setTextColor(...accent);
  pdf.text(isInv ? 'TAX INVOICE' : 'QUOTATION', W - M, 16, { align: 'right' });
  pdf.setFontSize(9); pdf.setTextColor(40); pdf.setFont('helvetica', 'normal');
  const docNo = isInv ? doc.invoiceNo : doc.id;
  const dt = (v) => { const d = v ? new Date(String(v).replace(' ', 'T')) : new Date(); return isNaN(d) ? String(v) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };
  const meta = [['No.', docNo], ['Date', dt(isInv ? (doc.invoiceDate || doc.date) : doc.date)]];
  if (isInv && doc.invoiceDueDate) meta.push(['Due', dt(doc.invoiceDueDate)]);
  if (doc.poRef) meta.push(['PO Ref', doc.poRef]);
  meta.forEach(([k, v], i) => { pdf.text(`${k}: ${clean(v)}`, W - M, 22 + i * 4.5, { align: 'right' }); });
  y = Math.max(y, 22 + meta.length * 4.5) + 5;
  pdf.setDrawColor(...accent); pdf.setLineWidth(0.6); pdf.line(M, y, W - M, y); y += 6;
  // the customer
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9); pdf.setTextColor(...accent); pdf.text(isInv ? 'BILL TO' : 'PREPARED FOR', M, y);
  pdf.setFont('helvetica', 'normal'); pdf.setTextColor(30);
  const who = [doc.companyName, doc.contact || doc.customer, doc.address, [doc.city, doc.state, doc.pin].filter(Boolean).join(', '),
    [doc.mobile ? 'Ph: ' + doc.mobile : '', doc.email ? 'E-mail: ' + doc.email : ''].filter(Boolean).join('   ')].filter(Boolean).map(clean);
  for (const line of who) for (const part of pdf.splitTextToSize(line, 120)) { y += 4.4; pdf.text(part, M, y); }
  y += 5;
  autoTable(pdf, {
    startY: y, margin: { left: M, right: M }, theme: 'grid',
    head: [['#', 'Item', 'HSN', 'Qty', 'Rate', 'Amount']],
    body: items.map((it, i) => [String(i + 1), clean(it.name) + (it.sku ? '\n' + clean(it.sku) : ''), clean(it.hsn || ''), `${Number(it.qty) || 1} ${clean(it.uom || '')}`.trim(), rs(it.price), rs((Number(it.price) || 0) * (Number(it.qty) || 1))]),
    styles: { fontSize: 8.5, cellPadding: 2, textColor: 30, lineColor: 220 },
    headStyles: { fillColor: accent, textColor: 255, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 8 }, 2: { cellWidth: 20 }, 3: { cellWidth: 20, halign: 'right' }, 4: { cellWidth: 28, halign: 'right' }, 5: { cellWidth: 30, halign: 'right' } },
  });
  y = pdf.lastAutoTable.finalY + 6;
  const need = (h) => { if (y + h > 280) { pdf.addPage(); y = 18; } };
  const tot = [['Subtotal', rs(t.subtotal)]];
  if (t.discount.amount > 0) tot.push([t.discount.type === 'percent' ? `Discount (${t.discount.value}%)` : 'Discount', '- ' + rs(t.discount.amount)]);
  tot.push(['Taxable value', rs(t.taxable)], ['GST (18%)', rs(t.gst)], [isInv ? 'Amount payable' : 'Quotation total', rs(t.total)]);
  if (paid > 0) tot.push(['Already paid', '- ' + rs(paid)], ['Balance due', rs(Math.max(0, t.total - paid))]);
  need(tot.length * 5.2 + 4);
  tot.forEach(([k, v], i) => {
    const strong = /payable|total|Balance/.test(k);
    pdf.setFont('helvetica', strong ? 'bold' : 'normal'); pdf.setFontSize(strong ? 10 : 9); pdf.setTextColor(...(strong ? accent : [60, 60, 60]));
    pdf.text(k, W - M - 45, y + i * 5.2, { align: 'right' }); pdf.text(v, W - M, y + i * 5.2, { align: 'right' });
  });
  y += tot.length * 5.2 + 4;
  if (link && !(paid >= t.total)) {
    need(16);
    pdf.setFillColor(255, 247, 237); pdf.setDrawColor(...accent); pdf.roundedRect(M, y, W - 2 * M, 12, 2, 2, 'FD');
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9.5); pdf.setTextColor(...accent);
    pdf.text('Pay online:', M + 3, y + 7.6);
    pdf.setTextColor(29, 78, 216); pdf.textWithLink(link, M + 24, y + 7.6, { url: link });
    y += 17;
  }
  if (saved && (pf.bankName || pf.accNo)) {
    need(24);
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9); pdf.setTextColor(...accent); pdf.text('BANK DETAILS', M, y);
    pdf.setFont('helvetica', 'normal'); pdf.setTextColor(50);
    [pf.accName && 'A/c name: ' + pf.accName, pf.bankName && 'Bank: ' + pf.bankName + (pf.branch ? ', ' + pf.branch : ''), pf.accNo && 'A/c no.: ' + pf.accNo + (pf.ifsc ? '   IFSC: ' + pf.ifsc : ''), pf.upiId && 'UPI: ' + pf.upiId]
      .filter(Boolean).forEach((l2) => { y += 4.3; pdf.text(clean(l2), M, y); });
    y += 6;
  }
  const terms = clean(isInv ? pf.invoiceTerms : pf.quotationTerms);
  if (saved && terms) {
    pdf.setFontSize(8);
    const lines = pdf.splitTextToSize(terms, W - 2 * M);
    need(8 + lines.length * 4);
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9); pdf.setTextColor(...accent); pdf.text('TERMS', M, y);
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(70); pdf.text(lines, M, y + 4.5);
    y += 6 + lines.length * 3.8;
  }
  need(20);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.5); pdf.setTextColor(60);
  pdf.text('For ' + coName, W - M, y + 4, { align: 'right' });
  pdf.text(clean(pf.signatoryName || 'Authorised Signatory'), W - M, y + 15, { align: 'right' });
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i); pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.setTextColor(150);
    pdf.text('This is a computer-generated ' + (isInv ? 'invoice' : 'quotation') + '.   Powered by ARGUS CNC\u2122', W / 2, 291, { align: 'center' });
  }
  return { content: Buffer.from(pdf.output('arraybuffer')), filename: `${isInv ? 'Invoice' : 'Quotation'}-${String(docNo).replace(/[^\w.-]+/g, '-')}.pdf`, contentType: 'application/pdf' };
}
/* sends the quotation / invoice e-mail from the company's own linked account; never throws */
async function sendDocMail({ kind, doc, req }) {
  const to = String(doc.email || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return { ok: false, error: 'No valid customer e-mail on this ' + kind + '.' };
  const co = await biCompanyOf(doc.companyId);
  const cfg = co ? await loadMailCfg(co.id) : null;
  if (!cfg) return { ok: false, error: 'This company has not linked its e-mail account yet (Argus Business Intelligence > Digital Store > E-mail setup).' };
  const items = Array.isArray(doc.items) ? doc.items : [];
  const dsc = kind === 'invoice' ? invDiscOf(doc) : { type: doc.discountType, value: doc.discountValue };
  const t = totalsOf(items, dsc.type, dsc.value);
  const docNo = kind === 'invoice' ? doc.invoiceNo : doc.id;
  // what is already paid (e.g. on the quotation's payment link) is taken off the invoice's payment link
  const realQ = (db.quotations || []).find(x => x.id === doc.id) || null;
  const orderId = doc.orderId || (realQ && realQ.orderId);
  const order = (orderId && (db.orders || []).find(x => x.id === orderId)) || ((db.orders || []).find(x => x.id === doc.id)) || null;
  const paid = kind === 'invoice' ? paySummary(order || realQ || doc, t.total).paidAmount : 0;
  const due = r2(Math.max(0, t.total - paid));
  const docRef = kind === 'invoice' && order ? { type: 'order', id: order.id, companyId: order.companyId } : realQ ? { type: 'quotation', id: realQ.id, companyId: realQ.companyId } : null;
  let link = '', note = '';
  if (due >= 1) ({ link, note } = await getPayLink({ biCompanyId: co.id, amount: due, ref: docNo, name: doc.contact || doc.customer, email: to, phone: doc.mobile, desc: `${kind === 'invoice' ? 'Invoice' : 'Quotation'} ${docNo}`, req, docRef }));
  let attachments;
  try { attachments = [docPdf({ kind, doc, co, items, t, link, paid })]; } catch (e) { console.warn('PDF for the e-mail failed:', e.message); }
  const confirmUrl = kind === 'quotation' ? `${publicBase(req)}/api/quote-confirm/${encodeURIComponent(doc.id)}?t=${quoteSign(doc.id)}` : '';
  const customer = doc.contact || doc.customer || doc.companyName || 'Customer';
  const html = docMailHtml({ kind, companyName: co.company_name || 'Our company', customer, docNo, items, t, link, note, confirmUrl, contact: co })
    + (kind === 'invoice' && paid > 0 ? `<p style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:8px auto;color:#047857;font-weight:700">Already received: ${escHtml(inr(paid))}. ${due >= 1 ? 'Balance due: ' + escHtml(inr(due)) : 'Paid in full. Thank you!'}</p>` : '');
  const subject = kind === 'invoice'
    ? `Tax invoice ${docNo} - ${inr(t.total)}${t.discount.amount > 0 ? ' (after your discount)' : ''}`
    : `Quotation ${docNo} - ${inr(t.total)}${t.discount.amount > 0 ? ' (discount applied)' : ''}`;
  try {
    await mailTransport(cfg).sendMail({ from: `"${cfg.fromName || co.company_name}" <${cfg.user}>`, to, bcc: cfg.bcc || undefined, subject, html, attachments,
      text: `${kind === 'invoice' ? 'Invoice' : 'Quotation'} ${docNo}\nTotal: ${inr(t.total)}${t.discount.amount > 0 ? '\nDiscount: -' + inr(t.discount.amount) : ''}${kind === 'quotation' ? '\nConfirm here: ' + confirmUrl : ''}${link ? '\nPay here: ' + link : ''}` });
  } catch (e) { return { ok: false, error: mailProblem(e) }; }
  return { ok: true, to, paymentLink: !!link, pdf: !!attachments };
}
app.post('/api/quotations/:id/send-mail', scopeCompany, async (req, res) => {
  const q = db.quotations.find(x => x.id === req.params.id);
  if (!q) return res.status(404).json({ error: 'Quotation not found' });
  if (req.ctx.role !== 'super_admin' && q.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  if (req.body && req.body.email) q.email = String(req.body.email).trim();
  const out = await sendDocMail({ kind: 'quotation', doc: q, req });
  q.mailSentAt = out.ok ? new Date().toISOString() : q.mailSentAt; q.mailError = out.ok ? '' : out.error; save();
  if (!out.ok) return res.status(502).json({ error: out.error });
  ok(res, { sent: true, to: out.to });
});
/* change the discount of the quotation, or (separately) of its invoice, before any payment is recorded */
app.patch('/api/quotations/:id/discount', scopeCompany, (req, res) => {
  const q = db.quotations.find(x => x.id === req.params.id);
  if (!q) return res.status(404).json({ error: 'Quotation not found' });
  if (req.ctx.role !== 'super_admin' && q.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  const b = req.body || {};
  const items = Array.isArray(q.items) ? q.items : [];
  const sub = totalsOf(items, 'none', 0).subtotal;
  const d = discountOf(sub, b.type, b.value);
  if (b.target === 'invoice') {
    if (!q.invoiceNo) return res.status(400).json({ error: 'There is no invoice yet.' });
    if (Array.isArray(q.payments) && q.payments.length) return res.status(400).json({ error: 'A payment is already recorded on this invoice.' });
    q.invDiscountType = d.type; q.invDiscountValue = d.value; q.invDiscountAmount = d.amount;
    const tot = totalsOf(items, d.type, d.value); q.invoiceTotal = tot.total;
    const o = q.orderId ? db.orders.find(x => x.id === q.orderId) : null;
    if (o) { o.discountType = d.type; o.discountValue = d.value; o.discountAmount = d.amount; o.total = tot.total; }
  } else {
    if (q.invoiceNo) return res.status(400).json({ error: 'The invoice is already raised; change the discount on the invoice instead.' });
    q.discountType = d.type; q.discountValue = d.value; q.discountAmount = d.amount;
    q.total = totalsOf(items, d.type, d.value).total;
  }
  save();
  audit(req, 'quote.discount', 'quotation', q.id, q.companyId, `${b.target === 'invoice' ? 'Invoice' : 'Quotation'} discount set to ${d.amount}`);
  ok(res, q);
});
/* Share a quotation (with its Confirm link) or an invoice (with its payment link) by WhatsApp or e-mail */
app.post(['/api/quotations/:id/share', '/api/invoices/:id/share'], scopeCompany, async (req, res) => {
  const paramId = req.params.id;
  let q = (db.quotations || []).find(x => x.id === paramId || x.invoiceNo === paramId);
  let order = null;
  if (!q) {
    order = (db.orders || []).find(x => x.id === paramId || x.invoiceNo === paramId);
    if (order) {
      q = {
        ...order,
        invoiceNo: order.invoiceNo || order.id,
        items: order.items || [],
        discountType: order.discountType || 'none',
        discountValue: order.discountValue || 0,
      };
    }
  }
  if (!q) return res.status(404).json({ error: 'Quotation or invoice not found' });
  if (req.ctx.role !== 'super_admin' && q.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  const b = req.body || {};
  const kind = b.kind ? (b.kind === 'invoice' ? 'invoice' : 'quotation') : (q.invoiceNo ? 'invoice' : 'quotation');
  if (kind === 'invoice' && !q.invoiceNo) return res.status(400).json({ error: 'The invoice is raised only after the customer confirms the quotation.' });
  if (b.email) {
    q.email = String(b.email).trim();
    if (order) { order.email = q.email; save(); }
  }
  if (b.channel === 'mail') {
    const out = await sendDocMail({ kind, doc: q, req });
    if (!out.ok) return res.status(502).json({ error: out.error });
    if (kind === 'invoice' && q.id) q.invoiceMailedAt = new Date().toISOString();
    return ok(res, { sent: true, to: out.to, kind });
  }
  const co = await biCompanyOf(q.companyId);
  const items = Array.isArray(q.items) ? q.items : [];
  const dsc2 = kind === 'invoice' ? invDiscOf(q) : { type: q.discountType, value: q.discountValue };
  const t = totalsOf(items, dsc2.type, dsc2.value);
  let link = '', err = '', payNow = '';
  const shareOrder = order || (q.orderId && (db.orders || []).find(x => x.id === q.orderId)) || null;
  const shareQ = (db.quotations || []).find(x => x.id === q.id) || null;
  if (kind === 'invoice') {
    const due = r2(Math.max(0, t.total - paySummary(shareOrder || shareQ || q, t.total).paidAmount));
    const docRef = shareOrder ? { type: 'order', id: shareOrder.id, companyId: shareOrder.companyId } : shareQ ? { type: 'quotation', id: shareQ.id, companyId: shareQ.companyId } : null;
    const pay = co && due >= 1 ? await getPayLink({ biCompanyId: co.id, amount: due, ref: q.invoiceNo, name: q.contact || q.customer, email: q.email, phone: q.mobile, desc: `Invoice ${q.invoiceNo}`, req, docRef }) : { link: '', error: '' };
    link = pay.link; err = pay.error;
  } else {
    link = `${publicBase(req)}/api/quote-confirm/${encodeURIComponent(q.id)}?t=${quoteSign(q.id)}`;
    if (co && shareQ) { const pay = await getPayLink({ biCompanyId: co.id, amount: t.total, ref: q.id, name: q.contact || q.customer, email: q.email, phone: q.mobile, desc: `Quotation ${q.id}`, req, docRef: { type: 'quotation', id: shareQ.id, companyId: shareQ.companyId } }); payNow = pay.link || ''; }
  }
  const who = q.contact || q.customer || 'Customer';
  const coName = (co && co.company_name) || 'Our company';
  const lines = [`Hello ${who},`, '',
    kind === 'invoice' ? `Your tax invoice *${q.invoiceNo}* from ${coName} is ready.` : `Your quotation *${q.id}* from ${coName}.`,
    ...(t.discount.amount > 0 ? [`Special discount: -${inr(t.discount.amount)}${t.discount.type === 'percent' ? ` (${t.discount.value}% off)` : ''}`] : []),
    `${kind === 'invoice' ? 'Amount payable' : 'Total'} (incl. GST): *${inr(t.total)}*`, '',
    link ? (kind === 'invoice' ? `Pay securely here: ${link}` : `Confirm the quotation here (your invoice follows): ${link}`) : 'We will share the payment details shortly.',
    ...(payNow ? ['', `Or pay now: ${payNow}`] : [])];
  const phone = String(b.phone || q.mobile || '').replace(/\D/g, '');
  const wa = `https://wa.me/${phone.length === 10 ? '91' + phone : phone}?text=${encodeURIComponent(lines.join('\n'))}`;
  ok(res, { kind, link, whatsapp: wa, warning: err || undefined });
});
/* the customer presses "Confirm" in the quotation e-mail: raise the invoice and e-mail it with the payment link */
app.get('/api/quote-confirm/:id', async (req, res) => {
  const page = (title, msg, good) => res.status(good ? 200 : 400).type('html').send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:Segoe UI,Arial,sans-serif;background:#f5efe8;display:grid;place-items:center;min-height:100vh;margin:0"><div style="background:#fff;max-width:440px;margin:16px;padding:30px;border-radius:16px;text-align:center;box-shadow:0 8px 30px #0002"><div style="font-size:42px">${good ? '✅' : '⚠️'}</div><h2 style="margin:8px 0;color:${good ? '#16a34a' : '#b45309'}">${escHtml(title)}</h2><p style="color:#555;line-height:1.5">${escHtml(msg)}</p></div>`);
  try {
    const q = db.quotations.find(x => x.id === req.params.id);
    const t = String(req.query.t || '');
    const want = quoteSign(req.params.id);
    const same = t.length === want.length && require('crypto').timingSafeEqual(Buffer.from(t), Buffer.from(want));
    if (!q || !same) return page('Link not valid', 'This confirmation link is not valid. Please contact the seller.', false);
    if (q.status === 'Cancelled' || q.status === 'Rejected') return page('Quotation closed', 'This quotation is no longer open. Please contact the seller.', false);
    const done = raiseQuotationInvoice(q, { name: q.contact || 'Customer', role: 'customer' }, null);
    save();
    if (!q.invoiceMailedAt) {
      const out = await sendDocMail({ kind: 'invoice', doc: { ...q, id: q.id, invoiceNo: done.invoiceNo, items: done.items, email: q.email }, req });
      if (out.ok) { q.invoiceMailedAt = new Date().toISOString(); q.mailError = ''; } else { q.mailError = out.error; }
      save();
    }
    return page('Quotation confirmed', `Thank you! Your tax invoice ${done.invoiceNo} and the payment link have been e-mailed to ${q.email || 'you'}.`, true);
  } catch (e) { return page('Something went wrong', 'Please contact the seller. ' + String(e.message || e).slice(0, 120), false); }
});

require('../adviserRoutes.cjs')(app, SB);   // the Adviser's ChatGPT connection (key on the server)
require('../telecrm/routes.cjs')(app, SB);
require('../simcalls/routes.cjs')(app, SB);
require('../whatsapp/routes.cjs')(app, SB);       // WhatsApp menu: self-hosted OpenWA gateway (OPENWA_URL, OPENWA_API_KEY)
require('../crm/routes.cjs')(app, SB, { loadMailCfg, mailTransport, mailProblem });        // Leads CRM: Facebook / Instagram / LinkedIn / website-form lead capture  // SIM Calls: call recordings uploaded by the Android app  // Tele CRM: cloud phone calling, webhooks, private recordings

app.get('/api/health', (_req, res) => res.json({ ok: true, time: new Date().toISOString(), storage: { enabled: persist.enabled, saved: persist.ok, error: persist.error, at: persist.at } }));
app.get('/api/config', (_req, res) => res.json({ data: SB.publicConfig() }));
const { menuIsOff } = require('./menuAccess.cjs');
app.get('/api/me', async (req, res) => {
  const u = req.ctx.email ? db.users.find(x => (x.email || '').toLowerCase() === req.ctx.email) : null;
  const roleId = (u && u.role) || req.ctx.role;
  const roleObj = (db.roles || []).find(r => r.id === roleId);
  const effectivePermissions = getEffectivePermissionsForUser(u || req.ctx);
  // "Retail Store" switched off for this person, or fully off for their company (BI > Access Management)
  const storeOff = !!req.ctx.google && roleId !== 'super_admin' && await menuIsOff(SB, { email: req.ctx.email }, 'retail-store');
  res.json({
    data: {
      storeOff,
      id: (u && u.id) || 'U-GUEST',
      role: roleId,
      companyId: roleId === 'super_admin' ? (u ? u.companyId : null) : ((u && u.companyId) || req.ctx.companyId),
      name: (u && u.name) || req.ctx.name,
      email: req.ctx.email || '',
      mobile: (u && u.mobile) || '',
      google: !!req.ctx.google,
      salesTier: (roleObj && roleObj.category === 'sales_partner') ? roleObj.name : null,
      // a retail partner company: its own name, its partner type and the main company whose store it sells from
      partnerCompanyName: req.ctx.partnerCompanyId ? (req.ctx.partnerCompanyName || '') : null,
      partnerType: req.ctx.partnerCompanyId ? (PARTNER_TYPE_LABEL[req.ctx.partnerType] || null) : null,
      partnerTeamSize: req.ctx.partnerTeam ? req.ctx.partnerTeam.size - 1 : 0,
      markupPct: (roleObj && typeof roleObj.markupPct === 'number') ? roleObj.markupPct : 0,
      termsAccepted: (u && u.termsAccepted) || false,
      effectivePermissions,
      menuOverrides: (u && u.menuOverrides) || {},
      globalDisabledMenus: db.globalDisabledMenus || [],
      // platform switches of the company (Business Intelligence > Company Management): a Super Admin always sees everything
      retailOff: roleId !== 'super_admin' && retailOffFor(req.ctx.companyId),
      biOff: roleId !== 'super_admin' && biOffFor(req.ctx.companyId)
    }
  });
});
app.patch('/api/me', (req, res) => {
  const u = req.ctx.email ? db.users.find(x => (x.email || '').toLowerCase() === req.ctx.email) : null;
  if (!u) return res.status(400).json({ error: 'Sign in with Google to edit your profile' });
  if (req.body.name != null) { const n = String(req.body.name).trim(); if (!n) return res.status(400).json({ error: 'name required' }); u.name = n; }
  if (req.body.mobile != null) u.mobile = String(req.body.mobile).trim();
  save();
  ok(res, u);
});

/* companies (super_admin) — searchable, filterable, paginated */
app.get('/api/companies', (req, res) => {
  const effective = getEffectivePermissionsForUser(req.ctx);
  if (!effective.includes('super_companies') && req.ctx.role !== 'super_admin') {
    return res.status(403).json({ error: 'Permission denied: Company Hub access required', code: 'PERMISSION_DENIED' });
  }
  let list = [...db.companies];
  if (req.query.q) { const q = req.query.q.toLowerCase(); list = list.filter(c => (c.name + ' ' + (c.code || '') + ' ' + (c.city || '') + ' ' + (c.industry || '') + ' ' + (c.email || '')).toLowerCase().includes(q)); }
  if (req.query.status && req.query.status !== 'all') list = list.filter(c => (c.storeStatus || c.status) === req.query.status);
  if (req.query.industry && req.query.industry !== 'all') list = list.filter(c => c.industry === req.query.industry);
  if (req.query.city && req.query.city !== 'all') list = list.filter(c => c.city === req.query.city);
  list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const withCounts = l => l.map(c => ({ ...c, admin: (usersOf(c.id).find(u => u.role === 'company_admin') || {}).name || '', userCount: usersOf(c.id).length, productCount: productsOf(c.id).length, orderCount: ordersOf(c.id).length }));
  if (req.query.page || req.query.limit) { const pg = pageOf(list, req); pg.rows = withCounts(pg.rows); return ok(res, pg); }
  ok(res, withCounts(list));
});
app.get('/api/companies/:id', (req, res) => {
  if (req.ctx.role !== 'super_admin' && req.ctx.companyId !== req.params.id) return res.status(403).json({ error: 'denied' });
  const c = companyById(req.params.id);
  if (!c) return res.status(404).json({ error: 'not found' });
  const ps = productsOf(c.id), os = ordersOf(c.id), us = usersOf(c.id);
  const qs = db.quotations.filter(q => q.companyId === c.id);
  ok(res, { ...c, admin: us.find(u => u.role === 'company_admin') || null, userCount: us.length, productCount: ps.length, visibleCount: ps.filter(p => p.visible && !p.archived).length, categoryCount: new Set(ps.map(p => p.category)).size, orderCount: os.length, pendingOrders: os.filter(o => o.status === 'Pending').length, revenue: os.reduce((a, o) => a + o.total, 0), quoteCount: qs.length, openQuotes: qs.filter(q => q.status === 'Pending').length });
});
app.post('/api/companies', (req, res) => {
  if (req.ctx.role !== 'super_admin') return res.status(403).json({ error: 'super_admin only' });
  const { name, code, city, industry, email, phone, address, state, pin, description, adminName, adminEmail, plan, menuPermissions, disabledMenus, gstin, pan, cin, retailEnabled, biEnabled } = req.body;
  if (!name || !city) return res.status(400).json({ error: 'name and city required' });
  const finalCode = (code || ('C-' + name.slice(0, 1).toUpperCase() + Math.floor(Math.random() * 90 + 10))).trim();
  if (db.companies.some(x => x.id === finalCode || x.code === finalCode)) return res.status(400).json({ error: 'company code already exists' });
  const cleanAdmin = String(adminEmail || '').toLowerCase().trim();
  if (adminName && !cleanAdmin) return res.status(400).json({ error: 'admin email required to provision Company Admin' });
  if (cleanAdmin && db.users.some(u => (u.email || '').toLowerCase().trim() === cleanAdmin)) return res.status(400).json({ error: 'admin email already registered' });
  const today = new Date().toISOString().slice(0, 10);
  const c = {
    id: finalCode, code: finalCode, name, logo: '🏭', industry: industry || 'CNC Manufacturing',
    email: email || '', phone: phone || '', address: address || '', city, state: state || '',
    pin: pin || '', description: description || '', status: 'active', storeStatus: 'active',
    gstin: gstin || '', pan: pan || '', cin: cin || '',
    plan: plan || 'Starter', orders: 0, revenue: 0, products: 0, users: 1, createdAt: today, updatedAt: today,
    menuPermissions: Array.isArray(menuPermissions) ? menuPermissions : [],
    disabledMenus: Array.isArray(disabledMenus) ? disabledMenus : [],
    retailEnabled: retailEnabled !== false, biEnabled: biEnabled !== false
  };
  db.companies.unshift(c);
  // an admin email alone is enough — before, no admin was created unless a name was typed too
  if (cleanAdmin) db.users.unshift({ id: uid('U-', db.users), name: (adminName || cleanAdmin.split('@')[0]).trim(), role: 'company_admin', companyId: finalCode, email: cleanAdmin, active: true, createdAt: today });
  save();
  audit(req, 'company.create', 'company', finalCode, finalCode, `Created ${name} (${finalCode})`);
  ok(res, c);
});
app.put('/api/companies/:id', (req, res) => {
  if (req.ctx.role !== 'super_admin') return res.status(403).json({ error: 'super_admin only' });
  const c = companyById(req.params.id);
  if (!c) return res.status(404).json({ error: 'not found' });
  const allow = ['name', 'logo', 'industry', 'email', 'phone', 'address', 'city', 'state', 'pin', 'description', 'plan', 'storeStatus', 'status', 'menuPermissions', 'disabledMenus', 'gstin', 'pan', 'cin', 'retailEnabled', 'biEnabled'];
  for (const k of allow) if (req.body[k] !== undefined) c[k] = req.body[k];
  if (c.storeStatus === 'suspended' || c.storeStatus === 'inactive') c.status = 'suspended'; else c.status = 'active';
  c.updatedAt = new Date().toISOString().slice(0, 10);
  save();
  audit(req, 'company.update', 'company', c.id, c.id, `Updated ${c.name}: ${Object.keys(req.body).join(', ')}`);
  ok(res, c);
});
app.patch('/api/companies/:id', (req, res) => {
  if (req.ctx.role !== 'super_admin') return res.status(403).json({ error: 'super_admin only' });
  let c = db.companies.find(x => x.id === req.params.id || x.code === req.params.id);
  if (!c) return res.status(404).json({ error: 'not found' });
  const allow = ['name', 'logo', 'industry', 'email', 'phone', 'address', 'city', 'state', 'pin', 'description', 'plan', 'storeStatus', 'status', 'menuPermissions', 'disabledMenus', 'gstin', 'pan', 'cin', 'retailEnabled', 'biEnabled'];
  for (const k of allow) if (req.body[k] !== undefined) c[k] = req.body[k];
  if (c.storeStatus === 'suspended' || c.storeStatus === 'inactive') c.status = 'suspended'; else c.status = 'active';
  c.updatedAt = new Date().toISOString().slice(0, 10);
  save();
  audit(req, 'company.update', 'company', c.id, c.id, `Updated ${c.name}: ${Object.keys(req.body).join(', ')}`);
  ok(res, c);
});

/* ---------------- Roles Management & Partner Tiers ---------------- */
app.get('/api/roles', (req, res) => {
  ok(res, db.roles || []);
});

app.post('/api/roles', scopeCompany, (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const { name, category, markupPct, requireTerms, terms, description } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: 'Role name required' });
  const cleanName = name.trim();
  const id = 'role_' + cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if ((db.roles || []).some(r => r.id === id || r.name.toLowerCase() === cleanName.toLowerCase())) {
    return res.status(400).json({ error: 'Role with this name already exists' });
  }
  const newRole = {
    id,
    name: cleanName,
    category: category || 'sales_partner',
    markupPct: markupPct != null ? Math.max(0, Number(markupPct)) : 0,
    requireTerms: !!requireTerms,
    terms: terms || '',
    description: description || '',
    isSystem: false,
    active: true,
    createdAt: new Date().toISOString()
  };
  db.roles.push(newRole);
  save();
  pushRolesToBI([newRole]);
  audit(req, 'role.create', 'role', id, req.companyId, `Created role ${cleanName} (${newRole.markupPct}%)`);
  ok(res, newRole);
});

app.patch('/api/roles/:id', scopeCompany, (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const r = (db.roles || []).find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ error: 'Role not found' });
  if (req.body.name && req.body.name.trim()) r.name = req.body.name.trim();
  if (req.body.category) r.category = req.body.category;
  if (req.body.markupPct != null) r.markupPct = Math.max(0, Number(req.body.markupPct));
  if (req.body.requireTerms != null) r.requireTerms = !!req.body.requireTerms;
  if (req.body.terms != null) r.terms = req.body.terms;
  if (req.body.description != null) r.description = req.body.description;
  if (req.body.active != null) r.active = !!req.body.active;
  save();
  pushRolesToBI([r]);
  audit(req, 'role.update', 'role', r.id, req.companyId, `Updated role ${r.name}: markup ${r.markupPct}%`);
  ok(res, r);
});

app.delete('/api/roles/:id', scopeCompany, (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const idx = (db.roles || []).findIndex(x => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Role not found' });
  if (db.roles[idx].isSystem) return res.status(400).json({ error: 'Cannot delete core system role' });
  if ((db.users || []).some(u => u.role === req.params.id)) {
    return res.status(400).json({ error: 'Cannot delete role because users are currently assigned to it' });
  }
  const deleted = db.roles.splice(idx, 1)[0];
  save();
  deleteRoleFromBI(deleted.id);
  audit(req, 'role.delete', 'role', deleted.id, req.companyId, `Deleted role ${deleted.name}`);
  ok(res, { ok: true, deleted: deleted.id });
});

/* ---------------- Dynamic Menu Permissions API ---------------- */

// 1. Get full menu catalog
app.get('/api/permissions/catalog', (req, res) => {
  ok(res, MENU_CATALOG);
});

// 2. Get all roles with configured permissions (consolidated, no duplicates)
app.get('/api/permissions/roles', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  ensureRolePermissions();

  const canonicalPartner = (db.roles || []).find(r => r.id === 'sales_user') || (db.roles || []).find(r => PARTNER_ROLE_IDS.includes(r.id));
  const partnerPerms = canonicalPartner?.menuPermissions || defaultPermissionsForRole('sales_user');
  const totalPartnerUsers = (db.users || []).filter(u => PARTNER_ROLE_IDS.includes(u.role) || (u.role && u.role.startsWith('sales_'))).length;

  const result = [];
  let partnerAdded = false;

  (db.roles || []).forEach(r => {
    const isPartner = PARTNER_ROLE_IDS.includes(r.id) || (r.category === 'sales_partner' && r.isSystem);
    if (isPartner) {
      if (!partnerAdded) {
        result.push({
          id: 'sales_user',
          name: 'Sales Partner',
          category: 'sales_partner',
          isSystem: true,
          markupPct: 0,
          menuPermissions: partnerPerms,
          userCount: totalPartnerUsers,
          description: 'Role permissions template for all Sales Partners (Regional, Channel, Referral, and Direct Sales).'
        });
        partnerAdded = true;
      }
    } else {
      result.push({
        id: r.id,
        name: r.name,
        category: r.category,
        isSystem: !!r.isSystem,
        markupPct: r.markupPct,
        menuPermissions: r.menuPermissions || defaultPermissionsForRole(r.id),
        userCount: (db.users || []).filter(u => u.role === r.id).length,
        description: r.description
      });
    }
  });

  ok(res, result);
});

// 3. Update role default menu permissions
app.patch('/api/permissions/roles/:id', (req, res) => {
  if (req.ctx.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only Super Admin can configure role menu permissions' });
  }
  ensureRolePermissions();

  const isPartnerTarget = PARTNER_ROLE_IDS.includes(req.params.id) || req.params.id.startsWith('sales_');

  const { menuPermissions } = req.body;
  if (!Array.isArray(menuPermissions)) {
    return res.status(400).json({ error: 'menuPermissions must be an array of page IDs' });
  }

  // Precedence safeguard: super_admin role must ALWAYS retain super_access
  const finalPerms = [...new Set(menuPermissions)];
  if (req.params.id === 'super_admin' && !finalPerms.includes('super_access')) {
    finalPerms.push('super_access');
  }

  const now = new Date().toISOString();

  if (isPartnerTarget) {
    (db.roles || []).forEach(r => {
      if (PARTNER_ROLE_IDS.includes(r.id) || (r.id && r.id.startsWith('sales_')) || r.category === 'sales_partner') {
        r.menuPermissions = [...finalPerms];
        r.updatedAt = now;
      }
    });
    save();
    pushRolesToBI((db.roles || []).filter(r => PARTNER_ROLE_IDS.includes(r.id) || (r.id && r.id.startsWith('sales_')) || r.category === 'sales_partner'));
    audit(req, 'permissions.role_update', 'role', 'sales_user', req.companyId,
      `Updated role permissions for "Sales Partner" (applied to all partner roles): ${finalPerms.length} pages enabled`);

    return ok(res, {
      role: 'sales_user',
      name: 'Sales Partner',
      menuPermissions: finalPerms,
      updatedAt: now
    });
  }

  const role = (db.roles || []).find(r => r.id === req.params.id);
  if (!role) return res.status(404).json({ error: 'Role not found' });

  const prevCount = (role.menuPermissions || []).length;
  role.menuPermissions = finalPerms;
  role.updatedAt = now;
  save();
  pushRolesToBI([role]);

  audit(req, 'permissions.role_update', 'role', role.id, req.companyId,
    `Updated role permissions for "${role.name}": ${finalPerms.length} pages enabled (was ${prevCount})`);

  ok(res, {
    role: role.id,
    name: role.name,
    menuPermissions: role.menuPermissions,
    updatedAt: role.updatedAt
  });
});

// 4. Get specific user permissions & overrides
app.get('/api/permissions/users/:id', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  ensureRolePermissions();
  const u = (db.users || []).find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'User not found' });
  if (req.ctx.role !== 'super_admin' && u.companyId !== req.ctx.companyId) return res.status(403).json({ error: 'Cross-company access denied' });

  const roleObj = (db.roles || []).find(r => r.id === u.role);
  const roleDefaults = roleObj && Array.isArray(roleObj.menuPermissions)
    ? roleObj.menuPermissions
    : defaultPermissionsForRole(u.role);

  const effective = getEffectivePermissionsForUser(u);

  ok(res, {
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      roleName: roleObj ? roleObj.name : u.role,
      companyId: u.companyId,
      companyName: (companyById(u.companyId) || {}).name || (u.companyId ? u.companyId : '— platform —')
    },
    roleDefaults,
    menuOverrides: u.menuOverrides || {},
    effectivePermissions: effective
  });
});

// 5. Update user-specific overrides ('allow' | 'deny')
app.patch('/api/permissions/users/:id', (req, res) => {
  if (req.ctx.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only Super Admin can configure user permission overrides' });
  }
  ensureRolePermissions();
  const u = (db.users || []).find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'User not found' });

  const { menuOverrides } = req.body;
  if (!menuOverrides || typeof menuOverrides !== 'object') {
    return res.status(400).json({ error: 'menuOverrides must be an object of { [pageId]: "allow" | "deny" }' });
  }

  // Sanitize: only 'allow' and 'deny' values kept; protect super_admin from denying super_access
  const cleanOverrides = {};
  for (const [k, v] of Object.entries(menuOverrides)) {
    if (v === 'allow' || v === 'deny') {
      if (u.role === 'super_admin' && (k === 'super_access' || k === 'super_dashboard') && v === 'deny') {
        continue; // lockout protection
      }
      cleanOverrides[k] = v;
    }
  }

  u.menuOverrides = cleanOverrides;
  u.updatedAt = new Date().toISOString();
  save();

  const effective = getEffectivePermissionsForUser(u);
  audit(req, 'permissions.user_update', 'user', u.id, u.companyId,
    `Updated permission overrides for user "${u.name}" (${u.email}): ${Object.keys(cleanOverrides).length} overrides active`);

  ok(res, {
    user: u.id,
    menuOverrides: u.menuOverrides,
    effectivePermissions: effective
  });
});

// 6. Reset user overrides back to role defaults (Inherit All)
app.post('/api/permissions/users/:id/reset', (req, res) => {
  if (req.ctx.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only Super Admin can reset user permission overrides' });
  }
  ensureRolePermissions();
  const u = (db.users || []).find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'User not found' });

  const prevCount = Object.keys(u.menuOverrides || {}).length;
  u.menuOverrides = {};
  u.updatedAt = new Date().toISOString();
  save();

  const effective = getEffectivePermissionsForUser(u);
  audit(req, 'permissions.user_reset', 'user', u.id, u.companyId,
    `Reset permission overrides for user "${u.name}" (${u.email}) back to role defaults (cleared ${prevCount} overrides)`);

  ok(res, {
    user: u.id,
    menuOverrides: {},
    effectivePermissions: effective
  });
});

// 7. Permission audit logs
app.get('/api/permissions/audit', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const logs = (db.audit_logs || []).filter(a => a.action && a.action.startsWith('permissions.'));
  ok(res, logs);
});

// 8. Global Disabled Menus (Kill-Switch)
app.get('/api/permissions/global-disabled', (req, res) => {
  ok(res, { ok: true, disabled: Array.isArray(db.globalDisabledMenus) ? db.globalDisabledMenus : [] });
});

app.post('/api/permissions/global-disabled', (req, res) => {
  if (req.ctx.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only Super Admin can configure global menu status' });
  }
  const { disabled } = req.body;
  if (!Array.isArray(disabled)) {
    return res.status(400).json({ error: 'disabled must be an array of page IDs' });
  }
  // Safeguard: Never allow super_access to be globally disabled
  const cleanDisabled = disabled.filter(id => id !== 'super_access');
  const prevCount = (db.globalDisabledMenus || []).length;
  db.globalDisabledMenus = cleanDisabled;
  save();

  audit(req, 'permissions.global_disabled_update', 'system', 'global_menus', req.companyId,
    `Updated globally disabled menus: ${cleanDisabled.length} menus disabled globally (was ${prevCount})`);

  ok(res, {
    ok: true,
    disabled: db.globalDisabledMenus
  });
});

require('./accessPackages.cjs')(app, { ok, db, save, audit, SB });

require('./chatMedia.cjs')({ app, SB });   // BI Chat videos

/* BI Chat — Company user directory & participant resolution */
app.get('/api/bi-chat/colleagues', async (req, res) => {
  try {
    const companyId = req.query.companyId;

    if (!SB.admin) {
      return res.json({ data: [] });
    }

    // last_seen_at exists once the BI Chat last-seen migration has been run
    const run = (cols) => {
      let q = SB.admin.from('company_users').select(cols).order('full_name', { ascending: true });
      if (companyId) q = q.or(`company_id.eq.${companyId},role.eq.SUPER_ADMIN`);
      return q;
    };
    const base = 'id, full_name, email, role, status, mobile, company_id, last_login_at, created_at';
    let { data: users, error } = await run(base + ', last_seen_at');
    if (error) ({ data: users, error } = await run(base));
    if (error) {
      console.error('Error fetching bi-chat colleagues:', error);
      return res.status(500).json({ error: error.message });
    }

    const active = (users || []).filter(u => u.status !== 'Inactive');
    return res.json({ data: active });
  } catch (err) {
    console.error('bi-chat colleagues error:', err);
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/bi-chat/users-by-ids', async (req, res) => {
  try {
    const ids = (req.query.ids || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!ids.length || !SB.admin) {
      return res.json({ data: [] });
    }

    const { data: users, error } = await SB.admin
      .from('company_users')
      .select('id, full_name, email, role, status, mobile, company_id')
      .in('id', ids);

    if (error) throw error;
    return res.json({ data: users || [] });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/* users — super_admin manages across companies; company_admin only own company */
const ROLES = ['super_admin', 'company_admin', 'content_writer', 'finance', 'sales_user', 'sales_regional_partner', 'sales_channel_partner', 'sales_referral_partner'];
app.get('/api/users', scopeCompany, (req, res) => {
  const cid = req.ctx.role === 'super_admin' ? (req.query.companyId || null) : req.companyId;
  let list = db.users.filter(u => !cid || u.companyId === cid || (req.ctx.role === 'super_admin' && !cid && !req.query.companyId));
  if (req.query.q) { const q = req.query.q.toLowerCase(); list = list.filter(u => (u.name + ' ' + u.email).toLowerCase().includes(q)); }
  if (req.query.role && req.query.role !== 'all') list = list.filter(u => u.role === req.query.role);
  if (req.query.active && req.query.active !== 'all') list = list.filter(u => String(!!u.active) === req.query.active);
  const withCo = l => l.map(u => {
    const rObj = (db.roles || []).find(r => r.id === u.role);
    return {
      ...u,
      roleName: (rObj && rObj.name) || (u.role === 'company_admin' ? 'Company Admin' : u.role === 'super_admin' ? 'Super Admin' : u.role),
      markupPct: (rObj && typeof rObj.markupPct === 'number') ? rObj.markupPct : 0,
      companyName: (companyById(u.companyId) || {}).name || (u.companyId ? u.companyId : '— platform —')
    };
  });
  if (req.query.page || req.query.limit) { const pg = pageOf(list, req); pg.rows = withCo(pg.rows); return ok(res, pg); }
  ok(res, withCo(list));
});
app.post('/api/users', scopeCompany, (req, res) => {
  if (!['company_admin', 'super_admin'].includes(req.ctx.role)) return res.status(403).json({ error: 'admin only' });
  const { name, email, role, mobile, termsAccepted } = req.body;
  if (!name || !email) return res.status(400).json({ error: 'name and email required' });
  const cleanEmail = email.toLowerCase().trim();
  const knownRoles = (db.roles || []).map(r => r.id);
  const targetRole = role || 'sales_user';
  if (role && !knownRoles.includes(role) && !ROLES.includes(role)) return res.status(400).json({ error: 'invalid role' });
  if (db.users.some(u => (u.email || '').toLowerCase().trim() === cleanEmail)) return res.status(400).json({ error: 'email already registered' });
  
  const roleObj = (db.roles || []).find(r => r.id === targetRole);
  if (roleObj && roleObj.requireTerms && !termsAccepted) {
    return res.status(400).json({ error: 'Sales Terms and Conditions must be accepted for ' + roleObj.name });
  }

  if (targetRole === 'super_admin' && req.ctx.role !== 'super_admin') return res.status(403).json({ error: 'only Super Admin can assign super_admin role' });
  const targetCompany = req.ctx.role === 'super_admin' ? (targetRole === 'super_admin' ? null : req.body.companyId) : (req.companyId || req.ctx.companyId || req.body.companyId);
  if (targetRole !== 'super_admin' && !targetCompany) return res.status(400).json({ error: 'companyId required' });
  if (targetCompany && !companyById(targetCompany)) return res.status(400).json({ error: 'unknown company' });
  const u = {
    id: 'U-' + Date.now(),
    name: name.trim(),
    email: cleanEmail,
    mobile: mobile || '',
    role: targetRole,
    companyId: targetCompany,
    termsAccepted: !!termsAccepted,
    termsAcceptedAt: termsAccepted ? new Date().toISOString() : null,
    termsVersion: '1.0',
    active: true,
    createdAt: new Date().toISOString().slice(0, 10)
  };
  if (targetRole === 'super_admin' && SB.superEmails && !SB.superEmails.includes(cleanEmail)) {
    SB.superEmails.push(cleanEmail);
  }
  db.users.unshift(u); save();
  audit(req, 'user.create', 'user', u.id, targetCompany, `Created ${name} (${targetRole})`);
  ok(res, u);
});
app.post('/api/users/sync-local', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const users = Array.isArray(req.body.users) ? req.body.users : [];
  let added = 0;
  for (const u of users) {
    if (!u.email || !u.name) continue;
    const em = u.email.toLowerCase().trim();
    if (!db.users.some(x => (x.email || '').toLowerCase().trim() === em)) {
      db.users.unshift({
        id: u.id || ('U-' + Date.now() + Math.floor(Math.random() * 100)),
        name: u.name.trim(),
        email: em,
        mobile: u.mobile || '',
        role: u.role === 'company_admin' ? 'company_admin' : 'sales_user', // never super_admin via sync
        companyId: req.ctx.role === 'super_admin' ? (u.companyId || 'C-ARGUS') : req.ctx.companyId,
        active: u.active !== false,
        createdAt: u.createdAt || new Date().toISOString().slice(0, 10)
      });
      added++;
    }
  }
  if (added > 0) save();
  ok(res, { synced: added, total: db.users.length });
});
app.patch('/api/users/:id', scopeCompany, (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const u = db.users.find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'not found' });
  if (req.ctx.role !== 'super_admin' && u.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  const knownRoles = (db.roles || []).map(r => r.id);
  if (req.body.role && !knownRoles.includes(req.body.role) && !ROLES.includes(req.body.role)) return res.status(400).json({ error: 'invalid role' });
  if (req.body.role === 'super_admin' && req.ctx.role !== 'super_admin') return res.status(403).json({ error: 'only Super Admin can assign super_admin role' });
  if (req.ctx.role !== 'super_admin') delete req.body.companyId; // company fixed for non-super
  delete req.body.id; delete req.body.email; // identity is fixed
  Object.assign(u, req.body); save();
  audit(req, 'user.update', 'user', u.id, u.companyId, `Updated ${u.name}: ${Object.keys(req.body).join(', ')}`);
  ok(res, u);
});
app.delete('/api/users/:id', scopeCompany, (req, res) => {
  if (req.ctx.role !== 'super_admin') return res.status(403).json({ error: 'super_admin only' });
  const u = db.users.find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'not found' });
  if (u.role === 'super_admin') {
    const totalSuper = db.users.filter(x => x.role === 'super_admin').length;
    if (totalSuper <= 1) return res.status(400).json({ error: 'Cannot remove the last remaining Super Admin' });
    if (req.ctx.id && req.ctx.id === u.id) return res.status(400).json({ error: 'Cannot remove your own logged-in Super Admin account' });
    if (req.ctx.email && (u.email || '').toLowerCase() === req.ctx.email.toLowerCase()) return res.status(400).json({ error: 'Cannot remove your own logged-in Super Admin account' });
  }
  db.users = db.users.filter(x => x.id !== req.params.id);
  save();
  audit(req, 'user.delete', 'user', u.id, u.companyId, `Deleted user ${u.name} (${u.role})`);
  ok(res, { deleted: true });
});

/* categories — global (super) + company-specific; assignments link global cats to companies */
const catsForCompany = cid => {
  const assigned = new Set((db.category_assignments || []).filter(a => a.companyId === cid).map(a => a.categoryId));
  return db.categories.filter(c => (c.scope === 'global' && (c.companyId === null || assigned.has(c.id) || !c.companyId)) || (c.scope === 'company' && c.companyId === cid));
};
app.get('/api/categories', (req, res) => {
  let list = [...db.categories];
  if (req.query.scope && req.query.scope !== 'all') list = list.filter(c => c.scope === req.query.scope);
  if (req.query.companyId) list = list.filter(c => c.scope === 'company' && c.companyId === req.query.companyId);
  if (req.query.active && req.query.active !== 'all') list = list.filter(c => String(!!c.active) === req.query.active);
  list.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  const withCounts = l => l.map(c => ({ ...c, productCount: db.products.filter(p => p.category === c.id && (!req.query.forCompany || p.companyId === req.query.forCompany)).length, assignedTo: (db.category_assignments || []).filter(a => a.categoryId === c.id).map(a => a.companyId) }));
  if (req.query.page || req.query.limit) { const pg = pageOf(list, req); pg.rows = withCounts(pg.rows); return ok(res, pg); }
  ok(res, withCounts(list));
});
app.get('/api/categories/company/:cid', (req, res) => {
  if (req.ctx.role !== 'super_admin' && req.ctx.companyId !== req.params.cid) return res.status(403).json({ error: 'denied' });
  ok(res, catsForCompany(req.params.cid).filter(c => c.active !== false).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)));
});
app.post('/api/categories', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const { name, icon, desc, image, scope, companyId, sortOrder } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (db.categories.some(c => c.id === id)) return res.status(400).json({ error: 'category already exists' });
  const sc = req.ctx.role === 'super_admin' ? (scope || 'global') : 'company';
  const co = sc === 'company' ? (req.ctx.role === 'super_admin' ? (companyId || null) : req.ctx.companyId) : null;
  if (sc === 'company' && !co) return res.status(400).json({ error: 'companyId required for company category' });
  const c = { id, name, icon: icon || '🏭', desc: desc || '', image: image || '', scope: sc, companyId: co, sortOrder: sortOrder != null ? sortOrder : db.categories.length, active: true };
  db.categories.push(c); save();
  audit(req, 'category.create', 'category', id, co, `Created category ${name} (${sc})`);
  ok(res, c);
});
app.put('/api/categories/:id', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const c = db.categories.find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'not found' });
  if (req.ctx.role !== 'super_admin' && !(c.scope === 'company' && c.companyId === req.ctx.companyId)) return res.status(403).json({ error: 'denied' });
  if (req.body.active === false && c.active !== false && !req.query.force) {
    const n = db.products.filter(p => p.category === c.id && !p.archived).length;
    if (n) return res.status(400).json({ error: `category has ${n} live product(s); confirm to avoid orphaning (retry with ?force=1)` });
  }
  for (const k of ['name', 'icon', 'desc', 'image', 'sortOrder', 'active']) if (req.body[k] !== undefined) c[k] = req.body[k];
  save();
  audit(req, 'category.update', 'category', c.id, c.companyId, `Updated category ${c.name}`);
  ok(res, c);
});
app.post('/api/categories/:id/assign', (req, res) => {
  if (req.ctx.role !== 'super_admin') return res.status(403).json({ error: 'super_admin only' });
  const c = db.categories.find(x => x.id === req.params.id);
  if (!c || c.scope !== 'global') return res.status(400).json({ error: 'only global categories can be assigned' });
  const { companyId } = req.body;
  if (!companyById(companyId)) return res.status(400).json({ error: 'unknown company' });
  db.category_assignments = db.category_assignments || [];
  if (!db.category_assignments.some(a => a.categoryId === c.id && a.companyId === companyId)) db.category_assignments.push({ categoryId: c.id, companyId });
  save();
  audit(req, 'category.assign', 'category', c.id, companyId, `Assigned ${c.name} to ${companyId}`);
  ok(res, { assigned: true });
});
app.delete('/api/categories/:id/assign', (req, res) => {
  if (req.ctx.role !== 'super_admin') return res.status(403).json({ error: 'super_admin only' });
  db.category_assignments = (db.category_assignments || []).filter(a => !(a.categoryId === req.params.id && a.companyId === req.query.companyId));
  save();
  audit(req, 'category.unassign', 'category', req.params.id, req.query.companyId, 'Unassigned category');
  ok(res, { assigned: false });
});

/* products — industrial model: sku/brand/mpn/uom/moq/leadTime/warehouse; price null = quotation-only */
const prodText = p => [p.name, p.short, p.desc, p.sku, p.brand, p.mpn, p.category].filter(Boolean).join(' ').toLowerCase();
app.get('/api/products', (req, res) => {
  let list = [...db.products];
  const cid = req.ctx.role === 'super_admin' ? req.query.companyId : (req.companyId || req.ctx.companyId);
  if (req.query.companyId) {
    if (req.ctx.role !== 'super_admin' && req.query.companyId !== req.ctx.companyId) return res.status(403).json({ error: 'denied' });
    list = list.filter(p => p.companyId === req.query.companyId);
  } else if (req.ctx.role !== 'super_admin' && cid) list = list.filter(p => p.companyId === cid);
  if (req.query.visible) list = list.filter(p => String(p.visible) === req.query.visible);
  if (req.query.cat && req.query.cat !== 'all') list = list.filter(p => p.category === req.query.cat);
  if (req.query.brand && req.query.brand !== 'all') list = list.filter(p => p.brand === req.query.brand);
  if (req.query.q) { const q = req.query.q.toLowerCase(); list = list.filter(p => prodText(p).includes(q)); }
  if (req.query.archived && req.query.archived !== 'all') list = list.filter(p => String(!!p.archived) === req.query.archived);
  if (isSalesUser(req)) {
    list = list.filter(salesVisible).map(p => attachProductMedia(applyRolePricing(p, req.ctx.role)));
  } else {
    list = list.map(p => attachProductMedia(attachTierBreakdown(p)));
  }
  if (req.query.page || req.query.limit) return ok(res, pageOf(list, req));
  ok(res, list);
});
app.get('/api/products/:id', (req, res) => {
  const p = db.products.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'not found' });
  if (req.ctx.role !== 'super_admin' && p.companyId !== req.ctx.companyId) return res.status(403).json({ error: 'denied' });
  /* Salespeople may only open published listings — a direct ID hit never leaks a draft */
  if (isSalesUser(req) && !salesVisible(p)) return res.status(404).json({ error: 'not found' });
  /* attach visible media (images, PDFs, video, YouTube) so the detail page can render it */
  const media = (db.product_media || []).filter(m => m.productId === p.id && m.visible !== false)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  const productWithPrice = isSalesUser(req) ? applyRolePricing(p, req.ctx.role) : attachTierBreakdown(p);
  ok(res, { ...productWithPrice, media });
});
app.post('/api/products', scopeCompany, (req, res) => {
  if (req.ctx.role === 'sales_user') return res.status(403).json({ error: 'admin only' });
  if (req.body.price === '') req.body.price = null;
  if (req.body.price != null) req.body.price = Number(req.body.price);
  if (req.body.stock != null && req.body.stock !== '') req.body.stock = Number(req.body.stock);
  const { name, price, stock } = req.body;
  const sku = (req.body.sku && String(req.body.sku).trim()) || ('PRD-' + Date.now().toString(36).slice(-4).toUpperCase() + '-' + Math.random().toString(36).substring(2, 6).toUpperCase());
  const co = req.companyId || req.body.companyId;
  if (!co) return res.status(400).json({ error: 'companyId required' });
  if (!companyById(co)) return res.status(400).json({ error: 'unknown company' });
  if (!name) return res.status(400).json({ error: 'name required' });
  if (price != null && !(price > 0)) return res.status(400).json({ error: 'price must be > 0 or empty (quotation-only)' });
  if (stock == null || stock === '' || !(stock >= 0)) return res.status(400).json({ error: 'stock >= 0 required' });
  if (sku && db.products.some(p => p.sku === sku && p.companyId === co)) return res.status(400).json({ error: `Product already exists in this company` });
  if (req.body.category && !db.categories.some(c => c.id === req.body.category)) return res.status(400).json({ error: 'unknown category' });
  delete req.body.id;
  const p = { id: uid('P-', db.products), sold: 0, featured: false, visible: true, active: true, archived: false, uom: 'Pc', moq: 1, created: new Date().toISOString().slice(0, 10), ...req.body, sku, companyId: co };
  db.products.unshift(p); save();
  audit(req, 'product.create', 'product', p.id, co, `Created product ${name} in ${co}`);
  ok(res, p);
});
app.put('/api/products/:id', scopeCompany, (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  if (req.body.price === '') req.body.price = null;
  if (req.body.price != null) req.body.price = Number(req.body.price);
  if (req.body.stock != null) { req.body.stock = Number(req.body.stock); if (!(req.body.stock >= 0)) return res.status(400).json({ error: 'stock >= 0 required' }); }
  const p = db.products.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'not found' });
  if (req.ctx.role !== 'super_admin' && p.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  if (req.body.price != null && !(req.body.price > 0)) return res.status(400).json({ error: 'price must be > 0 or empty (quotation-only)' });
  if (req.body.sku && req.body.sku !== p.sku && db.products.some(x => x.sku === req.body.sku && x.companyId === p.companyId)) return res.status(400).json({ error: 'SKU already exists in this company' });
  if (req.body.category && !db.categories.some(c => c.id === req.body.category)) return res.status(400).json({ error: 'unknown category' });
  delete req.body.companyId; // products stay with their company
  delete req.body.id;
  Object.assign(p, req.body); save();
  audit(req, 'product.update', 'product', p.id, p.companyId, `Updated ${p.sku || p.id}`);
  ok(res, p);
});
app.delete('/api/products/:id', scopeCompany, (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const idx = db.products.findIndex(x => x.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: 'not found' });
  const p = db.products[idx];
  if (req.ctx.role !== 'super_admin' && p.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  db.products.splice(idx, 1);
  save();
  audit(req, 'product.delete', 'product', p.id, p.companyId, `Deleted SKU ${p.sku || p.id}`);
  ok(res, { deleted: true });
});
app.post('/api/products/sync-local', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const products = Array.isArray(req.body.products) ? req.body.products : [];
  let added = 0;
  for (const p of products) {
    if (!p.sku || !p.name) continue;
    const co = req.ctx.role === 'super_admin' ? (p.companyId || 'C-ARGUS') : req.ctx.companyId;
    if (!companyById(co)) continue;
    if (!db.products.some(x => x.sku === p.sku && x.companyId === co)) {
      db.products.unshift({
        id: p.id && !db.products.some(x => x.id === p.id) ? p.id : uid('P-', db.products),
        sold: 0,
        featured: !!p.featured,
        visible: p.visible !== false,
        active: true,
        archived: false,
        uom: p.uom || 'Pc',
        moq: p.moq || 1,
        created: p.created || new Date().toISOString().slice(0, 10),
        name: p.name,
        sku: p.sku,
        brand: p.brand || '',
        mpn: p.mpn || '',
        short: p.short || '',
        price: p.price != null ? Number(p.price) : null,
        stock: Number(p.stock || 0),
        category: p.category || 'cutting-tools',
        companyId: co,
        desc: p.desc || p.name,
        specs: p.specs || {},
        images: Array.isArray(p.images) ? p.images.filter(u => u && !String(u).startsWith('blob:')) : [],
        video: p.video || ''
      });
      added++;
    }
  }
  if (added > 0) save();
  ok(res, { synced: added, total: db.products.length });
});
app.patch('/api/products/:id/visibility', scopeCompany, (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const p = db.products.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'not found' });
  if (req.ctx.role !== 'super_admin' && p.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  p.visible = !!req.body.visible; save();
  audit(req, 'product.visibility', 'product', p.id, p.companyId, `Visibility → ${p.visible}`);
  ok(res, p);
});
app.patch('/api/products/:id/archive', scopeCompany, (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const p = db.products.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'not found' });
  if (req.ctx.role !== 'super_admin' && p.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  p.archived = req.body.archived !== false;
  if (p.archived) p.visible = false;
  save();
  audit(req, 'product.archive', 'product', p.id, p.companyId, `Archived=${p.archived}`);
  ok(res, p);
});
/* global catalog (super_admin): every company's products in one view, company stays attached */
app.get('/api/catalog', (req, res) => {
  if (req.ctx.role !== 'super_admin') return res.status(403).json({ error: 'super_admin only' });
  let list = [...db.products];
  if (req.query.companyId && req.query.companyId !== 'all') list = list.filter(p => p.companyId === req.query.companyId);
  if (req.query.cat && req.query.cat !== 'all') list = list.filter(p => p.category === req.query.cat);
  if (req.query.brand && req.query.brand !== 'all') list = list.filter(p => p.brand === req.query.brand);
  if (req.query.visible && req.query.visible !== 'all') list = list.filter(p => String(!!p.visible) === req.query.visible);
  if (req.query.avail === 'in') list = list.filter(p => p.stock > 0 && p.price != null && !p.archived);
  if (req.query.avail === 'rfq') list = list.filter(p => p.price == null || p.stock <= 0);
  if (req.query.archived && req.query.archived !== 'all') list = list.filter(p => String(!!p.archived) === req.query.archived);
  if (req.query.q) { const q = req.query.q.toLowerCase(); list = list.filter(p => prodText(p).includes(q)); }
  list.sort((a, b) => String(b.created).localeCompare(String(a.created)));
  const withCo = l => l.map(p => attachProductMedia({ ...p, companyName: (companyById(p.companyId) || {}).name || p.companyId }));
  if (req.query.page || req.query.limit) { const pg = pageOf(list, req); pg.rows = withCo(pg.rows); return ok(res, pg); }
  ok(res, withCo(list));
});

/* uploads → Supabase Storage (public `retail-media` bucket) when configured; local disk only for offline dev.
   Vercel caps request bodies at 4.5 MB and wipes its tmp dir, so the browser uploads straight to Storage
   with a signed URL from /api/uploads/sign; the server never handles the file bytes. */
const MEDIA_TYPES = /^(image|video)\//;
const DOC_TYPES = /^application\/pdf$/i;
/* images, videos and PDF brochures/spec sheets may be uploaded */
const isAllowedUpload = t => MEDIA_TYPES.test(t || '') || DOC_TYPES.test(t || '');
const UPLOAD_KINDS = 'images, videos and PDF documents';
/* image | video | document (PDF) | youtube (metadata-only link) */
const YT_HOSTS = /^(https?:\/\/)?(www\.)?(youtube\.com\/(watch\?v=|shorts\/|embed\/)|youtu\.be\/)[\w-]{5,}/i;
const isYouTubeUrl = u => YT_HOSTS.test(String(u || '').trim());
function resolveMediaType(type, url) {
  const t = String(type || '').toLowerCase();
  if (t === 'image' || t === 'video' || t === 'document' || t === 'pdf') return t === 'pdf' ? 'document' : t;
  if (t === 'youtube' || t === 'video_link') return isYouTubeUrl(url) ? 'youtube' : null;
  if (t) return null;
  const u = String(url || '');
  if (/\.pdf($|\?)/i.test(u)) return 'document';
  if (MEDIA_TYPES.test('image/png') && /\.(jpe?g|png|gif|webp|avif|svg)($|\?)/i.test(u)) return 'image';
  if (/\.(mp4|webm|mov|m4v)($|\?)/i.test(u)) return 'video';
  if (isYouTubeUrl(u)) return 'youtube';
  return null;
}
const safeName = n => String(n || 'file').replace(/[^a-zA-Z0-9.]+/g, '_').slice(-80);
const mediaPath = (req, name) => `${req.ctx.companyId || 'platform'}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName(name)}`;
app.post('/api/uploads/sign', async (req, res) => {
  if (!isWorkflowStaff(req)) return res.status(403).json({ error: 'Your role is not permitted to upload media' });
  if (!SB.enabled) return res.status(501).json({ error: 'Cloud Storage not configured', fallback: true });
  const files = Array.isArray(req.body.files) ? req.body.files.slice(0, 10) : [];
  if (!files.length) return res.status(400).json({ error: 'files[] required' });
  for (const f of files) {
    if (!isAllowedUpload(f.type || '')) return res.status(400).json({ error: `${f.name}: only ${UPLOAD_KINDS} can be uploaded` });
    if (!(f.size > 0) || f.size > SB.MEDIA_MAX_BYTES) return res.status(400).json({ error: `${f.name}: file must be under ${SB.MEDIA_MAX_BYTES / 1024 / 1024} MB` });
  }
  try {
    await SB.ensureMediaBucket();
    const out = [];
    for (const f of files) {
      const p = mediaPath(req, f.name);
      const { data, error } = await SB.admin.storage.from(SB.MEDIA_BUCKET).createSignedUploadUrl(p);
      if (error) throw error;
      out.push({ name: f.name, path: p, signedUrl: data.signedUrl, publicUrl: SB.mediaPublicUrl(p) });
    }
    ok(res, out);
  } catch (e) { res.status(502).json({ error: 'Storage error: ' + e.message }); }
});
const upload = SB.enabled
  ? multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } })
  : multer({ storage: multer.diskStorage({ destination: UP_DIR, filename: (_r, f, cb) => cb(null, Date.now() + '-' + safeName(f.originalname)) }), limits: { fileSize: 50 * 1024 * 1024 } });
/* multipart fallback (small files / clients without signed-URL support) */
app.post('/api/uploads', (req, res, next) => isWorkflowStaff(req) ? next() : res.status(403).json({ error: 'Your role is not permitted to upload media' }), upload.array('files', 10), async (req, res) => {
  const files = req.files || [];
  if (files.some(f => !isAllowedUpload(f.mimetype))) return res.status(400).json({ error: `only ${UPLOAD_KINDS} can be uploaded` });
  if (!SB.enabled) return ok(res, files.map(f => '/uploads/' + f.filename));
  try {
    await SB.ensureMediaBucket();
    const urls = [];
    for (const f of files) {
      const p = mediaPath(req, f.originalname);
      const { error } = await SB.admin.storage.from(SB.MEDIA_BUCKET).upload(p, f.buffer, { contentType: f.mimetype, upsert: false });
      if (error) throw error;
      urls.push(SB.mediaPublicUrl(p));
    }
    ok(res, urls);
  } catch (e) { res.status(502).json({ error: 'Storage error: ' + e.message }); }
});
app.use('/uploads', express.static(UP_DIR));
/* best-effort removal of a file we stored; never blocks the request */
function removeStoredMedia(url) {
  const p = SB.enabled && SB.mediaPathFromUrl(url);
  if (p) SB.admin.storage.from(SB.MEDIA_BUCKET).remove([p]).catch(() => {});
}

/* orders — server computes totals, validates + deducts stock atomically.
   Quotation-only (price null) products are rejected: submit an RFQ instead. */
const FLOW = ['Pending', 'Confirmed', 'Processing', 'Ready for Dispatch', 'Shipped', 'Delivered'];
app.get('/api/orders', scopeCompany, async (req, res) => {
  if (req.companyId) await syncRzpForRetail(req.companyId);   // online (Razorpay) payments are recorded first
  const cid = req.ctx.role === 'super_admin' ? (req.query.companyId && req.query.companyId !== 'all' ? req.query.companyId : null) : req.companyId;
  let list = db.orders.filter(o => (!cid || o.companyId === cid) && partnerSees(req, o));
  if (req.query.status && req.query.status !== 'all') list = list.filter(o => o.status === req.query.status);
  if (req.query.q) { const q = req.query.q.toLowerCase(); list = list.filter(o => (o.id + o.customer + (o.companyName || '') + o.mobile + (o.poRef || '')).toLowerCase().includes(q)); }
  const withCo = l => l.map(o => ({ ...o, companyName2: (companyById(o.companyId) || {}).name || o.companyId }));
  if (req.query.page || req.query.limit) { const pg = pageOf(list, req); pg.rows = withCo(pg.rows); return ok(res, pg); }
  ok(res, withCo(list));
});
app.get('/api/orders/:id', scopeCompany, async (req, res) => {
  const o = db.orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: 'not found' });
  if (req.ctx.role !== 'super_admin' && o.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  if (!o.payUrl) {
    try {
      const co = await biCompanyOf(o.companyId);
      if (co) {
        const pay = await getPayLink({
          biCompanyId: co.id,
          amount: o.total,
          ref: o.invoiceNo || o.id,
          name: o.contact || o.customer,
          email: o.email || '',
          phone: o.mobile,
          desc: o.invoiceNo ? `Invoice ${o.invoiceNo}` : `Order ${o.id}`,
          req, docRef: { type: 'order', id: o.id, companyId: o.companyId }
        });
        if (pay.link) o.payUrl = pay.link;
      }
    } catch {}
  }
  ok(res, o);
});
app.post('/api/orders', scopeCompany, async (req, res) => {
  const { customer, contact, companyName, mobile, address, city, poRef, items, generateInvoice, email } = req.body;
  if (!customer || !mobile || !address || !Array.isArray(items) || !items.length) return res.status(400).json({ error: 'customer, mobile, address, items[] required' });
  const cid = req.companyId;
  let total = 0; const lines = [];
  for (const it of items) { // revalidate stock + price server-side, never trust client
    const p = db.products.find(x => x.id === it.pid && x.companyId === cid);
    if (!p) return res.status(400).json({ error: 'unknown product ' + it.pid });
    if (!p.visible) return res.status(400).json({ error: p.name + ' is not visible in the store' });
    if (p.price == null) return res.status(400).json({ error: p.name + ' is quotation-only — submit a quotation request instead' });
    if (!(it.qty > 0) || it.qty > p.stock) return res.status(400).json({ error: p.name + ' (' + (p.sku || p.id) + '): only ' + p.stock + ' ' + (p.uom || 'pcs') + ' in stock' });
    const finalPrice = isSalesUser(req) ? (applyRolePricing(p, req.ctx.role).price) : p.price;
    total += finalPrice * it.qty;
    lines.push({
      pid: p.id,
      qty: it.qty,
      price: finalPrice,
      name: p.name,
      sku: p.sku || p.id,
      uom: p.uom || 'Pc',
      hsn: p.hsn || '8466.93.90',
      brand: p.brand || ''
    });
  }

  let invoiceNo = null;
  let invoiceDate = null;
  let invoiceDueDate = null;
  if (generateInvoice) {
    const year = new Date().getFullYear();
    const nextNum = Math.floor(1000 + Math.random() * 9000);
    invoiceNo = `INV/${year}-${String(year + 1).slice(2)}/${nextNum}`;
    invoiceDate = new Date().toISOString().slice(0, 10);
    invoiceDueDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  const id = uid('ORD-', db.orders);
  const status = invoiceNo ? 'Confirmed' : 'Pending';
  const history = [['Pending', new Date().toLocaleString()]];
  if (invoiceNo) {
    history.push(['Confirmed', new Date().toLocaleString()]);
  }

  const order = {
    id,
    companyId: cid,
    date: new Date().toISOString().slice(0, 16).replace('T', ' '),
    salesUser: req.ctx.name,
    partnerRole: req.ctx.role,
    ...partnerTagsOf(req.ctx),
    customer,
    contact: contact || customer,
    companyName: companyName || '',
    email: email || '',
    mobile,
    city: city || '',
    address,
    poRef: poRef || '',
    total,
    status,
    invoiceNo: invoiceNo || undefined,
    invoiceDate: invoiceDate || undefined,
    invoiceDueDate: invoiceDueDate || undefined,
    items: lines,
    history
  };

  let payUrl = '';
  try {
    const co = await biCompanyOf(cid);
    if (co) {
      const p = await getPayLink({
        biCompanyId: co.id,
        amount: total,
        ref: invoiceNo || order.id,
        name: contact || customer,
        email: order.email || '',
        phone: mobile,
        desc: invoiceNo ? `Invoice ${invoiceNo}` : `Order ${order.id}`,
        req, docRef: { type: 'order', id: order.id, companyId: order.companyId }
      });
      payUrl = p.link || '';
    }
  } catch {}
  order.payUrl = payUrl;

  for (const l of lines) { const p = db.products.find(x => x.id === l.pid); p.stock -= l.qty; p.sold = (p.sold || 0) + l.qty; } // single atomic write
  db.orders.unshift(order); save();
  if (typeof triggerErpOrderDeduction === 'function') {
    await triggerErpOrderDeduction(order, lines);   // awaited: on Vercel the work stops once the reply is sent
  }
  await reportOrderToBI(order);
  if (invoiceNo) {
    audit(req, 'order.create_with_invoice', 'order', order.id, order.companyId, `Created order with Tax Invoice ${invoiceNo}`);
  }
  ok(res, order);
});

app.post('/api/orders/:id/raise-invoice', scopeCompany, (req, res) => {
  const o = db.orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  if (req.ctx.role !== 'super_admin' && o.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });

  if (o.invoiceNo) {
    return ok(res, { success: true, order: o, invoiceNo: o.invoiceNo, invoiceDate: o.invoiceDate });
  }

  const year = new Date().getFullYear();
  const nextNum = Math.floor(1000 + Math.random() * 9000);
  const invoiceNo = `INV/${year}-${String(year + 1).slice(2)}/${nextNum}`;
  const invoiceDate = new Date().toISOString().slice(0, 10);
  const dueDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  o.invoiceNo = invoiceNo;
  o.invoiceDate = invoiceDate;
  o.invoiceDueDate = dueDate;
  if (o.status === 'Pending') {
    o.status = 'Confirmed';
    o.history.push(['Confirmed', new Date().toLocaleString()]);
  }
  save();
  audit(req, 'order.raise_invoice', 'order', o.id, o.companyId, `Generated Tax Invoice ${invoiceNo}`);

  ok(res, {
    success: true,
    order: o,
    invoiceNo,
    invoiceDate,
    invoiceDueDate: dueDate
  });
});

/* ---- payments on invoices (recorded by hand: the UPI QR itself cannot report a payment) ----
   An invoice is an order that has an invoiceNo (or a quotation that was invoiced without an order); payments live on that record. */
const money2 = n => Math.round((Number(n) || 0) * 100) / 100;
function invoiceTotalOf(doc) {
  const items = Array.isArray(doc.items) ? doc.items : [];
  const subtotal = items.reduce((a, it) => a + (Number(it.price != null ? it.price : (doc.quotePrice || 0)) || 0) * (Number(it.qty) || 1), 0);
  return money2(doc.total || Math.round(subtotal * 1.18));
}
function paySummary(doc, total) {
  const payments = Array.isArray(doc.payments) ? doc.payments : [];
  const paidAmount = money2(payments.reduce((a, p) => a + (Number(p.amount) || 0), 0));
  const balance = money2(Math.max(0, total - paidAmount));
  const paymentStatus = total > 0 && balance <= 0.009 ? 'Paid' : paidAmount > 0 ? 'Partly paid' : 'Unpaid';
  return { payments, paidAmount, balance, paymentStatus };
}
function recordPayment(req, res, doc, kind) {
  if (!doc) return res.status(404).json({ error: `${kind} not found` });
  if (req.ctx.role !== 'super_admin' && doc.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  if (!isFinance(req)) return res.status(403).json({ error: 'Only an admin or finance user can record a payment' });
  if (!doc.invoiceNo) return res.status(400).json({ error: 'Raise the tax invoice before recording a payment' });
  if (doc.status === 'Cancelled') return res.status(400).json({ error: 'This invoice is cancelled' });
  const b = req.body || {};
  const amount = money2(b.amount);
  const mode = ['UPI', 'Bank transfer', 'Cash', 'Cheque'].includes(b.mode) ? b.mode : 'UPI';
  const utr = String(b.utr || '').trim().slice(0, 60);
  const total = invoiceTotalOf(doc);
  const sum = paySummary(doc, total);
  if (!(amount > 0)) return res.status(400).json({ error: 'Enter the amount received' });
  if (amount > sum.balance + 0.009) return res.status(400).json({ error: `The amount is more than the balance due (₹${sum.balance})` });
  if (mode !== 'Cash' && !utr) return res.status(400).json({ error: 'Enter the UTR / transaction reference number' });
  const dupe = utr && (doc.payments || []).some(p => String(p.utr || '').toLowerCase() === utr.toLowerCase());
  if (dupe) return res.status(409).json({ error: 'A payment with this UTR is already recorded on this invoice' });
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? b.date : new Date().toISOString().slice(0, 10);
  doc.payments = doc.payments || [];
  doc.payments.push({
    id: uid('PAY-', doc.payments), amount, date, mode, utr,
    note: String(b.note || '').slice(0, 300), proof: b.proof ? String(b.proof).slice(0, 500) : '',
    recordedBy: req.ctx.name || '', recordedAt: new Date().toISOString()
  });
  save();
  audit(req, 'invoice.payment', kind.toLowerCase(), doc.id, doc.companyId, `Payment ₹${amount} (${mode}${utr ? ' ' + utr : ''}) on ${doc.invoiceNo}`);
  ok(res, { ...paySummary(doc, total) });
}
function removePayment(req, res, doc, kind) {
  if (!doc) return res.status(404).json({ error: `${kind} not found` });
  if (req.ctx.role !== 'super_admin' && doc.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  if (!isAdmin(req)) return res.status(403).json({ error: 'Only an admin can remove a recorded payment' });
  const before = (doc.payments || []).length;
  doc.payments = (doc.payments || []).filter(p => p.id !== req.params.pid);
  if (doc.payments.length === before) return res.status(404).json({ error: 'Payment not found' });
  save();
  audit(req, 'invoice.payment_removed', kind.toLowerCase(), doc.id, doc.companyId, `Removed payment ${req.params.pid} from ${doc.invoiceNo}`);
  ok(res, { ...paySummary(doc, invoiceTotalOf(doc)) });
}
app.post('/api/orders/:id/payments', scopeCompany, (req, res) => recordPayment(req, res, db.orders.find(x => x.id === req.params.id), 'Order'));
app.delete('/api/orders/:id/payments/:pid', scopeCompany, (req, res) => removePayment(req, res, db.orders.find(x => x.id === req.params.id), 'Order'));
app.post('/api/quotations/:id/payments', scopeCompany, (req, res) => recordPayment(req, res, db.quotations.find(x => x.id === req.params.id), 'Quotation'));
app.delete('/api/quotations/:id/payments/:pid', scopeCompany, (req, res) => removePayment(req, res, db.quotations.find(x => x.id === req.params.id), 'Quotation'));

app.get('/api/invoices', scopeCompany, async (req, res) => {
  if (req.companyId) await syncRzpForRetail(req.companyId);   // online (Razorpay) payments are recorded first
  const cid = req.ctx.role === 'super_admin' ? (req.query.companyId && req.query.companyId !== 'all' ? req.query.companyId : null) : req.companyId;

  // Gather orders with invoiceNo
  const invoicedOrders = (db.orders || []).filter(o => o.invoiceNo && (!cid || o.companyId === cid) && partnerSees(req, o));

  const invoices = invoicedOrders.map(o => {
    const items = (o.items || []).map(it => {
      const p = (db.products || []).find(x => x.id === it.pid) || {};
      return {
        pid: it.pid,
        qty: it.qty,
        price: it.price,
        name: it.name || p.name || it.pid,
        sku: it.sku || p.sku || it.pid,
        uom: it.uom || p.uom || 'Pc',
        hsn: it.hsn || p.hsn || '8466.93.90',
        brand: it.brand || p.brand || ''
      };
    });
    const subtotal = items.reduce((acc, it) => acc + (Number(it.price) || 0) * (Number(it.qty) || 1), 0);
    const gstAmount = Math.round(subtotal * 0.18);
    const total = o.total || Math.round(subtotal * 1.18);

    return {
      id: o.invoiceNo,
      invoiceNo: o.invoiceNo,
      orderId: o.id,
      companyId: o.companyId,
      companyName2: (companyById(o.companyId) || {}).name || o.companyId,
      date: o.invoiceDate || (o.date ? o.date.slice(0, 10) : new Date().toISOString().slice(0, 10)),
      dueDate: o.invoiceDueDate || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      customer: o.customer,
      contact: o.contact || o.customer,
      companyName: o.companyName || '',
      email: o.email || o.customerEmail || '',
      mobile: o.mobile,
      address: o.address,
      city: o.city || '',
      poRef: o.poRef || '',
      status: o.status === 'Cancelled' ? 'Cancelled' : 'Issued',
      subtotal,
      taxableAmount: subtotal,
      gstAmount,
      total,
      items,
      ...paySummary(o, total)
    };
  });

  // Also include any quotations that were invoiced but not yet linked to an order in invoices list
  const invoicedQuotes = (db.quotations || []).filter(q => q.invoiceNo && (!cid || q.companyId === cid) && partnerSees(req, q));
  for (const q of invoicedQuotes) {
    if (!invoices.some(inv => inv.invoiceNo === q.invoiceNo || (q.orderId && inv.orderId === q.orderId))) {
      const items = (q.items || []).map(it => {
        const p = (db.products || []).find(x => x.id === it.pid) || {};
        return {
          pid: it.pid,
          qty: it.qty || 1,
          price: it.price != null ? it.price : (q.quotePrice || 0),
          name: it.name || p.name || it.pid,
          sku: it.sku || p.sku || it.pid,
          uom: it.uom || p.uom || 'Pc',
          hsn: it.hsn || p.hsn || '8466.93.90',
          brand: it.brand || p.brand || ''
        };
      });
      const subtotal = items.reduce((acc, it) => acc + (Number(it.price) || 0) * (Number(it.qty) || 1), 0);
      const gstAmount = Math.round(subtotal * 0.18);
      const total = Math.round(subtotal * 1.18);
      invoices.push({
        id: q.invoiceNo,
        invoiceNo: q.invoiceNo,
        orderId: q.orderId || '—',
        quotationId: q.id,
        companyId: q.companyId,
        companyName2: (companyById(q.companyId) || {}).name || q.companyId,
        date: q.invoiceDate || (q.date ? q.date.slice(0, 10) : new Date().toISOString().slice(0, 10)),
        dueDate: q.invoiceDueDate || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        customer: q.contact || q.requestedBy || 'Industrial Client',
        contact: q.contact || q.requestedBy || '',
        companyName: q.companyName || '',
        email: q.email || '',
        mobile: q.mobile || '',
        address: q.address || '—',
        city: q.city || '',
        poRef: q.poRef || '',
        status: 'Issued',
        subtotal,
        taxableAmount: subtotal,
        gstAmount,
        total,
        items,
        ...paySummary(q, total)
      });
    }
  }

  // Search filter
  let list = invoices;
  if (req.query.q) {
    const q = req.query.q.toLowerCase();
    list = list.filter(inv =>
      (inv.invoiceNo + (inv.orderId || '') + (inv.customer || '') + (inv.companyName || '') + (inv.mobile || '') + (inv.poRef || '')).toLowerCase().includes(q)
    );
  }

  // Sort newest first
  list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.invoiceNo || '').localeCompare(a.invoiceNo || ''));

  if (req.query.page || req.query.limit) {
    return ok(res, pageOf(list, req));
  }
  ok(res, list);
});

app.patch('/api/orders/:id/status', scopeCompany, async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'admin only' });
  const o = db.orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: 'not found' });
  if (req.ctx.role !== 'super_admin' && o.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  const next = req.body.status;
  if (next !== 'Cancelled' && !FLOW.includes(next)) return res.status(400).json({ error: 'invalid status ' + next });
  if (o.status === 'Cancelled' || o.status === 'Delivered') return res.status(400).json({ error: o.status + ' is final' });
  if (next === 'Cancelled' || FLOW.indexOf(next) >= FLOW.indexOf(o.status)) {
    o.status = next; o.history.push([next, new Date().toLocaleString()]);
    if (next === 'Cancelled') for (const l of o.items) { const p = db.products.find(x => x.id === l.pid); if (p) p.stock += l.qty; } // restock policy
    save();
    await reportOrderToBI(o);
    audit(req, 'order.status', 'order', o.id, o.companyId, `Status → ${next}`);
    return ok(res, o);
  }
  return res.status(400).json({ error: 'invalid transition ' + o.status + ' → ' + next });
});

/* quotations (RFQ) — maps to the ERP Quotations module; supports single & multi-item quotations */
const QFLOW = ['Pending', 'Quoted', 'Accepted', 'Rejected', 'Cancelled'];
app.get('/api/quotations', scopeCompany, async (req, res) => {
  if (req.companyId) await syncRzpForRetail(req.companyId);   // online (Razorpay) payments are recorded first
  const cid = req.ctx.role === 'super_admin' ? (req.query.companyId && req.query.companyId !== 'all' ? req.query.companyId : null) : req.companyId;
  let list = db.quotations.filter(q => (!cid || q.companyId === cid) && partnerSees(req, q));
  if (req.ctx.role === 'sales_user' && req.query.mine === '1') list = list.filter(q => q.requestedBy === req.ctx.name);
  if (req.query.status && req.query.status !== 'all') list = list.filter(q => q.status === req.query.status);
  const withNames = l => l.map(q => {
    const p = db.products.find(x => x.id === q.pid) || {};
    const firstItem = (Array.isArray(q.items) && q.items[0]) ? q.items[0] : null;
    let invoicePayment = null;
    if (q.invoiceNo) {
      const linked = q.orderId ? db.orders.find(x => x.id === q.orderId) : null;
      const src = linked && linked.invoiceNo ? linked : q;
      const t = invoiceTotalOf(src);
      const ps = paySummary(src, t);
      invoicePayment = { total: t, paidAmount: ps.paidAmount, balance: ps.balance, paymentStatus: ps.paymentStatus };
    }
    return {
      ...q,
      invoicePayment,
      productName: p.name || (firstItem ? firstItem.name : q.pid) || 'Commercial Indent',
      sku: p.sku || (firstItem ? firstItem.sku : ''),
      companyName2: (companyById(q.companyId) || {}).name || q.companyId
    };
  });
  if (req.query.page || req.query.limit) { const pg = pageOf(list, req); pg.rows = withNames(pg.rows); return ok(res, pg); }
  ok(res, withNames(list));
});

app.post('/api/quotations', scopeCompany, (req, res) => {
  const { pid, qty, techReq, deliveryReq, companyName, contact, mobile, email, address, city, state, pin, poRef, items } = req.body;
  const cid = req.companyId;

  // Handle multi-item quotation (from Cart / Checkout)
  if (Array.isArray(items) && items.length > 0) {
    const enrichedItems = [];
    let subtotal = 0;
    for (const it of items) {
      const p = db.products.find(x => x.id === it.pid) || {};
      const itPrice = it.price != null ? Number(it.price) : (p.price != null ? Number(p.price) : 0);
      const itQty = Number(it.qty) || 1;
      enrichedItems.push({
        pid: it.pid,
        qty: itQty,
        price: itPrice,
        name: it.name || p.name || it.pid,
        sku: it.sku || p.sku || '',
        uom: it.uom || p.uom || 'Pc',
        brand: it.brand || p.brand || '',
        desc: it.desc || p.desc || ''
      });
      subtotal += itPrice * itQty;
    }

    const tot = totalsOf(enrichedItems, req.body.discountType, req.body.discountValue);
    const q = {
      id: uid('Q-', db.quotations),
      companyId: cid,
      date: new Date().toISOString().slice(0, 16).replace('T', ' '),
      requestedBy: req.ctx.name || contact || companyName || 'Client',
      pid: enrichedItems[0]?.pid || '',
      qty: enrichedItems.reduce((a, b) => a + b.qty, 0),
      items: enrichedItems,
      subtotal,
      discountType: tot.discount.type, discountValue: tot.discount.value, discountAmount: tot.discount.amount,
      quotePrice: subtotal,
      total: tot.total,
      techReq: techReq || '',
      deliveryReq: deliveryReq || '',
      companyName: companyName || '',
      contact: contact || '',
      mobile: mobile || '',
      email: email || '',
      address: address || '',
      city: city || '',
      state: state || '',
      pin: pin || '',
      poRef: poRef || '',
      status: 'Pending',
      adminNote: '',
      ...partnerTagsOf(req.ctx)
    };
    db.quotations.unshift(q);
    save();
    audit(req, 'quote.create', 'quotation', q.id, q.companyId, `Created cart quotation with ${enrichedItems.length} items`);
    return ok(res, q);
  }

  // Single SKU quotation (legacy RFQ modal)
  const p = db.products.find(x => x.id === pid && x.companyId === req.companyId);
  if (!p) return res.status(400).json({ error: 'unknown product' });
  if (!(qty > 0)) return res.status(400).json({ error: 'quantity required' });
  const q = {
    id: uid('Q-', db.quotations),
    companyId: req.companyId,
    date: new Date().toISOString().slice(0, 16).replace('T', ' '),
    requestedBy: req.ctx.name,
    pid,
    qty,
    items: [{
      pid: p.id,
      qty: Number(qty),
      price: p.price != null ? Number(p.price) : 0,
      name: p.name,
      sku: p.sku || '',
      uom: p.uom || 'Pc'
    }],
    techReq: techReq || '',
    deliveryReq: deliveryReq || '',
    companyName: companyName || '',
    contact: contact || '',
    mobile: mobile || '',
    email: email || '',
    address: address || '',
    city: city || '',
    state: state || '',
    pin: pin || '',
    poRef: poRef || '',
    status: 'Pending',
    quotePrice: p.price != null ? Number(p.price) : null,
    adminNote: '',
    ...partnerTagsOf(req.ctx)
  };
  db.quotations.unshift(q);
  save();
  audit(req, 'quote.create', 'quotation', q.id, q.companyId, `Created RFQ for ${p.name}`);
  ok(res, q);
});

app.patch('/api/quotations/:id', scopeCompany, (req, res) => {
  const q = db.quotations.find(x => x.id === req.params.id);
  if (!q) return res.status(404).json({ error: 'not found' });
  if (req.ctx.role !== 'super_admin' && q.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  const { status, quotePrice, adminNote } = req.body;
  if (status && !QFLOW.includes(status)) return res.status(400).json({ error: 'invalid status' });
  if (status) q.status = status;
  if (quotePrice != null) q.quotePrice = quotePrice;
  if (adminNote != null) q.adminNote = adminNote;
  save();
  audit(req, 'quote.respond', 'quotation', q.id, q.companyId, `RFQ → ${q.status}${q.quotePrice != null ? ' @ ' + q.quotePrice : ''}`);
  ok(res, q);
});

/* Convert confirmed quotation into a Tax Invoice & Order */
function raiseQuotationInvoice(q, actor, discountOverride) {
  if (discountOverride) {   // the invoice has its OWN discount (can differ from the quotation's)
    const d = discountOf(totalsOf(q.items || [], 'none', 0).subtotal, discountOverride.type, discountOverride.value);
    q.invDiscountType = d.type; q.invDiscountValue = d.value; q.invDiscountAmount = d.amount;
  } else if (q.invDiscountType === undefined) {   // first time: start from the quotation's discount
    q.invDiscountType = q.discountType || 'none'; q.invDiscountValue = q.discountValue || 0; q.invDiscountAmount = q.discountAmount || 0;
  }
  const year = new Date().getFullYear();
  const nextNum = Math.floor(1000 + Math.random() * 9000);
  const invoiceNo = q.invoiceNo || `INV/${year}-${String(year + 1).slice(2)}/${nextNum}`;
  const invoiceDate = new Date().toISOString().slice(0, 10);
  const dueDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  let orderItems = [];
  if (Array.isArray(q.items) && q.items.length) {
    orderItems = q.items.map(it => ({
      pid: it.pid,
      qty: it.qty,
      price: it.price != null ? it.price : (q.quotePrice || 0),
      name: it.name,
      sku: it.sku,
      uom: it.uom
    }));
  } else if (q.pid) {
    const p = db.products.find(x => x.id === q.pid) || {};
    orderItems = [{
      pid: q.pid,
      qty: q.qty || 1,
      price: q.quotePrice != null ? q.quotePrice : (p.price || 0),
      name: p.name || q.pid,
      sku: p.sku || q.pid,
      uom: p.uom || 'Pc'
    }];
  }

  // Deduct inventory stock if not yet deducted
  if (!q.invoiced) {
    for (const it of orderItems) {
      const p = db.products.find(x => x.id === it.pid);
      if (p && p.stock >= it.qty) {
        p.stock -= it.qty;
        p.sold = (p.sold || 0) + it.qty;
      }
    }
  }

  const tot = totalsOf(orderItems, q.invDiscountType, q.invDiscountValue);
  const grandTotal = tot.total;
  q.invoiceTotal = grandTotal; q.invDiscountAmount = tot.discount.amount;

  let orderId = q.orderId;
  if (!orderId) {
    orderId = uid('ORD-', db.orders);
    const newOrder = {
      id: orderId,
      companyId: q.companyId,
      date: new Date().toISOString().slice(0, 16).replace('T', ' '),
      salesUser: actor.name,
      partnerRole: actor.role,
      payments: Array.isArray(q.payments) ? q.payments.map(x => ({ ...x })) : [],
      ...(q.partnerCompanyId ? { partnerCompanyId: q.partnerCompanyId, partnerCompanyName: q.partnerCompanyName || '', partnerType: q.partnerType || null, placedByEmail: q.placedByEmail || '' } : partnerTagsOf(actor)),
      customer: q.contact || q.requestedBy || q.companyName || 'Industrial Client',
      contact: q.contact || q.requestedBy || '',
      companyName: q.companyName || '',
      mobile: q.mobile || '',
      city: q.city || '',
      address: q.address || '—',
      poRef: q.poRef || '',
      email: q.email || '',
      discountType: q.invDiscountType, discountValue: q.invDiscountValue, discountAmount: q.invDiscountAmount,
      total: grandTotal,
      status: 'Confirmed',
      invoiceNo,
      items: orderItems,
      history: [
        ['Pending', new Date().toLocaleString()],
        ['Confirmed', new Date().toLocaleString()]
      ]
    };
    db.orders.unshift(newOrder);
  } else {
    const existingOrder = db.orders.find(o => o.id === orderId);
    if (existingOrder) {
      existingOrder.discountType = q.invDiscountType; existingOrder.discountValue = q.invDiscountValue; existingOrder.discountAmount = q.invDiscountAmount; existingOrder.total = grandTotal;
      existingOrder.invoiceNo = invoiceNo;
      existingOrder.status = 'Confirmed';
      existingOrder.history.push(['Confirmed', new Date().toLocaleString()]);
    }
  }

  q.status = 'Accepted';
  q.invoiced = true;
  q.invoiceNo = invoiceNo;
  q.invoiceDate = invoiceDate;
  q.invoiceDueDate = dueDate;
  q.orderId = orderId;
  q.adminNote = (q.adminNote ? (q.adminNote + ' • ') : '') + 'Tax Invoice Raised: ' + invoiceNo;

  return { invoiceNo, invoiceDate, dueDate, orderId, grandTotal, orderItems, items: orderItems };
}
app.post('/api/quotations/:id/raise-invoice', scopeCompany, async (req, res) => {
  const q = db.quotations.find(x => x.id === req.params.id);
  if (!q) return res.status(404).json({ error: 'Quotation not found' });
  if (req.ctx.role !== 'super_admin' && q.companyId !== req.companyId) return res.status(403).json({ error: 'denied' });
  const b = req.body || {};
  const r = raiseQuotationInvoice(q, req.ctx, b.discountValue != null && b.discountValue !== '' ? { type: b.discountType, value: b.discountValue } : null);
  const { invoiceNo, invoiceDate, dueDate, orderId, grandTotal, orderItems } = r;
  save();
  audit(req, 'quote.raise_invoice', 'quotation', q.id, q.companyId, `Raised Tax Invoice ${invoiceNo} for Order ${orderId}`);
  let mail = null;
  if (b.sendMail !== false && q.email) {
    mail = await sendDocMail({ kind: 'invoice', doc: { ...q, invoiceNo, items: orderItems }, req });
    if (mail.ok) q.invoiceMailedAt = new Date().toISOString(); q.mailError = mail.ok ? '' : mail.error; save();
  }
  ok(res, {
    success: true,
    quotation: q,
    invoiceNo,
    invoiceDate,
    dueDate,
    orderId,
    total: grandTotal,
    discountAmount: q.invDiscountAmount || 0,
    mail,
    items: orderItems
  });
});

/* stats — every metric computed from live DB rows */
app.get('/api/stats/platform', (req, res) => {
  if (req.ctx.role !== 'super_admin') return res.status(403).json({ error: 'super_admin only' });
  const byStatus = s => db.orders.filter(o => o.status === s).length;
  const byQ = s => db.quotations.filter(q => q.status === s).length;
  const catDist = db.categories.filter(c => c.scope === 'global').map(c => ({ id: c.id, name: c.name, icon: c.icon, products: db.products.filter(p => p.category === c.id && !p.archived).length }));
  const act = {};
  for (const o of db.orders) { const d = String(o.date).slice(0, 10); act[d] = (act[d] || 0) + 1; }
  const growth = {};
  for (const c of db.companies) { const m = String(c.createdAt || '').slice(0, 7); if (m) growth[m] = (growth[m] || 0) + 1; }
  ok(res, {
    companies: db.companies.length,
    activeCompanies: db.companies.filter(c => (c.storeStatus || c.status) === 'active').length,
    suspendedCompanies: db.companies.filter(c => (c.storeStatus || c.status) !== 'active').length,
    admins: db.users.filter(u => u.role === 'company_admin').length,
    salesUsers: db.users.filter(u => u.role === 'sales_user').length,
    products: db.products.filter(p => !p.archived).length,
    visibleProducts: db.products.filter(p => p.visible && !p.archived).length,
    categories: db.categories.filter(c => c.scope === 'global').length,
    orders: db.orders.length,
    pendingOrders: byStatus('Pending'),
    quotes: db.quotations.length,
    openQuotes: byQ('Pending'),
    gmv: db.orders.reduce((a, o) => a + o.total, 0),
    orderStatus: ['Pending', 'Confirmed', 'Processing', 'Ready for Dispatch', 'Shipped', 'Delivered', 'Cancelled'].map(s => ({ status: s, count: byStatus(s) })),
    quoteStatus: ['Pending', 'Quoted', 'Accepted', 'Rejected', 'Cancelled'].map(s => ({ status: s, count: byQ(s) })),
    categoryDist: catDist,
    orderActivity: Object.entries(act).sort().slice(-14).map(([date, count]) => ({ date, count })),
    companyGrowth: Object.entries(growth).sort().map(([month, count]) => ({ month, count })),
    byCompany: db.companies.map(c => ({ id: c.id, code: c.code || c.id, name: c.name, logo: c.logo, city: c.city, industry: c.industry, status: c.storeStatus || c.status, users: usersOf(c.id).length, products: productsOf(c.id).filter(p => !p.archived).length, orders: ordersOf(c.id).length, pending: ordersOf(c.id).filter(o => o.status === 'Pending').length, revenue: ordersOf(c.id).reduce((a, o) => a + o.total, 0) }))
  });
});
app.get('/api/stats/company', scopeCompany, (req, res) => {
  const cid = req.companyId;
  const ps = db.products.filter(p => p.companyId === cid), os = db.orders.filter(o => o.companyId === cid);
  const qs = db.quotations.filter(q => q.companyId === cid);
  ok(res, { products: ps.length, visible: ps.filter(p => p.visible).length, lowStock: ps.filter(p => p.stock <= 10).length, quotationOnly: ps.filter(p => p.price == null).length, orders: os.length, pending: os.filter(o => o.status === 'Pending').length, delivered: os.filter(o => o.status === 'Delivered').length, revenue: os.reduce((a, o) => a + o.total, 0), openQuotes: qs.filter(q => q.status === 'Pending').length });
});
function defaultInvoiceProfile(cid) {
  const co = (db.companies || []).find(c => c.id === cid) || {};
  return {
    companyName: co.name || 'ARGUS CNC TECHNOLOGIES PVT. LTD.',
    tagline: co.description || 'High-Precision CNC Machine Tools & Connected Factory Automation',
    logo: (co.logo && (co.logo.startsWith('data:') || co.logo.startsWith('http') || co.logo.startsWith('/'))) ? co.logo : '',
    regAddress: co.address || 'Plot 18, Sector 10, MIDC Industrial Area, Bhosari',
    city: co.city || 'Pune',
    state: co.state || 'Maharashtra',
    stateCode: '27 (Maharashtra)',
    pin: co.pin || '411026',
    country: 'India',
    gstin: co.gstin || '27AAACA1234A1Z5',
    pan: co.pan || 'AAACA1234A',
    cin: co.cin || 'U29253PN2021PTC198765',
    email: co.email || 'technologiesargus@gmail.com',
    phone: co.phone || '+91 98765 43210',
    bankName: 'HDFC Bank Ltd.',
    accName: (co.name ? co.name.toUpperCase() : 'ARGUS CNC TECHNOLOGIES') + ' PVT LTD',
    accNo: '50200067891234',
    ifsc: 'HDFC0001234',
    branch: (co.city || 'Bhosari') + ' Industrial Branch',
    upiId: 'arguscnc@hdfcbank',
    qrMode: 'dynamic',
    customQrImage: '',
    signatureImage: '',
    signatoryName: 'Authorized Signatory',
    signatoryDesignation: 'Commercial & Accounts Department',
    quotationTerms: '1. Prices quoted are firm and valid for 30 days.\n2. Payment: 100% against proforma invoice or agreed credit terms.\n3. GST extra as applicable.\n4. Delivery: Ready stock within 48h; custom tooling 5-7 days.',
    invoiceTerms: '1. Declared that particulars are true and correct.\n2. Interest @ 18% p.a. on delayed payments beyond due date.\n3. Goods once sold cannot be returned without RMA.\n4. Disputes subject to Pune, Maharashtra jurisdiction.'
  };
}

app.get('/api/settings', scopeCompany, (req, res) => {
  const cid = req.companyId;
  const current = (db.settings && db.settings[cid]) || {};
  if (!current.invoiceProfile) {
    current.invoiceProfile = defaultInvoiceProfile(cid);
  }
  ok(res, current);
});

app.put('/api/settings', scopeCompany, (req, res) => {
  if (req.ctx.role === 'sales_user') return res.status(403).json({ error: 'admin only' });
  const { companyId: _c, ...vals } = req.body;
  db.settings = db.settings || {};
  db.settings[req.companyId] = { ...(db.settings[req.companyId] || {}), ...vals }; save();
  audit(req, 'settings.company', 'settings', req.companyId, req.companyId, `Updated store settings: ${Object.keys(req.body).join(', ')}`);
  ok(res, db.settings[req.companyId]);
});

app.get('/api/settings/invoice-profile', scopeCompany, (req, res) => {
  const cid = req.companyId || 'C-ARGUS';
  db.settings = db.settings || {};
  db.settings[cid] = db.settings[cid] || {};
  const profile = db.settings[cid].invoiceProfile || defaultInvoiceProfile(cid);
  ok(res, profile);
});

app.put('/api/settings/invoice-profile', scopeCompany, (req, res) => {
  if (req.ctx.role === 'sales_user') return res.status(403).json({ error: 'admin only' });
  const cid = req.companyId || req.body.companyId || 'C-ARGUS';
  db.settings = db.settings || {};
  db.settings[cid] = db.settings[cid] || {};
  const current = db.settings[cid].invoiceProfile || defaultInvoiceProfile(cid);
  const updated = { ...current, ...req.body };
  db.settings[cid].invoiceProfile = updated;

  // Also sync primary company attributes to db.companies
  const co = (db.companies || []).find(c => c.id === cid);
  if (co) {
    if (updated.companyName) co.name = updated.companyName;
    if (updated.logo && (updated.logo.startsWith('data:image') || updated.logo.startsWith('http') || updated.logo.startsWith('/'))) co.logo = updated.logo;
    if (updated.city) co.city = updated.city;
    if (updated.regAddress) co.address = updated.regAddress;
    if (updated.phone) co.phone = updated.phone;
    if (updated.email) co.email = updated.email;
    if (updated.gstin) co.gstin = updated.gstin;
    if (updated.pan) co.pan = updated.pan;
    if (updated.cin) co.cin = updated.cin;
    if (updated.state) co.state = updated.state;
    if (updated.pin) co.pin = updated.pin;
    co.updatedAt = new Date().toISOString();
  }

  save();
  audit(req, 'settings.invoice_profile', 'invoiceProfile', cid, cid, `Updated invoice & quotation profile for company ${cid}`);
  ok(res, updated);
});

/* product media metadata (binaries stay on disk/Storage; company-scoped) */
function mediaVisible(m, req) {
  if (req.ctx.role === 'super_admin') return true;
  return m.companyId === (req.companyId || req.ctx.companyId);
}
app.get('/api/media', scopeCompany, (req, res) => {
  let list = [...(db.product_media || [])].filter(m => mediaVisible(m, req));
  if (req.query.companyId && req.ctx.role === 'super_admin') list = list.filter(m => m.companyId === req.query.companyId);
  if (req.query.productId) list = list.filter(m => m.productId === req.query.productId);
  if (req.query.type && req.query.type !== 'all') list = list.filter(m => m.type === req.query.type);
  list.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  const withNames = l => l.map(m => ({ ...m, productName: (db.products.find(p => p.id === m.productId) || {}).name || m.productId, companyName: (companyById(m.companyId) || {}).name || m.companyId }));
  if (req.query.page || req.query.limit) { const pg = pageOf(list, req); pg.rows = withNames(pg.rows); return ok(res, pg); }
  ok(res, withNames(list));
});
app.post('/api/media', scopeCompany, (req, res) => {
  if (!isWorkflowStaff(req)) return res.status(403).json({ error: 'Your role is not permitted to manage media' });
  const { productId, type, url, primary, visible, title, alt, description, desc } = req.body;
  const co = req.companyId || req.body.companyId;
  if (!productId || !url) return res.status(400).json({ error: 'productId and url required' });
  const p = db.products.find(x => x.id === productId && x.companyId === co);
  if (!p) return res.status(400).json({ error: 'unknown product in this company' });
  const t = resolveMediaType(type, url);
  if (!t) return res.status(400).json({ error: `unsupported media type "${type}" — use image, video, document or youtube` });
  if (t === 'youtube' && !isYouTubeUrl(url)) return res.status(400).json({ error: 'Enter a valid YouTube link (youtube.com/watch?v=… or youtu.be/…)' });
  const siblings = db.product_media.filter(m => m.productId === productId);
  const descVal = description !== undefined ? description : (desc !== undefined ? desc : (alt || ''));
  const m = {
    id: uid('M-', db.product_media),
    companyId: co,
    productId,
    sku: p.sku || '',
    type: t,
    url: String(url).slice(0, 2000),
    title: title ? String(title).slice(0, 200) : '',
    alt: alt ? String(alt).slice(0, 300) : (descVal ? String(descVal).slice(0, 300) : ''),
    description: descVal ? String(descVal).slice(0, 1000) : '',
    primary: (t === 'image' || t === 'video') && primary !== false && siblings.filter(s => s.type === t).length === 0,
    visible: visible !== false,
    sortOrder: siblings.length,
    createdAt: new Date().toISOString().slice(0, 10)
  };
  if (m.primary) siblings.forEach(s => { if (s.type === t) s.primary = false; });
  db.product_media.push(m);
  if (t === 'image' && !(p.images || []).includes(m.url)) p.images = [...(p.images || []), m.url];
  if (t === 'video' && !p.video) p.video = m.url;
  if (t === 'youtube' && !p.youtube) p.youtube = m.url;
  save();
  audit(req, 'media.upload', 'media', m.id, co, `Uploaded ${t} for ${p.sku || productId}`);
  ok(res, m);
});
app.patch('/api/media/:id', scopeCompany, (req, res) => {
  if (!isWorkflowStaff(req)) return res.status(403).json({ error: 'Your role is not permitted to manage media' });
  const m = (db.product_media || []).find(x => x.id === req.params.id);
  if (!m || !mediaVisible(m, req)) return res.status(404).json({ error: 'not found' });
  if (req.body.primary === true) (db.product_media || []).filter(s => s.productId === m.productId && s.type === m.type).forEach(s => { s.primary = false; });
  for (const k of ['primary', 'visible', 'sortOrder', 'url', 'title', 'alt', 'description']) if (req.body[k] !== undefined) m[k] = req.body[k];
  if (req.body.desc !== undefined && req.body.description === undefined) m.description = req.body.desc;
  if (m.description && !m.alt) m.alt = String(m.description).slice(0, 300);
  if (m.primary && m.type === 'image') { const p = db.products.find(x => x.id === m.productId); if (p) p.images = [m.url, ...(p.images || []).filter(u => u !== m.url)]; }
  save();
  audit(req, 'media.update', 'media', m.id, m.companyId, `Updated media ${m.id}`);
  ok(res, m);
});
app.delete('/api/media/:id', scopeCompany, (req, res) => {
  if (!isWorkflowStaff(req)) return res.status(403).json({ error: 'Your role is not permitted to manage media' });
  const m = (db.product_media || []).find(x => x.id === req.params.id);
  if (!m || !mediaVisible(m, req)) return res.status(404).json({ error: 'not found' });
  db.product_media = db.product_media.filter(x => x.id !== m.id);
  const p = db.products.find(x => x.id === m.productId);
  if (p) {
    if (m.type === 'image') p.images = (p.images || []).filter(u => u !== m.url);
    if (m.type === 'video' && p.video === m.url) p.video = '';
    if (m.type === 'youtube' && p.youtube === m.url) {
      const next = (db.product_media || []).find(x => x.productId === m.productId && x.type === 'youtube' && x.url !== m.url);
      p.youtube = next ? next.url : '';
    }
  }
  save();
  if (!db.products.some(x => (x.images || []).includes(m.url) || x.video === m.url)) removeStoredMedia(m.url);
  audit(req, 'media.delete', 'media', m.id, m.companyId, `Deleted ${m.type} of ${m.sku || m.productId}`);
  ok(res, { deleted: true });
});

/* audit trail (super: all/filterable; admin: own company) */
app.get('/api/audit', scopeCompany, (req, res) => {
  const effective = getEffectivePermissionsForUser(req.ctx);
  if (!effective.includes('super_audit') && req.ctx.role !== 'super_admin') {
    return res.status(403).json({ error: 'Permission denied: Audit Logs access required', code: 'PERMISSION_DENIED' });
  }
  let list = [...(db.audit_logs || [])];
  if (req.ctx.role !== 'super_admin') list = list.filter(a => a.companyId === req.companyId);
  else if (req.query.companyId && req.query.companyId !== 'all') list = list.filter(a => a.companyId === req.query.companyId);
  if (req.query.action && req.query.action !== 'all') list = list.filter(a => a.action === req.query.action);
  if (req.query.q) { const q = req.query.q.toLowerCase(); list = list.filter(a => (a.actor + ' ' + a.summary + ' ' + a.entityId).toLowerCase().includes(q)); }
  list.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  if (req.query.page || req.query.limit) return ok(res, pageOf(list, req));
  ok(res, list.slice(0, 100));
});

/* global store settings (super) vs company overrides */
app.get('/api/settings/global', (req, res) => {
  const effective = getEffectivePermissionsForUser(req.ctx);
  if (!effective.includes('super_settings') && req.ctx.role !== 'super_admin') {
    return res.status(403).json({ error: 'Permission denied: Global Settings access required', code: 'PERMISSION_DENIED' });
  }
  ok(res, db.global_settings || {});
});
app.put('/api/settings/global', (req, res) => {
  const effective = getEffectivePermissionsForUser(req.ctx);
  if (!effective.includes('super_settings') && req.ctx.role !== 'super_admin') {
    return res.status(403).json({ error: 'Permission denied: Global Settings access required', code: 'PERMISSION_DENIED' });
  }
  db.global_settings = { ...(db.global_settings || {}), ...req.body, updatedAt: new Date().toISOString().slice(0, 10) };
  save();
  audit(req, 'settings.global', 'settings', 'global', '', `Updated global settings: ${Object.keys(req.body).join(', ')}`);
  ok(res, db.global_settings);
});

/* ==========================================================================
   PRODUCT PUBLISHING WORKFLOW  (ERP → Content Writer → Finance → Sales)
   ERP INVENTORY PRODUCT RECEIVED → PENDING CONTENT → CONTENT IN PROGRESS →
   SUBMITTED TO FINANCE → FINANCE REVIEW → RETURNED FOR CORRECTION →
   PRICING SAVED → PUBLISHED TO SALES
   ========================================================================== */
function sanitizeSpecs(raw) {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) { const e = new Error('specs must be an object of label/value pairs'); e.status = 400; throw e; }
  const out = {};
  for (const k of Object.keys(raw).slice(0, 120)) {
    const label = String(k).trim().slice(0, 80);
    if (!label) continue;
    const v = raw[k];
    out[label] = v == null ? '' : String(v).slice(0, 800);
  }
  return out;
}
const wfMediaStats = id => {
  const ms = (db.product_media || []).filter(m => m.productId === id);
  return {
    total: ms.length,
    images: ms.filter(m => m.type === 'image').length,
    documents: ms.filter(m => m.type === 'document').length,
    videos: ms.filter(m => m.type === 'video').length,
    youtube: ms.filter(m => m.type === 'youtube').length
  };
};
const wfCategoryName = id => ((db.categories || []).find(c => c.id === id) || {}).name || '';
const wfContentReady = p => !!(p.desc && String(p.desc).trim());
function wfPermissions(p, req) {
  const stage = stageOf(p);
  const inContent = WF_CONTENT_EDITABLE.includes(stage);
  const financeAble = [WF.SUBMITTED, WF.REVIEW, WF.PRICED].includes(stage);
  return {
    canEditContent: isContentWriter(req) && inContent,
    canStartContent: isContentWriter(req) && inContent,
    canSubmit: isContentWriter(req) && inContent,
    canStartReview: isFinance(req) && stage === WF.SUBMITTED,
    canPrice: isFinance(req) && financeAble,
    canApprove: isFinance(req) && financeAble,
    canReturn: isFinance(req) && (financeAble || stage === WF.PUBLISHED),
    canUnpublish: isFinance(req) && stage === WF.PUBLISHED,
    isPublished: stage === WF.PUBLISHED
  };
}
const wfDecorate = p => ({
  ...p,
  stageLabel: WF_LABELS[stageOf(p)] || stageOf(p) || '—',
  categoryName: wfCategoryName(p.category),
  companyName: (companyById(p.companyId) || {}).name || p.companyId,
  mediaStats: wfMediaStats(p.id),
  contentReady: wfContentReady(p),
  priceSet: p.price != null
});

/* queue: products waiting on Content Writer or Finance */
app.get('/api/workflow', scopeCompany, (req, res) => {
  if (!wfGuard(req, res, isWorkflowStaff)) return;
  const co = req.companyId || req.ctx.companyId;
  const scoped = db.products.filter(p => (req.ctx.role === 'super_admin'
    ? (!req.query.companyId || req.query.companyId === 'all' || p.companyId === req.query.companyId)
    : p.companyId === co));
  const counts = wfCounts(scoped);
  let list = scoped;
  if (req.query.stage && req.query.stage !== 'all') {
    const want = String(req.query.stage).split(',').map(s => s.trim()).filter(Boolean);
    list = list.filter(p => want.includes(stageOf(p)));
  }
  if (req.query.erp === '1') list = list.filter(p => p.erp_synced);
  if (req.query.cat && req.query.cat !== 'all') list = list.filter(p => p.category === req.query.cat);
  if (req.query.q) {
    const q = String(req.query.q).toLowerCase();
    list = list.filter(p => prodText(p).includes(q));
  }
  list.sort((a, b) => String(b.workflow_updated_at || b.created || '').localeCompare(String(a.workflow_updated_at || a.created || '')));
  const pg = pageOf(list, req);
  pg.rows = pg.rows.map(wfDecorate);
  pg.counts = counts;
  pg.stages = WF_STAGES.map(s => ({ id: s, label: WF_LABELS[s], count: counts[s] }));
  pg.can = { content: isContentWriter(req), finance: isFinance(req), company: co };
  ok(res, pg);
});

/* single product: full content, media, history and what this user may do next */
app.get('/api/workflow/:id', scopeCompany, (req, res) => {
  if (!wfGuard(req, res, isWorkflowStaff)) return;
  const p = wfFind(req, res); if (!p) return;
  const media = (db.product_media || []).filter(m => m.productId === p.id)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  ok(res, {
    ...wfDecorate(p),
    media,
    workflow_history: [...(p.workflow_history || [])].reverse(),
    permissions: wfPermissions(p, req)
  });
});

/* Content Writer: claim a received product for editing */
app.post('/api/workflow/:id/start-content', scopeCompany, (req, res) => {
  if (!wfGuard(req, res, isContentWriter)) return;
  const p = wfFind(req, res); if (!p) return;
  const st = stageOf(p);
  if (![WF.PENDING, WF.RETURNED].includes(st)) {
    return wfReject(res, 409, `This product is already at "${WF_LABELS[st] || st}"`, { stage: st });
  }
  pushWorkflow(p, req, 'content.start', WF.IN_PROGRESS, req.body.note);
  save();
  audit(req, 'workflow.content_start', 'product', p.id, p.companyId, `Content started for ${p.sku || p.id}`);
  ok(res, wfDecorate(p));
});

/* Content Writer: save sales copy + technical specifications (does NOT publish) */
app.put('/api/workflow/:id/content', scopeCompany, (req, res) => {
  if (!wfGuard(req, res, isContentWriter)) return;
  const p = wfFind(req, res); if (!p) return;
  const st = stageOf(p);
  if (!WF_CONTENT_EDITABLE.includes(st)) {
    return wfReject(res, 409, `Content is locked while the product is at "${WF_LABELS[st] || st}"`, { stage: st });
  }
  if (req.body.desc != null) {
    const desc = String(req.body.desc).trim();
    if (desc.length > 20000) return wfReject(res, 400, 'Description is too long (max 20000 characters)');
    p.desc = desc;
  }
  if (req.body.short != null) {
    const short = String(req.body.short).trim();
    if (short.length > 400) return wfReject(res, 400, 'Short description is too long (max 400 characters)');
    p.short = short;
  }
  if (req.body.specs !== undefined) {
    try { p.specs = sanitizeSpecs(req.body.specs); }
    catch (e) { return wfReject(res, e.status || 400, e.message); }
  }
  p.content_by = req.ctx.name || '';
  p.content_updated_at = new Date().toISOString();
  const stage = st === WF.PENDING || st === WF.RETURNED ? WF.IN_PROGRESS : st;
  pushWorkflow(p, req, 'content.save', stage, req.body.note);
  save();
  audit(req, 'workflow.content_save', 'product', p.id, p.companyId, `Saved content for ${p.sku || p.id}`);
  ok(res, wfDecorate(p));
});

/* Content Writer: hand off to Finance (never makes the product visible) */
app.post('/api/workflow/:id/submit', scopeCompany, (req, res) => {
  if (!wfGuard(req, res, isContentWriter)) return;
  const p = wfFind(req, res); if (!p) return;
  const st = stageOf(p);
  if (!WF_CONTENT_EDITABLE.includes(st)) {
    return wfReject(res, 409, `Already submitted — the product is at "${WF_LABELS[st] || st}"`, { stage: st });
  }
  if (!p.desc || !String(p.desc).trim()) {
    p.desc = p.name || '';
  }
  pushWorkflow(p, req, 'content.submit', WF.SUBMITTED, req.body.note);
  p.submitted_by = req.ctx.name || '';
  p.submitted_at = new Date().toISOString();
  p.visible = false; // submission alone must never expose the listing
  save();
  audit(req, 'workflow.submit_finance', 'product', p.id, p.companyId, `Submitted ${p.sku || p.id} to Finance`);
  ok(res, wfDecorate(p));
});

/* Finance: open the item for review (moves it out of the waiting queue) */
app.post('/api/workflow/:id/start-review', scopeCompany, (req, res) => {
  if (!wfGuard(req, res, isFinance)) return;
  const p = wfFind(req, res); if (!p) return;
  const st = stageOf(p);
  if (st === WF.REVIEW) return wfReject(res, 409, 'This product is already under Finance review', { stage: st });
  if (st !== WF.SUBMITTED) {
    return wfReject(res, 409, `Only products submitted by Content Writer can be reviewed — this one is at "${WF_LABELS[st] || st}"`, { stage: st });
  }
  pushWorkflow(p, req, 'finance.start_review', WF.REVIEW, req.body.note);
  p.finance_by = req.ctx.name || '';
  save();
  audit(req, 'workflow.finance_review', 'product', p.id, p.companyId, `Finance review started for ${p.sku || p.id}`);
  ok(res, wfDecorate(p));
});

/* Finance: save a price draft — the product stays hidden from Sales */
app.put('/api/workflow/:id/pricing', scopeCompany, (req, res) => {
  if (!wfGuard(req, res, isFinance)) return;
  const p = wfFind(req, res); if (!p) return;
  const st = stageOf(p);
  if (st === WF.PUBLISHED) {
    return wfReject(res, 409, 'Product is already published — return it for correction before changing the price', { stage: st });
  }
  if (![WF.SUBMITTED, WF.REVIEW, WF.PRICED].includes(st)) {
    return wfReject(res, 409, `Pricing cannot be saved while the product is at "${WF_LABELS[st] || st}"`, { stage: st });
  }
  if (req.body.price !== undefined) {
    let price = req.body.price;
    if (price === '' || price === null) price = null;
    else {
      price = Number(price);
      if (!Number.isFinite(price) || price <= 0) return wfReject(res, 400, 'Selling price must be a number greater than 0 (leave empty for quotation-only)');
    }
    p.price = price;
  }
  if (req.body.note != null) p.pricing_note = String(req.body.note).slice(0, 1000);
  p.priced_by = req.ctx.name || '';
  p.priced_at = new Date().toISOString();
  const alreadyPriced = st === WF.PRICED;
  pushWorkflow(p, req, 'pricing.save_draft', alreadyPriced ? null : WF.PRICED, req.body.note);
  p.visible = false; // a saved draft is never publicly visible
  save();
  audit(req, 'workflow.pricing_save', 'product', p.id, p.companyId, `Pricing saved for ${p.sku || p.id} (${p.price == null ? 'quotation-only' : p.price})`);
  ok(res, wfDecorate(p));
});

/* Finance: approve pricing and publish to the Salesperson catalog */
app.post('/api/workflow/:id/approve', scopeCompany, (req, res) => {
  if (!wfGuard(req, res, isFinance)) return;
  const p = wfFind(req, res); if (!p) return;
  const st = stageOf(p);
  if (st === WF.PUBLISHED) {
    return wfReject(res, 409, 'This product has already been approved and published', { stage: st });
  }
  if (![WF.SUBMITTED, WF.REVIEW, WF.PRICED].includes(st)) {
    return wfReject(res, 409, `Only submitted or priced products can be published — this one is at "${WF_LABELS[st] || st}"`, { stage: st });
  }
  if (p.price == null && req.body.allow_rfq !== true) {
    return wfReject(res, 400, 'A selling price is required before publishing. Set a price, or confirm quotation-only listing with allow_rfq: true.',
      { needsPrice: true });
  }
  pushWorkflow(p, req, 'finance.approve', WF.PUBLISHED, req.body.note);
  p.approved_by = req.ctx.name || '';
  p.approved_at = new Date().toISOString();
  p.published_at = p.approved_at;
  p.visible = true;   // ← the moment the listing becomes visible to Salespeople
  p.active = true;
  p.archived = false;
  save();
  audit(req, 'workflow.publish', 'product', p.id, p.companyId, `Approved and published ${p.sku || p.id} to Sales (price: ${p.price == null ? 'quotation-only' : p.price})`);
  ok(res, wfDecorate(p));
});

/* Finance: send back to Content Writer with review comments (also unpublishes) */
app.post('/api/workflow/:id/return', scopeCompany, (req, res) => {
  if (!wfGuard(req, res, isFinance)) return;
  const p = wfFind(req, res); if (!p) return;
  const st = stageOf(p);
  if (![WF.SUBMITTED, WF.REVIEW, WF.PRICED, WF.PUBLISHED].includes(st)) {
    return wfReject(res, 409, `This product is at "${WF_LABELS[st] || st}" and has not been submitted to Finance yet`, { stage: st });
  }
  const comment = req.body.comment != null ? String(req.body.comment).trim() : '';
  if (comment.length < 3) return wfReject(res, 400, 'A review comment is required so the Content Writer knows what to fix');
  pushWorkflow(p, req, 'finance.return', WF.RETURNED, comment);
  p.return_comment = comment.slice(0, 1000);
  p.returned_by = req.ctx.name || '';
  p.returned_at = new Date().toISOString();
  p.visible = false; // returned products must never stay visible
  save();
  audit(req, 'workflow.return_correction', 'product', p.id, p.companyId, `Returned ${p.sku || p.id} for correction: ${comment.slice(0, 120)}`);
  ok(res, wfDecorate(p));
});

/* ==========================================================================
   ERP INVENTORY ↔ RETAIL STORE SERVER-TO-SERVER INTEGRATION
   Endpoints for secure product synchronization, status checks & stock consistency
   ========================================================================== */

/* the shared ERP <-> Retail key: set ERP_INTEGRATION_KEY, or it is derived from the Supabase secret (the ERP sync server derives the same value) */
const _SB_SECRET = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || '';
const ERP_INTEGRATION_KEY = process.env.ERP_INTEGRATION_KEY
  || (_SB_SECRET ? require('crypto').createHash('sha256').update('erp-retail-sync:' + _SB_SECRET).digest('hex').slice(0, 40) : 'erp_sec_c4f8d9b1a03e7f22589e6d4c');
const ERP_API_BASE_URL = process.env.ERP_API_BASE_URL
  || (process.env.VERCEL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL}` : (process.env.NODE_ENV === 'production' ? 'https://arguscnc.com' : 'http://localhost:5173'));

// Idempotency cache (key -> { data, ts })
const erpIdempotencyCache = new Map();
function getIdempotent(key) {
  if (!key) return null;
  const entry = erpIdempotencyCache.get(key);
  if (entry && (Date.now() - entry.ts < 1000 * 60 * 30)) return entry.data;
  return null;
}
function setIdempotent(key, data) {
  if (!key) return;
  erpIdempotencyCache.set(key, { data, ts: Date.now() });
  if (erpIdempotencyCache.size > 2000) {
    const oldest = Array.from(erpIdempotencyCache.keys()).slice(0, 500);
    oldest.forEach(k => erpIdempotencyCache.delete(k));
  }
}

// Server-to-server auth middleware for ERP
async function verifyErpServerAuth(req, res, next) {
  const authHeader = req.headers['authorization'] || '';
  const apiKeyHeader = req.headers['x-erp-api-key'] || req.headers['x-api-key'] || '';
  let token = apiKeyHeader;
  if (!token && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  }
  if (!token || token !== ERP_INTEGRATION_KEY) {
    return res.status(401).json({ error: 'Unauthorized: Invalid or missing ERP integration key' });
  }

  // Company verification
  const co = req.headers['x-company-id'] || req.body.companyId;
  if (!co) {
    return res.status(400).json({ error: 'Company ID required (via x-company-id header or body)' });
  }
  let company = companyById(co);
  if (!company && SB.enabled) {   // a BI company that nobody has opened the Retail Store for yet: create it from BI's record
    try {
      const { data } = await SB.admin.from('companies').select('company_name, code, status, industry, email, phone, address, city, state, pin, pan, cin, plan, description').eq('code', co).maybeSingle();
      if (data && data.status === 'Active') { retailCompanyFromBI(data); save(); company = companyById(co); }
    } catch (e) { /* reported below */ }
  }
  if (!company) {
    return res.status(404).json({ error: `Company "${co}" not found in Retail Store` });
  }
  req.erpCompany = company;
  next();
}

// Map ERP category or name to valid Retail Store category ID
function resolveStoreCategory(catInput, catNameInput, companyId) {
  const norm = str => (str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const cats = db.categories || [];
  if (catInput) {
    const direct = cats.find(c => c.id === catInput || norm(c.id) === norm(catInput));
    if (direct) return direct.id;
  }
  if (catNameInput) {
    const byName = cats.find(c => norm(c.name) === norm(catNameInput));
    if (byName) return byName.id;
    const n = norm(catNameInput);
    if (n.includes('tool') || n.includes('mill') || n.includes('drill') || n.includes('insert')) return 'cutting-tools';
    if (n.includes('raw') || n.includes('material') || n.includes('metal') || n.includes('steel') || n.includes('aluminum')) return 'raw-materials';
    if (n.includes('spare') || n.includes('bearing') || n.includes('part') || n.includes('component')) return 'spares';
    if (n.includes('hold') || n.includes('chuck') || n.includes('collet') || n.includes('vise')) return 'workholding';
    if (n.includes('machine') || n.includes('cnc')) return 'cnc-machines';
    if (n.includes('measur') || n.includes('gauge') || n.includes('caliper')) return 'measuring';
    if (n.includes('elect') || n.includes('sensor') || n.includes('servo')) return 'electrical';
    if (n.includes('safe') || n.includes('ppe')) return 'safety';
    if (n.includes('consum') || n.includes('oil') || n.includes('coolant')) return 'consumables';
    // no store category fits (e.g. "Finished Goods", "Bought-out Items"): keep the BI category as the company's own store category
    const slug = String(catNameInput).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (slug) {
      const id = companyId ? `${slug}--${String(companyId).toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24)}` : slug;
      const have = cats.find(c => c.id === id);
      if (have) return have.id;
      db.categories.push({ id, name: String(catNameInput).trim(), icon: '📦', desc: '', image: '', scope: companyId ? 'company' : 'global', companyId: companyId || null, sortOrder: db.categories.length, active: true });
      return id;
    }
  }
  return cats[0]?.id || 'cutting-tools';
}

// Single ERP Product Synchronizer with explicit field ownership
function syncSingleErpProduct(item, companyId) {
  const {
    erp_item_id,
    sku,
    name,
    brand,
    mpn,
    category,
    category_name,
    uom,
    stock,
    warehouse,
    specification,
    specs,
    status,
    is_retail_warehouse,
    is_retail,
    image_url,
    rate
  } = item;

  const rawSku = item.sku || item.code || item.item_code || item.itemCode || item.part_number || item.part_no || item.product || item.erp_item_id || item.id || '';
  let cleanSku = String(rawSku).trim();
  if (!cleanSku) {
    const namePart = (item.name || item.item_name || 'ITEM').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'ITEM';
    cleanSku = `SKU-${namePart}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
  }

  const rawName = item.name || item.item_name || item.itemName || item.title || item.description || cleanSku || 'ERP Product';
  const cleanName = String(rawName).trim();
  const stockQty = Math.max(0, Number(stock ?? 0));
  const finalErpId = erp_item_id || item.id || '';
  const isActive = (status || 'Active').toLowerCase() === 'active';

  // Explicit sync from ERP: treat as Retail item unless explicitly marked non-retail or inactive
  const isRetail = (is_retail_warehouse !== false) && (is_retail !== false);
  const effectiveWarehouse = (warehouse && warehouse !== 'Other Warehouse') ? warehouse : 'Retail Store Warehouse';

  // Find existing product by ERP ID or (SKU + Company)
  let p = db.products.find(x => x.companyId === companyId && (
    (finalErpId && x.erp_item_id === finalErpId) ||
    x.sku.toLowerCase() === cleanSku.toLowerCase()
  ));

  // Case 1: Inactive item
  if (!isActive) {
    if (p) {
      p.visible = false;
      p.active = false;
      p.stock = stockQty;
      p.warehouse = effectiveWarehouse;
      p.erp_synced = true;
      p.erp_last_synced_at = new Date().toISOString();
      return { action: 'deactivated', product: p };
    }
    return { action: 'ignored', message: 'Inactive item not added to Retail Store' };
  }

  // Case 2: In retail warehouse and Active
  const catId = resolveStoreCategory(category, category_name, companyId);

  if (p) {
    // UPDATE existing product with strict field ownership:
    // Update ONLY ERP-owned fields
    p.erp_item_id = finalErpId || p.erp_item_id || '';
    p.sku = cleanSku;
    p.name = cleanName;
    p.stock = stockQty; // ERP is source of truth for stock!
    p.warehouse = effectiveWarehouse;
    p.uom = uom || p.uom || 'Pc';
    p.active = true;
    p.archived = false;
    p.erp_synced = true;
    p.erp_last_synced_at = new Date().toISOString();

    // Technical specifications from ERP merged in
    if (specs && typeof specs === 'object') {
      p.specs = { ...(p.specs || {}), ...specs };
    }
    if (brand && !p.brand) p.brand = brand;
    if (mpn && !p.mpn) p.mpn = mpn;

    // PRESERVE Content Writer & Finance owned fields:
    // If desc or short were empty, provide fallback from ERP specification
    const initialSpec = specification || item.description || '';
    if (!p.desc && initialSpec) p.desc = initialSpec;
    if (!p.short && initialSpec) p.short = initialSpec;
    // p.price, p.images, p.video, p.visible, p.featured, p.sold are NOT overwritten!

    return { action: 'updated', product: p };
  }

  // CREATE new product in Retail Store
  const newId = uid('P-', db.products);
  const initialSpec = specification || item.description || cleanName;
  const initialPrice = (rate != null && Number(rate) > 0) ? Number(rate) :
    (item.price != null && Number(item.price) > 0 ? Number(item.price) : null);
  const newProduct = {
    id: newId,
    name: cleanName,
    sku: cleanSku,
    brand: brand || 'ArgusCNC',
    mpn: mpn || '',
    short: initialSpec,
    desc: initialSpec,
    price: initialPrice, // null = Quotation-only RFQ until Finance sets it
    uom: uom || 'Pc',
    stock: stockQty,
    moq: 1,
    leadTime: 'Ex-stock',
    warehouse: effectiveWarehouse,
    category: catId,
    visible: false, // initial draft state for Content Writer & Finance review!
    active: true,
    archived: false,
    featured: false,
    specs: specs && typeof specs === 'object' ? specs : (specification ? { 'Specification': specification } : {}),
    images: (image_url && typeof image_url === 'string') ? [image_url] : [],
    video: '',
    companyId: companyId,
    erp_synced: true,
    erp_item_id: erp_item_id || '',
    erp_last_synced_at: new Date().toISOString(),
    workflow_stage: 'content_pending',
    created: new Date().toISOString().slice(0, 10),
    sold: 0
  };

  db.products.unshift(newProduct);
  return { action: 'created', product: newProduct };
}

/* Tell Business Intelligence about the order (who ordered, address, items, status) so it is listed there. Never blocks or fails the order. */
async function reportOrderToBI(order) {
  try {
    const resp = await fetch(`${ERP_API_BASE_URL}/api/retail-sync/order-record`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-erp-api-key': ERP_INTEGRATION_KEY, 'x-company-id': order.companyId },
      body: JSON.stringify({
        company_id: order.companyId,
        order: {
          order_no: order.id, customer: order.customer, contact: order.contact, company_name: order.companyName, mobile: order.mobile,
          city: order.city, address: order.address, po_ref: order.poRef, total: order.total, status: order.status,
          placed_by: order.partnerCompanyName ? `${order.salesUser} (${order.partnerCompanyName})` : order.salesUser, partner_role: order.partnerRole, invoice_no: order.invoiceNo || null,
          ordered_at: (order.date || '').replace(' ', 'T') ? new Date(String(order.date).replace(' ', 'T')).toISOString() : undefined,
          items: (order.items || []).map(l => ({ name: l.name, sku: l.sku, qty: l.qty, uom: l.uom, price: l.price })),
        },
      }),
    });
    if (!resp.ok) { order.bi_order_error = (await resp.text()).slice(0, 300); } else { delete order.bi_order_error; order.bi_order_synced = true; }
  } catch (e) { order.bi_order_error = e.message; }
  save();
}

// Trigger ERP stock deduction when a sales order contains ERP-synced items
async function triggerErpOrderDeduction(order, lines) {
  const erpLines = [];
  for (const l of lines) {
    const p = db.products.find(x => x.id === l.pid);
    if (p && (p.erp_synced || p.erp_item_id)) {
      erpLines.push({
        pid: p.id,
        erp_item_id: p.erp_item_id || p.id,
        sku: p.sku,
        qty: l.qty,
        price: l.price
      });
    }
  }
  if (!erpLines.length) return;

  order.erp_sync_status = 'pending_deduction';
  order.erp_deducted = false;
  order.erp_items = erpLines;

  const erpBase = ERP_API_BASE_URL;
  const erpKey = ERP_INTEGRATION_KEY;

  try {
    const resp = await fetch(`${erpBase}/api/retail-sync/order-deduct`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-erp-api-key': erpKey,
        'x-company-id': order.companyId,
        'x-idempotency-key': `erp-deduct-${order.id}`
      },
      body: JSON.stringify({
        order_id: order.id,
        idempotency_key: `erp-deduct-${order.id}`,
        company_id: order.companyId,
        customer: order.customer,
        items: erpLines
      })
    });
    if (resp.ok) {
      const data = await resp.json();
      order.erp_deducted = true;
      order.erp_sync_status = 'deducted';
      order.erp_deducted_at = new Date().toISOString();
      order.erp_movement_refs = data.movements || [];
      delete order.erp_deduction_error;
      save();
    } else {
      const txt = await resp.text();
      order.erp_deducted = false;
      order.erp_sync_status = 'deduction_failed';
      order.erp_deduction_error = txt;
      save();
    }
  } catch (err) {
    order.erp_deducted = false;
    order.erp_sync_status = 'deduction_failed';
    order.erp_deduction_error = err.message;
    save();
  }
}

// 1. Handshake & Health Endpoint
app.get('/api/integrations/erp/status', verifyErpServerAuth, (req, res) => {
  const co = req.erpCompany;
  const prods = (db.products || []).filter(p => p.companyId === co.id);
  const synced = prods.filter(p => p.erp_synced);
  const visible = prods.filter(p => p.visible && !p.archived);
  const wfProducts = prods.filter(p => p.workflow_stage);
  const pendingContent = wfProducts.filter(p => [WF.PENDING, WF.IN_PROGRESS, WF.RETURNED].includes(stageOf(p)));
  const pendingFinance = wfProducts.filter(p => [WF.SUBMITTED, WF.REVIEW, WF.PRICED].includes(stageOf(p)));
  const publishedWf = wfProducts.filter(p => stageOf(p) === WF.PUBLISHED);

  ok(res, {
    status: 'connected',
    time: new Date().toISOString(),
    store: {
      name: co.name,
      code: co.code || co.id,
      companyId: co.id,
      storeStatus: co.storeStatus || co.status || 'active'
    },
    metrics: {
      totalProducts: prods.length,
      erpSyncedProducts: synced.length,
      visibleProducts: visible.length,
      pendingContentReview: pendingContent.length,
      pendingFinanceReview: pendingFinance.length,
      publishedProducts: publishedWf.length,
      workflowProducts: wfProducts.length
    }
  });
});

// 2. Synchronize Single Product
app.post('/api/integrations/erp/sync-product', verifyErpServerAuth, (req, res) => {
  const co = req.erpCompany.id;
  const idempotencyKey = req.headers['x-idempotency-key'] || req.body.idempotency_key;

  if (idempotencyKey) {
    const cached = getIdempotent(idempotencyKey);
    if (cached) return ok(res, { ...cached, replayed: true });
  }

  try {
    const result = syncSingleErpProduct(req.body, co);
    save();
    const actionDesc = result.action === 'created' ? `Created SKU ${result.product?.sku} from ERP` :
      result.action === 'updated' ? `Updated SKU ${result.product?.sku} from ERP (stock: ${result.product?.stock})` :
      result.action === 'deactivated' ? `Deactivated SKU ${result.product?.sku} (moved away / inactive in ERP)` :
      `Ignored non-retail item ${req.body.sku}`;

    audit(req, `erp.sync_${result.action}`, 'product', result.product?.id || req.body.sku, co, actionDesc);

    const responsePayload = {
      ok: true,
      action: result.action,
      product: result.product || null,
      message: result.message || undefined
    };

    if (idempotencyKey) setIdempotent(idempotencyKey, responsePayload);
    ok(res, responsePayload);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 3. Batch Product Synchronization
app.post('/api/integrations/erp/sync-batch', verifyErpServerAuth, (req, res) => {
  const co = req.erpCompany.id;
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  const idempotencyKey = req.headers['x-idempotency-key'] || req.body.idempotency_key;

  if (idempotencyKey) {
    const cached = getIdempotent(idempotencyKey);
    if (cached) return ok(res, cached);
  }

  const results = { total: items.length, created: 0, updated: 0, deactivated: 0, ignored: 0, errors: [] };

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    try {
      const res = syncSingleErpProduct(it, co);
      if (res.action === 'created') results.created++;
      else if (res.action === 'updated') results.updated++;
      else if (res.action === 'deactivated') results.deactivated++;
      else if (res.action === 'ignored') results.ignored++;
    } catch (e) {
      results.errors.push({ index: i, sku: it.sku || null, error: e.message });
    }
  }

  if (results.created > 0 || results.updated > 0 || results.deactivated > 0) {
    save();
  }

  audit(req, 'erp.sync_batch', 'product_batch', `batch-${Date.now()}`, co, `Batch sync: ${results.created} created, ${results.updated} updated, ${results.deactivated} deactivated, ${results.errors.length} errors`);

  const responsePayload = { ok: true, ...results };
  if (idempotencyKey) setIdempotent(idempotencyKey, responsePayload);
  ok(res, responsePayload);
});

// 4. Reconcile Failed Order Deductions
app.post('/api/integrations/erp/reconcile-orders', verifyErpServerAuth, async (req, res) => {
  const co = req.erpCompany.id;
  const pendingOrders = (db.orders || []).filter(o => o.companyId === co && o.erp_sync_status === 'deduction_failed');

  let reconciled = 0;
  let stillFailed = 0;

  for (const o of pendingOrders) {
    try {
      await triggerErpOrderDeduction(o, o.items || []);
      if (o.erp_deducted) reconciled++;
      else stillFailed++;
    } catch (e) {
      stillFailed++;
    }
  }

  ok(res, { ok: true, pendingTotal: pendingOrders.length, reconciled, stillFailed });
});

/* serve frontend (same origin → no CORS issues) */
const CLIENT_DIST = path.join(ROOT, 'client', 'dist');
const WEBROOT = fs.existsSync(CLIENT_DIST) ? CLIENT_DIST : ROOT;
app.use(express.static(WEBROOT));
app.use('/uploads', express.static(UP_DIR));
app.use((req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
  res.sendFile(path.join(WEBROOT, 'index.html'));
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`CNCFORGE Industrial Store: frontend + API on http://localhost:${PORT}`));
}
module.exports = { app, db, save, seed, DB_FILE };
