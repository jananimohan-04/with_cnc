import { useState } from 'react';
import { Download, Film, Play } from 'lucide-react';
import { downloadUrl, useFileUrl } from '../services/chatMedia';

const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** A video inside a message: plays in place, with its name, size and a download button. */
export function ChatVideo({ name, fileRef, bytes, isOwn }: { name: string; fileRef: string; bytes: number; isOwn: boolean }) {
  const { url, failed } = useFileUrl(fileRef);
  const [cannotPlay, setCannotPlay] = useState(false);
  return (
    <div className={`w-72 max-w-full overflow-hidden rounded-lg border text-xs ${isOwn ? 'bg-black/20 border-white/20 text-white' : 'bg-slate-50 border-slate-200 text-slate-800'}`}>
      {failed || cannotPlay ? (
        <p className="px-3 py-5 text-center text-[11px] opacity-90">
          {failed ? 'This video could not be opened. Please reload the page.' : 'This browser cannot play this type of video. Download it to watch.'}
        </p>
      ) : url ? (
        <video src={url} controls playsInline preload="metadata" onError={() => setCannotPlay(true)} className="block h-40 w-full bg-black object-contain" aria-label={name} />
      ) : (
        <div className="flex h-40 items-center justify-center bg-black/80 text-white/60"><Film size={22} className="animate-pulse" /></div>
      )}
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
        <div className="min-w-0">
          <p className="truncate font-bold">{name}</p>
          <span className="text-[10px] opacity-75">{size(bytes)}</span>
        </div>
        {url && (
          <a href={downloadUrl(url, name)} download={name} target="_blank" rel="noreferrer" title="Download"
            className={`shrink-0 rounded-md p-1.5 transition-colors hover:bg-white/20 ${isOwn ? 'text-white' : 'text-slate-500 hover:text-brand-600'}`}>
            <Download size={14} />
          </a>
        )}
      </div>
    </div>
  );
}

/** The small square of a video in the Media tab; it opens the big player. */
export function VideoTile({ name, fileRef }: { name: string; fileRef: string }) {
  const { url } = useFileUrl(fileRef);
  return (
    <div className="relative h-full w-full bg-slate-900" title={name}>
      {url && <video src={url} preload="metadata" muted playsInline className="h-full w-full object-cover" />}
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="rounded-full bg-black/60 p-1.5 text-white"><Play size={14} /></span>
      </span>
    </div>
  );
}
