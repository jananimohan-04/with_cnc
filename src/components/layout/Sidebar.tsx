import { useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useVisibleNavSections, isNavItemActive } from '@/lib/useVisibleNavSections';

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
  const collapsed = false; // when visible the menu always shows full labels; 'closed' hides it entirely

  const isItemActive = (itemPage: string) => isNavItemActive(currentPage, itemPage);

  // Keyboard: Up/Down walk the menu in order (left column, then the right one), Left/Right jump to the item
  // at the same height in the other column, Home/End go to the first/last item; Enter opens it (a button).
  const onNavKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-nav-item]')].filter((b) => b.offsetParent !== null);
    if (!items.length) return;
    e.preventDefault();
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    if (cur < 0) next = items.find((b) => b.dataset.active === '1') ?? items[0];
    else if (e.key === 'Home') next = items[0];
    else if (e.key === 'End') next = items[items.length - 1];
    else if (e.key === 'ArrowDown') next = items[(cur + 1) % items.length];
    else if (e.key === 'ArrowUp') next = items[(cur - 1 + items.length) % items.length];
    else {
      const r = items[cur].getBoundingClientRect();
      const midY = r.top + r.height / 2;
      const others = items.filter((b) => {
        const x = b.getBoundingClientRect().left;
        return e.key === 'ArrowLeft' ? x < r.left - 10 : x > r.left + 10;
      });
      next = others.reduce<HTMLButtonElement | undefined>((best, b) => {
        const br = b.getBoundingClientRect(), d = Math.abs(br.top + br.height / 2 - midY);
        if (!best) return b;
        const bb = best.getBoundingClientRect();
        return d < Math.abs(bb.top + bb.height / 2 - midY) ? b : best;
      }, undefined);
    }
    if (next) { next.focus(); next.scrollIntoView({ block: 'nearest' }); }
  };

  // Two columns of about the same height without section headings.
  // The split keeps the menu order (left column first, then the right one).
  const sectionHeight = (sec: (typeof visibleSections)[number]) => Math.max(1, sec.items.length);
  const balancedColumns = (() => {
    const secs = visibleSections;
    const hs = secs.map(sectionHeight);
    const total = hs.reduce((x, y) => x + y, 0);
    const maxOf = (mask: number) => { let l = 0; hs.forEach((h, i) => { if (mask & (1 << i)) l += h; }); return Math.max(l, total - l); };
    let bestK = Math.ceil(secs.length / 2);
    let orderedMax = Infinity;
    for (let k = 1; k <= secs.length; k++) {
      const m = (1 << k) - 1;
      if (maxOf(m) < orderedMax - 0.01) {
        orderedMax = maxOf(m);
        bestK = k;
      }
    }
    return [secs.slice(0, bestK), secs.slice(bestK)];
  })();

  const renderSection = (section: (typeof visibleSections)[number]) => {
    if (!section.items.length) return null;
    return (
      <div key={section.label} className="min-w-0">
        <div className="flex flex-col gap-px">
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
                title={collapsed ? item.label : undefined}
                className={`w-full flex items-center px-2 py-0.5 rounded text-xs transition-all duration-150 group relative outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:bg-navy-900 focus-visible:text-white ${
                  active
                    ? 'bg-brand-600 text-white font-bold shadow-sm shadow-brand-500/25 ring-1 ring-white/20'
                    : 'text-navy-300 hover:bg-navy-900 hover:text-white'
                }`}
              >
                {active && (
                  <div className={`absolute ${isRight ? 'right-0 rounded-l-full' : 'left-0 rounded-r-full'} top-1/2 -translate-y-1/2 w-1 h-3.5 bg-white shadow-sm`} />
                )}
                {!collapsed && (
                  <span className="text-[13px] leading-tight text-left py-0.5 font-medium truncate">
                    {item.label}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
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
      <nav onKeyDown={onNavKeyDown} aria-label="Main menu" className="flex-1 overflow-y-auto scrollbar-none py-1 px-2 relative z-0">
        <div>
          <div className="flex flex-col gap-y-1 lg:hidden">{visibleSections.map(renderSection)}</div>
          {/* Wide menu: two balanced columns in menu order, so there are no gaps and no scrolling */}
          <div className="hidden lg:flex items-start gap-x-2">
            {balancedColumns.map((col, i) => (
              <div key={i} className="flex min-w-0 flex-1 flex-col gap-y-1.5">{col.map(renderSection)}</div>
            ))}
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
