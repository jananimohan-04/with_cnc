import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useVisibleNavSections, isNavItemActive } from '@/lib/useVisibleNavSections';
import type { SegmentKey } from '@/config/navigation';

/** The segments in the first column of the menu; the others are in the second one. */
const LEFT_SEGMENTS: SegmentKey[] = ['sales', 'marketing', 'finance', 'chat'];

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
  const visibleSections = useVisibleNavSections();
  // Closed by default: an icon rail that opens (over the page, without pushing it) while the mouse is on it.
  const [hovered, setHovered] = useState(false);
  const closed = !mobileOnly && pinnedClosed && !hovered && !mobileOpen;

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

  // Two columns of coloured segment blocks, every menu always in view. The row height follows the screen, so the longer
  // column just fits without scrolling (a short screen scrolls once the rows would get too small to read).
  const columns = [visibleSections.filter((s) => LEFT_SEGMENTS.includes(s.key)), visibleSections.filter((s) => !LEFT_SEGMENTS.includes(s.key))]
    .filter((col) => col.length > 0);
  const rowsIn = (col: typeof visibleSections) => col.reduce((n, s) => n + s.items.length + 1.15, 0);
  const gapsIn = (col: typeof visibleSections) => (col.length - 1) * 6;
  const longest = columns.reduce((a, b) => (rowsIn(b) > rowsIn(a) ? b : a), columns[0] ?? []);
  const rowHeight = `clamp(14.5px, calc((100dvh - ${98 + gapsIn(longest)}px) / ${rowsIn(longest).toFixed(2)}), 24px)`;

  const renderSection = (section: (typeof visibleSections)[number]) => (
    <section key={section.key} data-segment={section.key} aria-label={section.label} className="min-w-0 overflow-hidden rounded-lg bg-white ring-1 ring-inset ring-brand-300">
      <h2 className="flex items-center bg-brand-600 px-2 text-[13px] font-bold leading-none text-white h-8 lg:h-[calc(var(--row)*1.15)]">{section.label}</h2>
      {section.items.map((item) => {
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
            title={item.label.length > 26 ? item.label : undefined}
            className={`flex w-full items-center px-2 text-left text-[13px] leading-none outline-none transition-colors duration-150 h-9 lg:h-[var(--row)] focus-visible:ring-2 focus-visible:ring-inset ${
              active
                ? 'rounded-md bg-white font-bold text-brand-700 ring-2 ring-inset ring-brand-600 focus-visible:ring-slate-900'
                : 'font-semibold text-brand-700 hover:bg-brand-100 hover:text-brand-900 focus-visible:bg-brand-100 focus-visible:ring-brand-600'
            }`}
          >
            <span className="truncate py-px">{item.label}</span>
          </button>
        );
      })}
    </section>
  );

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
      <div className={`flex-shrink-0 w-0 ${!mobileOnly && !pinnedClosed ? 'lg:w-[400px]' : ''}`}>
      {/* Closed: only a small arrow tab on the edge; the mouse on it opens the menu. */}
      {!mobileOnly && closed && (
        <div
          onMouseEnter={() => setHovered(true)}
          className={`hidden lg:flex fixed ${isRight ? 'right-0 rounded-l-lg' : 'left-0 rounded-r-lg'} top-1/2 -translate-y-1/2 z-50 h-14 w-4 items-center justify-center border border-slate-200 bg-white text-slate-600 shadow-lg cursor-pointer hover:w-5 hover:text-brand-700 transition-all`}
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
        className={`w-[min(400px,88vw)] ${transform} ${slideClass} ${
          mobileOnly ? 'lg:hidden' : ''
        } bi-menu fixed bg-white text-slate-800 flex flex-col overflow-x-hidden h-[100dvh] top-0 ${overlayOpen ? 'z-[62]' /* above the AI tab (AssistantDock) */ : 'z-50'} transition-transform duration-300 ease-out ${
          isRight
            ? 'right-0 shadow-[-4px_0_24px_rgba(0,0,0,0.15)]'
            : 'left-0 shadow-[4px_0_24px_rgba(0,0,0,0.15)]'
        }`}
      >
      {/* Logo */}
      <div className={`flex items-center gap-3 px-3 h-11 flex-shrink-0 relative z-10 ${isRight ? 'justify-end' : ''}`}>
        <img src="/argus-bi-logo.svg" alt="Argus Business Intelligence" className="w-full h-9 object-contain" />
      </div>

      {/* Navigation */}
      <nav ref={navRef} onKeyDown={onNavKeyDown} aria-label="Main menu" className="flex-1 overflow-y-auto scrollbar-none py-1 px-2 relative z-0">
        <div className="flex flex-col gap-1.5 lg:hidden">{visibleSections.map(renderSection)}</div>
        <div className="hidden items-start gap-x-2 lg:flex" style={{ '--row': rowHeight } as CSSProperties}>
          {columns.map((col, i) => <div key={i} className="flex min-w-0 flex-1 flex-col gap-1.5">{col.map(renderSection)}</div>)}
        </div>
      </nav>

      {/* One line at the bottom: pin / close the menu, and who made it */}
      <div className="flex h-9 flex-shrink-0 items-center gap-2 border-t border-slate-200 px-2 relative z-10">
        {!mobileOnly && (
          <button
            onClick={onToggle}
            className="flex h-7 items-center gap-1.5 rounded-md border border-slate-300 px-2.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100"
          >
            <ChevronRight size={13} className={`transition-transform duration-300 ${pinnedClosed ? (isRight ? '-rotate-180' : '') : (isRight ? '' : 'rotate-180')}`} />
            {pinnedClosed ? 'Pin Menu Open' : 'Collapse Menu'}
          </button>
        )}
        <div className="ml-auto flex items-center gap-2 select-none">
          <span className="text-[11px] text-slate-500">Powered by</span>
          <img src="/argus-logo.png" alt="ARGUS CNC" className="h-[20px] w-auto object-contain" />
        </div>
      </div>
    </aside>
      </div>
    </>
  );
}
