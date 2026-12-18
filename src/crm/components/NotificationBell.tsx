import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell } from "lucide-react";
import { api } from "../lib/api";
import { useToast } from "../providers/ToastProvider";
import { NOTIFICATIONS_CHANGED, desktopSupported, reminderMinutes } from "../lib/reminders";

interface NewNotification {
  id: string;
  title: string;
  body: string | null;
  link: string | null;
}

const POLL_MS = 60_000;

/**
 * Top bar bell: unread count, and the live follow-up reminders. While the CRM is open it asks the server every
 * minute for due-soon / overdue follow-ups of the signed-in person (each reminder is written once), shows them as
 * a toast and, when allowed, as a desktop notification.
 */
const AUTOMATION_RUN_KEY = "crm.automationRun";

export function NotificationBell() {
  const navigate = useNavigate();
  const toast = useToast();
  const [unread, setUnread] = useState(0);
  const busy = useRef(false);
  // the toast helpers change whenever a toast shows; keep them out of the polling effect's dependencies
  const toastRef = useRef(toast);
  const navigateRef = useRef(navigate);
  useEffect(() => {
    toastRef.current = toast;
    navigateRef.current = navigate;
  });

  const tick = useCallback(
    async (withReminders: boolean) => {
      if (busy.current) return;
      busy.current = true;
      try {
        const minutes = reminderMinutes();
        if (withReminders && minutes >= 0) {
          try {
            const res = await api.post<{ created: NewNotification[] }>("/follow-ups/reminders", { lead_minutes: minutes });
            for (const n of (res.created ?? []).slice(0, 5)) {
              toastRef.current.info(n.title, n.body ?? undefined);
              if (desktopSupported() && Notification.permission === "granted") {
                const pop = new Notification(n.title, { body: n.body ?? undefined, icon: "/argus-mark.png", tag: n.id });
                pop.onclick = () => {
                  window.focus();
                  if (n.link) navigateRef.current(n.link);
                  pop.close();
                };
              }
            }
          } catch {
            /* reminders are best effort */
          }
        }
        // every 15 minutes while the CRM is open: run the scheduled automation rules (overdue follow-ups, leads not
        // contacted) and send the WhatsApp / e-mail messages rules queued. The daily cron does the same for everyone.
        if (withReminders && Date.now() - Number(localStorage.getItem(AUTOMATION_RUN_KEY) || 0) > 15 * 60_000) {
          localStorage.setItem(AUTOMATION_RUN_KEY, String(Date.now()));
          void api.post("/automations/run", {}).catch(() => undefined);
        }
        const count = await api.get<{ unread: number }>("/notifications/unread-count");
        setUnread(count.unread ?? 0);
      } catch {
        /* offline or signed out: keep the last count */
      } finally {
        busy.current = false;
      }
    },
    [],
  );

  useEffect(() => {
    void tick(true);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void tick(true);
    }, POLL_MS);
    const onFocus = () => void tick(true);
    const onChanged = () => void tick(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener(NOTIFICATIONS_CHANGED, onChanged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(NOTIFICATIONS_CHANGED, onChanged);
    };
  }, [tick]);

  return (
    <button
      type="button"
      onClick={() => navigate("/crm/notifications")}
      aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      title={unread ? `${unread} unread` : "Notifications"}
      className="relative rounded-xl p-2 text-ink-3 hover:bg-slate-100 hover:text-ink transition cursor-pointer"
    >
      <Bell className={`size-4.5 ${unread ? "text-brand-600" : ""}`} />
      {unread ? (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white">
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </button>
  );
}
