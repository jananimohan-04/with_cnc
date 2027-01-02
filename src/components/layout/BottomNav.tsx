import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, LayoutGrid, X } from 'lucide-react';
import { useVisibleNavSections, isNavItemActive } from '@/lib/useVisibleNavSections';

/**
 * Premium bottom-navigation layout ("Menu Position: Bottom"). A compact bar is
 * docked to the bottom edge (always reserving its own space so it never covers
 * page content, tables or buttons) with quick shortcuts on the left and an
 * "All Modules" panel that expands upward with every category and nested page.
 * On mobile the bar respects the device safe-area inset.
 */
export function BottomNav({
  currentPage,
  onNavigate,
}: {
  currentPage: string;
  onNavigate: (page: string) => void;
}) {
  const visibleSections = useVisibleNavSections();
  const [panelOpen, setPanelOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Close the panel on outside click / Escape.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setPanelOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPanelOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  // Quick shortcuts: the active page first, then a few common entries. Permission
  // filtering already happened in useVisibleNavSections, so everything here is allowed.
  const quickItems = useMemo(() => {
    const flat = visibleSections.flatMap((s) => s.items.map((i) => ({ ...i, segment: s.key })));
    const active = flat.filter((i) => isNavItemActive(currentPage, i.page));
    const rest = flat.filter((i) => !active.includes(i));
    return [...active, ...rest].slice(0, 5);
  }, [visibleSections, currentPage]);

  const navigateAndClose = (page: string) => {
    onNavigate(page);
    setPanelOpen(false);
  };

  return (
    <div
      ref={rootRef}
      className="relative flex-shrink-0 z-40 bg-white text-slate-800 border-t border-slate-200 shadow-[0_-4px_24px_rgba(0,0,0,0.08)] animate-nav-in-bottom"
      style={{ paddingBottom: "var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))" }}
    >
      {/* Expandable panel — opens upward from the bar */}
      {panelOpen && (
        <div className="absolute bottom-full inset-x-0 max-h-[70dvh] overflow-y-auto scrollbar-dark border-t border-slate-200 bg-white rounded-t-2xl shadow-[0_-12px_32px_rgba(0,0,0,0.35)] animate-fade-in">
          <div className="flex items-center justify-between px-4 pt-3 pb-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">All Modules</p>
            <button
              onClick={() => setPanelOpen(false)}
              aria-label="Close menu"
              className="p-1 rounded-md text-slate-500 hover:bg-slate-100 transition-colors"
            >
              <X size={14} />
            </button>
          </div>
          {/* the segments as coloured blocks, every menu in view */}
          <div className="columns-1 gap-2 px-2 pb-1 pt-1 sm:columns-2 xl:columns-4">
            {visibleSections.map((section) => (
              <section key={section.key} data-segment={section.key} aria-label={section.label} className="mb-2 break-inside-avoid overflow-hidden rounded-lg bg-white ring-1 ring-inset ring-brand-300">
                <h2 className="bg-brand-600 px-2.5 py-1.5 text-[13px] font-bold text-white">{section.label}</h2>
                {section.items.map((item) => {
                  const active = isNavItemActive(currentPage, item.page);
                  return (
                    <button
                      key={item.page}
                      onClick={() => navigateAndClose(item.page)}
                      className={`flex w-full items-center gap-2 px-2.5 py-2.5 text-left transition-colors sm:py-1 ${
                        active ? 'rounded-md bg-white font-bold text-brand-700 ring-2 ring-inset ring-brand-600' : 'font-semibold text-brand-700 hover:bg-brand-100 hover:text-brand-900'
                      }`}
                    >
                      <item.icon size={14} className="shrink-0 text-brand-700" />
                      <span className="truncate text-[14px] leading-tight sm:text-[12.5px]">{item.label}</span>
                    </button>
                  );
                })}
              </section>
            ))}
          </div>
        </div>
      )}

      {/* The bar itself */}
      <div className="flex items-center gap-1 px-1.5 sm:px-2 h-12">
        <button
          onClick={() => setPanelOpen((v) => !v)}
          aria-expanded={panelOpen}
          className={`shrink-0 flex items-center gap-1.5 px-2.5 sm:px-3 h-9 rounded-lg text-xs font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
            panelOpen ? 'bg-brand-600 text-white shadow-md shadow-brand-500/25' : 'text-slate-700 hover:bg-brand-100'
          }`}
        >
          <LayoutGrid size={16} />
          <span>Menu</span>
          <ChevronDown size={12} className={`transition-transform duration-200 ${panelOpen ? 'rotate-180' : ''}`} />
        </button>

        <span className="w-px h-6 bg-slate-200 mx-1 shrink-0" aria-hidden="true" />

        <div className="flex-1 flex items-center gap-1 min-w-0 overflow-hidden">
          {quickItems.map((item, idx) => {
            const active = isNavItemActive(currentPage, item.page);
            // Keep the bar uncluttered on small screens; the active entry always shows.
            const hideClass = idx >= 3 ? 'hidden xl:flex' : idx >= 2 ? 'hidden md:flex' : idx >= 1 ? 'hidden sm:flex' : '';
            return (
              <button
                key={item.page}
                data-segment={item.segment}
                onClick={() => navigateAndClose(item.page)}
                title={item.label}
                className={`${hideClass} shrink-0 min-w-0 flex items-center gap-1.5 px-2.5 h-9 rounded-lg text-xs font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  active ? 'bg-brand-600 text-white shadow-md shadow-brand-500/25' : 'text-brand-700 hover:bg-brand-100'
                }`}
              >
                <item.icon size={15} className={`${active ? 'text-white' : 'text-brand-600'} shrink-0`} />
                <span className="truncate max-w-[110px] hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
