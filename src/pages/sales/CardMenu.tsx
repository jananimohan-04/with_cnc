import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical } from 'lucide-react';

export interface CardMenuItem { label: string; icon: ReactNode; onClick: (e: React.MouseEvent) => void; danger?: boolean }

const WIDTH = 132;

/** The three-dot menu of a pipeline card. It is drawn over the page, so the scrolling column never cuts it off. */
export function CardMenu({ items, label }: { items: CardMenuItem[]; label: string }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    const close = () => setAt(null);
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); button.current?.focus({ preventScroll: true }); }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key, true);
    document.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [at]);

  const toggle = () => {
    if (at) { setAt(null); return; }
    const r = button.current!.getBoundingClientRect();
    const height = items.length * 34 + 10;
    setAt({
      left: Math.max(8, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - 8)),
      top: r.bottom + 4 + height > window.innerHeight ? Math.max(8, r.top - height - 4) : r.bottom + 4,
    });
  };

  if (!items.length) return null;
  return (
    <>
      <button ref={button} type="button" onClick={(e) => { e.stopPropagation(); toggle(); }}
        aria-haspopup="menu" aria-expanded={!!at} aria-label={label} title="View, edit or delete"
        className="-my-1 -mr-1.5 shrink-0 rounded-md p-1.5 text-slate-800 hover:bg-white/60">
        <MoreVertical size={16} />
      </button>
      {at && createPortal(
        // clicks in a portal still reach the card in React, which would open it
        <div ref={menu} role="menu" aria-label={label} onClick={(e) => e.stopPropagation()}
          style={{ position: 'fixed', left: at.left, top: at.top, width: WIDTH, zIndex: 60 }}
          className="rounded-lg border border-slate-200 bg-white py-1 shadow-xl">
          {items.map((i) => (
            <button key={i.label} type="button" role="menuitem" onClick={(e) => { e.stopPropagation(); setAt(null); i.onClick(e); }}
              className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold leading-[18px] ${i.danger ? 'text-red-600 hover:bg-red-50 focus:bg-red-50' : 'text-slate-700 hover:bg-slate-100 focus:bg-slate-100'} focus:outline-none`}>
              {i.icon}{i.label}
            </button>
          ))}
        </div>, document.body)}
    </>
  );
}
