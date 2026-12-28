import { Film, Image as ImageIcon, Play } from 'lucide-react';
import type { MediaKind } from '@/lib/library';

/** A picture or the first frame of a video. */
export function Preview({ item, url, className = '' }: { item: { kind: MediaKind }; url?: string; className?: string }) {
  if (!url) {
    return <div className={`flex items-center justify-center bg-slate-100 text-slate-400 ${className}`}>{item.kind === 'video' ? <Film size={28} /> : <ImageIcon size={28} />}</div>;
  }
  if (item.kind === 'video') {
    return (
      <div className={`relative bg-slate-900 ${className}`}>
        <video src={`${url}#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
        <span className="absolute inset-0 flex items-center justify-center"><span className="rounded-full bg-black/55 p-2.5 text-white"><Play size={16} fill="currentColor" /></span></span>
      </div>
    );
  }
  return <img src={url} alt="" draggable={false} loading="lazy" className={`bg-slate-100 object-cover ${className}`} />;
}
