import { useEffect, useMemo, useState } from 'react';
import { navSections, segmentOfPage, type NavSection } from '@/config/navigation';
import { useAuth } from '@/contexts/AuthContext';

// The Retail Store pages a person may open follow their Retail Store role, which only the Retail server knows: asked once
// per person and company, and only for people who are not administrators (administrators have all of them).
const retailMenusOf = new Map<string, Promise<string[]>>();
async function askRetailMenus(): Promise<string[]> {
  const { API_BASE, getAuthToken, universalFetch } = await import('@/retail/api');
  const token = await getAuthToken();
  const res = await universalFetch(`${API_BASE}/api/me`, { headers: { Authorization: `Bearer ${token ?? ''}` } });
  if (!res.ok) throw new Error(`Retail Store answered ${res.status}`);
  const me = (await res.json())?.data ?? {};
  if (me.storeOff || me.retailOff || !me.google) return [];
  const off: string[] = me.globalDisabledMenus ?? [];
  return ((me.effectivePermissions ?? []) as string[]).filter((k) => !off.includes(k));
}

/** null = every Retail Store menu (administrators); a list = only those. */
function useRetailMenus(): string[] | null {
  const { profile, company, canView, permissions, retailEnabled } = useAuth();
  const admin = profile?.role === 'SUPER_ADMIN' || profile?.role === 'COMPANY_ADMIN';
  const key = !admin && profile && permissions && retailEnabled && canView('retail-store') ? `${profile.id}|${company?.id ?? ''}` : null;
  const [menus, setMenus] = useState<{ key: string; list: string[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    let ask = retailMenusOf.get(key);
    if (!ask) { ask = askRetailMenus(); retailMenusOf.set(key, ask); }
    ask.then((list) => { if (live) setMenus({ key, list }); })
      // not reachable now: these menus stay hidden (the Retail Store menu itself still opens) and the next page asks again
      .catch(() => { retailMenusOf.delete(key); });
    return () => { live = false; };
  }, [key]);
  return admin ? null : menus && menus.key === key ? menus.list : [];
}

/**
 * The signed-in user's navigation tree: every section with only the items they
 * may see (legacy role gates AND module view access). Empty until permissions
 * load so unauthorized menus never flash. Shared by the Sidebar, TopNav and
 * BottomNav so all four menu positions show the exact same entries.
 */
export function useVisibleNavSections(): NavSection[] {
  const { profile, canView, permissions, retailEnabled, attendanceEnabled } = useAuth();
  const retailMenus = useRetailMenus();
  return useMemo(() => {
    // One permission system: role gates (legacy) AND module view access.
    if (permissions === null) return [];
    return navSections
      .map((s) => {
        const items = s.items.filter(
          (i) =>
            (!i.roles || (profile && i.roles.includes(profile.role))) &&
            (!i.module || canView(i.module)) &&
            (retailEnabled || i.module !== 'retail-store') &&
            (!i.retailMenu || retailMenus === null || retailMenus.includes(i.retailMenu)) &&
            (attendanceEnabled || !i.page.startsWith('attendance')),
        );
        // two permission rows behind one menu: show the merged entry only when the main one is not shown
        return { ...s, items: items.filter((i) => !i.mergedInto || !items.some((o) => o.page === i.mergedInto)) };
      })
      .filter((s) => s.items.length > 0);
  }, [permissions, profile, canView, retailEnabled, attendanceEnabled, retailMenus]);
}

/** True when a nav entry reads as "current" for the given route. */
export function isNavItemActive(currentPage: string, itemPage: string): boolean {
  if (currentPage === itemPage) return true;
  if (itemPage.includes('?')) {
    const [base] = itemPage.split('?');
    if (currentPage === base) return true;
  }
  if (currentPage.startsWith(itemPage + '/')) return true;
  if (itemPage === 'sales/in-house' && (currentPage === 'sales/pipeline' || currentPage === 'sales/in-house' || currentPage === 'sales/customers')) return true;
  if (itemPage === 'sales/pipeline' && (currentPage.startsWith('sales/') || currentPage === 'sales')) return true;
  if ((itemPage === 'admin/user-admin' || itemPage === 'admin/users') && ['admin/user-admin', 'admin/users', 'admin/companies'].includes(currentPage)) return true;
  if (itemPage === 'support/raise' && (currentPage === 'support/raise' || currentPage === 'support/technical' || currentPage === 'support/center')) return true;
  if (itemPage === 'support/receive' && (currentPage === 'support/receive' || currentPage === 'support/onsite')) return true;
  return false;
}

/** True when any item of a section is the current page. */
export function isSectionActive(section: NavSection, currentPage: string): boolean {
  return section.items.some((i) => isNavItemActive(currentPage, i.page));
}

/**
 * The menu as segments: which one is open, and the menus that are for everybody. It opens on the segment of the current
 * page; picking another one lasts until the page changes.
 */
export function useSegments(currentPage: string) {
  const sections = useVisibleNavSections();
  const [picked, setPicked] = useState<{ label: string; page: string } | null>(null);
  const segments = useMemo(() => sections.filter((s) => !s.common), [sections]);
  const common = useMemo(() => sections.filter((s) => s.common).flatMap((s) => s.items), [sections]);
  const here = segments.find((s) => isSectionActive(s, currentPage)) ?? segmentOfPage(currentPage, segments);
  const open = (picked?.page === currentPage ? segments.find((s) => s.label === picked.label) : undefined) ?? here ?? segments[0];
  return { segments, common, here, open, pick: (label: string) => setPicked({ label, page: currentPage }) };
}
