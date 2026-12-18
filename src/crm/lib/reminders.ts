// Follow-up reminder preferences, kept per browser (each person sets their own on the Notifications page).

const KEY = "crm.reminderMinutes";
export const REMINDER_CHOICES = [
  { value: -1, label: "Off" },
  { value: 0, label: "At the time" },
  { value: 5, label: "5 minutes before" },
  { value: 10, label: "10 minutes before" },
  { value: 15, label: "15 minutes before" },
  { value: 30, label: "30 minutes before" },
  { value: 60, label: "1 hour before" },
] as const;

/** Minutes before a follow-up to remind; -1 = off. Default 15. */
export function reminderMinutes(): number {
  const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
  const n = raw === null ? 15 : Number(raw);
  return Number.isFinite(n) ? n : 15;
}

export function setReminderMinutes(n: number): void {
  localStorage.setItem(KEY, String(n));
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
}

/** Fired when notifications were read / deleted / created, so the bell recounts. */
export const NOTIFICATIONS_CHANGED = "crm:notifications-changed";
export const notificationsChanged = () => window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));

export const desktopSupported = () => typeof window !== "undefined" && "Notification" in window;
