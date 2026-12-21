// The AI-app consent request (/oauth/consent) kept while the person signs in: Google sign-in comes back to the home page.
export const PENDING = 'bi-oauth-consent';

/** The consent request waiting while the person signs in (Google sign-in comes back to the home page). */
export function pendingConsentUrl(): string | null {
  try {
    const raw = sessionStorage.getItem(PENDING);
    if (!raw) return null;
    const { id, at } = JSON.parse(raw) as { id: string; at: number };
    if (!id || Date.now() - at > 10 * 60 * 1000) { sessionStorage.removeItem(PENDING); return null; }
    return `/oauth/consent?authorization_id=${encodeURIComponent(id)}`;
  } catch { return null; }
}
