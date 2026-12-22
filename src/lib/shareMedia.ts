// Library files to share by WhatsApp / e-mail. Small files travel as the photo / video / attachment itself; a file
// too big to pass through the server (about 3 MB; videos usually) goes as a download link that works for 7 days.

import { supabase } from './supabase';
import type { MediaItem } from './library';

export interface ShareFile {
  name: string;
  mime: string;
  kind: 'image' | 'video' | 'other';
  /** download link (7 days), always there */
  url: string;
  /** the file itself, when small enough to send as a file */
  blob?: Blob;
}

/** Biggest file sent as a file: the request (base64, a third bigger) must stay under the server's 4.5 MB limit. */
export const SHARE_INLINE_BYTES = 3 * 1024 * 1024;
const LINK_SECONDS = 7 * 24 * 3600;

export async function prepareShareFiles(items: MediaItem[]): Promise<ShareFile[]> {
  const out: ShareFile[] = [];
  for (const m of items) {
    let url = '';
    if (m.bucket === 'retail-media') url = supabase.storage.from(m.bucket).getPublicUrl(m.path).data.publicUrl;
    else {
      const { data } = await supabase.storage.from(m.bucket).createSignedUrl(m.path, LINK_SECONDS);
      url = data?.signedUrl || '';
    }
    if (!url) continue;
    const mime = m.mime || (m.kind === 'video' ? 'video/mp4' : m.kind === 'image' ? 'image/jpeg' : 'application/octet-stream');
    const kind: ShareFile['kind'] = m.kind === 'video' ? 'video' : m.kind === 'image' ? 'image' : 'other';
    let blob: Blob | undefined;
    if (m.size == null || m.size <= SHARE_INLINE_BYTES) {
      try {
        const r = await fetch(url);
        if (r.ok) { const b = await r.blob(); if (b.size <= SHARE_INLINE_BYTES) blob = b; }
      } catch { /* sent as a link */ }
    }
    out.push({ name: m.file_name || m.path.split('/').pop() || 'file', mime, kind, url, blob });
  }
  return out;
}

/** The lines added to a message for the files that go as links. */
export function linkLines(files: ShareFile[], all = false): string {
  const list = files.filter((f) => all || !f.blob);
  if (!list.length) return '';
  return '\n\n' + list.map((f) => `${f.name}: ${f.url}`).join('\n') + '\n(links work for 7 days)';
}

export function blobBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]+,/, ''));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}
