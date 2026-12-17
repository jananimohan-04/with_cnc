import { useEffect, type RefObject } from 'react';

const MIN_ROWS = 10;

/**
 * Every page fills the screen exactly, at every Display Size (50% – 145%), on a computer screen:
 *  1. the scaled page area is always exactly as tall as the visible area (no empty band under a page);
 *  2. the main list table of the page takes the room that is left: its rows scroll inside it (headings stay visible),
 *     so the page itself does not scroll down. Short tables keep their natural height, and at least MIN_ROWS rows always
 *     show: when the room is too small for them, the page scrolls instead of the table shrinking to a few rows.
 * A page whose other content is taller than the screen (a long form, say) still scrolls, nothing is cut off.
 * Phones keep normal page scrolling.
 *
 * `main` is the scrolling <main>; `page` is the scaled (CSS zoom) box inside it; `scale` = display size / 100.
 */
export function useFitPage(main: RefObject<HTMLElement | null>, page: RefObject<HTMLElement | null>, scale: number, routeKey: string) {
  useEffect(() => {
    const m = main.current;
    const p = page.current;
    if (!m || !p) return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    let frame = 0;

    const release = () => m.querySelectorAll<HTMLElement>('[data-fit-table]').forEach((el) => { el.style.maxHeight = ''; el.style.overflowY = ''; delete el.dataset.fitTable; });

    const fit = () => {
      frame = 0;
      // Snapshot scroll offsets before temporarily un-clamping maxHeight to measure page overflow.
      const prevMainTop = m.scrollTop;
      const prevBoxScrolls = new Map<HTMLElement, { top: number; left: number }>();
      m.querySelectorAll<HTMLTableElement>('table').forEach((t) => {
        const parent = t.parentElement;
        if (parent) prevBoxScrolls.set(parent, { top: parent.scrollTop, left: parent.scrollLeft });
      });

      // 1. the page area is exactly the visible height (in the page's own, unscaled pixels)
      //    (a hair less: rounded up it would be 1 px taller than the screen, and every page would scroll by that pixel)
      p.style.minHeight = `${(m.clientHeight - 0.5) / scale}px`;
      release();
      if (!desktop.matches) {
        m.scrollTop = prevMainTop;
        return;
      }

      // 2. the biggest list table on the page (not in a popup) takes the room that is left
      //    (the box a table sits in; tables inside another table or inside a popup are left alone)
      const boxes = [...m.querySelectorAll<HTMLTableElement>('table')]
        .map((t) => t.parentElement)
        // a box marked .no-height-cap (e.g. the Invoices list: one page of 10 rows) always shows whole
        .filter((el): el is HTMLElement => !!el && el !== p && !el.classList.contains('no-height-cap') && !el.closest('table, [role="dialog"], .fixed') && el.offsetParent !== null);
      if (!boxes.length) {
        m.scrollTop = prevMainTop;
        return;
      }
      const box = boxes.reduce((a, b) => (b.scrollHeight > a.scrollHeight ? b : a));
      box.dataset.fitTable = '1';
      box.style.overflowY = 'auto';                              // the rows scroll inside the box
      box.style.maxHeight = 'none';                              // its full height first...
      const filled = p.style.minHeight;
      p.style.minHeight = '';                                    // ...the page's own content, without the fill of step 1...
      const over = p.getBoundingClientRect().height - m.clientHeight;   // ...then how far it runs past the screen
      if (over > 1) {
        const full = box.getBoundingClientRect().height;         // on-screen pixels, like `over`
        const left = Math.max(full - over - 1, 160 * scale), least = leastHeight(box, m.clientHeight);
        const room = least > left + 6 ? least : left;            // a few pixels short of 10 rows is not worth scrolling the page
        if (room < full) box.style.maxHeight = `${Math.floor(room / scale)}px`;
      }
      p.style.minHeight = filled;
      const saved = prevBoxScrolls.get(box);
      if (saved) {
        box.scrollTop = saved.top;
        box.scrollLeft = saved.left;
      }
      m.scrollTop = prevMainTop;
    };
    const later = () => { if (!frame) frame = requestAnimationFrame(fit); };

    fit();
    const t = window.setTimeout(later, 400);                     // after the page's data has arrived
    const grow = new ResizeObserver(later);
    grow.observe(m);
    const change = new MutationObserver(later);                  // rows loaded, filters, pages, tabs...
    change.observe(p, { childList: true, subtree: true });
    window.addEventListener('resize', later);
    desktop.addEventListener('change', later);
    return () => {
      window.clearTimeout(t);
      if (frame) cancelAnimationFrame(frame);
      grow.disconnect();
      change.disconnect();
      window.removeEventListener('resize', later);
      desktop.removeEventListener('change', later);
      release();
    };
  }, [main, page, scale, routeKey]);
}

/** On-screen height of the headings and the first MIN_ROWS rows (never more than the visible area itself). */
function leastHeight(box: HTMLElement, screen: number) {
  // Pipeline Report, and lists marked .fit-strict (Invoices): one screen, only the rows scroll under fixed headings
  if (box.closest('.pipeline-fit, .fit-strict')) return 0;
  const table = box.querySelector<HTMLTableElement>(':scope > table');
  const rows = table?.tBodies[0]?.rows;
  if (!table || !rows?.length) return 0;
  const last = rows[Math.min(MIN_ROWS, rows.length) - 1].getBoundingClientRect();
  const bar = box.getBoundingClientRect().height - box.clientHeight * (box.getBoundingClientRect().height / (box.offsetHeight || 1));   // sideways scrollbar and borders
  return Math.min(last.bottom - table.getBoundingClientRect().top + bar + 1, screen);
}
