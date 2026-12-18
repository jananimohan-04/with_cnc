import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";

export interface MultiOption {
  value: string;
  label: string;
  /** small grey text after the label, e.g. a count */
  hint?: string;
}

/**
 * A compact filter dropdown with tick boxes: "Status: All", "Status: Won", "Status: 3".
 * The list gets a search box once it is longer than eight options.
 */
export function MultiSelect({
  label,
  options,
  value,
  onChange,
  className = "",
  width = "w-60",
}: {
  label: string;
  options: MultiOption[];
  value: string[];
  onChange: (next: string[]) => void;
  className?: string;
  width?: string;
}) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  useEffect(() => {
    if (!open) setTerm("");
  }, [open]);

  const shown = useMemo(() => {
    const t = term.trim().toLowerCase();
    return t ? options.filter((o) => o.label.toLowerCase().includes(t)) : options;
  }, [options, term]);

  const chosen = new Set(value);
  const summary =
    value.length === 0
      ? "All"
      : value.length === 1
        ? options.find((o) => o.value === value[0])?.label ?? "1"
        : String(value.length);

  function toggle(v: string) {
    const next = new Set(chosen);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    // keep the options' order so the URL stays stable
    onChange(options.map((o) => o.value).filter((o) => next.has(o)));
  }

  return (
    <div ref={box} className={`relative shrink-0 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Filter by ${label.toLowerCase()}`}
        className={`inline-flex h-9 max-w-52 items-center gap-1.5 rounded-lg border px-2.5 text-xs shadow-xs transition ${
          value.length
            ? "border-brand-300 bg-brand-50 font-semibold text-brand-800"
            : "border-line bg-surface text-ink-2 hover:border-line-strong"
        }`}
      >
        <span className="truncate">
          {label}: {summary}
        </span>
        <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden />
      </button>
      {open ? (
        <div className={`absolute right-0 z-40 mt-1 ${width} rounded-lg border border-line bg-surface p-1.5 shadow-lg`}>
          {options.length > 8 ? (
            <div className="relative mb-1">
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-4" aria-hidden />
              <input
                autoFocus
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder="Search…"
                className="h-8 w-full rounded-md border border-line bg-surface pl-7 pr-2 text-xs outline-none focus:border-brand-400"
              />
            </div>
          ) : null}
          <ul role="listbox" aria-multiselectable className="max-h-64 overflow-y-auto">
            {shown.map((o) => {
              const on = chosen.has(o.value);
              return (
                <li key={o.value}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={on}
                    onClick={() => toggle(o.value)}
                    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-surface-2 ${on ? "font-semibold text-ink" : "text-ink-2"}`}
                  >
                    <span
                      className={`flex size-4 shrink-0 items-center justify-center rounded border ${
                        on ? "border-brand-600 bg-brand-600 text-white" : "border-line-strong bg-surface"
                      }`}
                    >
                      {on ? <Check className="size-3" aria-hidden /> : null}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{o.label}</span>
                    {o.hint ? <span className="shrink-0 text-[10px] text-ink-4">{o.hint}</span> : null}
                  </button>
                </li>
              );
            })}
            {shown.length === 0 ? <li className="px-2 py-2 text-xs text-ink-3">Nothing matches.</li> : null}
          </ul>
          {value.length ? (
            <div className="mt-1 border-t border-line pt-1">
              <button
                type="button"
                onClick={() => onChange([])}
                className="w-full rounded-md px-2 py-1 text-left text-[11px] font-semibold text-brand-600 hover:bg-surface-2"
              >
                Clear {label.toLowerCase()}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
