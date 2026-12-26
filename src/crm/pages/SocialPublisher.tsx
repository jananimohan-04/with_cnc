import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clapperboard,
  ExternalLink,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  RefreshCw,
  Send,
  Sparkles,
  Upload,
  Video,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { can, PERMISSIONS } from "../lib/permissions";
import { formatDateTime, formatRelative } from "../lib/format";
import { supabase } from "../lib/supabase";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { SocialPostPreview } from "../components/SocialPostPreview";
import { MediaLibraryPicker, type PickedCreativeMedia } from "../components/MetaWizardParts";
import { PageGuide } from "../components/ui/PageGuide";
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select, Textarea } from "../components/ui/primitives";
import { CHANNEL_LOOK, type ChannelKey } from "../integrations/additional/registry";

type PostFormat = "post" | "photo" | "video" | "reel" | "story";

interface ChannelAccountOption {
  id: string;
  name: string;
  kind?: string;
  avatar_url?: string | null;
  page_id?: string;
  page_name?: string;
  is_selected?: boolean;
}

interface PublisherChannel {
  key: string;
  label: string;
  group: "primary" | "additional";
  formats: PostFormat[];
  schedule: boolean;
  max_text: number;
  image_required: boolean;
  link_supported: boolean;
  account_label: string | null;
  connected: boolean;
  status: string;
  account_name: string | null;
  accounts: ChannelAccountOption[];
  scope_warning: string | null;
}

interface RecentPostItem {
  id: string;
  provider: string;
  provider_label: string;
  kind: string;
  body: string;
  link: string | null;
  media_type: "image" | "video" | null;
  media_url: string | null;
  status: "published" | "scheduled" | "failed" | "publishing" | string;
  external_id: string | null;
  url: string | null;
  error: string | null;
  scheduled_at: string | null;
  published_at: string | null;
  created_at: string;
}

interface ChannelsResponse {
  channels: PublisherChannel[];
  recent_posts: RecentPostItem[];
  history_ready: boolean;
}

interface TargetResult {
  ok: boolean;
  provider: string;
  target_id: string;
  external_id?: string;
  url?: string | null;
  status: string;
  error?: string;
}

interface PublishResponse {
  ok: boolean;
  partial?: boolean;
  succeeded: number;
  failed: number;
  results: TargetResult[];
}

const FORMATS: { key: PostFormat; label: string; hint: string; icon: typeof FileText }[] = [
  { key: "post", label: "Post", hint: "Text, link, or optional photo", icon: FileText },
  { key: "photo", label: "Photo", hint: "Image post & caption", icon: ImageIcon },
  { key: "video", label: "Video", hint: "Standard feed video", icon: Video },
  { key: "reel", label: "Reel", hint: "Short vertical video (FB / IG)", icon: Clapperboard },
  { key: "story", label: "Story", hint: "24h full-screen photo or video", icon: Sparkles },
];

/** The only kind of file a format can use; a Story takes both. */
function kindForFormat(format: PostFormat): "image" | "video" | undefined {
  if (format === "story") return undefined;
  return format === "video" || format === "reel" ? "video" : "image";
}

const BRAND_MARK: Record<string, { mark: string; bg: string; fg: string }> = {
  facebook: { mark: "f", bg: "#1877F2", fg: "#ffffff" },
  instagram: { mark: "IG", bg: "linear-gradient(135deg,#F58529,#DD2A7B,#8134AF)", fg: "#ffffff" },
  linkedin: { mark: "in", bg: "#0A66C2", fg: "#ffffff" },
};

function BrandBadge({ provider }: { provider: string }) {
  const b = BRAND_MARK[provider];
  if (b) {
    return (
      <span
        className="grid size-8 shrink-0 place-items-center rounded-lg text-xs font-black"
        style={{ background: b.bg, color: b.fg }}
        aria-hidden
      >
        {b.mark}
      </span>
    );
  }
  const add = CHANNEL_LOOK[provider as ChannelKey];
  if (add) {
    return (
      <span
        className="grid size-8 shrink-0 place-items-center rounded-lg text-xs font-black"
        style={{ background: add.bg, color: add.fg }}
        aria-hidden
      >
        {add.mark}
      </span>
    );
  }
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-slate-200 text-xs font-bold text-ink" aria-hidden>
      {provider.slice(0, 2).toUpperCase()}
    </span>
  );
}

function defaultDateTimeLocal(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function SocialPublisher() {
  const { role, companyId } = useAuth();
  const toast = useToast();
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setTopbarSlot(document.getElementById("crm-topbar-slot")); }, []);
  const canManage = can(role, PERMISSIONS.CAMPAIGN_MANAGE);

  const [postKind, setPostKind] = useState<PostFormat>("post");
  const [selectedProviders, setSelectedProviders] = useState<string[]>([]);
  const [accountByProvider, setAccountByProvider] = useState<Record<string, string>>({});
  const initializedRef = useRef(false);

  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [link, setLink] = useState("");
  const [trackLink, setTrackLink] = useState(true);
  const [utmCampaign, setUtmCampaign] = useState("");

  const [mediaKind, setMediaKind] = useState<"image" | "video" | null>(null);
  const [storagePath, setStoragePath] = useState("");
  const [storageBucket, setStorageBucket] = useState("crm-ad-media");
  const [externalMediaUrl, setExternalMediaUrl] = useState("");
  const [coverUrl, setCoverUrl] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [mediaName, setMediaName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);

  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledLocal, setScheduledLocal] = useState(defaultDateTimeLocal);
  const [confirmLive, setConfirmLive] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [results, setResults] = useState<PublishResponse | null>(null);

  const blobUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const data = useAsync<ChannelsResponse>(
    (signal) => api.get("/posts/channels", undefined, { signal }),
    [companyId],
    { enabled: Boolean(companyId) },
  );

  const channels = useMemo(() => data.data?.channels ?? [], [data.data]);
  const recentPosts = data.data?.recent_posts ?? [];

  // Cleanup any temporary object URL on unmount
  useEffect(() => () => {
    if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
  }, []);

  // Initialize default account selections & select first connected compatible channel once
  useEffect(() => {
    if (!channels.length) return;
    setAccountByProvider((prev) => {
      const next = { ...prev };
      for (const ch of channels) {
        if (!next[ch.key] && ch.accounts.length) {
          const preferred = ch.accounts.find((a) => a.is_selected) ?? ch.accounts[0];
          next[ch.key] = preferred.id;
        }
      }
      return next;
    });
    if (!initializedRef.current) {
      initializedRef.current = true;
      const connectedDefaults = channels
        .filter((ch) => ch.connected && ch.formats.includes("post"))
        .map((ch) => ch.key);
      if (connectedDefaults.length) setSelectedProviders(connectedDefaults.slice(0, 3));
    }
  }, [channels]);

  const channelMap = useMemo(() => new Map(channels.map((c) => [c.key, c])), [channels]);
  const selectedChannels = useMemo(
    () => selectedProviders.map((k) => channelMap.get(k)).filter((c): c is PublisherChannel => Boolean(c)),
    [selectedProviders, channelMap],
  );

  const tightestLimit = useMemo(() => {
    const limits = selectedChannels.map((c) => c.max_text).filter((n) => Number.isFinite(n) && n > 0);
    return limits.length ? Math.min(...limits) : 2200;
  }, [selectedChannels]);

  const allSelectedSchedulable = useMemo(
    () => selectedChannels.length > 0 && selectedChannels.every((c) => c.schedule),
    [selectedChannels],
  );

  const fbChannel = channelMap.get("facebook");
  const igChannel = channelMap.get("instagram");
  const selectedFbAccount = fbChannel?.accounts.find((a) => a.id === accountByProvider.facebook) ?? fbChannel?.accounts[0];
  const selectedIgAccount = igChannel?.accounts.find((a) => a.id === accountByProvider.instagram) ?? igChannel?.accounts[0];

  const connectedCount = channels.filter((c) => c.connected).length;

  function clearMedia() {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setMediaKind(null);
    setStoragePath("");
    setStorageBucket("crm-ad-media");
    setExternalMediaUrl("");
    setCoverUrl("");
    setPreviewUrl("");
    setMediaName("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function switchFormat(next: PostFormat) {
    setPostKind(next);
    setResults(null);
    // A photo cannot go out as a Reel, nor a video as a Photo: drop attached media the new format cannot use
    const needs = kindForFormat(next);
    if (needs && mediaKind && mediaKind !== needs) {
      clearMedia();
      toast.info(`The attached ${mediaKind === "video" ? "video" : "photo"} was removed: ${FORMATS.find((f) => f.key === next)?.label} needs a ${needs === "video" ? "video" : "photo"}.`);
    }
    // Keep only channels that support this format
    setSelectedProviders((prev) => prev.filter((k) => {
      const ch = channelMap.get(k);
      return Boolean(ch && ch.connected && ch.formats.includes(next));
    }));
  }

  function toggleProvider(ch: PublisherChannel) {
    if (!ch.connected || !ch.formats.includes(postKind)) return;
    setSelectedProviders((prev) => (prev.includes(ch.key) ? prev.filter((k) => k !== ch.key) : [...prev, ch.key]));
  }

  async function handleFileUpload(file: File | undefined) {
    if (!file) return;
    const isVideo = file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name);
    const kind: "image" | "video" = isVideo ? "video" : "image";

    if (postKind === "photo" && kind !== "image") {
      toast.error("Photo posts need an image file (JPG, PNG, WebP, or GIF).");
      return;
    }
    if ((postKind === "video" || postKind === "reel") && kind !== "video") {
      toast.error(`${postKind === "reel" ? "Reels" : "Videos"} need a video file (MP4, MOV, WebM, or M4V).`);
      return;
    }

    setUploading(true);
    try {
      const prep = await api.post<{ bucket: string; path: string; token: string }>("/posts/upload-url", {
        kind,
        filename: file.name,
        size_bytes: file.size,
      });
      const { error } = await supabase.storage
        .from(prep.bucket)
        .uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || undefined });
      if (error) throw new Error(error.message);

      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
      const localPreview = URL.createObjectURL(file);
      blobUrlRef.current = localPreview;

      setMediaKind(kind);
      setStoragePath(prep.path);
      setStorageBucket(prep.bucket);
      setExternalMediaUrl("");
      setPreviewUrl(localPreview);
      setMediaName(file.name);
      if (postKind === "post" && kind === "video") setPostKind("video");
      toast.success(`${kind === "video" ? "Video" : "Photo"} ready to publish.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not upload media file.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function applyLibraryMedia(picked: PickedCreativeMedia) {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setMediaKind(picked.media_kind);
    setStoragePath(picked.storage_path ?? "");
    setStorageBucket(picked.storage_bucket ?? "crm-ad-media");
    setExternalMediaUrl(picked.storage_path ? "" : (picked.preview_url ?? ""));
    setPreviewUrl(picked.preview_url ?? picked.thumbnail_url ?? "");
    setCoverUrl(picked.thumbnail_url ?? "");
    setMediaName(picked.media_kind === "video" ? (picked.video_name ?? "Library video") : (picked.image_name ?? "Library image"));
    if (!caption.trim() && picked.primary_text_suggestion) {
      setCaption(picked.primary_text_suggestion);
    }
    if (postKind === "post" && picked.media_kind === "video") setPostKind("video");
    setShowLibrary(false);
  }

  function applyExternalUrl(raw: string) {
    setExternalMediaUrl(raw);
    if (!raw.trim()) {
      if (!storagePath) {
        setMediaKind(null);
        setPreviewUrl("");
        setMediaName("");
      }
      return;
    }
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setStoragePath("");
    const looksVideo = postKind === "video" || postKind === "reel" || /\.(mp4|mov|webm|m4v)(\?|$)/i.test(raw);
    setMediaKind(looksVideo ? "video" : "image");
    setPreviewUrl(raw.trim());
    setMediaName(raw.trim().split("/").pop()?.split("?")[0] || "External media");
  }

  async function submitPost() {
    if (!confirmLive) {
      toast.error("Tick the confirmation box before publishing.");
      return;
    }
    if (!selectedProviders.length) {
      toast.error("Select at least one connected platform.");
      return;
    }
    if (scheduleEnabled && !allSelectedSchedulable) {
      toast.error("Deselect platforms without scheduling or turn off scheduling to publish immediately.");
      return;
    }

    setPublishing(true);
    setResults(null);
    try {
      const payload = {
        confirm: true,
        post_kind: postKind,
        caption: caption.trim(),
        title: title.trim() || undefined,
        link: link.trim() || undefined,
        track_link: Boolean(link.trim() && trackLink),
        utm_campaign: utmCampaign.trim() || undefined,
        scheduled_at: scheduleEnabled && scheduledLocal ? new Date(scheduledLocal).toISOString() : undefined,
        media: {
          kind: mediaKind,
          storage_path: storagePath || undefined,
          storage_bucket: storageBucket || undefined,
          external_url: externalMediaUrl.trim() || undefined,
          cover_url: coverUrl.trim() || undefined,
        },
        targets: selectedProviders.map((provider) => ({
          provider,
          account_id: accountByProvider[provider] || undefined,
          label: channelMap.get(provider)?.label ?? provider,
        })),
      };

      const res = await api.post<PublishResponse>("/posts/publish", payload);
      setResults(res);
      setConfirmLive(false);
      if (res.ok) {
        toast.success(`${scheduleEnabled ? "Scheduled" : "Published"} to ${res.succeeded} channel${res.succeeded === 1 ? "" : "s"}.`);
      } else {
        toast.error(`Published to ${res.succeeded}, failed on ${res.failed}. See details below.`);
      }
      void data.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not publish post.");
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="space-y-6">
      {(() => {
        // title, connected count and buttons on one line in the top bar, before the bell (like Leads and the Dashboard)
        const titleLine = (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <h1 className="shrink-0 whitespace-nowrap font-display text-lg font-extrabold text-ink"
              title="Create and publish posts, photos, videos, Reels, and Stories across all connected social channels from Argus CRM.">Create Post</h1>
            <Badge tone={connectedCount > 0 ? "success" : "warning"}>{connectedCount} connected</Badge>
            <span id="crm-guide-slot" className="flex min-w-0 items-center" />
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <Link to="/crm/integrations">
                <Button size="sm" variant="secondary">Manage Channels</Button>
              </Link>
              <Button size="sm" variant="secondary" icon={<RefreshCw className={`size-4 ${data.loading ? "animate-spin" : ""}`} />} onClick={() => void data.refetch()}>
                Refresh
              </Button>
            </div>
          </div>
        );
        return topbarSlot ? createPortal(titleLine, topbarSlot) : titleLine;
      })()}

      <PageGuide
        id="crm-create-post"
        intro="Compose once and publish everywhere: pick a format, select your connected platforms, upload media or choose from your Media Library, preview, and publish."
        steps={[
          { text: "Connect Facebook, Instagram, LinkedIn, Threads, Pinterest, X, Bluesky, Mastodon, or Google Business.", to: "/crm/integrations", action: "Integrations" },
          { text: "Pick Post, Photo, Video, Reel, or Story to automatically highlight compatible channels." },
          { text: "Upload photos/videos directly or pick existing Instagram & Facebook assets from the library." },
          { text: "Verify the live preview and confirm to publish immediately or schedule." },
        ]}
      />

      {data.errorMessage ? (
        <Card className="border-danger/30 bg-rose-50/70 p-4 text-sm text-rose-800">
          {data.errorMessage}
        </Card>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_390px]">
        {/* ---------------------------------------------------------------- Left column: Composer */}
        <div className="space-y-5">
          {/* 1. Format picker */}
          <Card className="p-5">
            <p className="text-xs font-bold uppercase tracking-wider text-ink-3">1. Content format</p>
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              {FORMATS.map((f) => {
                const Icon = f.icon;
                const active = postKind === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => switchFormat(f.key)}
                    className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                      active
                        ? "border-brand-600 bg-brand-50/80 text-brand-800 ring-2 ring-brand-500/20"
                        : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink"
                    }`}
                  >
                    <Icon className={`size-4 ${active ? "text-brand-600" : "text-ink-3"}`} />
                    <span className="text-xs font-bold text-ink">{f.label}</span>
                    <span className="text-[11px] leading-tight text-ink-3">{f.hint}</span>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* 2. Target Channels */}
          <Card>
            <CardHeader
              title="2. Choose platforms & accounts"
              subtitle="Select one or more connected channels compatible with your chosen format."
              actions={
                selectedChannels.length ? (
                  <Badge tone="info">{selectedChannels.length} selected</Badge>
                ) : null
              }
            />
            <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">
              {channels.map((ch) => {
                const compatible = ch.formats.includes(postKind);
                const selected = selectedProviders.includes(ch.key);
                const selectable = ch.connected && compatible;
                return (
                  <div
                    key={ch.key}
                    className={`flex flex-col justify-between gap-2.5 rounded-xl border p-3 transition ${
                      selected
                        ? "border-brand-600 bg-brand-50/40 ring-2 ring-brand-500/15"
                        : selectable
                          ? "border-line bg-surface hover:border-line-strong"
                          : "border-line/70 bg-slate-50/80 opacity-85"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        disabled={!selectable}
                        onClick={() => toggleProvider(ch)}
                        className="flex min-w-0 flex-1 items-start gap-2.5 text-left disabled:cursor-not-allowed"
                      >
                        <BrandBadge provider={ch.key} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-bold text-ink">{ch.label}</span>
                          </div>
                          <p className="truncate text-[11px] text-ink-3">
                            {ch.connected ? (ch.account_name || "Connected") : "Not connected"}
                          </p>
                        </div>
                      </button>
                      {selectable ? (
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => toggleProvider(ch)}
                          aria-label={`Publish to ${ch.label}`}
                          className="mt-1 size-4 rounded border-line text-brand-600 accent-brand-600"
                        />
                      ) : !ch.connected ? (
                        <Link to="/crm/integrations" className="shrink-0 text-[11px] font-semibold text-brand-700 hover:underline">
                          Setup
                        </Link>
                      ) : null}
                    </div>

                    {!ch.connected ? (
                      <p className="text-[11px] text-ink-3">
                        {ch.scope_warning || "Connect in Integrations to publish here."}
                      </p>
                    ) : !compatible ? (
                      <p className="text-[11px] text-amber-700">
                        Does not support {postKind} format ({ch.formats.join(", ")}).
                      </p>
                    ) : (
                      <>
                        {ch.accounts.length > 0 ? (
                          <Select
                            value={accountByProvider[ch.key] ?? ch.accounts[0]?.id ?? ""}
                            onChange={(e) => setAccountByProvider((prev) => ({ ...prev, [ch.key]: e.target.value }))}
                            aria-label={`${ch.label} target account`}
                            className="h-8 py-1 text-xs"
                          >
                            {ch.accounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>{acc.name}</option>
                            ))}
                          </Select>
                        ) : null}
                        {ch.scope_warning ? (
                          <p className="flex items-start gap-1 text-[11px] text-amber-700">
                            <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                            <span>{ch.scope_warning}</span>
                          </p>
                        ) : null}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>

          {/* 3. Compose Caption, Media & Link */}
          <Card>
            <CardHeader
              title="3. Content & media"
              subtitle="Upload a video, Reel, Story, or image from your computer, browse your Media Library, or paste a public HTTPS media URL."
            />
            <div className="space-y-4 p-5">
              {(postKind === "video" || selectedProviders.some((p) => p === "pinterest" || p === "linkedin" || p === "google_business")) ? (
                <Field label="Title (optional — used for Pinterest Pins, Facebook Videos & LinkedIn)" htmlFor="post-title">
                  <Input
                    id="post-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Spring Launch Offer"
                    maxLength={120}
                  />
                </Field>
              ) : null}

              <Field
                label={postKind === "story" ? "Caption (optional note)" : "Caption / post message"}
                hint={
                  selectedChannels.length
                    ? `Limit across selected channels: ${tightestLimit} chars (${selectedChannels.find((c) => c.max_text === tightestLimit)?.label ?? ""}).`
                    : "Select channels above to see platform character limits."
                }
                error={selectedChannels.length && caption.length > tightestLimit ? `Over limit (${caption.length}/${tightestLimit})` : null}
              >
                <Textarea
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  rows={4}
                  placeholder={postKind === "reel" ? "Write a catchy hook and hashtags for your Reel..." : "Write your post caption, offer details, or announcement..."}
                />
                <div className="flex justify-end text-[11px] font-medium text-ink-3">
                  <span className={selectedChannels.length && caption.length > tightestLimit ? "font-bold text-rose-600" : ""}>
                    {caption.length} / {tightestLimit}
                  </span>
                </div>
              </Field>

              {/* Media Uploader / Library / HTTPS URL */}
              <div className="space-y-3 rounded-xl border border-line/80 bg-slate-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-ink-2">
                      Media {(postKind !== "post" || selectedProviders.includes("pinterest") || selectedProviders.includes("instagram")) ? "*" : "(optional)"}
                    </p>
                    <p className="text-[11px] text-ink-3">
                      {postKind === "reel" || postKind === "video"
                        ? "Upload an MP4/MOV/WebM video (up to 250 MB) or pick an existing Reel/Video."
                        : postKind === "photo"
                          ? "Upload a JPG/PNG/WebP image (up to 30 MB) or pick from your library."
                          : postKind === "post"
                            ? "Add a photo if you want one: upload it, pick from your library, or paste a public URL."
                            : "Upload a photo or video, pick from your library, or paste a public URL."}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={postKind === "photo" ? "image/*" : (postKind === "video" || postKind === "reel") ? "video/mp4,video/quicktime,video/webm,video/x-m4v" : "image/*,video/mp4,video/quicktime,video/webm,video/x-m4v"}
                      className="hidden"
                      onChange={(e) => void handleFileUpload(e.target.files?.[0])}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={uploading}
                      disabled={!canManage}
                      icon={<Upload className="size-3.5" />}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Upload from device
                    </Button>
                    <Button
                      size="sm"
                      variant={showLibrary ? "primary" : "secondary"}
                      icon={<FolderOpen className="size-3.5" />}
                      onClick={() => setShowLibrary((v) => !v)}
                    >
                      {showLibrary ? "Hide Library" : "Media Library"}
                    </Button>
                  </div>
                </div>

                {previewUrl ? (
                  <div className="flex items-center gap-3 rounded-xl border border-line bg-surface p-2.5">
                    {mediaKind === "video" ? (
                      <video src={previewUrl} controls muted className="h-20 w-28 rounded-lg bg-black object-cover" />
                    ) : (
                      <img src={previewUrl} alt="Post preview" className="h-20 w-28 rounded-lg object-cover" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-ink">{mediaName || "Attached media"}</p>
                      <p className="text-[11px] text-ink-3">
                        {mediaKind === "video" ? "Video ready" : "Image ready"} {storagePath ? "(stored securely in CRM)" : "(HTTPS URL)"}
                      </p>
                    </div>
                    <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={clearMedia}>
                      Remove
                    </Button>
                  </div>
                ) : null}

                {showLibrary ? (
                  <MediaLibraryPicker
                    companyId={companyId ?? undefined}
                    adAccountId=""
                    pageId={selectedFbAccount?.id ?? ""}
                    pageName={selectedFbAccount?.name}
                    igId={selectedIgAccount?.id ?? ""}
                    igUsername={selectedIgAccount?.name?.replace(/^@/, "")}
                    selectedImageHash=""
                    selectedVideoId=""
                    selectedStoragePath={storagePath}
                    mode="post"
                    onlyKind={kindForFormat(postKind)}
                    onSelect={applyLibraryMedia}
                    onError={(msg) => toast.error(msg)}
                  />
                ) : null}

                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Or paste HTTPS media URL" htmlFor="external-media-url">
                    <Input
                      id="external-media-url"
                      value={externalMediaUrl}
                      onChange={(e) => applyExternalUrl(e.target.value)}
                      placeholder="https://example.com/reel.mp4 or banner.jpg"
                    />
                  </Field>
                  {(postKind === "reel" || postKind === "video" || mediaKind === "video") ? (
                    <Field label="Video / Reel cover image URL (optional)" htmlFor="cover-url">
                      <Input
                        id="cover-url"
                        value={coverUrl}
                        onChange={(e) => setCoverUrl(e.target.value)}
                        placeholder="https://example.com/cover.jpg"
                      />
                    </Field>
                  ) : null}
                </div>
              </div>

              {/* Optional Destination Link & UTM Tracking */}
              <div className="space-y-3 rounded-xl border border-line/80 p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Destination link URL (optional)" htmlFor="post-link">
                    <div className="relative">
                      <Link2 className="pointer-events-none absolute left-3 top-2.5 size-4 text-ink-3" />
                      <Input
                        id="post-link"
                        type="url"
                        value={link}
                        onChange={(e) => setLink(e.target.value)}
                        placeholder="https://yoursite.com/offer"
                        className="pl-9"
                      />
                    </div>
                  </Field>
                  {link.trim() && trackLink ? (
                    <Field label="UTM campaign name (optional)" htmlFor="utm-campaign">
                      <Input
                        id="utm-campaign"
                        value={utmCampaign}
                        onChange={(e) => setUtmCampaign(e.target.value)}
                        placeholder="summer-promo-2026"
                      />
                    </Field>
                  ) : null}
                </div>
                {link.trim() ? (
                  <label className="flex items-center gap-2 text-xs text-ink-2">
                    <input
                      type="checkbox"
                      checked={trackLink}
                      onChange={(e) => setTrackLink(e.target.checked)}
                      className="size-4 rounded border-line accent-brand-600"
                    />
                    Add UTM tracking tags automatically on supported channels (for Channel Analytics)
                  </label>
                ) : null}
              </div>
            </div>
          </Card>

          {/* 4. Schedule, Confirmation & Publish */}
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-ink">4. Timing & publish</p>
                <p className="text-xs text-ink-3">
                  {allSelectedSchedulable
                    ? "Publish now or schedule ahead natively on Facebook Page & Mastodon."
                    : "Immediate publishing is enabled for the selected platforms."}
                </p>
              </div>
              <div className="inline-flex rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setScheduleEnabled(false)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${!scheduleEnabled ? "bg-white text-ink shadow-xs" : "text-ink-2"}`}
                >
                  Publish now
                </button>
                <button
                  type="button"
                  disabled={!allSelectedSchedulable}
                  onClick={() => setScheduleEnabled(true)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                    scheduleEnabled ? "bg-white text-ink shadow-xs" : "text-ink-2"
                  }`}
                >
                  <CalendarClock className="size-3.5" /> Schedule
                </button>
              </div>
            </div>

            {scheduleEnabled && allSelectedSchedulable ? (
              <Field label="Publish date & time (at least 10 minutes ahead)" htmlFor="schedule-at">
                <Input
                  id="schedule-at"
                  type="datetime-local"
                  value={scheduledLocal}
                  onChange={(e) => setScheduledLocal(e.target.value)}
                  className="max-w-xs"
                />
              </Field>
            ) : null}

            <label className="flex items-start gap-2.5 rounded-xl border border-line bg-slate-50/80 p-3 text-xs text-ink-2">
              <input
                type="checkbox"
                checked={confirmLive}
                onChange={(e) => setConfirmLive(e.target.checked)}
                disabled={!canManage}
                className="mt-0.5 size-4 rounded border-line accent-brand-600"
              />
              <span>
                I confirm publishing this {postKind} publicly to{" "}
                <strong className="text-ink">
                  {selectedChannels.length ? selectedChannels.map((c) => c.label).join(", ") : "the selected platforms"}
                </strong>
                .
              </span>
            </label>

            {!canManage ? (
              <p className="text-xs font-medium text-amber-800">
                Only owners, admins, and Marketing Managers can publish to social platforms.
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-3">
              <Button
                variant="primary"
                size="lg"
                loading={publishing}
                disabled={!canManage || !confirmLive || !selectedProviders.length || uploading}
                icon={scheduleEnabled ? <CalendarClock className="size-4" /> : <Send className="size-4" />}
                onClick={() => void submitPost()}
              >
                {scheduleEnabled ? "Schedule Post" : `Publish to ${selectedProviders.length || 0} Channel${selectedProviders.length === 1 ? "" : "s"}`}
              </Button>
            </div>

            {results ? (
              <div className="space-y-2 rounded-xl border border-line bg-slate-50/80 p-3.5">
                <p className="text-xs font-bold text-ink">
                  Publish Results ({results.succeeded} succeeded, {results.failed} failed)
                </p>
                <div className="space-y-2">
                  {results.results.map((r) => (
                    <div
                      key={`${r.provider}:${r.target_id}`}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs ${
                        r.ok ? "border-emerald-200 bg-emerald-50/80 text-emerald-900" : "border-rose-200 bg-rose-50/80 text-rose-900"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        {r.ok ? <CheckCircle2 className="size-4 text-emerald-600" /> : <XCircle className="size-4 text-rose-600" />}
                        <span className="font-semibold">{channelMap.get(r.provider)?.label ?? r.provider}</span>
                        <span>{r.ok ? `(${r.status})` : `— ${r.error}`}</span>
                      </div>
                      {r.ok && r.url ? (
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline"
                        >
                          Open live post <ExternalLink className="size-3" />
                        </a>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </Card>
        </div>

        {/* ---------------------------------------------------------------- Right column: Preview & History */}
        <div className="space-y-5">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-ink-3">Live Preview</p>
              <Badge tone="neutral">{postKind.toUpperCase()}</Badge>
            </div>
            <SocialPostPreview
              format={postKind}
              platforms={selectedProviders}
              pageName={selectedFbAccount?.name ?? selectedChannels[0]?.account_name ?? "Your Page"}
              instagramUsername={selectedIgAccount?.name?.replace(/^@/, "") ?? "yourhandle"}
              mediaKind={mediaKind ?? kindForFormat(postKind) ?? "image"}
              mediaUrl={previewUrl}
              coverUrl={coverUrl}
              caption={caption}
              link={link}
            />
          </Card>

          <Card>
            <CardHeader
              title="Recent Posts, Videos & Reels"
              subtitle="Posts published from Create Post or synced channels."
              actions={
                <Link to="/crm/campaigns" className="text-xs font-semibold text-brand-700 hover:underline">
                  Boost in Ads &rarr;
                </Link>
              }
            />
            <div className="divide-y divide-line/70">
              {recentPosts.length === 0 ? (
                <div className="p-5">
                  <EmptyState
                    icon={<Send className="size-5" />}
                    title="No posts published yet"
                    description="Posts, Reels, Stories, and videos published from here appear in this feed with live links."
                  />
                </div>
              ) : (
                recentPosts.slice(0, 10).map((p) => (
                  <div key={p.id} className="flex items-start gap-3 p-4">
                    <BrandBadge provider={p.provider} />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-ink">{p.provider_label}</span>
                        <Badge tone="neutral">{p.kind}</Badge>
                        <Badge tone={p.status === "published" ? "success" : p.status === "scheduled" ? "info" : "danger"}>
                          {p.status}
                        </Badge>
                      </div>
                      <p className="line-clamp-2 text-xs text-ink-2">
                        {p.body || p.link || "(Media post)"}
                      </p>
                      {p.error ? (
                        <p className="text-[11px] text-rose-700">{p.error}</p>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-3">
                        <span title={formatDateTime(p.scheduled_at ?? p.published_at ?? p.created_at)}>
                          {p.scheduled_at ? `Scheduled ${formatDateTime(p.scheduled_at)}` : formatRelative(p.published_at ?? p.created_at)}
                        </span>
                        {p.url ? (
                          <a
                            href={p.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline"
                          >
                            View <ExternalLink className="size-3" />
                          </a>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
