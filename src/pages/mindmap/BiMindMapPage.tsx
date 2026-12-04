// Mind Map → BI Mind Map: the whole Argus platform as one map (read-only). BI on the left (every menu section and
// page, from the live sidebar), Retail and Apps & Services on the right. Drag to move, wheel / buttons to zoom,
// click a section or app to fold it, click a BI page to open it, search to find a page.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, ChevronsDownUp, ChevronsUpDown, ExternalLink, Maximize, Minus, Network, Plus, Search, X } from 'lucide-react';
import { buildProjectMap, type ProjectMapNode } from '@/lib/mindmap/projectMap';

const PAD = 80;

export function BiMindMapPage() {
  const navigate = useNavigate();
  const nodes = useMemo(() => buildProjectMap(), []);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [view, setView] = useState({ x: 0, y: 0, k: 0.5 });
  const boxRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(600);

  // the page fills the window below the header
  useLayoutEffect(() => {
    const fit = () => { const el = boxRef.current; if (el) setHeight(Math.max(380, window.innerHeight - el.getBoundingClientRect().top - 12)); };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  // world bounds (all boxes), so world coordinates can sit on a positive canvas
  const bounds = useMemo(() => {
    const minX = Math.min(...nodes.map((n) => n.x - n.w / 2)) - PAD;
    const maxX = Math.max(...nodes.map((n) => n.x + n.w / 2)) + PAD;
    const minY = Math.min(...nodes.map((n) => n.y - n.h / 2)) - PAD;
    const maxY = Math.max(...nodes.map((n) => n.y + n.h / 2)) + PAD;
    return { minX, minY, w: maxX - minX, h: maxY - minY };
  }, [nodes]);

  const hidden = useCallback((n: ProjectMapNode) => {
    let p = n.parent;
    while (p) { if (folded.has(p)) return true; p = byId.get(p)?.parent ?? null; }
    return false;
  }, [folded, byId]);
  const visible = useMemo(() => nodes.filter((n) => !hidden(n)), [nodes, hidden]);
  const childCount = useMemo(() => {
    const m = new Map<string, number>();
    nodes.forEach((n) => { if (n.parent) m.set(n.parent, (m.get(n.parent) ?? 0) + 1); });
    return m;
  }, [nodes]);

  // search: matching boxes stand out, the rest fade; their folded parents open
  const ql = q.trim().toLowerCase();
  const hits = useMemo(() => new Set(ql ? nodes.filter((n) => n.title.toLowerCase().includes(ql)).map((n) => n.id) : []), [nodes, ql]);
  useEffect(() => {
    if (!hits.size) return;
    setFolded((old) => {
      const next = new Set(old);
      hits.forEach((id) => { let p = byId.get(id)?.parent ?? null; while (p) { next.delete(p); p = byId.get(p)?.parent ?? null; } });
      return next;
    });
  }, [hits, byId]);

  const fit = useCallback((list: ProjectMapNode[] = visible) => {
    const el = boxRef.current;
    if (!el || !list.length) return;
    const minX = Math.min(...list.map((n) => n.x - n.w / 2)) - 30, maxX = Math.max(...list.map((n) => n.x + n.w / 2)) + 30;
    const minY = Math.min(...list.map((n) => n.y - n.h / 2)) - 30, maxY = Math.max(...list.map((n) => n.y + n.h / 2)) + 30;
    const W = el.clientWidth, H = el.clientHeight;
    const k = Math.min(1.2, Math.max(0.15, Math.min(W / (maxX - minX), H / (maxY - minY))));
    const cx = (minX + maxX) / 2 - bounds.minX, cy = (minY + maxY) / 2 - bounds.minY;
    setView({ k, x: W / 2 - cx * k, y: H / 2 - cy * k });
  }, [visible, bounds]);
  useEffect(() => { const t = setTimeout(() => fit(nodes), 50); return () => clearTimeout(t); }, [height]); // eslint-disable-line react-hooks/exhaustive-deps

  // zoom around a point of the screen
  const zoomAt = (factor: number, sx?: number, sy?: number) => {
    const el = boxRef.current;
    if (!el) return;
    const px = sx ?? el.clientWidth / 2, py = sy ?? el.clientHeight / 2;
    setView((v) => {
      const k = Math.min(2.5, Math.max(0.12, v.k * factor));
      return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
    });
  };
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  // drag the background to move the map
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-node]')) return;
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    d.moved = true;
    setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }));
  };
  const onUp = () => { drag.current = null; };

  const toggle = (id: string) => setFolded((old) => { const n = new Set(old); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const foldAll = () => setFolded(new Set(nodes.filter((n) => n.level === 2).map((n) => n.id)));
  const openAll = () => setFolded(new Set());

  const sx = (n: ProjectMapNode) => n.x - bounds.minX;
  const sy = (n: ProjectMapNode) => n.y - bounds.minY;
  // a smooth line from the parent's edge facing the child to the child's edge facing the parent
  const linkPath = (p: ProjectMapNode, c: ProjectMapNode) => {
    const dir = c.side || 1;
    const x1 = sx(p) + (dir * p.w) / 2, y1 = sy(p);
    const x2 = sx(c) - (dir * c.w) / 2, y2 = sy(c);
    const mx = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
  };

  const counts = useMemo(() => ({
    sections: nodes.filter((n) => n.level === 2).length,
    pages: nodes.filter((n) => n.level === 3).length,
  }), [nodes]);

  return (
    <div className="px-3 py-2 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 bg-white rounded-xl border border-slate-200 shadow-sm px-3 py-1.5">
        <button type="button" onClick={() => navigate('/mind-map/workspace')} title="Back to Mind Map" className="h-8 w-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50"><ArrowLeft size={15} /></button>
        <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-orange-500 to-blue-600 text-white flex items-center justify-center shadow"><Network size={15} /></span>
        <h1 className="text-sm font-extrabold text-slate-800">BI Mind Map</h1>
        <span className="text-[11px] text-slate-500">The whole Argus platform · {counts.sections} menu sections · {counts.pages} pages</span>
        <div className="relative ml-auto w-full sm:w-60">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a page…" className="w-full h-8 pl-8 pr-7 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-500" />
          {q && <button type="button" onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"><X size={13} /></button>}
        </div>
        {q && <span className="text-[11px] font-semibold text-slate-500">{hits.size} found</span>}
        <div className="flex items-center rounded-lg border border-slate-200 overflow-hidden h-8">
          <button type="button" onClick={() => zoomAt(1 / 1.2)} title="Zoom out" className="h-full px-2 hover:bg-slate-50 text-slate-600"><Minus size={14} /></button>
          <span className="px-1.5 text-[11px] font-semibold text-slate-500 tabular-nums w-11 text-center">{Math.round(view.k * 100)}%</span>
          <button type="button" onClick={() => zoomAt(1.2)} title="Zoom in" className="h-full px-2 hover:bg-slate-50 text-slate-600"><Plus size={14} /></button>
          <button type="button" onClick={() => fit()} title="Fit to screen" className="h-full px-2 border-l border-slate-200 hover:bg-slate-50 text-slate-600"><Maximize size={13} /></button>
        </div>
        <button type="button" onClick={foldAll} title="Show only the sections" className="h-8 px-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 flex items-center gap-1"><ChevronsDownUp size={13} /> Sections</button>
        <button type="button" onClick={openAll} title="Show every page" className="h-8 px-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 flex items-center gap-1"><ChevronsUpDown size={13} /> All pages</button>
      </div>

      <div ref={boxRef} style={{ height }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        className="relative overflow-hidden rounded-xl border border-slate-200 shadow-sm cursor-grab active:cursor-grabbing select-none">
        <div className="absolute inset-0 bg-[#f8fbff]" style={{ backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)', backgroundSize: '22px 22px' }} />
        <div className="absolute left-0 top-0 origin-top-left" style={{ width: bounds.w, height: bounds.h, transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <svg className="absolute inset-0 pointer-events-none" width={bounds.w} height={bounds.h}>
            {visible.filter((n) => n.parent).map((n) => {
              const p = byId.get(n.parent as string) as ProjectMapNode;
              const dim = ql && !hits.has(n.id);
              return <path key={n.id} d={linkPath(p, n)} fill="none" stroke={n.color} strokeWidth={n.level === 1 ? 3.5 : n.level === 2 ? 2.5 : 1.6} strokeOpacity={dim ? 0.2 : 0.75} />;
            })}
          </svg>
          {visible.map((n, i) => {
            const isFolded = folded.has(n.id);
            const kids = childCount.get(n.id) ?? 0;
            const dim = ql && !hits.has(n.id);
            const hit = ql && hits.has(n.id);
            const clickable = n.level === 1 || n.level === 2 || !!n.link;
            return (
              <motion.div key={n.id} data-node
                initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: dim ? 0.25 : 1, scale: 1 }} transition={{ delay: Math.min(i, 60) * 0.006, duration: 0.25 }}
                onClick={() => { if (n.level === 1 || n.level === 2) toggle(n.id); else if (n.link) navigate(n.link); }}
                title={n.link ? `Open ${n.title}` : n.level === 1 || n.level === 2 ? (isFolded ? 'Show pages' : 'Hide pages') : n.title}
                className={`absolute flex flex-col justify-center px-3 shadow-sm ${clickable ? 'cursor-pointer hover:shadow-md' : 'cursor-default'} ${n.level === 3 ? 'rounded-full' : 'rounded-xl'} ${hit ? 'ring-4 ring-amber-300' : ''}`}
                style={{
                  left: sx(n) - n.w / 2, top: sy(n) - n.h / 2, width: n.w, height: n.h,
                  background: n.bg, color: n.text, border: `${n.level === 3 ? 1.5 : 2}px solid ${n.color}`,
                  textAlign: n.level <= 1 ? 'center' : 'left',
                }}>
                <p className={`leading-tight truncate ${n.level === 0 ? 'text-lg font-black' : n.level === 1 ? 'text-[15px] font-extrabold' : n.level === 2 ? 'text-sm font-bold' : 'text-xs font-semibold'}`}>
                  {n.title}{n.link && <ExternalLink className="inline w-3 h-3 ml-1 opacity-40" />}
                </p>
                {n.description && n.level <= 2 && (
                  <p className={`text-[10px] leading-tight truncate ${n.level <= 1 ? 'opacity-80' : 'opacity-70'}`}>
                    {n.description}{isFolded && kids ? ` · ${kids} hidden` : ''}
                  </p>
                )}
              </motion.div>
            );
          })}
        </div>
        <p className="absolute left-3 bottom-2 text-[10px] text-slate-400 pointer-events-none">Drag to move · scroll to zoom · click a section to fold it · click a BI page to open it</p>
      </div>
    </div>
  );
}
