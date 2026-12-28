// The Argus project map: the whole product as one tree, opened by Mind Map → BI Mind Map as a normal mind map.
// Each product is its own branch from the centre: Argus Business Intelligence (every menu section and page, read from
// the live sidebar so new pages appear by themselves), Argus Retail, BI Chat, Tele CRM, SIM Calls, WhatsApp and
// AI Attendance (each with its areas and features). Menus switched "Full off" for the company (Access Management),
// and platforms switched off for it (Retail Store, AI Attendance), are left out.

import { navSections } from '@/config/navigation';
import type { NodeStyle, TemplateNodeSeed } from './types';
import { BI_PRODUCTS, type TreeItem } from './projectProducts';

/** Title the BI Mind Map is saved under, one per company. */
export const BI_MIND_MAP_TITLE = 'BI Mind Map - Argus CNC Platform';
/** Bump when the tree changes: an older saved BI Mind Map is replaced by the new one on the next open. */
export const BI_MIND_MAP_VERSION = 'map v10';

/** What this company has switched off: Full off modules, and the Retail / AI Attendance platforms. */
export interface MapScope { off: string[]; retail: boolean; attendance: boolean }

/** Stamp kept in the saved map's description: the map is rebuilt when the layout or the company's switches change. */
export function biMindMapStamp(scope: MapScope): string {
  const off = [...new Set(scope.off)].sort().join(',');
  return `${BI_MIND_MAP_VERSION} [off:${off}|retail:${scope.retail ? 1 : 0}|att:${scope.attendance ? 1 : 0}]`;
}

// the menu module of each separate product (its branch is left out when that module is Full off)
const PRODUCT_MODULE: Record<string, string> = { 'BI Chat': 'bi-chat', 'Tele CRM': 'tele-crm', 'SIM Calls': 'sim-calls', WhatsApp: 'whatsapp' };

// pages that are separate products: they have their own branch, so they are left out of the BI menu
const PRODUCT_PAGES = new Set(['bi-chat', 'telecrm', 'sim-calls', 'whatsapp', 'attendance/dashboard']);

// Retail store app (src/retail/menuCatalog.js), by menu section
const RETAIL_SECTIONS: [string, string[]][] = [
  ['Overview', ['Platform Dashboard', 'Company Dashboard']],
  ['Organizations', ['Company Hub']],
  ['Global Catalog', ['Master Catalog', 'Categories', 'Product Media']],
  ['Operations', ['Stock Library', 'Custom Categories', 'Business Development Executive', 'Invoice & QR Profile', 'Store Settings']],
  ['Commerce', ['Platform Orders', 'RFQ Quotations', 'Customer Orders', 'RFQ Inquiries']],
  ['Governance', ['Menu Access Control', 'Invoice & QR Profiles', 'Global Settings', 'Audit Logs']],
  ['Publishing', ['Content Writer', 'Finance Review']],
  ['Storefront', ['Store Home / Live', 'All Products', 'Digital Store (3D)', 'My Cart', 'My Quotations', 'My Orders', 'Invoice History', 'My Profile']],
  ['Browse Categories', ['CNC Machines', 'Cutting Tools', 'Machine Spare Parts', 'Workholding & Accessories', 'Control & Electrical', 'Raw Materials', 'Industrial Consumables', 'Measuring & Inspection', 'Safety & Maintenance']],
];

interface Palette { bg: string; border: string; text: string }
const PALETTES: Palette[] = [
  { bg: '#eff6ff', border: '#3b82f6', text: '#1e3a8a' },
  { bg: '#ecfdf5', border: '#10b981', text: '#065f46' },
  { bg: '#fff7ed', border: '#f97316', text: '#9a3412' },
  { bg: '#f5f3ff', border: '#8b5cf6', text: '#4c1d95' },
  { bg: '#fdf2f8', border: '#ec4899', text: '#831843' },
  { bg: '#f0fdfa', border: '#14b8a6', text: '#134e4a' },
  { bg: '#fefce8', border: '#ca8a04', text: '#713f12' },
  { bg: '#f1f5f9', border: '#64748b', text: '#1e293b' },
  { bg: '#eef2ff', border: '#6366f1', text: '#312e81' },
];

const pages = (n: number) => `${n} page${n === 1 ? '' : 's'}`;

function biTree(scope: MapScope): TreeItem {
  const off = new Set(scope.off);
  const menu: TreeItem[] = navSections
    .map((s) => ({
      title: s.label,
      children: s.items
        .filter((i) => !PRODUCT_PAGES.has(i.page) && !(i.module && off.has(i.module)) && !(i.module === 'retail-store' && !scope.retail))
        .map((i) => ({ title: i.label, description: `Opens /${i.page}` })),
    }))
    .filter((s) => s.children.length > 0)
    .map((s) => ({ ...s, description: pages(s.children.length) }));
  return {
    title: 'Argus Business Intelligence',
    description: 'The ERP for CNC companies: sales to finance, every menu section and page',
    children: menu,
  };
}

function retailTree(): TreeItem {
  return {
    title: 'Argus Retail',
    description: 'Online store for CNC products: catalog, orders, RFQs, storefront',
    children: RETAIL_SECTIONS.map(([title, items]) => ({ title, description: pages(items.length), children: items.map((t) => ({ title: t })) })),
  };
}

// layout: one column per depth, one row per leaf
const COL_X = [0, 330, 620, 900, 1180, 1460];
const SIZE: [number, number][] = [[240, 78], [240, 64], [210, 52], [220, 46], [230, 42], [230, 40]];
const ROW = 54;
const GAP = [0, 80, 40, 16, 6, 0]; // extra space between neighbours at this depth

const ROOT_STYLE: NodeStyle = { backgroundColor: '#0f172a', borderColor: '#3b82f6', borderWidth: 2, shape: 'rounded', fontSize: 17, fontColor: '#ffffff', fontWeight: 'bold', textAlign: 'center', lineColor: '#3b82f6' };

function styleFor(depth: number, p: Palette, leaf: boolean): NodeStyle {
  if (depth === 1) return { backgroundColor: p.border, borderColor: p.border, borderWidth: 2, shape: 'rounded', fontSize: 16, fontColor: '#ffffff', fontWeight: 'bold', textAlign: 'center', lineColor: p.border };
  if (!leaf) return { backgroundColor: p.bg, borderColor: p.border, borderWidth: 2, shape: 'rounded', fontSize: depth === 2 ? 15 : 13, fontColor: p.text, fontWeight: 'bold', textAlign: 'left', lineColor: p.border };
  return { backgroundColor: '#ffffff', borderColor: p.border, borderWidth: 1.5, shape: 'pill', fontSize: 12, fontColor: '#1e293b', fontWeight: 'semibold', textAlign: 'left', lineColor: p.border };
}

const at = <T,>(list: T[], depth: number) => list[Math.min(depth, list.length - 1)];

function height(t: TreeItem, depth: number): number {
  const kids = t.children ?? [];
  if (!kids.length) return ROW;
  const g = at(GAP, depth + 1);
  return kids.reduce((h, k) => h + height(k, depth + 1) + g, -g);
}

/** Every box of the map as Mind Map nodes, parents before their children (centre coordinates). */
export function buildProjectMapSeeds(scope: MapScope): TemplateNodeSeed[] {
  const out: TemplateNodeSeed[] = [{
    temp_id: 'root', parent_temp_id: null, title: 'Argus CNC Platform', description: 'The Argus products for this company',
    node_type: 'root', position_x: 0, position_y: 0, width: SIZE[0][0], height: SIZE[0][1], sort_order: 0, style: ROOT_STYLE,
  }];
  let next = 0;

  // places t and its subtree from `top` down; returns its centre y.
  // multi: each box at depth 2 (a BI menu section) gets its own colour, kept by everything under it
  const place = (t: TreeItem, id: string, parent: string, depth: number, dir: -1 | 1, top: number, sort: number, p: Palette, multi: boolean): number => {
    const kids = t.children ?? [];
    const node: TemplateNodeSeed = {
      temp_id: id, parent_temp_id: parent, title: t.title, description: t.description,
      node_type: depth <= 2 ? 'topic' : 'subtopic',
      position_x: dir * at(COL_X, depth), position_y: Math.round(top),
      width: at(SIZE, depth)[0], height: at(SIZE, depth)[1], sort_order: sort, style: styleFor(depth, p, !kids.length),
    };
    out.push(node);
    if (!kids.length) return node.position_y;
    let y = top;
    const g = at(GAP, depth + 1);
    const ys = kids.map((k, i) => {
      const kp = multi && depth + 1 === 2 ? PALETTES[next++ % PALETTES.length] : p;
      const cy = place(k, `${id}_${i}`, id, depth + 1, dir, y, i, kp, multi);
      y += height(k, depth + 1) + g;
      return cy;
    });
    node.position_y = Math.round((ys[0] + ys[ys.length - 1]) / 2);
    return node.position_y;
  };

  const off = new Set(scope.off);
  const product = (title: string): TreeItem | null =>
    (PRODUCT_MODULE[title] && off.has(PRODUCT_MODULE[title])) || (title === 'AI Attendance' && !scope.attendance)
      ? null
      : (BI_PRODUCTS.find((p) => p.title === title) ?? null);
  type Branch = { t: TreeItem | null; p: Palette; multi?: boolean };
  const keep = (list: Branch[]) => list.filter((b): b is Branch & { t: TreeItem } => !!b.t && (b.t.children ?? []).length > 0);
  const left = keep([
    { t: biTree(scope), p: { bg: '#eff6ff', border: '#1d4ed8', text: '#1e3a8a' }, multi: true },
    { t: product('BI Chat'), p: { bg: '#fffbeb', border: '#d97706', text: '#78350f' } },
    { t: product('Tele CRM'), p: { bg: '#ecfdf5', border: '#059669', text: '#064e3b' } },
  ]);
  const right = keep([
    { t: scope.retail ? retailTree() : null, p: { bg: '#fff7ed', border: '#ea580c', text: '#7c2d12' } },
    { t: product('SIM Calls'), p: { bg: '#f7fee7', border: '#65a30d', text: '#365314' } },
    { t: product('WhatsApp'), p: { bg: '#f0fdf4', border: '#16a34a', text: '#14532d' } },
    { t: product('AI Attendance'), p: { bg: '#f5f3ff', border: '#7c3aed', text: '#4c1d95' } },
  ]);
  let sort = 0;
  const side = (list: (Branch & { t: TreeItem })[], dir: -1 | 1) => {
    if (!list.length) return;
    const total = list.reduce((h, b) => h + height(b.t, 1) + GAP[1], -GAP[1]);
    let y = -total / 2 + ROW / 2;
    list.forEach((b) => {
      place(b.t, `b${sort}`, 'root', 1, dir, y, sort, b.p, !!b.multi);
      sort += 1;
      y += height(b.t, 1) + GAP[1];
    });
  };
  side(left, -1);
  side(right, 1);
  return out;
}
