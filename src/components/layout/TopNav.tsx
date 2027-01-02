import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Menu } from 'lucide-react';
import { useVisibleNavSections, isNavItemActive, isSectionActive } from '@/lib/useVisibleNavSections';
import type { NavItem, NavSection } from '@/config/navigation';

/** Width reserved for the "More" overflow button when categories don't all fit. */
const MORE_RESERVED = 110;
const PANEL_W = 264;
const OVERFLOW_PANEL_W = 300;

const clampX = (left: number, width: number) =>
  Math.max(8, Math.min(left, window.innerWidth - width - 8));

/**
 * Premium top-navigation layout ("Menu Position: Top"). The logo and the
 * navigation categories sit in a dark bar across the top; categories with
 * several pages open a dropdown, single-page categories navigate directly, and
 * categories that don't fit on the row move into a "More" overflow menu so
 * every existing navigation item stays reachable.
 */
export function TopNav({
  currentPage,
  onNavigate,
  onMenuClick,
}: {
  currentPage: string;
  onNavigate: (page: string) => void;
  onMenuClick?: () => void;
}) {
  const visibleSections = useVisibleNavSections();
  const [dropdown, setDropdown] = useState<{ section: NavSection; rect: DOMRect } | null>(null);
  const [overflow, setOverflow] = useState<{ rect: DOMRect } | null>(null);
  const [overflowFrom, setOverflowFrom] = useState(Number.MAX_SAFE_INTEGER);
  const rootRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // The panels are portalled to document.body, so outside-clicks must ignore them too.
  const dropdownPanelRef = useRef<HTMLDivElement>(null);
  const overflowPanelRef = useRef<HTMLDivElement>(null);

  const closeMenus = useCallback(() => {
    setDropdown(null);
    setOverflow(null);
  }, []);

  // Close dropdowns on outside click / Escape.
  useEffect(() => {
    const isInside = (t: EventTarget | null) =>
      (rootRef.current?.contains(t as Node) ?? false) ||
      (dropdownPanelRef.current?.contains(t as Node) ?? false) ||
      (overflowPanelRef.current?.contains(t as Node) ?? false);
    const onDown = (e: MouseEvent) => {
      if (!isInside(e.target)) closeMenus();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [closeMenus]);

  // Measure which categories fit on the row; the rest move into "More".
  // Overflowed buttons stay rendered (visibility:hidden keeps their natural
  // width for measuring) so the measurement never oscillates.
  useLayoutEffect(() => {
    const measure = () => {
      const list = listRef.current;
      if (!list) return;
      const btns = btnRefs.current.filter(Boolean) as HTMLButtonElement[];
      if (btns.length === 0) return;
      const fitsIn = (limit: number) => {
        let count = 0;
        for (const b of btns) {
          if (b.offsetLeft + b.offsetWidth <= limit + 1) count++;
          else break;
        }
        return count;
      };
      let k = fitsIn(list.clientWidth);
      if (k < btns.length) k = fitsIn(list.clientWidth - MORE_RESERVED);
      setOverflowFrom((prev) => (prev === k ? prev : k));
    };
    measure();
    // Dropdowns are anchored to fixed coordinates: drop them on resize.
    window.addEventListener('resize', measure);
    window.addEventListener('resize', closeMenus);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('resize', closeMenus);
    };
  }, [visibleSections, closeMenus]);

  const toggleCategory = (section: NavSection, index: number) => {
    const btn = btnRefs.current[index];
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    setOverflow(null);
    setDropdown((prev) => (prev?.section.label === section.label ? null : { section, rect }));
  };

  const openOverflow = () => {
    const rect = listRef.current?.getBoundingClientRect();
    if (!rect) return;
    setDropdown(null);
    setOverflow((prev) => (prev ? null : { rect: new DOMRect(rect.right - OVERFLOW_PANEL_W - 4, rect.bottom, 0, 0) }));
  };

  const navigateAndClose = (page: string) => {
    onNavigate(page);
    closeMenus();
  };

  /** One menu of a segment, in the segment's colour. */
  const menuRow = (item: NavItem) => {
    const active = isNavItemActive(currentPage, item.page);
    return (
      <button
        key={item.page}
        onClick={() => navigateAndClose(item.page)}
        className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-xs text-left transition-colors ${
          active ? 'rounded-md bg-white font-bold text-brand-700 ring-2 ring-inset ring-brand-600' : 'font-semibold text-brand-700 hover:bg-brand-100 hover:text-brand-900'
        }`}
      >
        <item.icon size={15} className="shrink-0 text-brand-700" />
        <span className="truncate">{item.label}</span>
      </button>
    );
  };

  return (
    <header
      ref={rootRef}
      className="relative flex-shrink-0 h-14 bg-white text-slate-800 flex items-center gap-2 px-2 sm:px-3 border-b border-slate-200 shadow-sm z-40 animate-nav-in-top"
    >
      {/* Mobile: menu toggle opens the slide-in navigation drawer */}
      <button
        onClick={onMenuClick}
        aria-label="Open menu"
        className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 hover:bg-slate-100 transition-colors"
      >
        <Menu size={18} />
      </button>

      {/* Logo */}
      <button
        onClick={() => navigateAndClose('dashboard')}
        title="Go to Dashboard"
        className="flex items-center shrink-0 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <img src="/argus-bi-logo.svg" alt="Argus Business Intelligence" className="h-10 w-auto max-w-[150px] sm:max-w-[180px] object-contain" />
      </button>

      {/* Categories */}
      <div ref={listRef} className="relative hidden lg:flex items-center gap-1 flex-1 min-w-0 overflow-hidden">
        {visibleSections.map((section, index) => {
          const hidden = index >= overflowFrom;
          const sectionActive = isSectionActive(section, currentPage);
          const isOpen = dropdown?.section.label === section.label;
          const single = section.items.length === 1; // one menu only: opens it directly
          return (
            <button
              key={section.key}
              data-segment={section.key}
              ref={(el) => { btnRefs.current[index] = el; }}
              aria-hidden={hidden}
              tabIndex={hidden ? -1 : 0}
              aria-expanded={single ? undefined : isOpen}
              onClick={() => (single ? navigateAndClose(section.items[0].page) : toggleCategory(section, index))}
              className={`shrink-0 flex items-center gap-1.5 px-3 h-9 rounded-lg text-xs font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 ${
                hidden ? 'invisible pointer-events-none' : ''
              } ${sectionActive || isOpen ? 'bg-white text-brand-700 ring-2 ring-inset ring-brand-600' : 'bg-brand-600 text-white hover:bg-brand-700'}`}
            >
              {section.label}
              {!single && <ChevronDown size={12} className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />}
            </button>
          );
        })}

        {/* Overflow menu: every category that doesn't fit on the row */}
        {overflowFrom < visibleSections.length && (
          <button
            onClick={openOverflow}
            aria-expanded={!!overflow}
            className="absolute right-0 top-0 h-full flex items-center gap-1.5 pl-5 pr-1.5 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            More
            <ChevronDown size={12} className={`transition-transform duration-200 ${overflow ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>

      {/* Category dropdown (portalled out of the clipped row) */}
      {dropdown &&
        createPortal(
          <div
            ref={dropdownPanelRef}
            style={{ position: 'fixed', top: dropdown.rect.bottom + 6, left: clampX(dropdown.rect.left, PANEL_W) } satisfies CSSProperties}
            data-segment={dropdown.section.key}
            className="w-[264px] border border-slate-200 bg-white rounded-xl shadow-2xl overflow-hidden z-[120] animate-scale-in"
          >
            <div className="bg-white pb-1">
            <p className="mb-1 bg-brand-600 px-3 py-1.5 text-xs font-bold text-white">{dropdown.section.label}</p>
            {dropdown.section.items.map(menuRow)}
            </div>
          </div>,
          document.body,
        )}

      {/* Overflow menu panel (portalled out of the clipped row) */}
      {overflow &&
        createPortal(
          <div
            ref={overflowPanelRef}
            style={{
              position: 'fixed',
              top: overflow.rect.bottom + 6,
              left: clampX(window.innerWidth - OVERFLOW_PANEL_W - 12, OVERFLOW_PANEL_W),
            } satisfies CSSProperties}
            className="w-[300px] max-h-[70vh] overflow-y-auto scrollbar-dark border border-slate-200 bg-white rounded-xl shadow-2xl z-[120] animate-scale-in space-y-1.5 p-1.5"
          >
            {visibleSections.slice(overflowFrom).map((section) => (
              <div key={section.key} data-segment={section.key} className="overflow-hidden rounded-lg bg-white ring-1 ring-inset ring-brand-300 pb-1">
                <p className="mb-1 bg-brand-600 px-3 py-1.5 text-xs font-bold text-white">{section.label}</p>
                {section.items.map(menuRow)}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </header>
  );
}
