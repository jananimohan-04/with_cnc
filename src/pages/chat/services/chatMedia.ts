// BI Chat videos: uploaded straight into private storage (server/retail_backend/chatMedia.cjs gives the upload link and the
// links to play them). The chat keeps only a reference, "storage://bi-chat-media/...", which useFileUrl turns into a real link.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { API_BASE } from '@/retail/api';

const STORED = 'storage://';
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|avi|3gp|ogv|mpe?g|wmv)$/i;

/** Some browsers give no type for videos such as .mkv, so the file name counts too. */
export const isVideoFile = (f: { name: string; type?: string }): boolean => (f.type || '').startsWith('video/') || VIDEO_EXT.test(f.name);

async function ask(path: string, body: unknown): Promise<any> {
  const { data } = await supabase.auth.getSession();
  const res = await fetch(`${API_BASE}/api/bi-chat/media/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || 'The server did not answer. Please try again.'), { maxMb: Number(json.maxMb) || 0 });
  return json;
}

export interface UploadedVideo { file_name: string; file_type: string; file_size: number; file_url: string }

export type VideoStep = 'shrink' | 'send';

/** Uploads one video; one that is too big for the storage is first made smaller on this computer. onProgress gets 0-100 for
 *  each of the two steps. Aborting the signal stops it (the promise then rejects). */
export async function uploadChatVideo(original: File, conversationId: string, onProgress: (pct: number, step: VideoStep) => void, signal: AbortSignal): Promise<UploadedVideo> {
  let file = original;
  const begin = () => ask('upload', { conversationId, fileName: file.name, fileSize: file.size });
  let start: any;
  try { start = await begin(); } catch (e) {
    const maxMb = (e as { maxMb?: number }).maxMb;
    if (!maxMb) throw e;
    onProgress(0, 'shrink');
    const { shrinkVideo } = await import('./shrinkVideo');
    file = await shrinkVideo(original, maxMb, (pct) => onProgress(pct, 'shrink'), signal);
    onProgress(0, 'send');
    start = await begin();
  }
  if (signal.aborted) throw new Error('cancelled');
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();   // fetch cannot report how much has been sent
    xhr.open('PUT', start.url);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)), 'send'); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(xhr.status === 413 || /maximum allowed size/i.test(xhr.responseText) ? 'This video is too big for the storage. Please send a shorter or smaller one.' : 'The video could not be uploaded. Please try again.'));
    };
    xhr.onerror = () => reject(new Error('The upload stopped. Please check the internet connection and try again.'));
    xhr.onabort = () => reject(new Error('cancelled'));
    signal.addEventListener('abort', () => xhr.abort());
    const form = new FormData();
    form.append('cacheControl', '3600');
    form.append('', new File([file], file.name, { type: start.type }));
    xhr.send(form);
  });
  return { file_name: file.name, file_type: start.type, file_size: file.size, file_url: start.ref };
}

// ---- links to play them: asked for together, and kept until shortly before they stop working
const links = new Map<string, { url: string; until: number }>();
let waiting: { ref: string; done: (url: string | null) => void }[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function linkFor(ref: string): Promise<string | null> {
  return new Promise((done) => {
    waiting.push({ ref, done });
    timer ??= setTimeout(async () => {
      const batch = waiting;
      waiting = []; timer = null;
      try {
        const r = await ask('links', { refs: [...new Set(batch.map((b) => b.ref))] });
        const until = Date.now() + (Number(r.seconds) - 600) * 1000;
        Object.entries(r.links as Record<string, string>).forEach(([k, url]) => links.set(k, { url, until }));
      } catch (e) { console.warn('[BI Chat] video links:', e); }
      batch.forEach((b) => b.done(links.get(b.ref)?.url ?? null));
    }, 30);
  });
}

/** The link to open a file with. Photos and documents already are one; a stored video gets a temporary link ("" while loading). */
export function useFileUrl(ref: string | undefined): { url: string; failed: boolean } {
  const ready = (r: string | undefined) => {
    if (!r || !r.startsWith(STORED)) return r ?? '';
    const hit = links.get(r);
    return hit && hit.until > Date.now() ? hit.url : '';
  };
  const [state, setState] = useState({ ref, url: ready(ref), failed: false });
  useEffect(() => {
    const now = ready(ref);
    setState({ ref, url: now, failed: false });
    if (now || !ref) return;
    let live = true;
    void linkFor(ref).then((url) => { if (live) setState({ ref, url: url ?? '', failed: !url }); });
    return () => { live = false; };
  }, [ref]);
  return state.ref === ref ? state : { url: ready(ref), failed: false };
}

/** The same link, saving the file under its own name instead of opening it. */
export const downloadUrl = (url: string, name: string): string =>
  url.startsWith('http') && url.includes('/storage/v1/object/sign/') ? `${url}&download=${encodeURIComponent(name)}` : url;
