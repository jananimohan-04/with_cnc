/** Which BI Chat conversation is open on screen right now (null when the BI Chat page is not open). */
let activeConversationId: string | null = null;

export function setActiveChatConversation(id: string | null) {
  activeConversationId = id;
}

/** True when the person is looking at this very conversation (BI Chat open on it and the tab visible). */
export function isViewingConversation(id: string | undefined | null): boolean {
  return !!id && id === activeConversationId && document.visibilityState === 'visible';
}

/** Asks once for permission to show desktop notifications for new chat messages. */
export function askNotificationPermission() {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission();
  } catch { /* not supported */ }
}

// ---------------------------------------------------------------------------------------------------------------------
// Who is online: Supabase Realtime presence on one channel per company (joined app-wide by CallHost), plus a
// "last seen" time saved about once a minute (bi_chat_touch_seen) so it is right after the person has gone.

const online = new Set<string>();
/** When this browser saw someone go offline (used until the saved last-seen time is read again). */
const wentOffline = new Map<string, string>();

export function isUserOnline(id: string): boolean {
  return online.has(id);
}

export function lastSeenSeen(id: string): string | undefined {
  return wentOffline.get(id);
}

export function setOnlineUsers(ids: Iterable<string>) {
  const next = new Set(ids);
  const now = new Date().toISOString();
  for (const id of online) if (!next.has(id)) wentOffline.set(id, now);
  online.clear();
  for (const id of next) online.add(id);
  window.dispatchEvent(new CustomEvent('argus:chat-presence'));
}
