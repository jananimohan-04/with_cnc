// Once-a-day ad sync. It presses the same Sync buttons Campaign Manager has (nothing new is sent to the
// platforms, and the Meta code is untouched): when someone who may sync opens a report and a connected
// platform's numbers are more than a day old, it syncs the last 30 days quietly in the background.
import { api } from "./api";
import type { ProviderStatus, Role } from "./types";

const SYNC_ROLES: Role[] = ["owner", "admin", "marketing"];
const DAY = 24 * 60 * 60 * 1000;
const TRY_KEY = (companyId: string, provider: string) => `crm.autoSync.${companyId}.${provider}`;

export const AUTO_SYNCS = [
  { provider: "facebook", label: "Meta", path: "/meta/sync-ads" },
  { provider: "google_ads", label: "Google Ads", path: "/google-ads/sync" },
  { provider: "linkedin", label: "LinkedIn", path: "/linkedin-ads/sync" },
] as const;

export function canAutoSync(role: Role | null | undefined): boolean {
  return !!role && SYNC_ROLES.includes(role);
}

/**
 * Syncs every connected platform whose last sync is older than a day. Tries each platform at most once a day
 * per company from this browser, even when the sync fails, so a broken connection is not retried on every visit.
 * Returns the platforms that synced and the ones that failed (with the platform's message).
 */
export async function autoSyncAds(
  companyId: string,
  role: Role | null | undefined,
  lastSynced: Record<string, string>,
): Promise<{ synced: string[]; failed: { label: string; message: string }[] }> {
  const out = { synced: [] as string[], failed: [] as { label: string; message: string }[] };
  if (!canAutoSync(role)) return out;
  const due = AUTO_SYNCS.filter((s) => {
    const last = lastSynced[s.provider] ? Date.parse(lastSynced[s.provider]) : 0;
    const tried = Number(localStorage.getItem(TRY_KEY(companyId, s.provider)) || 0);
    return Date.now() - last > DAY && Date.now() - tried > DAY;
  });
  if (!due.length) return out;
  let statuses: ProviderStatus[] = [];
  try {
    statuses = (await api.get<{ integrations: ProviderStatus[] }>("/integrations")).integrations ?? [];
  } catch {
    return out;
  }
  for (const s of due) {
    if (!statuses.some((x) => x.provider === s.provider && x.status === "connected")) continue;
    localStorage.setItem(TRY_KEY(companyId, s.provider), String(Date.now()));
    try {
      await api.post(s.path, { days: 30 });
      out.synced.push(s.label);
    } catch (e) {
      out.failed.push({ label: s.label, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
