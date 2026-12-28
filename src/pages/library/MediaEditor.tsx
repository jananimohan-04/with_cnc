// Library: edit a picture (crop, turn, flip, colours, text) or a video (the same, plus start / end and sound).
// The result is always a new file in the Library: ads, posts and products may use the original.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { FlipHorizontal2, Loader2, Pause, Play, Plus, RotateCcw, RotateCw, Save, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { addToContent, uploadFile, MAX_UPLOAD_BYTES, type MediaItem } from '@/lib/library';
import {
  FONT, cropForShape, cropPixels, drawFrame, isChanged, moveCrop, pullCorner, saveImage, splitName, startLook, turnedSize,
  type Corner, type Look, type TextItem,
} from '@/lib/mediaEdit';

const field = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50';
const primary = `${btn} bg-brand-600 text-white hover:bg-brand-700`;
const secondary = `${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;

const SHAPES: { label: string; value: number | null }[] = [
  { label: 'Free', value: null }, { label: 'Square 1:1', value: 1 }, { label: 'Post 4:5', value: 4 / 5 }, { label: 'Reel / Story 9:16', value: 9 / 16 }, { label: 'Wide 16:9', value: 16 / 9 },
];
const time = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const canFilter = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;

interface Source { el: HTMLImageElement | HTMLVideoElement; w: number; h: number; blob: Blob; duration: number }

/** Opens the file as a local copy: a canvas may only be saved from that. */
async function openSource(item: MediaItem, url: string, keep: (localUrl: string) => void): Promise<Source> {
  const r = await fetch(url);
  if (!r.ok) throw new Error('The file could not be opened. Refresh the page and try again.');
  const blob = await r.blob();
  const local = URL.createObjectURL(blob);
  keep(local);
  if (item.kind === 'image') {
    const el = new Image();
    el.src = local;
    try { await el.decode(); } catch { throw new Error('This browser cannot open this type of picture. Save it as JPG or PNG first.'); }
    if (!el.naturalWidth) throw new Error('This type of picture cannot be edited here.');
    return { el, w: el.naturalWidth, h: el.naturalHeight, blob, duration: 0 };
  }
  const el = document.createElement('video');
  el.playsInline = true;
  el.preload = 'auto';
  await new Promise<void>((ok, no) => {
    el.onloadeddata = () => ok();
    el.onerror = () => no(new Error('This browser cannot play this video, so it cannot be edited here.'));
    el.src = local;
  });
  if (!el.videoWidth || !Number.isFinite(el.duration)) throw new Error('This video cannot be edited here. Please save it as MP4 first.');
  return { el, w: el.videoWidth, h: el.videoHeight, blob, duration: el.duration };
}

export function MediaEditor({ item, url, companyId, onClose, onSaved }: {
  item: MediaItem; url: string; companyId: string; onClose: () => void; onSaved: (fileName: string, file: { bucket: string; path: string }) => void;
}) {
  const [src, setSrc] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [look, setLook] = useState<Look>(startLook);
  const [shape, setShape] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState(`${splitName(item.file_name).stem}-edited`);
  const [group, setGroup] = useState(item.content_ids.length > 0);
  const [range, setRange] = useState({ start: 0, end: 0 });
  const [mute, setMute] = useState(false);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  // ---- open the file once
  useEffect(() => {
    let gone = false; let local = ''; let opened: Source | null = null;
    openSource(item, url, (l) => { local = l; if (gone) URL.revokeObjectURL(l); })
      .then((s) => { opened = s; if (gone) return; setSrc(s); setRange({ start: 0, end: s.duration }); })
      .catch((e) => { if (!gone) setError(e instanceof Error ? e.message : String(e)); });
    return () => {
      gone = true;
      abort.current?.abort();
      if (opened?.el instanceof HTMLVideoElement) { opened.el.pause(); opened.el.removeAttribute('src'); }
      if (local) URL.revokeObjectURL(local);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- the room for the picture
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: Math.min(480, Math.max(240, window.innerHeight * 0.5)) }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const full = src ? turnedSize(src.w, src.h, look.rot) : { w: 1, h: 1 };
  const k = src && room.w ? Math.min(room.w / full.w, room.h / full.h) : 0;
  const view = { w: Math.round(full.w * k), h: Math.round(full.h * k) };

  // ---- draw: on every change, and all the time while a video plays
  const latest = useRef({ look, range });
  latest.current = { look, range };
  useEffect(() => {
    const c = canvas.current;
    if (!c || !src || !view.w) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = view.w * dpr; c.height = view.h * dpr;
    const draw = () => {
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, c.width, c.height);
      drawFrame(ctx, src.el, src.w, src.h, latest.current.look, c.width, c.height, { x: 0, y: 0, w: 1, h: 1 });
    };
    draw();
    if (!(src.el instanceof HTMLVideoElement)) return;
    const v = src.el;
    // "seeked" can come before the new picture is there: draw again when the browser shows it
    let shown = 0;
    const onFrame = () => { draw(); shown = v.requestVideoFrameCallback(onFrame); };
    if ('requestVideoFrameCallback' in v) shown = v.requestVideoFrameCallback(onFrame);
    let later = 0;
    const onSeeked = () => { draw(); window.clearTimeout(later); later = window.setTimeout(draw, 120); };
    v.addEventListener('seeked', onSeeked);
    let frame = 0;
    const loop = () => {
      draw();
      setAt(v.currentTime);
      if (v.currentTime >= latest.current.range.end - 0.03 || v.ended) { v.pause(); setPlaying(false); return; }
      frame = requestAnimationFrame(loop);
    };
    if (playing) frame = requestAnimationFrame(loop);
    return () => { v.removeEventListener('seeked', onSeeked); window.clearTimeout(later); if (shown) v.cancelVideoFrameCallback(shown); cancelAnimationFrame(frame); };
  }, [src, view.w, view.h, playing, look]);

  const video = src?.el instanceof HTMLVideoElement ? src.el : null;
  const seek = (t: number) => { if (!video) return; video.pause(); setPlaying(false); video.currentTime = t; setAt(t); };
  function togglePlay() {
    if (!video) return;
    if (playing) { video.pause(); setPlaying(false); return; }
    if (video.currentTime < range.start || video.currentTime >= range.end - 0.1) video.currentTime = range.start;
    video.muted = mute;
    void video.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  }

  // ---- crop and text with the mouse or a finger
  const set = (patch: Partial<Look>) => setLook((l) => ({ ...l, ...patch }));
  function drag(e: ReactPointerEvent, move: (dx: number, dy: number, from: Look) => Partial<Look>) {
    if (busy) return;
    e.preventDefault();
    e.stopPropagation();
    const from = look, x0 = e.clientX, y0 = e.clientY;
    const go = (ev: PointerEvent) => set(move((ev.clientX - x0) / view.w, (ev.clientY - y0) / view.h, from));
    const end = () => { window.removeEventListener('pointermove', go); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); };
    window.addEventListener('pointermove', go);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
  const pull = (e: ReactPointerEvent, corner: Corner) => drag(e, (dx, dy, from) => {
    const c = from.crop;
    return { crop: pullCorner(c, corner, (corner.endsWith('w') ? c.x : c.x + c.w) + dx, (corner.startsWith('n') ? c.y : c.y + c.h) + dy, shape, full.w, full.h) };
  });
  const dragText = (e: ReactPointerEvent, id: string) => {
    setPicked(id);
    drag(e, (dx, dy, from) => ({ texts: from.texts.map((t) => (t.id === id ? { ...t, x: Math.min(1, Math.max(0, t.x + dx / from.crop.w)), y: Math.min(1, Math.max(0, t.y + dy / from.crop.h)) } : t)) }));
  };
  function turn(by: 90 | -90) {
    if (!src) return;
    const rot = ((look.rot + by + 360) % 360) as Look['rot'];
    const f = turnedSize(src.w, src.h, rot);
    set({ rot, crop: cropForShape(shape, f.w, f.h) });
  }
  const editText = (id: string, patch: Partial<TextItem>) => set({ texts: look.texts.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  function addText() {
    const id = crypto.randomUUID();
    set({ texts: [...look.texts, { id, text: 'Your text', x: 0.5, y: 0.85, size: 7, color: '#ffffff', band: true }] });
    setPicked(id);
  }

  const trimmed = !!src && !!video && (range.start > 0.05 || range.end < src.duration - 0.05);
  const changed = isChanged(look) || trimmed || (!!video && mute);
  const text = look.texts.find((t) => t.id === picked);
  const out = cropPixels(look.crop, full.w, full.h, !!video);

  async function save() {
    if (!src || !name.trim()) return;
    setError(null);
    video?.pause(); setPlaying(false);
    const stop = new AbortController();
    abort.current = stop;
    try {
      setBusy(video ? 'Making the video… 0%' : 'Saving…');
      const file = video
        ? await (await import('@/lib/videoEdit')).saveVideo(src.blob, { look, start: range.start, end: range.end, mute, stem: name.trim(), maxBytes: MAX_UPLOAD_BYTES },
          (p) => setBusy(`Making the video… ${p}%`), stop.signal)
        : await saveImage(src.el as HTMLImageElement, look, name.trim(), item.mime ?? src.blob.type);
      if (stop.signal.aborted) return;
      setBusy('Uploading…');
      const ref = await uploadFile(companyId, file);
      if (group) for (const id of item.content_ids) await addToContent(companyId, id, [ref]);
      onSaved(file.name, ref);
    } catch (e) {
      if (!stop.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(null); }
  }

  const c = look.crop;
  return (
    <Modal open onClose={onClose} title={video || item.kind === 'video' ? 'Edit video' : 'Edit image'} subtitle={item.file_name} size="xl" isDirty={changed}
      dirtyMessage={busy ? 'Stop and close the editor?' : 'Close without saving your changes?'}
      footer={(
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-xs text-slate-500">{busy ?? 'Saved as a new file. The original stays as it is.'}</span>
          <button type="button" className={secondary} disabled={!!busy || !changed} onClick={() => { setLook(startLook()); setShape(null); setPicked(null); setMute(false); if (src) setRange({ start: 0, end: src.duration }); }}>Undo all</button>
          <button type="button" className={primary} disabled={!!busy || !changed || !name.trim()} onClick={() => void save()}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}Save as new file
          </button>
        </div>
      )}>
      <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
        <div className="min-w-0 space-y-3">
          {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
          <div ref={area} className="flex min-h-[240px] items-center justify-center overflow-hidden rounded-lg bg-slate-900">
            {!src ? <div className="p-10 text-slate-400">{error ? null : <Loader2 className="animate-spin" />}</div> : (
              <div className="relative touch-none select-none overflow-hidden" style={{ width: view.w, height: view.h }}>
                <canvas ref={canvas} className="block" style={{ width: view.w, height: view.h }} />
                <div data-crop className="absolute cursor-move border-2 border-white" onPointerDown={(e) => drag(e, (dx, dy, from) => ({ crop: moveCrop(from.crop, dx, dy) }))}
                  style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%`, boxShadow: '0 0 0 9999px rgba(15,23,42,0.65)' }}>
                  {look.texts.map((t) => (
                    <div key={t.id} onPointerDown={(e) => dragText(e, t.id)}
                      className={`absolute whitespace-pre text-center font-bold ${picked === t.id ? 'outline-dashed outline-1 outline-white' : ''}`}
                      style={{
                        left: `${t.x * 100}%`, top: `${t.y * 100}%`, transform: 'translate(-50%,-50%)', fontFamily: FONT, lineHeight: 1.2, color: t.color,
                        fontSize: (c.h * view.h * t.size) / 100, padding: '0.15em 0.4em', background: t.band ? 'rgba(0,0,0,0.6)' : 'transparent',
                      }}>{t.text}</div>
                  ))}
                  {(['nw', 'ne', 'sw', 'se'] as Corner[]).map((n) => (
                    <span key={n} data-corner={n} onPointerDown={(e) => pull(e, n)} className="absolute h-5 w-5 rounded-full border-2 border-white bg-brand-600"
                      style={{ [n.startsWith('n') ? 'top' : 'bottom']: -2, [n.endsWith('w') ? 'left' : 'right']: -2, cursor: n === 'nw' || n === 'se' ? 'nwse-resize' : 'nesw-resize' }} />
                  ))}
                </div>
              </div>
            )}
          </div>
          {src && video && (
            <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
              <div className="flex items-center gap-2">
                <button type="button" className={secondary} disabled={!!busy} onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={16} /> : <Play size={16} />}</button>
                <input type="range" className="flex-1 accent-brand-600" min={0} max={src.duration} step={0.05} value={at} disabled={!!busy} onChange={(e) => seek(Number(e.target.value))} aria-label="Position" />
                <span className="w-28 text-right text-xs tabular-nums text-slate-500">{time(at)} / {time(src.duration)}</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>Start <b className="tabular-nums">{time(range.start)}</b>
                  <input type="range" className="w-full accent-brand-600" min={0} max={src.duration} step={0.1} value={range.start} disabled={!!busy} aria-label="Start"
                    onChange={(e) => { const v = Math.max(0, Math.min(Number(e.target.value), range.end - 0.5)); setRange({ ...range, start: v }); seek(v); }} />
                </label>
                <label>End <b className="tabular-nums">{time(range.end)}</b>
                  <input type="range" className="w-full accent-brand-600" min={0} max={src.duration} step={0.1} value={range.end} disabled={!!busy} aria-label="End"
                    onChange={(e) => { const v = Math.min(src.duration, Math.max(Number(e.target.value), range.start + 0.5)); setRange({ ...range, end: v }); seek(Math.max(0, v - 0.05)); }} />
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2"><input type="checkbox" checked={mute} disabled={!!busy} onChange={(e) => { setMute(e.target.checked); video.muted = e.target.checked; }} />Remove the sound</label>
                <span className="text-xs text-slate-500">New length {time(range.end - range.start)}</span>
              </div>
            </div>
          )}
        </div>

        <fieldset disabled={!!busy || !src} className="min-w-0 space-y-4 text-sm">
          <div>
            <p className="mb-1 font-medium text-slate-700">Crop</p>
            <select className={field} aria-label="Shape" value={String(shape ?? '')} onChange={(e) => { const s = e.target.value ? Number(e.target.value) : null; setShape(s); set({ crop: cropForShape(s, full.w, full.h) }); }}>
              {SHAPES.map((s) => <option key={s.label} value={String(s.value ?? '')}>{s.label}</option>)}
            </select>
            <p className="mt-1 text-xs text-slate-500">Pull the corners on the picture.{src ? ` New size ${out.width} × ${out.height}` : ''}</p>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button type="button" className={`${secondary} px-2`} onClick={() => turn(-90)}><RotateCcw size={16} />Left</button>
            <button type="button" className={`${secondary} px-2`} onClick={() => turn(90)}><RotateCw size={16} />Right</button>
            <button type="button" className={`${secondary} px-2`} onClick={() => set({ flip: !look.flip })}><FlipHorizontal2 size={16} />Flip</button>
          </div>
          {canFilter && ([['bright', 'Brightness'], ['contrast', 'Contrast'], ['sat', 'Colour']] as const).map(([key, label]) => (
            <label key={key} className="block"><span className="flex justify-between text-slate-700"><span>{label}</span><span className="tabular-nums text-slate-500">{look[key]}%</span></span>
              <input type="range" className="w-full accent-brand-600" min={key === 'sat' ? 0 : 40} max={key === 'sat' ? 200 : 180} value={look[key]} aria-label={label} onChange={(e) => set({ [key]: Number(e.target.value) })} />
            </label>
          ))}
          <div className="space-y-2">
            <button type="button" className={`${secondary} w-full`} onClick={addText}><Plus size={16} />Add text</button>
            {text && (
              <div className="space-y-2 rounded-lg border border-slate-200 p-2">
                <textarea className={field} rows={2} maxLength={300} value={text.text} aria-label="Text" onChange={(e) => editText(text.id, { text: e.target.value })} />
                <label className="block">Size<input type="range" className="w-full accent-brand-600" min={2} max={25} step={0.5} value={text.size} aria-label="Text size" onChange={(e) => editText(text.id, { size: Number(e.target.value) })} /></label>
                <div className="flex items-center justify-between gap-2">
                  <input type="color" value={text.color} aria-label="Text colour" className="h-8 w-10 rounded border border-slate-200" onChange={(e) => editText(text.id, { color: e.target.value })} />
                  <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={text.band} onChange={(e) => editText(text.id, { band: e.target.checked })} />Dark background</label>
                  <button type="button" className="p-1 text-red-600" aria-label="Remove text" onClick={() => { set({ texts: look.texts.filter((t) => t.id !== text.id) }); setPicked(null); }}><Trash2 size={16} /></button>
                </div>
                <p className="text-xs text-slate-500">Drag the text on the picture to place it.</p>
              </div>
            )}
          </div>
          <label className="block"><span className="mb-1 block font-medium text-slate-700">New file name</span>
            <input className={field} value={name} maxLength={70} onChange={(e) => setName(e.target.value)} /></label>
          {item.content_ids.length > 0 && <label className="flex items-start gap-2 text-slate-600"><input type="checkbox" className="mt-0.5" checked={group} onChange={(e) => setGroup(e.target.checked)} />Also add it to the same contents</label>}
        </fieldset>
      </div>
    </Modal>
  );
}
