import { useRef, useEffect, useState } from 'react';

/** Minimal signature capture: draw with mouse/touch, clear, returns a PNG data URL. */
export function SignaturePad({ value, onChange, height = 72, readOnly = false, compact = false, zoom = 1 }: {
  value: string | null;
  onChange: (v: string | null) => void;
  height?: number;
  /** Show the saved signature without letting it be drawn on or cleared. */
  readOnly?: boolean;
  /** Render compact canvas without bottom helper text or extra margins. */
  compact?: boolean;
  /** Grow the box by this factor while the pointer is over it (or signing), so a small box is easy to sign in. */
  zoom?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [hover, setHover] = useState(false);
  const [signing, setSigning] = useState(false);
  const big = zoom > 1 && !readOnly && (hover || signing);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth || 300;
    const h = c.clientHeight || height;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.scale(dpr, dpr);
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#1e293b';
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height]);

  useEffect(() => {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    if (!value) { ctx.clearRect(0, 0, c.width, c.height); return; }
    // a saved signature is drawn back into the box (drawing it again over a live stroke changes nothing)
    const img = new Image();
    img.onload = () => { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height); ctx.restore(); };
    img.src = value;
  }, [value]);

  const pos = (e: React.PointerEvent) => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    // the box may be shown enlarged: map the pointer back onto the canvas' own size
    const sx = r.width ? c.clientWidth / r.width : 1;
    const sy = r.height ? c.clientHeight / r.height : 1;
    return { x: (e.clientX - r.left) * sx, y: (e.clientY - r.top) * sy };
  };

  const commit = () => {
    const c = canvasRef.current;
    if (c) onChange(c.toDataURL('image/png'));
  };

  const pad = (
    <div className="relative w-full">
      <canvas
        ref={canvasRef}
        className={`w-full rounded border border-dashed border-slate-300 bg-white touch-none ${readOnly ? 'pointer-events-none bg-slate-50' : 'cursor-crosshair'}`}
        style={{ height }}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          const c = canvasRef.current;
          const ctx = c?.getContext('2d');
          if (!c || !ctx) return;
          drawing.current = true;
          setSigning(true);
          const p = pos(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + 0.1, p.y + 0.1);
          ctx.stroke();
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = canvasRef.current?.getContext('2d');
          if (!ctx) return;
          const p = pos(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }}
        onPointerUp={() => {
          if (!drawing.current) return;
          drawing.current = false;
          setSigning(false);
          commit();
        }}
        onPointerCancel={() => { drawing.current = false; setSigning(false); }}
      />
      {!readOnly && value && compact && (
        <button
          type="button"
          onClick={() => onChange(null)}
          title="Clear signature"
          className="absolute right-1 top-0.5 z-10 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-slate-100/90 text-[10px] font-bold text-slate-500 hover:bg-rose-100 hover:text-rose-600 transition-colors"
        >
          ×
        </button>
      )}
      {!compact && (
        <div className="mt-1 flex items-center justify-between">
          <span className="text-[10px] text-slate-400">Sign above</span>
          {!readOnly && (
            <button type="button" onClick={() => onChange(null)} className="text-[11px] font-semibold text-slate-500 hover:text-rose-600">
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );

  if (zoom <= 1 || readOnly) return pad;
  // keeps its place in the row; the box itself grows over what is below it
  return (
    <div className="relative w-full" style={{ height }}>
      <div
        className={`absolute left-0 top-0 w-full origin-top-left transition-transform duration-150 ${big ? 'z-50 shadow-xl rounded' : 'z-0'}`}
        style={{ transform: big ? `scale(${zoom})` : undefined }}
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => setHover(false)}
      >
        {pad}
      </div>
    </div>
  );
}
