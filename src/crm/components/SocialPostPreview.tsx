// Create Post preview: how a normal post, photo, video, Reel or Story will look. Ads have their own preview (MetaAdPreview).
import { useState } from "react";
import { Eye, Globe, Heart, Image as ImageIcon, MessageCircle, Share2, ThumbsUp, Video } from "lucide-react";

type Surface = "facebook" | "instagram";

export function SocialPostPreview({
  format, platforms, pageName, instagramUsername, mediaKind, mediaUrl, coverUrl, caption, link,
}: {
  format: "post" | "photo" | "video" | "reel" | "story";
  platforms: string[];
  pageName: string;
  instagramUsername: string;
  mediaKind: "image" | "video";
  mediaUrl?: string;
  coverUrl?: string;
  caption: string;
  link: string;
}) {
  const [picked, setPicked] = useState<Surface>("facebook");

  // Only the ticked platforms; Instagram has no text posts, and Facebook stands in for the other channels
  const surfaces: Surface[] = [];
  if (platforms.includes("facebook")) surfaces.push("facebook");
  if (platforms.includes("instagram") && format !== "post") surfaces.push("instagram");
  if (!surfaces.length) surfaces.push("facebook");
  const surface = surfaces.includes(picked) ? picked : surfaces[0];

  const isInstagram = surface === "instagram";
  const vertical = format === "reel" || format === "story";
  const name = isInstagram ? `@${instagramUsername}` : pageName;
  const initial = (name.replace(/^@/, "").trim()[0] || "A").toUpperCase();
  // Stories go out without a caption, and Instagram does not take the link
  const text = format === "story" ? "" : [caption.trim(), isInstagram ? "" : link.trim()].filter(Boolean).join("\n\n");
  const noun = mediaKind === "video" ? "video" : "photo";

  const media = (box: string) => {
    if (mediaUrl && mediaKind === "video") {
      return <video key={mediaUrl} src={mediaUrl} poster={coverUrl || undefined} controls playsInline className={`w-full bg-black object-contain ${box}`} />;
    }
    if (mediaUrl) return <img src={mediaUrl} alt="Post" className={`w-full object-cover ${box}`} />;
    const Icon = mediaKind === "video" ? Video : ImageIcon;
    return (
      <div className={`flex min-h-32 w-full flex-col items-center justify-center gap-1.5 px-4 text-center ${box} ${vertical ? "bg-slate-900 text-slate-300" : "bg-slate-100 text-ink-3"}`}>
        <Icon className="size-8 opacity-75" />
        <p className="text-xs font-medium">Upload or pick a {format === "story" ? "photo or video" : noun} to preview</p>
      </div>
    );
  };

  const avatar = (size: string) => (
    <span className={`flex shrink-0 items-center justify-center rounded-full font-bold text-white ${size} ${
      isInstagram ? "bg-gradient-to-tr from-amber-500 via-rose-500 to-purple-600" : "bg-brand-600"
    }`}>
      {initial}
    </span>
  );

  const words = text
    ? <span className="whitespace-pre-wrap break-words text-ink">{text}</span>
    : <span className="italic text-ink-3">Your caption will show here.</span>;

  return (
    <div className="space-y-2.5 rounded-2xl border border-line/80 bg-slate-50/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-2">
          <Eye className="size-3.5" /> {format === "post" ? "Post" : `${format} post`.replace(/^(reel|story) post$/, "$1")} preview
        </p>
        <div className="inline-flex rounded-lg bg-white p-0.5 text-[11px] ring-1 ring-line">
          {surfaces.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setPicked(s)}
              className={`rounded-md px-2 py-1 font-semibold transition ${surface === s ? "bg-brand-600 text-white" : "text-ink-2 hover:text-ink"}`}
            >
              {s === "facebook" ? "Facebook" : "Instagram"}
            </button>
          ))}
        </div>
      </div>

      {vertical ? (
        <div className="relative mx-auto aspect-[9/16] w-full max-w-[220px] overflow-hidden rounded-2xl bg-slate-950 text-white shadow-md">
          <div className="absolute inset-0 flex items-center justify-center">{media("h-full")}</div>
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/70 to-transparent p-2.5">
            {avatar("size-6 text-[10px]")}
            <p className="truncate text-[11px] font-semibold">{name}</p>
          </div>
          {text ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-3 pb-9 pt-8">
              <p className="line-clamp-2 whitespace-pre-wrap text-[11px] text-white/95">{text}</p>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl bg-white text-left shadow-sm ring-1 ring-line/80">
          <div className="flex items-center gap-2.5 px-3 py-2.5">
            {avatar("size-9 text-sm")}
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-ink">{name}</p>
              {isInstagram ? null : <p className="flex items-center gap-1 text-[11px] text-ink-3">Just now · <Globe className="size-2.5" /></p>}
            </div>
          </div>
          {isInstagram ? (
            <>
              {media("aspect-square max-h-72")}
              <div className="space-y-1.5 px-3 py-2">
                <div className="flex items-center gap-3 text-ink-2">
                  <Heart className="size-4" /> <MessageCircle className="size-4" /> <Share2 className="size-4" />
                </div>
                <p className="max-h-40 overflow-y-auto text-xs"><span className="font-bold text-ink">{instagramUsername}</span> {words}</p>
              </div>
            </>
          ) : (
            <>
              <p className="max-h-40 overflow-y-auto px-3 pb-2.5 text-xs">{words}</p>
              {format === "post" && !mediaUrl ? null : media("max-h-72")}
              <div className="flex items-center justify-around border-t border-line/60 px-3 py-1.5 text-[11px] font-medium text-ink-3">
                <span className="inline-flex items-center gap-1"><ThumbsUp className="size-3" /> Like</span>
                <span className="inline-flex items-center gap-1"><MessageCircle className="size-3" /> Comment</span>
                <span className="inline-flex items-center gap-1"><Share2 className="size-3" /> Share</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
