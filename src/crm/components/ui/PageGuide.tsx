// "How to use this page": a short, numbered guide under a page title, with buttons to where you start.
// Closed at first: "How to use this page" opens it, and it stays open until hidden again (remembered in this browser).
// When the page has put a #crm-guide-slot in its top-bar line, the closed link sits there, on that one line.
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { ArrowRight, HelpCircle, X } from "lucide-react";

export interface GuideStep { text: ReactNode; to?: string; action?: string }

export function PageGuide({ id, intro, steps, tip }: { id: string; intro: ReactNode; steps: GuideStep[]; tip?: ReactNode }) {
  const storeKey = `crm-guide-open:${id}`;
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(storeKey) !== "1"; } catch { return true; }
  });
  const toggle = (v: boolean) => {
    setHidden(v);
    try { if (v) localStorage.removeItem(storeKey); else localStorage.setItem(storeKey, "1"); } catch { /* private mode */ }
  };
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    // the top-bar line is drawn just after the page, so wait for its slot to appear (and notice when it goes)
    const find = () => setSlot(document.getElementById("crm-guide-slot"));
    find();
    const watch = new MutationObserver(find);
    watch.observe(document.body, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, []);

  if (hidden) {
    const link = (
      <button type="button" onClick={() => toggle(false)} className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-brand-700 hover:underline">
        <HelpCircle className="size-3.5" aria-hidden /> How to use this page
      </button>
    );
    return slot ? createPortal(link, slot) : link;
  }
  return (
    <div className="relative rounded-2xl bg-brand-50/60 p-4 ring-1 ring-brand-200/70">
      <button type="button" onClick={() => toggle(true)} aria-label="Hide the guide" title="Hide the guide"
        className="absolute right-3 top-3 rounded-lg p-1 text-ink-3 hover:bg-white hover:text-ink">
        <X className="size-4" />
      </button>
      <p className="flex items-center gap-2 pr-8 text-sm font-semibold text-ink"><HelpCircle className="size-4 text-brand-600" aria-hidden /> How to use this page</p>
      <p className="mt-1 pr-8 text-sm text-ink-2">{intro}</p>
      <ol className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-4">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-2.5 rounded-xl bg-white/80 p-3 text-xs text-ink-2 ring-1 ring-line">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-600 text-[11px] font-bold text-white">{i + 1}</span>
            <span className="min-w-0">
              {s.text}
              {s.to && s.action ? (
                <Link to={s.to} className="mt-1.5 flex items-center gap-1 font-semibold text-brand-700 hover:underline">{s.action} <ArrowRight className="size-3" /></Link>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      {tip ? <p className="mt-3 text-xs text-ink-3">{tip}</p> : null}
    </div>
  );
}
