import { motion } from 'framer-motion';
import type { MindMapRecord, MindMapTemplate } from '@/lib/mindmap/types';

/** Bright branch colours. */
const COLORS = ['#38bdf8', '#a78bfa', '#34d399', '#fb923c', '#f472b6', '#facc15', '#22d3ee', '#f87171'];

/** A bright colour for each panel: [from, to, text colour of the main topic]. */
export const PREVIEW_THEMES: [string, string, string][] = [
  ['#1d4ed8', '#3b82f6', '#1d4ed8'], // blue
  ['#047857', '#10b981', '#047857'], // green
  ['#6d28d9', '#a855f7', '#6d28d9'], // violet
  ['#c2410c', '#f97316', '#c2410c'], // orange
  ['#0e7490', '#06b6d4', '#0e7490'], // cyan
  ['#b45309', '#f59e0b', '#b45309'], // amber
  ['#be123c', '#f43f5e', '#be123c'], // rose
  ['#a21caf', '#e879f9', '#a21caf'], // fuchsia
  ['#4338ca', '#6366f1', '#4338ca'], // indigo
  ['#15803d', '#84cc16', '#15803d'], // lime
];

const themeOf = (id: string) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % PREVIEW_THEMES.length;
};

const W = 320;
const H = 140;
const CX = W / 2;
const CY = H / 2;

const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t || 'Untitled');
const pillW = (t: string, max: number) => Math.min(max, 14 + t.length * 5.4);

/** The same picture data for a template: its main topic and first branches. */
export function templatePreview(tpl: MindMapTemplate): Pick<MindMapRecord, 'id' | 'title' | 'preview'> {
  const root = tpl.nodes.find((n) => !n.parent_temp_id);
  const under = (pid: string): number =>
    tpl.nodes.filter((n) => n.parent_temp_id === pid).reduce((t, n) => t + 1 + under(n.temp_id), 0);
  const branches = root
    ? tpl.nodes
        .filter((n) => n.parent_temp_id === root.temp_id)
        .sort((a, b) => a.sort_order - b.sort_order)
        .slice(0, 8)
        .map((n) => ({ title: n.title, kids: under(n.temp_id) }))
    : [];
  return { id: `tpl-${tpl.id}`, title: tpl.defaultTitle, preview: { root: root?.title || tpl.defaultTitle, branches } };
}

/**
 * A small animated picture of what is inside a mind map, on a black panel:
 * the main topic in the middle, its branches to the left and right, lines that draw in,
 * nodes that pop up and dots that keep running along the lines.
 */
export function MindMapPreview({
  map,
  onOpen,
  className = 'mb-3 h-36',
  theme,
}: {
  map: Pick<MindMapRecord, 'id' | 'title' | 'preview'>;
  onOpen?: () => void;
  /** Without onOpen it is a plain box (for use inside another button). */
  className?: string;
  /** Which bright colour (PREVIEW_THEMES); picked from the map id when left out. */
  theme?: number;
}) {
  const [from, to, ink] = PREVIEW_THEMES[(theme ?? themeOf(map.id)) % PREVIEW_THEMES.length];
  const Box = onOpen ? 'button' : 'div';
  const root = cut(map.preview?.root || map.title, 16);
  const branches = (map.preview?.branches ?? []).slice(0, 8);
  const rootW = pillW(root, 100);

  // alternate right / left, like a mind map
  const right = branches.filter((_, i) => i % 2 === 0);
  const left = branches.filter((_, i) => i % 2 === 1);
  const place = (list: typeof branches, side: 1 | -1) =>
    list.map((b, k) => {
      const gap = H / (list.length + 1);
      return { ...b, x: CX + side * 104, y: gap * (k + 1), side };
    });
  const nodes = [...place(right, 1), ...place(left, -1)].map((n, i) => ({ ...n, color: COLORS[i % COLORS.length], i }));

  return (
    <Box
      {...(onOpen ? { type: 'button' as const, onClick: onOpen, title: 'Open the mind map' } : {})}
      className={`relative ${className} block w-full cursor-pointer overflow-hidden rounded-xl ring-1 ring-black/10 transition-shadow hover:shadow-lg`}
      style={{ background: `linear-gradient(135deg, ${from}, ${to})` }}
    >
      {/* faint dotted grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-50"
        style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,0.28) 1px, transparent 1px)', backgroundSize: '14px 14px' }}
      />
      <svg viewBox={`0 0 ${W} ${H}`} className="relative h-full w-full" preserveAspectRatio="xMidYMid meet">
        <defs>
          <radialGradient id={`mmglow-${map.id}`}>
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
        </defs>

        {nodes.map((n) => {
          const sx = CX + n.side * (rootW / 2);
          const ex = n.x - n.side * (pillW(cut(n.title, 13), 76) / 2);
          const mid = (sx + ex) / 2;
          const d = `M ${sx} ${CY} C ${mid} ${CY}, ${mid} ${n.y}, ${ex} ${n.y}`;
          return (
            <g key={`l${n.i}`}>
              <motion.path
                d={d}
                fill="none"
                stroke="#ffffff"
                strokeWidth={1.6}
                strokeLinecap="round"
                initial={{ pathLength: 0, opacity: 0 }}
                animate={{ pathLength: 1, opacity: 0.8 }}
                transition={{ duration: 0.7, delay: 0.25 + n.i * 0.12, ease: 'easeOut' }}
              />
              {/* a dot that keeps running along the line */}
              <circle r={2.2} fill={n.color} stroke="#fff" strokeWidth={0.6}>
                <animateMotion dur={`${2.4 + (n.i % 3) * 0.5}s`} begin={`${1 + n.i * 0.2}s`} repeatCount="indefinite" path={d} />
                <animate attributeName="opacity" values="0;1;1;0" dur={`${2.4 + (n.i % 3) * 0.5}s`} begin={`${1 + n.i * 0.2}s`} repeatCount="indefinite" />
              </circle>
            </g>
          );
        })}

        {/* main topic */}
        <motion.circle
          cx={CX}
          cy={CY}
          r={rootW / 2 + 14}
          fill={`url(#mmglow-${map.id})`}
          animate={{ scale: [1, 1.12, 1], opacity: [0.6, 1, 0.6] }}
          transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
          style={{ transformOrigin: `${CX}px ${CY}px` }}
        />
        <motion.g
          initial={{ scale: 0, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 18 }}
          style={{ transformOrigin: `${CX}px ${CY}px` }}
        >
          <rect x={CX - rootW / 2} y={CY - 12} width={rootW} height={24} rx={12} fill="#ffffff" stroke="rgba(255,255,255,0.6)" strokeWidth={1} />
          <text x={CX} y={CY + 3.5} textAnchor="middle" fontSize={10} fontWeight={800} fill={ink}>
            {root}
          </text>
        </motion.g>

        {/* branches */}
        {nodes.map((n) => {
          const t = cut(n.title, 13);
          const w = pillW(t, 76);
          return (
            <motion.g
              key={`n${n.i}`}
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1, y: [0, -2, 0] }}
              transition={{
                scale: { type: 'spring', stiffness: 300, damping: 16, delay: 0.6 + n.i * 0.12 },
                opacity: { duration: 0.2, delay: 0.6 + n.i * 0.12 },
                y: { duration: 3 + (n.i % 4) * 0.4, repeat: Infinity, ease: 'easeInOut', delay: 1.2 + n.i * 0.15 },
              }}
              style={{ transformOrigin: `${n.x}px ${n.y}px` }}
            >
              <rect x={n.x - w / 2} y={n.y - 9} width={w} height={18} rx={9} fill="#0f172a" fillOpacity={0.82} stroke={n.color} strokeWidth={1.3} />
              <text x={n.x} y={n.y + 3} textAnchor="middle" fontSize={8} fontWeight={700} fill={n.color}>
                {t}
              </text>
              {n.kids > 0 && (
                <g>
                  <circle cx={n.x + n.side * (w / 2 + 7)} cy={n.y} r={6} fill={n.color} stroke="#fff" strokeWidth={0.8} />
                  <text x={n.x + n.side * (w / 2 + 7)} y={n.y + 2.6} textAnchor="middle" fontSize={7} fontWeight={800} fill="#0f172a">
                    {n.kids > 99 ? '99+' : n.kids}
                  </text>
                </g>
              )}
            </motion.g>
          );
        })}

        {nodes.length === 0 && (
          <motion.text
            x={CX}
            y={CY + 30}
            textAnchor="middle"
            fontSize={8}
            fill="#ffffff"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0.4, 1, 0.4] }}
            transition={{ duration: 2.5, repeat: Infinity }}
          >
            No branches yet
          </motion.text>
        )}
      </svg>
    </Box>
  );
}
