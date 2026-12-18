// Additional Channels: what the Integrations page shows for each platform (labels, colours, groups). Whether something
// works is decided by the BI server (server/crm/additional/registry.cjs), never here.

export type ChannelKey = 'x' | 'google_business' | 'pinterest' | 'threads' | 'bluesky' | 'mastodon' | 'whatsapp' | 'telegram' | 'arattai' | 'snapchat';
export type ChannelGroup = 'social' | 'local' | 'messaging';
export type Capability = 'connect' | 'publish' | 'schedule' | 'analytics' | 'interactions' | 'messaging' | 'reviews' | 'leads' | 'ads_manage' | 'ads_report';
export type CapabilityState = 'supported' | 'connected' | 'approval_required' | 'permission_missing' | 'not_supported' | 'region_restricted' | 'not_implemented';
export type ChannelStatus = 'not_connected' | 'connected' | 'approval_required' | 'permission_required' | 'auth_expired' | 'region_restricted' | 'partially_supported' | 'sync_failed';

export interface ConnectField { key: string; label: string; help: string | null; secret: boolean; optional: boolean }

export interface ChannelState {
  provider: ChannelKey;
  name: string;
  group: ChannelGroup;
  auth: string;
  note: string;
  docs: string;
  status: ChannelStatus;
  restricted: boolean;
  country: string;
  account_name: string | null;
  instance_url: string | null;
  last_sync_at: string | null;
  last_sync_status: string | null;
  last_error: string | null;
  connected_at: string | null;
  capabilities: Record<Capability, CapabilityState>;
  connect: { enabled: boolean; reason: string | null; mode?: 'oauth' | 'form' | 'instance'; fields?: ConnectField[] };
  keys_missing: number;
  /** One-time app setup (keys a BI Super Admin saves); not needed for Bluesky, Mastodon, Telegram. */
  setup?: { needed: boolean; done: boolean };
}

export const CHANNEL_LOOK: Record<ChannelKey, { mark: string; bg: string; fg: string; description: string }> = {
  x:               { mark: '𝕏', bg: '#0f1419', fg: '#ffffff', description: 'Publish posts, follow mentions and replies, and turn real enquiries into leads.' },
  google_business: { mark: 'G', bg: '#4285F4', fg: '#ffffff', description: 'Your Google Maps / Search listing: reviews and replies, local posts and listing insights.' },
  pinterest:       { mark: 'P', bg: '#E60023', fg: '#ffffff', description: 'Boards and Pins, Pin analytics, and Pinterest Ads where your app has access.' },
  threads:         { mark: '@', bg: '#000000', fg: '#ffffff', description: 'Publish to Threads and follow replies, with its own sign-in.' },
  bluesky:         { mark: 'b', bg: '#1185FE', fg: '#ffffff', description: 'Post to Bluesky and follow mentions and replies (AT Protocol).' },
  mastodon:        { mark: 'M', bg: '#6364FF', fg: '#ffffff', description: 'Pick your Mastodon server, post and schedule, follow notifications.' },
  whatsapp:        { mark: 'W', bg: '#25D366', fg: '#ffffff', description: 'WhatsApp Business Platform: customer chats become leads; replies and approved templates.' },
  telegram:        { mark: 'T', bg: '#26A5E4', fg: '#ffffff', description: 'A Telegram business bot: incoming chats become leads; reply from the CRM.' },
  arattai:         { mark: 'A', bg: '#E5532D', fg: '#ffffff', description: 'Arattai Business Platform: customer conversations and approved business messages.' },
  snapchat:        { mark: 'S', bg: '#FFFC00', fg: '#111111', description: 'Snapchat ad accounts, campaign results and lead-generation ads.' },
};

export const GROUPS: { key: ChannelGroup; label: string }[] = [
  { key: 'social', label: 'Social networks' },
  { key: 'local', label: 'Business, local & advertising' },
  { key: 'messaging', label: 'Messaging' },
];

export const CAPABILITY_LABEL: Record<Capability, string> = {
  connect: 'Account connection', publish: 'Publishing', schedule: 'Scheduling', analytics: 'Analytics',
  interactions: 'Comments & interactions', messaging: 'Private messages', reviews: 'Business reviews', leads: 'Lead capture',
  ads_manage: 'Ads management', ads_report: 'Ads reporting',
};

export const CAPABILITY_STATE: Record<CapabilityState, { label: string; cls: string }> = {
  connected:          { label: 'Connected',          cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  supported:          { label: 'Supported',          cls: 'bg-sky-50 text-sky-700 ring-sky-200' },
  approval_required:  { label: 'Approval required',  cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  permission_missing: { label: 'Permission missing', cls: 'bg-orange-50 text-orange-700 ring-orange-200' },
  not_implemented:    { label: 'Not built yet',      cls: 'bg-slate-50 text-slate-500 ring-slate-200' },
  not_supported:      { label: 'Not offered',        cls: 'bg-slate-50 text-slate-400 ring-slate-200 line-through' },
  region_restricted:  { label: 'Region restricted',  cls: 'bg-rose-50 text-rose-700 ring-rose-200' },
};

export const STATUS_LOOK: Record<ChannelStatus, { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' | 'info' }> = {
  not_connected:       { label: 'Not connected', tone: 'neutral' },
  connected:           { label: 'Connected', tone: 'success' },
  approval_required:   { label: 'Approval required', tone: 'warning' },
  permission_required: { label: 'Permission required', tone: 'warning' },
  auth_expired:        { label: 'Sign-in expired', tone: 'danger' },
  region_restricted:   { label: 'Region restricted', tone: 'danger' },
  partially_supported: { label: 'Partially supported', tone: 'info' },
  sync_failed:         { label: 'Sync failed', tone: 'danger' },
};

/** Short names of the channels, for the Inbox lists. */
export const CHANNELS = Object.keys(CHANNEL_LOOK) as ChannelKey[];
export const NAMES: Record<ChannelKey, string> = {
  x: "X", google_business: "Google Business", pinterest: "Pinterest", threads: "Threads", bluesky: "Bluesky", mastodon: "Mastodon",
  whatsapp: "WhatsApp", telegram: "Telegram", arattai: "Arattai", snapchat: "Snapchat",
};
