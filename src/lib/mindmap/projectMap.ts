// The Argus project map: the whole product as one mind map. Argus Business Intelligence (the ERP: every menu
// section and its pages, read from the live sidebar so new pages appear by themselves) on the left; the Retail
// store app and the apps / services around both on the right. Offered as a template in Mind Map.

import { navSections } from '@/config/navigation';
import type { MindMapTemplate, NodeStyle, TemplateNodeSeed } from './types';

interface Branch { title: string; description?: string; sections: { title: string; items: string[] }[] }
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
  ],
};

// what runs around both apps
const PLATFORM: Branch = {
  title: 'Apps & Services',
  description: 'Where Argus runs and what it connects to',
  sections: [
    { title: 'Apps', items: ['Web app (with-cnc.vercel.app)', 'Windows desktop app (auto-update)', 'Android app (Play Store)'] },
    { title: 'Data & Server', items: ['Supabase database (per-company access)', 'Vercel server (API, cron jobs)', 'Retail sync (BI ↔ Retail)'] },
    { title: 'Integrations', items: ['WhatsApp (OpenWA gateway)', 'Mail (send & receive)', 'SIM call recordings', 'AI: Groq / Gemini / Sarvam', 'AI Attendance (face)'] },
  ],
};

const BI_PALETTES: Palette[] = [
  { bg: '#eff6ff', border: '#3b82f6', text: '#1e3a8a' },
  { bg: '#ecfdf5', border: '#10b981', text: '#065f46' },
  { bg: '#fff7ed', border: '#f97316', text: '#9a3412' },
  { bg: '#f5f3ff', border: '#8b5cf6', text: '#4c1d95' },
  { bg: '#fdf2f8', border: '#ec4899', text: '#831843' },
  { bg: '#f0fdfa', border: '#14b8a6', text: '#134e4a' },
  { bg: '#fefce8', border: '#eab308', text: '#713f12' },
  { bg: '#f1f5f9', border: '#64748b', text: '#1e293b' },
  { bg: '#eef2ff', border: '#6366f1', text: '#312e81' },
];

const box = (p: Palette, size: number, weight: 'bold' | 'semibold', shape: 'rounded' | 'pill', align: 'left' | 'center' = 'left'): NodeStyle => ({
  backgroundColor: shape === 'pill' ? '#ffffff' : p.bg,
  borderColor: p.border,
  borderWidth: shape === 'pill' ? 1.5 : 2,
  shape,
  fontSize: size,
  fontColor: shape === 'pill' ? '#1e293b' : p.text,
  fontWeight: weight,
  textAlign: align,
  lineColor: p.border,
});

const ROW = 46;        // height of one page row
const SECTION_GAP = 26; // extra space between sections
const BRANCH_GAP = 60;  // extra space between top branches on one side

function buildProjectMap(): TemplateNodeSeed[] {
  const bi: Branch = {
    title: 'Argus Business Intelligence',
    description: 'The ERP: sales, production, logistics, finance, inventory, admin, reports',
    sections: navSections.map((s) => ({ title: s.label, items: s.items.map((i) => i.label) })),
  };

  const nodes: TemplateNodeSeed[] = [{
    temp_id: 'root', parent_temp_id: null, title: 'Argus CNC Platform',
    description: 'Argus Business Intelligence and Argus Retail, and the apps and services around them',
    node_type: 'root', position_x: 0, position_y: 0, width: 240, height: 80, sort_order: 0,
    style: { backgroundColor: '#0f172a', borderColor: '#f97316', borderWidth: 2, shape: 'rounded', fontSize: 18, fontColor: '#ffffff', fontWeight: 'bold', textAlign: 'center', lineColor: '#f97316' },
  }];

  // lay one side out: branch -> sections -> pages, every page on its own row, parents centred on their children
  const placeSide = (branches: { b: Branch; pal: Palette | null }[], dir: -1 | 1) => {
    const total = branches.reduce((h, { b }) => h + b.sections.reduce((n, s) => n + Math.max(1, s.items.length) * ROW + SECTION_GAP, 0) + BRANCH_GAP, -BRANCH_GAP);
    let y = -total / 2;
    branches.forEach(({ b, pal }, bi) => {
      const bId = `${dir < 0 ? 'l' : 'r'}${bi}`;
      const sectionYs: number[] = [];
      b.sections.forEach((s, si) => {
        const p = pal ?? BI_PALETTES[si % BI_PALETTES.length];
        const sId = `${bId}_s${si}`;
        const rows = Math.max(1, s.items.length);
        const top = y;
        s.items.forEach((title, ii) => {
          nodes.push({
            temp_id: `${sId}_i${ii}`, parent_temp_id: sId, title, node_type: 'subtopic',
            position_x: dir * 860, position_y: Math.round(top + ii * ROW), width: 210, height: 38, sort_order: ii,
            style: box(p, 12, 'semibold', 'pill'),
          });
        });
        const sy = Math.round(top + ((rows - 1) * ROW) / 2);
        sectionYs.push(sy);
        nodes.push({
          temp_id: sId, parent_temp_id: bId, title: s.title, description: `${s.items.length} page${s.items.length === 1 ? '' : 's'}`,
          node_type: 'topic', position_x: dir * 590, position_y: sy, width: 200, height: 52, sort_order: si,
          style: box(p, 14, 'bold', 'rounded'),
        });
        y += rows * ROW + SECTION_GAP;
      });
      const head = pal ?? { bg: '#1e3a8a', border: '#3b82f6', text: '#ffffff' };
      nodes.push({
        temp_id: bId, parent_temp_id: 'root', title: b.title, description: b.description, node_type: 'topic',
        position_x: dir * 320, position_y: Math.round((sectionYs[0] + sectionYs[sectionYs.length - 1]) / 2), width: 220, height: 66, sort_order: bi,
        style: { ...box(head, 16, 'bold', 'rounded', 'center'), backgroundColor: pal ? head.border : '#1e3a8a', fontColor: '#ffffff' },
      });
      y += BRANCH_GAP;
    });
  };

  placeSide([{ b: bi, pal: null }], -1);
  placeSide([
    { b: RETAIL, pal: { bg: '#fff7ed', border: '#ea580c', text: '#7c2d12' } },
    { b: PLATFORM, pal: { bg: '#f0fdf4', border: '#16a34a', text: '#14532d' } },
  ], 1);
  return nodes;
}

export const PROJECT_MAP_TEMPLATE: MindMapTemplate = {
  id: 'argus-project-map',
  name: 'Argus Project Map',
  category: 'Argus',
  description: 'The whole Argus platform: every BI menu and page, the Retail store app, and the apps and services around them.',
  accent: '#f97316',
  defaultTitle: 'Argus CNC Platform - Project Map',
  nodes: buildProjectMap(),
};
