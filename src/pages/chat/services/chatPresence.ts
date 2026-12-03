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
