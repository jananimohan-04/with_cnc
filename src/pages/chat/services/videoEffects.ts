// Camera effects for BI Chat video calls: brightness and background blur.
// The camera picture is redrawn on a canvas with the effects, and the canvas stream is what the other person receives
// (and what "You" shows), so both sides see the same picture. Background blur uses MediaPipe's selfie segmenter,
// loaded only the first time blur is switched on.

import type { ImageSegmenter, MPMask } from '@mediapipe/tasks-vision';

export interface CameraEffects {
  /** 1 = normal; 0.5 darker … 2 brighter */
  brightness: number;
  blur: boolean;
}

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm';
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

let segmenterPromise: Promise<ImageSegmenter> | null = null;
function loadSegmenter(): Promise<ImageSegmenter> {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const { FilesetResolver, ImageSegmenter } = await import('@mediapipe/tasks-vision');
      const files = await FilesetResolver.forVisionTasks(WASM_URL);
      const make = (delegate: 'GPU' | 'CPU') => ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
      try { return await make('GPU'); } catch { return await make('CPU'); }
    })();
    segmenterPromise.catch(() => { segmenterPromise = null; });
  }
  return segmenterPromise;
}

export class VideoEffectsPipeline {
  private video = document.createElement('video');
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private person = document.createElement('canvas');
  private personCtx = this.person.getContext('2d')!;
  private mask = document.createElement('canvas');
  private maskCtx = this.mask.getContext('2d')!;
  private out: MediaStream;
  private timer: number | null = null;
  private segmenter: ImageSegmenter | null = null;
  private lastTs = 0;
  private stopped = false;
  effects: CameraEffects = { brightness: 1, blur: false };
  /** Set when the blur model could not be loaded (offline, blocked). */
  blurError: string | null = null;

  constructor(source: MediaStream) {
    this.video.muted = true;
    this.video.playsInline = true;
    this.setSource(source);
    this.canvas.width = 640;
    this.canvas.height = 480;
    this.out = this.canvas.captureStream(24);
    this.loop();
  }

  /** The processed camera picture, to send instead of the raw camera. */
  get track(): MediaStreamTrack {
    return this.out.getVideoTracks()[0];
  }

  get stream(): MediaStream {
    return this.out;
  }

  /** The camera changed (switch camera): follow the new one. */
  setSource(source: MediaStream) {
    const cam = source.getVideoTracks()[0];
    this.video.srcObject = cam ? new MediaStream([cam]) : null;
    void this.video.play().catch(() => { /* starts with the next frame */ });
  }

  async setEffects(next: Partial<CameraEffects>): Promise<void> {
    this.effects = { ...this.effects, ...next };
    if (this.effects.blur && !this.segmenter) {
      try {
        this.segmenter = await loadSegmenter();
        this.blurError = null;
      } catch (e) {
        this.blurError = e instanceof Error ? e.message : 'Background blur could not be loaded';
        this.effects.blur = false;
        throw e;
      }
    }
  }

  stop() {
    this.stopped = true;
    if (this.timer) window.clearTimeout(this.timer);
    this.out.getTracks().forEach((t) => t.stop());
    this.video.srcObject = null;
  }

  private loop = () => {
    if (this.stopped) return;
    try { this.draw(); } catch { /* skip this frame */ }
    // a timer (not animation frames) keeps sending while the tab is in the background
    this.timer = window.setTimeout(this.loop, 1000 / 24);
  };

  private draw() {
    const v = this.video;
    const w = v.videoWidth;
    const h = v.videoHeight;
    if (!w || !h || v.readyState < 2) return;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w; this.canvas.height = h;
      this.person.width = w; this.person.height = h;
    }
    const bright = `brightness(${this.effects.brightness})`;
    const ctx = this.ctx;

    if (!this.effects.blur || !this.segmenter) {
      ctx.filter = bright;
      ctx.drawImage(v, 0, 0, w, h);
      ctx.filter = 'none';
      return;
    }

    let ts = performance.now();
    if (ts <= this.lastTs) ts = this.lastTs + 1;
    this.lastTs = ts;
    this.segmenter.segmentForVideo(v, ts, (result) => {
      const m: MPMask | undefined = result.confidenceMasks?.[0];
      if (!m) return;
      this.paintMask(m.getAsFloat32Array(), m.width, m.height);
      // background: the blurred picture
      ctx.filter = `${bright} blur(14px)`;
      ctx.drawImage(v, 0, 0, w, h);
      // the person, sharp, cut out with the mask and laid on top
      const pc = this.personCtx;
      pc.globalCompositeOperation = 'source-over';
      pc.clearRect(0, 0, w, h);
      pc.filter = bright;
      pc.drawImage(v, 0, 0, w, h);
      pc.filter = 'none';
      pc.globalCompositeOperation = 'destination-in';
      pc.drawImage(this.mask, 0, 0, w, h);
      pc.globalCompositeOperation = 'source-over';
      ctx.filter = 'none';
      ctx.drawImage(this.person, 0, 0);
    });
  }

  /** The mask as an alpha picture: opaque where the person is. */
  private paintMask(data: Float32Array, mw: number, mh: number) {
    if (this.mask.width !== mw || this.mask.height !== mh) { this.mask.width = mw; this.mask.height = mh; }
    // which side is "person": the middle of the picture is the person far more often than the corners
    const at = (x: number, y: number) => data[Math.floor(y) * mw + Math.floor(x)] ?? 0;
    const centre = (at(mw / 2, mh / 2) + at(mw / 2, mh * 0.65) + at(mw * 0.45, mh * 0.55)) / 3;
    const corners = (at(1, 1) + at(mw - 2, 1) + at(1, mh * 0.3) + at(mw - 2, mh * 0.3)) / 4;
    const invert = centre < corners;
    const img = this.maskCtx.createImageData(mw, mh);
    const px = img.data;
    for (let i = 0; i < data.length; i++) {
      const p = invert ? 1 - data[i] : data[i];
      px[i * 4 + 3] = p < 0.35 ? 0 : p > 0.75 ? 255 : Math.round(((p - 0.35) / 0.4) * 255);
    }
    this.maskCtx.putImageData(img, 0, 0);
  }
}
