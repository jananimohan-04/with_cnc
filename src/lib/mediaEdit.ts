// Library: the look of an edited picture or video frame (turn, flip, crop, colours, texts) and how it is drawn.
// The editor (src/pages/library/MediaEditor.tsx) and the video export (videoEdit.ts) use the same functions, so what
// is seen is what is saved.

export interface CropBox { x: number; y: number; w: number; h: number } // parts (0-1) of the turned picture
export interface TextItem { id: string; text: string; x: number; y: number; size: number; color: string; band: boolean } // x, y: centre, parts of the crop; size: % of its height
export interface Look { rot: 0 | 90 | 180 | 270; flip: boolean; crop: CropBox; bright: number; contrast: number; sat: number; texts: TextItem[] }

export const FULL: CropBox = { x: 0, y: 0, w: 1, h: 1 };
export const startLook = (): Look => ({ rot: 0, flip: false, crop: FULL, bright: 100, contrast: 100, sat: 100, texts: [] });
export const FONT = 'Arial, Helvetica, sans-serif';
const LINE = 1.2;
const MIN = 0.05;

export const turnedSize = (w: number, h: number, rot: number) => (rot % 180 ? { w: h, h: w } : { w, h });
export const isFull = (c: CropBox) => c.x < 0.001 && c.y < 0.001 && c.w > 0.998 && c.h > 0.998;
export const filterOf = (l: Pick<Look, 'bright' | 'contrast' | 'sat'>) =>
  l.bright === 100 && l.contrast === 100 && l.sat === 100 ? 'none' : `brightness(${l.bright}%) contrast(${l.contrast}%) saturate(${l.sat}%)`;
export const isChanged = (l: Look) => l.rot !== 0 || l.flip || !isFull(l.crop) || filterOf(l) !== 'none' || l.texts.some((t) => t.text.trim());

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** The biggest centred box with this shape (width / height); null = everything. */
export function cropForShape(shape: number | null, w: number, h: number): CropBox {
  if (!shape) return FULL;
  const part = (shape * h) / w; // width part for a full-height box
  return part <= 1 ? { x: (1 - part) / 2, y: 0, w: part, h: 1 } : { x: 0, y: (1 - 1 / part) / 2, w: 1, h: 1 / part };
}
export const moveCrop = (c: CropBox, dx: number, dy: number): CropBox => ({ ...c, x: clamp(c.x + dx, 0, 1 - c.w), y: clamp(c.y + dy, 0, 1 - c.h) });

export type Corner = 'nw' | 'ne' | 'sw' | 'se';
/** Pulls one corner to a point; the opposite corner stays. shape: keep this width / height. */
export function pullCorner(c: CropBox, corner: Corner, px: number, py: number, shape: number | null, w: number, h: number): CropBox {
  const left = corner.endsWith('w'), top = corner.startsWith('n');
  const ax = left ? c.x + c.w : c.x, ay = top ? c.y + c.h : c.y; // the fixed corner
  const roomW = left ? ax : 1 - ax, roomH = top ? ay : 1 - ay;
  let nw = clamp(left ? ax - px : px - ax, Math.min(MIN, roomW), roomW);
  let nh = clamp(top ? ay - py : py - ay, Math.min(MIN, roomH), roomH);
  if (shape) {
    const k = (shape * h) / w; // width part = k * height part
    nw = Math.min(Math.max(nw, nh * k), roomW, roomH * k);
    nh = nw / k;
  }
  return { x: left ? ax - nw : ax, y: top ? ay - nh : ay, w: nw, h: nh };
}

/** The crop in whole pixels of the turned picture; even = also a multiple of 2 (videos need that). */
export function cropPixels(c: CropBox, w: number, h: number, even = false) {
  const step = even ? 2 : 1;
  const down = (n: number) => Math.max(step, Math.floor(n / step) * step);
  const width = Math.min(down(Math.round(c.w * w)), down(w)), height = Math.min(down(Math.round(c.h * h)), down(h));
  return { left: clamp(Math.round(c.x * w), 0, w - width), top: clamp(Math.round(c.y * h), 0, h - height), width, height };
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function drawTexts(ctx: Ctx, texts: TextItem[], w: number, h: number) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const t of texts) {
    if (!t.text.trim()) continue;
    const px = (h * t.size) / 100;
    ctx.font = `700 ${px}px ${FONT}`;
    const lines = t.text.split('\n');
    const x = t.x * w, y = t.y * h;
    if (t.band) {
      const bw = Math.max(...lines.map((s) => ctx.measureText(s).width)) + px * 0.8, bh = lines.length * px * LINE + px * 0.3;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(x - bw / 2, y - bh / 2, bw, bh);
    }
    ctx.fillStyle = t.color;
    lines.forEach((s, i) => ctx.fillText(s, x, y + (i - (lines.length - 1) / 2) * px * LINE));
  }
  ctx.restore();
}

/** Draws a picture (or the frame a video shows) turned, flipped, coloured and cropped into a w x h canvas. */
export function drawFrame(ctx: Ctx, src: CanvasImageSource, sw: number, sh: number, look: Look, w: number, h: number, crop: CropBox = look.crop) {
  const full = turnedSize(sw, sh, look.rot);
  ctx.save();
  if ('filter' in ctx) ctx.filter = filterOf(look);
  ctx.scale(w / (crop.w * full.w), h / (crop.h * full.h));
  ctx.translate(-crop.x * full.w + full.w / 2, -crop.y * full.h + full.h / 2);
  if (look.flip) ctx.scale(-1, 1);
  ctx.rotate((look.rot * Math.PI) / 180);
  ctx.drawImage(src, -sw / 2, -sh / 2, sw, sh);
  ctx.restore();
}

/** "photo.JPG" -> name and ending; the ending always stays with the file. */
export function splitName(file: string): { stem: string; ext: string } {
  const m = /^(.+?)(\.[a-z0-9]{2,5})$/i.exec(file);
  return m ? { stem: m[1], ext: m[2] } : { stem: file, ext: '' };
}

const LONGEST = 8000; // px: larger canvases fail in some browsers

export async function saveImage(img: HTMLImageElement, look: Look, stem: string, mime: string | null): Promise<File> {
  const full = turnedSize(img.naturalWidth, img.naturalHeight, look.rot);
  const box = cropPixels(look.crop, full.w, full.h);
  const k = Math.min(1, LONGEST / Math.max(box.width, box.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(box.width * k));
  canvas.height = Math.max(1, Math.round(box.height * k));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot edit pictures.');
  ctx.imageSmoothingQuality = 'high';
  drawFrame(ctx, img, img.naturalWidth, img.naturalHeight, look, canvas.width, canvas.height);
  drawTexts(ctx, look.texts, canvas.width, canvas.height);
  const jpg = /jpe?g/i.test(mime ?? '');
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, jpg ? 'image/jpeg' : 'image/png', 0.92));
  if (!blob) throw new Error('The picture could not be saved. It may be too large for this browser.');
  return new File([blob], `${stem}${jpg ? '.jpg' : '.png'}`, { type: blob.type });
}
