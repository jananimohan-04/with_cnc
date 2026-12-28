import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useSegments, isNavItemActive } from '@/lib/useVisibleNavSections';
import { navGroups, type NavItem } from '@/config/navigation';

export function Sidebar({
  collapsed: pinnedClosed,
  onToggle,
  currentPage,
  onNavigate,
  mobileOpen,
  onCloseMobile,
  side = 'left',
  mobileOnly = false,
}: {
  collapsed: boolean;
  onToggle: () => void;
  currentPage: string;
  onNavigate: (page: string) => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  /** Dock side for the 'left' / 'right' menu positions. */
  side?: 'left' | 'right';
  /** Render only as a mobile drawer (used by the top/bottom menu positions). */
  mobileOnly?: boolean;
}) {
  const isRight = side === 'right';
  // Permission-filtered tree (role gates AND module view access); empty until
  // permissions load so unauthorized menus never flash.
  const { segments, common, here, open: openSegment, pick } = useSegments(currentPage);
  // Closed by default: an icon rail that opens (over the page, without pushing it) while the mouse is on it.
  const [hovered, setHovered] = useState(false);
  const closed = !mobileOnly && pinnedClosed && !hovered && !mobileOpen;
  const collapsed = false; // when visible the menu always shows full labels; 'closed' hides it entirely

  const isItemActive = (itemPage: string) => isNavItemActive(currentPage, itemPage);

  // Keyboard: Up/Down walk the menu in order (left column, then the right one), Left/Right jump to the item
  // at the same height in the other column, Home/End go to the first/last item; Enter opens it (a button).
  const navRef = useRef<HTMLElement>(null);
  const NAV_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
  /** Moves the keyboard focus inside the menu for one key press; false when there is nothing to move to. */
  const moveFocus = (nav: HTMLElement, key: string) => {
    const items = [...nav.querySelectorAll<HTMLButtonElement>('[data-nav-item]')].filter((b) => b.offsetParent !== null);
    if (!items.length) return false;
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    if (cur < 0) next = items.find((b) => b.dataset.active === '1') ?? items[0];   // first press: the current page
    else if (key === 'Home') next = items[0];
    else if (key === 'End') next = items[items.length - 1];
    else if (key === 'ArrowDown') next = items[(cur + 1) % items.length];
    else if (key === 'ArrowUp') next = items[(cur - 1 + items.length) % items.length];
    else {
      const r = items[cur].getBoundingClientRect();
      const midY = r.top + r.height / 2;
      const others = items.filter((b) => {
        const x = b.getBoundingClientRect().left;
        return key === 'ArrowLeft' ? x < r.left - 10 : x > r.left + 10;
      });
      next = others.reduce<HTMLButtonElement | undefined>((best, b) => {
        const br = b.getBoundingClientRect(), d = Math.abs(br.top + br.height / 2 - midY);
        if (!best) return b;
        const bb = best.getBoundingClientRect();
        return d < Math.abs(bb.top + bb.height / 2 - midY) ? b : best;
      }, undefined);
    }
    if (next) { next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest' }); }
    return true;
  };
  const onNavKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!NAV_KEYS.includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    moveFocus(e.currentTarget, e.key);
  };

  // While the menu is open over the page (mouse on it, or the phone drawer), the arrow keys work the menu only:
  // the page under it does not scroll or move. Esc closes the menu. A menu pinned open leaves the keys to the page
  // until the focus is in the menu (Tab into it).
  const overlayOpen = !!mobileOpen || (!mobileOnly && pinnedClosed && hovered);
  useEffect(() => {
    if (!overlayOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const nav = navRef.current;
      if (!nav || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === 'Escape') {
        if (nav.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
        setHovered(false);
        onCloseMobile?.();
        return;
      }
      if (!NAV_KEYS.includes(e.key)) return;
      if (nav.contains(document.activeElement)) return;   // the menu's own handler takes it
      e.preventDefault();
      e.stopPropagation();
      moveFocus(nav, e.key);
    };
    window.addEventListener('keydown', onKey, true);    // capture: before the page sees the key
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlayOpen]);

  // Left: the segments (and the menus for everybody); right: the menus of the open segment under small headings.
  const renderItem = (item: NavItem) => {
            const active = isItemActive(item.page);
            return (
              <button
                key={item.page}
                data-nav-item
                data-active={active ? '1' : undefined}
                onClick={() => {
                  onNavigate(item.page);
                  if (onCloseMobile) onCloseMobile();
                }}
                title={collapsed ? item.label : undefined}
                className={`w-full flex items-center px-2 py-[3px] rounded text-xs transition-all duration-150 group relative outline-none ${
                  active
                    // the page you are on stays orange, also while the keyboard is on it (then with a white outline)
                    ? 'bg-brand-600 text-white font-bold shadow-sm shadow-brand-500/25 ring-1 ring-white/20 focus-visible:ring-2 focus-visible:ring-white'
                    // the item the keyboard is on: orange outline
                    : 'text-navy-300 hover:bg-navy-900 hover:text-white focus-visible:bg-navy-900 focus-visible:text-white focus-visible:ring-2 focus-visible:ring-brand-500'
                }`}
              >
                {active && (
                  <div className={`absolute ${isRight ? 'right-0 rounded-l-full' : 'left-0 rounded-r-full'} top-1/2 -translate-y-1/2 w-1 h-3.5 bg-white shadow-sm`} />
                )}
                {!collapsed && (
                  <span className="text-[13px] leading-tight text-left py-px font-medium truncate">
                    {item.label}
                  </span>
                )}
              </button>
            );
  };

  // Slide-in when the menu position changes to left/right (skipped while pinned
  // closed and for the mobile-only drawer, which slides via its transition).
  const slideClass = mobileOnly || closed ? '' : isRight ? 'animate-nav-in-right' : 'animate-nav-in-left';

  const transform = mobileOnly
    ? mobileOpen ? 'translate-x-0' : '-translate-x-full'
    : mobileOpen ? 'translate-x-0' : closed ? (isRight ? 'translate-x-full' : '-translate-x-full') : `${isRight ? 'translate-x-full' : '-translate-x-full'} lg:translate-x-0`;   // on a phone it stays hidden until the menu button opens it

  return (
    <>
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-40 lg:hidden backdrop-blur-sm transition-opacity"
          onClick={onCloseMobile}
        />
      )}
      {/* Keeps the page's edge fixed while the rail opens over it. */}
      <div className={`flex-shrink-0 w-0 ${!mobileOnly && !pinnedClosed ? 'lg:w-[360px]' : ''}`}>
      {/* Closed: only a small arrow tab on the edge; the mouse on it opens the menu. */}
      {!mobileOnly && closed && (
        <div
          onMouseEnter={() => setHovered(true)}
          className={`hidden lg:flex fixed ${isRight ? 'right-0 rounded-l-lg' : 'left-0 rounded-r-lg'} top-1/2 -translate-y-1/2 z-50 h-14 w-4 items-center justify-center bg-navy-950 text-navy-300 shadow-lg cursor-pointer hover:w-5 hover:text-white transition-all`}
          aria-label="Open menu"
        >
          {isRight ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
        </div>
      )}
      <aside
        onMouseEnter={() => setHovered(true)}
        // stays open while the keyboard is moving in it (keyboard focus only: a mouse click leaves no :focus-visible)
        onMouseLeave={(e) => { const a = document.activeElement; if (!(a && e.currentTarget.contains(a) && a.matches(':focus-visible'))) setHovered(false); }}
        onFocus={(e) => { if ((e.target as HTMLElement).matches(':focus-visible')) setHovered(true); }}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !e.currentTarget.matches(':hover')) setHovered(false); }}
        className={`w-[min(360px,88vw)] ${transform} ${slideClass} ${
          mobileOnly ? 'lg:hidden' : ''
        } fixed bg-navy-950 text-white flex flex-col overflow-x-hidden h-[100dvh] top-0 z-50 transition-transform duration-300 ease-out ${
          isRight
            ? 'right-0 shadow-[-4px_0_24px_rgba(0,0,0,0.15)]'
            : 'left-0 shadow-[4px_0_24px_rgba(0,0,0,0.15)]'
        }`}
      >
      {/* Logo */}
      <div className={`flex items-center gap-3 px-3 h-11 border-b border-navy-800 flex-shrink-0 bg-navy-950 shadow-sm relative z-10 ${isRight ? 'justify-end' : ''}`}>
        {!collapsed ? (
          <img src="/argus-bi-logo.svg" alt="Argus Business Intelligence" className="w-full h-9 object-contain" />
        ) : (
          <div className="w-8 h-8 flex items-center justify-center flex-shrink-0">
            <img src="/argus-mark.svg" alt="Argus Business Intelligence" className="w-full h-full object-contain" />
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav ref={navRef} onKeyDown={onNavKeyDown} aria-label="Main menu" className="flex-1 overflow-y-auto scrollbar-none py-1 px-2 relative z-0">
        <div>
          <div className="flex items-stretch gap-x-2">
            <div className="flex w-[140px] shrink-0 flex-col gap-0.5 border-r border-navy-800 pr-2">
              {segments.map((s) => {
                const on = s === openSegment;
                return (
                  <button
                    key={s.label}
                    type="button"
                    data-nav-item
                    data-segment={s.label}
                    aria-pressed={on}
                    onClick={() => pick(s.label)}
                    className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[13px] font-semibold leading-tight outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand-500 ${on ? 'bg-navy-700 text-white' : 'text-navy-300 hover:bg-navy-900 hover:text-white'}`}
                  >
                    <s.icon size={15} className={`shrink-0 ${s === here ? 'text-brand-400' : 'text-navy-400'}`} />
                    <span className="min-w-0 truncate">{s.label}</span>
                  </button>
                );
              })}
              {common.length > 0 && <div className="mt-2 flex flex-col gap-px border-t border-navy-800 pt-2">{common.map(renderItem)}</div>}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-px" aria-label={openSegment?.label}>
              {navGroups(openSegment?.items ?? []).map((g, i) => (
                <div key={g.group} className={i > 0 ? 'mt-2' : ''}>
                  {g.group && <p className="px-2 pb-0.5 text-[11px] font-medium text-navy-400">{g.group}</p>}
                  {g.items.map(renderItem)}
                </div>
              ))}
            </div>
          </div>
        </div>
      </nav>

      {/* Collapse / pin toggle (desktop sidebars only) */}
      {!mobileOnly && (
        <div className="px-3 py-1.5 border-t border-navy-800 bg-navy-950 flex-shrink-0 relative z-10">
          <button
            onClick={onToggle}
            className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1 text-[11px] text-navy-400 hover:text-white bg-navy-900/50 hover:bg-navy-800 border border-navy-800 hover:border-navy-700 rounded-md transition-all"
          >
            <ChevronRight size={13} className={`transition-transform duration-300 ${pinnedClosed ? (isRight ? '-rotate-180' : '') : (isRight ? '' : 'rotate-180')}`} />
            {!collapsed && <span className="font-medium tracking-wide">{pinnedClosed ? 'Pin Menu Open' : 'Collapse Menu'}</span>}
          </button>
        </div>
      )}

      {/* Brand signature footer */}
      <div className="py-2 px-3 border-t border-navy-900 bg-navy-950 text-center flex-shrink-0 relative z-10">
        <div className="flex items-center justify-center gap-2 select-none">
          <span className="font-normal text-xs text-navy-300">Powered by</span>
          <img
            src="/argus-logo-white.png"
            alt="ARGUS CNC"
            className="inline-block object-contain opacity-80 brightness-110"
            style={{ height: '22px', maxHeight: '22px', width: 'auto' }}
          />
        </div>
      </div>
    </aside>
      </div>
    </>
  );
}
