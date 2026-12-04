// The Argus project map: the whole product as one mind map, shown by Mind Map → BI Mind Map.
// Argus Business Intelligence (every menu section and its pages, read from the live sidebar so new pages appear by
// themselves) on the left; the Retail store app and the apps / services around both on the right.

import { navSections } from '@/config/navigation';
import type { NodeStyle, TemplateNodeSeed } from './types';

export interface ProjectMapNode {
  id: string;
  parent: string | null;
  level: 0 | 1 | 2 | 3;       // centre, app, menu section, page
  title: string;
  description?: string;
  /** centre of the box */
  x: number;
  y: number;
  w: number;
  h: number;
  side: -1 | 0 | 1;
  color: string;              // border / line colour
  bg: string;
  text: string;
  /** a BI page this box opens */
  link?: string;
}

interface Branch { title: string; description?: string; sections: { title: string; items: { title: string; link?: string }[] }[] }
interface Palette { bg: string; border: string; text: string }

// Retail store app (src/retail/menuCatalog.js), by menu section
const RETAIL: Branch = {
  title: 'Argus Retail',
  description: 'Online store for CNC products: catalog, orders, RFQs, storefront',
  sections: [
    { title: 'Overview', items: ['Platform Dashboard', 'Company Dashboard'] },
    { title: 'Organizations', items: ['Company Hub'] },
    { title: 'Global Catalog', items: ['Master Catalog', 'Categories', 'Product Media'] },
    { title: 'Operations', items: ['Stock Library', 'Custom Categories', 'Business Development Executive', 'Invoice & QR Profile', 'Store Settings'] },
    { title: 'Commerce', items: ['Platform Orders', 'RFQ Quotations', 'Customer Orders', 'RFQ Inquiries'] },
    { title: 'Governance', items: ['Menu Access Control', 'Invoice & QR Profiles', 'Global Settings', 'Audit Logs'] },
    { title: 'Publishing', items: ['Content Writer', 'Finance Review'] },
    { title: 'Storefront', items: ['Store Home / Live', 'All Products', 'Digital Store (3D)', 'My Cart', 'My Quotations', 'My Orders', 'Invoice History', 'My Profile'] },
    { title: 'Browse Categories', items: ['CNC Machines', 'Cutting Tools', 'Machine Spare Parts', 'Workholding & Accessories', 'Control & Electrical', 'Raw Materials', 'Industrial Consumables', 'Measuring & Inspection', 'Safety & Maintenance'] },
  ].map((s) => ({ title: s.title, items: s.items.map((title) => ({ title })) })),
};

// what runs around both apps
const PLATFORM: Branch = {
  title: 'Apps & Services',
  description: 'Where Argus runs and what it connects to',
  sections: [
    { title: 'Apps', items: ['Web app (with-cnc.vercel.app)', 'Windows desktop app (auto-update)', 'Android app (Play Store)'] },
    { title: 'Data & Server', items: ['Supabase database (per-company access)', 'Vercel server (API, cron jobs)', 'Retail sync (BI ↔ Retail)'] },
    { title: 'Integrations', items: ['WhatsApp (OpenWA gateway)', 'Mail (send & receive)', 'SIM call recordings', 'AI: Groq / Gemini / Sarvam', 'AI Attendance (face)'] },
  ].map((s) => ({ title: s.title, items: s.items.map((title) => ({ title })) })),
};

const BI_PALETTES: Palette[] = [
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

const ROW = 54;          // one page row
const SECTION_GAP = 24;  // extra space between sections
const BRANCH_GAP = 70;   // extra space between apps on one side

/** Every box of the map, parents before their children. */
export function buildProjectMap(): ProjectMapNode[] {
  const bi: Branch = {
    title: 'Argus Business Intelligence',
    description: 'The ERP: sales, production, logistics, finance, inventory, admin, reports',
    sections: navSections.map((s) => ({ title: s.label, items: s.items.map((i) => ({ title: i.label, link: `/${i.page}` })) })),
  };

  const out: ProjectMapNode[] = [{
    id: 'root', parent: null, level: 0, title: 'Argus CNC Platform',
    description: 'Business Intelligence + Retail', x: 0, y: 0, w: 230, h: 76, side: 0,
    color: '#f97316', bg: '#0f172a', text: '#ffffff',
  }];

  const placeSide = (branches: { b: Branch; pal: Palette | null }[], dir: -1 | 1) => {
    const total = branches.reduce((h, { b }) => h + b.sections.reduce((n, s) => n + Math.max(1, s.items.length) * ROW + SECTION_GAP, 0) + BRANCH_GAP, -BRANCH_GAP);
    let y = -total / 2;
    branches.forEach(({ b, pal }, bi) => {
      const bId = `${dir < 0 ? 'l' : 'r'}${bi}`;
      const head: ProjectMapNode = {
        id: bId, parent: 'root', level: 1, title: b.title, description: b.description, x: dir * 330, y: 0, w: 230, h: 64, side: dir,
        color: pal?.border ?? '#3b82f6', bg: pal?.border ?? '#1e3a8a', text: '#ffffff',
      };
      out.push(head);
      const sectionYs: number[] = [];
      b.sections.forEach((s, si) => {
        const p = pal ?? BI_PALETTES[si % BI_PALETTES.length];
        const sId = `${bId}_s${si}`;
        const rows = Math.max(1, s.items.length);
        const top = y;
        const sy = Math.round(top + ((rows - 1) * ROW) / 2);
        sectionYs.push(sy);
        out.push({ id: sId, parent: bId, level: 2, title: s.title, description: `${s.items.length} page${s.items.length === 1 ? '' : 's'}`,
          x: dir * 620, y: sy, w: 200, h: 50, side: dir, color: p.border, bg: p.bg, text: p.text });
        s.items.forEach((it, ii) => {
          out.push({ id: `${sId}_i${ii}`, parent: sId, level: 3, title: it.title, link: it.link,
            x: dir * 890, y: Math.round(top + ii * ROW), w: 230, h: 42, side: dir, color: p.border, bg: '#ffffff', text: '#1e293b' });
        });
        y += rows * ROW + SECTION_GAP;
      });
      head.y = Math.round((sectionYs[0] + sectionYs[sectionYs.length - 1]) / 2);
      y += BRANCH_GAP;
    });
  };

  placeSide([{ b: bi, pal: null }], -1);
  placeSide([
    { b: RETAIL, pal: { bg: '#fff7ed', border: '#ea580c', text: '#7c2d12' } },
    { b: PLATFORM, pal: { bg: '#f0fdf4', border: '#16a34a', text: '#14532d' } },
  ], 1);
  return out;
}

/** Title the BI Mind Map is saved under, one per company. */
export const BI_MIND_MAP_TITLE = 'BI Mind Map - Argus CNC Platform';

/** The project map as nodes for a normal Mind Map (same boxes and styles as the editor's templates). */
export function buildProjectMapSeeds(): TemplateNodeSeed[] {
  const all = buildProjectMap();
  const order = new Map<string, number>();
  return all.map((n) => {
    const key = n.parent ?? '';
    const sort = order.get(key) ?? 0;
    order.set(key, sort + 1);
    const style: NodeStyle = n.level === 0
      ? { backgroundColor: '#0f172a', borderColor: '#3b82f6', borderWidth: 2, shape: 'rounded', fontSize: 17, fontColor: '#ffffff', fontWeight: 'bold', textAlign: 'center', lineColor: '#3b82f6' }
      : n.level === 1
        ? { backgroundColor: n.bg, borderColor: n.color, borderWidth: 2, shape: 'rounded', fontSize: 16, fontColor: n.text, fontWeight: 'bold', textAlign: 'center', lineColor: n.color }
        : n.level === 2
          ? { backgroundColor: n.bg, borderColor: n.color, borderWidth: 2, shape: 'rounded', fontSize: 14, fontColor: n.text, fontWeight: 'bold', textAlign: 'left', lineColor: n.color }
          : { backgroundColor: '#ffffff', borderColor: n.color, borderWidth: 1.5, shape: 'pill', fontSize: 12, fontColor: '#1e293b', fontWeight: 'semibold', textAlign: 'left', lineColor: n.color };
    return {
      temp_id: n.id,
      parent_temp_id: n.parent,
      title: n.title,
      description: n.description ?? (n.link ? `Open: ${n.link}` : undefined),
      node_type: n.level === 0 ? 'root' : n.level === 3 ? 'subtopic' : 'topic',
      position_x: n.x,
      position_y: n.y,
      width: n.w,
      height: n.h,
      sort_order: sort,
      style,
    };
  });
}
