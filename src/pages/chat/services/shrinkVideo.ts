// Makes a video small enough for the storage, on this computer, before it is sent in BI Chat. It is saved again as MP4 (H.264)
// with the browser's own video encoder. The file is read bit by bit, so its size is not a problem for the memory.
// Loaded only when a video is too big (see chatMedia.ts).
import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality, canEncodeAudio } from 'mediabunny';

const MB = 1048576;
const AUDIO = 96_000;          // bits per second: clear speech, and the least that Windows can make AAC sound with
const LEAST_VIDEO = 120_000;   // below this, nothing on the picture can be read any more

const CANNOT = 'This browser cannot make the video smaller. Please use Chrome or Edge, or send a smaller video.';

/** Picture size and speed that still look sharp at this many bits per second. */
function look(bits: number): { side: number; fps: number } {
  if (bits >= 2_000_000) return { side: 1080, fps: 30 };
  if (bits >= 700_000) return { side: 720, fps: 24 };
  if (bits >= 300_000) return { side: 720, fps: 12 };
  return { side: 480, fps: 10 };
}

async function shrink(file: File, maxMb: number, onProgress: (pct: number) => void, signal: AbortSignal): Promise<File> {
  if (typeof VideoEncoder === 'undefined') throw new Error(CANNOT);
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    if (!(await input.canRead())) throw new Error('This type of video cannot be made smaller here. Please save it as MP4 first.');
    const video = await input.getPrimaryVideoTrack();
    const seconds = await input.computeDuration();
    if (!video || !(seconds > 0)) throw new Error('This video could not be read. The file may be damaged.');
    const audio = await input.getPrimaryAudioTrack();
    const width = await video.getDisplayWidth(), height = await video.getDisplayHeight();
    // 8% is kept free for the file's own structure and for encoders that run a little over
    let bits = (maxMb * MB * 8 * 0.92) / seconds - (audio ? AUDIO : 0);
    if (bits < LEAST_VIDEO) {
      const mins = Math.floor((maxMb * MB * 8 * 0.92) / (LEAST_VIDEO + AUDIO) / 60);
      throw new Error(`This video is too long (${Math.ceil(seconds / 60)} min) to fit in ${maxMb} MB. Please send it in parts of up to ${mins} minutes.`);
    }
    bits = Math.min(bits, 4_000_000);

    // AAC sound plays on every phone; where the browser cannot make it, the package picks another one
    const aac = !!audio && await canEncodeAudio('aac', { numberOfChannels: 1, sampleRate: 48000, quality: new Quality({ bitrate: AUDIO }) });

    for (let attempt = 0; attempt < 3; attempt++) {
      const { side, fps } = look(bits);
      const small = Math.min(width, height) > side;
      const target = new BufferTarget();
      const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
      const conversion = await Conversion.init({
        input, output, tracks: 'primary',
        video: {
          codec: 'avc', quality: new Quality({ bitrate: Math.round(bits) }), frameRate: fps, forceTranscode: true, keyFrameInterval: 5,
          ...(small ? (width > height ? { height: side } : { width: side }) : {}),
        },
        audio: { codec: aac ? 'aac' : undefined, quality: new Quality({ bitrate: AUDIO }), numberOfChannels: 1, forceTranscode: true },
      });
      const lost = conversion.discardedTracks.find((t) => t.reason !== 'max_track_count_of_type_reached' && t.reason !== 'discarded_by_user');
      if (!conversion.isValid || lost) { await conversion.cancel(); throw new Error(CANNOT); }
      const stop = () => void conversion.cancel();
      if (signal.aborted) { stop(); throw new Error('cancelled'); }
      signal.addEventListener('abort', stop, { once: true });
      conversion.onProgress = (p) => onProgress(Math.min(99, Math.round(p * 100)));
      try { await conversion.execute(); } finally { signal.removeEventListener('abort', stop); }
      const made = target.buffer;
      if (!made) throw new Error('The video could not be made smaller. Please try again.');
      if (made.byteLength <= maxMb * MB) return new File([made], file.name.replace(/\.[^.]+$/, '') + '.mp4', { type: 'video/mp4' });
      bits = Math.max(LEAST_VIDEO, bits * ((maxMb * MB) / made.byteLength) * 0.85);   // the encoder used more than asked: once more, smaller
    }
    throw new Error(`This video could not be made smaller than ${maxMb} MB. Please send a shorter one.`);
  } finally {
    input.dispose();
  }
}

// one at a time: two at once would only make both slower
let last: Promise<unknown> = Promise.resolve();

export function shrinkVideo(file: File, maxMb: number, onProgress: (pct: number) => void, signal: AbortSignal): Promise<File> {
  const job = last.then(() => {
    if (signal.aborted) throw new Error('cancelled');
    return shrink(file, maxMb, onProgress, signal);
  });
  last = job.catch(() => undefined);
  return job;
}
