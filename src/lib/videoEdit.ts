// Library: saves an edited video as MP4 (H.264) on this computer, with the browser's own video encoder. Loaded only when
// a video is saved. Nothing is sent anywhere; the finished file is uploaded by the Library like any other.
import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality, canEncodeAudio, type ConversionVideoOptions,
} from 'mediabunny';
import { cropPixels, drawTexts, filterOf, isFull, turnedSize, type Look } from './mediaEdit';

const AUDIO = 128_000;
const LEAST = 150_000;
const CANNOT = 'This browser cannot save this video. Please use Chrome or Edge on a computer.';

export interface VideoJob { look: Look; start: number; end: number; mute: boolean; stem: string; maxBytes: number }

export async function saveVideo(blob: Blob, job: VideoJob, onProgress: (pct: number) => void, signal: AbortSignal): Promise<File> {
  if (typeof VideoEncoder === 'undefined') throw new Error(CANNOT);
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
  try {
    if (!(await input.canRead())) throw new Error('This type of video cannot be edited here. Please save it as MP4 first.');
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('This video could not be read. The file may be damaged.');
    const audio = job.mute ? null : await input.getPrimaryAudioTrack();
    const total = await input.computeDuration();
    const start = Math.max(0, job.start), end = Math.min(total, job.end);
    const seconds = Math.max(0.1, end - start);

    const { look } = job;
    const full = turnedSize(await track.getDisplayWidth(), await track.getDisplayHeight(), look.rot);
    const box = cropPixels(look.crop, full.w, full.h, true);
    // about the quality of the original, and always small enough for the Library
    const was = (blob.size * 8) / Math.max(total, 0.1);
    const fits = (job.maxBytes * 8 * 0.9) / seconds - (audio ? AUDIO : 0);
    if (fits < LEAST) throw new Error('This video is too long for the Library (50 MB). Make it shorter with Start and End.');
    let bits = Math.min(8_000_000, Math.max(1_500_000, was * 1.3), fits);

    const texts = look.texts.filter((t) => t.text.trim());
    const filter = filterOf(look);
    let process: ConversionVideoOptions['process'];
    if (texts.length || filter !== 'none') {
      const canvas = new OffscreenCanvas(box.width, box.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error(CANNOT);
      process = (sample) => {
        ctx.filter = filter;
        sample.draw(ctx, 0, 0, box.width, box.height);
        ctx.filter = 'none';
        drawTexts(ctx, texts, box.width, box.height);
        return canvas;
      };
    }
    const aac = !!audio && await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, quality: new Quality({ bitrate: AUDIO }) });

    for (let attempt = 0; attempt < 3; attempt++) {
      const target = new BufferTarget();
      const conversion = await Conversion.init({
        input, output: new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target }), tracks: 'primary',
        trim: { start, end },
        video: {
          codec: 'avc', quality: new Quality({ bitrate: Math.round(bits) }), forceTranscode: true, keyFrameInterval: 2,
          rotate: look.rot, flip: look.flip, allowTransformationMetadata: false,
          ...(isFull(look.crop) ? { width: box.width, height: box.height, fit: 'fill' as const } : { crop: { left: box.left, top: box.top, width: box.width, height: box.height } }),
          ...(process ? { process, processedWidth: box.width, processedHeight: box.height } : {}),
        },
        audio: audio ? { codec: aac ? 'aac' : undefined, quality: new Quality({ bitrate: AUDIO }) } : { discard: true },
        showWarnings: false,
      });
      const lost = conversion.discardedTracks.find((t) => t.reason !== 'max_track_count_of_type_reached' && t.reason !== 'discarded_by_user');
      if (!conversion.isValid || lost) { await conversion.cancel(); throw new Error(CANNOT); }
      const stop = () => void conversion.cancel();
      if (signal.aborted) { stop(); throw new Error('cancelled'); }
      signal.addEventListener('abort', stop, { once: true });
      conversion.onProgress = (p) => onProgress(Math.min(99, Math.round(p * 100)));
      try { await conversion.execute(); } finally { signal.removeEventListener('abort', stop); }
      if (!target.buffer) throw new Error('The video could not be saved. Please try again.');
      if (target.buffer.byteLength <= job.maxBytes) return new File([target.buffer], `${job.stem}.mp4`, { type: 'video/mp4' });
      bits *= (job.maxBytes / target.buffer.byteLength) * 0.85; // the encoder used more than asked: once more, smaller
    }
    throw new Error('This video is too large for the Library (50 MB). Make it shorter with Start and End.');
  } finally {
    input.dispose();
  }
}
