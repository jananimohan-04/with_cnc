// Every dropdown of the app opens the same box: type to search, pick a row, full names (the box is as wide as its
// longest row, nothing is cut). It replaces the browser's own list for
//   - <select>            : a search field and the options, opened by a click, Space, the arrow keys or by typing
//   - <input list="...">  : the box itself is the search field; free text is still allowed
// Pages keep using plain <select> and <datalist>: picking a row sets the value and fires the normal input / change
// events. Add data-native to an element to keep the browser's list.
//
// Plain DOM in a shadow root on purpose: no page stylesheet can restyle it, and clicks and keys inside it never reach
// the page (so a panel that closes on an outside click, or a popup that closes on Esc, stays open).

type Anchor = HTMLSelectElement | HTMLInputElement;
interface Row { text: string; note: string; group: string; disabled: boolean; selected: boolean; index: number; value: string; search: string }

const MAX_H = 560;
const CHUNK = 200;      // rows drawn at a time; more are added while scrolling
const GAP = 4;
const EDGE = 8;

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.box { position: fixed; display: flex; flex-direction: column; background: #fff; color: #1e293b; border: 1px solid #cbd5e1; border-radius: 10px;
  box-shadow: 0 20px 45px -12px rgba(15, 23, 42, .45); overflow: hidden; font: 500 14px/1.35 'Exo 2', Inter, system-ui, -apple-system, 'Segoe UI', sans-serif; width: max-content; }
.find { flex: none; padding: 8px; border-bottom: 1px solid #e2e8f0; background: #f8fafc; }
.find input { width: 100%; height: 34px; padding: 0 10px; border: 1px solid #cbd5e1; border-radius: 7px; background: #fff; color: #0f172a; font: inherit; outline: none; }
.find input:focus { border-color: #f97316; box-shadow: 0 0 0 3px rgba(249, 115, 22, .2); }
.rows { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 4px 0; }
.rows::-webkit-scrollbar { width: 12px; }
.rows::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 99px; border: 3px solid #fff; }
.row { padding: 7px 18px 7px 14px; cursor: pointer; overflow-wrap: anywhere; white-space: pre-wrap; user-select: none; }
.row.sel { font-weight: 700; color: #c2410c; background: #fff7ed; }
.row.on { background: #ffedd5; color: #9a3412; }
.row.off { color: #94a3b8; cursor: not-allowed; }
.row small { margin-left: 10px; font-size: 12px; font-weight: 500; color: #64748b; }
.group { padding: 8px 14px 3px; font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: #64748b; }
.none { padding: 12px 14px; color: #64748b; font-style: italic; }
`;

const isSelect = (t: unknown): t is HTMLSelectElement =>
  t instanceof HTMLSelectElement && !t.multiple && t.size <= 1 && !t.disabled && !t.matches(':disabled') && !t.hasAttribute('data-native');
const LIST_ATTR = 'data-search-list';
const isListInput = (t: unknown): t is HTMLInputElement =>
  t instanceof HTMLInputElement && (t.hasAttribute('list') || t.hasAttribute(LIST_ATTR)) && ['text', 'search', ''].includes(t.type)
  && !t.readOnly && !t.matches(':disabled') && !t.hasAttribute('data-native');

let host: HTMLDivElement | null = null;
let box: HTMLDivElement;
let find: HTMLDivElement;
let findInput: HTMLInputElement;
let rowsEl: HTMLDivElement;
let anchor: Anchor | null = null;
let rows: Row[] = [];
let shown: Row[] = [];
let drawn = 0;
let active = -1;
let query = '';
let side: 'below' | 'above' | 'over' = 'below';
let watcher: MutationObserver | null = null;
let quiet = false;      // focus is only moving between the dropdown and its own search field

const clean = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim();

function readRows(el: Anchor): Row[] {
  const make = (o: HTMLOptionElement, index: number, text: string, note: string, group: string, selected: boolean): Row => ({
    text, note, group, index, selected, value: o.value,
    disabled: o.disabled || (o.parentElement instanceof HTMLOptGroupElement && o.parentElement.disabled),
    search: `${text} ${note} ${group}`.toLowerCase(),
  });
  if (el instanceof HTMLSelectElement) {
    return [...el.options].map((o, i) => ({ o, i })).filter(({ o }) => !o.hidden)
      .map(({ o, i }) => make(o, i, clean(o.label || o.textContent), '', o.parentElement instanceof HTMLOptGroupElement ? clean(o.parentElement.label) : '', i === el.selectedIndex));
  }
  const list = document.getElementById(el.getAttribute(LIST_ATTR) || el.getAttribute('list') || '');
  if (!(list instanceof HTMLDataListElement)) return [];
  const seen = new Set<string>();
  const out: Row[] = [];
  [...list.options].forEach((o, i) => {
    const value = o.value;
    const label = clean(o.label || o.textContent);
    const k = `${value}|${label}`;
    if (!clean(value) || seen.has(k)) return;
    seen.add(k);
    out.push(make(o, i, clean(value), label !== clean(value) ? label : '', '', value === el.value));
  });
  return out;
}

function build() {
  host = document.createElement('div');
  host.setAttribute('data-search-dropdown', '');
  host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483600;';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = CSS;
  box = document.createElement('div');
  box.className = 'box';
  find = document.createElement('div');
  find.className = 'find';
  findInput = document.createElement('input');
  findInput.type = 'text';
  findInput.placeholder = 'Type to search...';
  findInput.autocomplete = 'off';
  findInput.spellcheck = false;
  findInput.setAttribute('aria-label', 'Search this list');
  find.append(findInput);
  rowsEl = document.createElement('div');
  rowsEl.className = 'rows';
  rowsEl.setAttribute('role', 'listbox');
  box.append(find, rowsEl);
  root.append(style, box);

  // Nothing that happens in the box reaches the page.
  for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend', 'contextmenu', 'keydown', 'keyup', 'keypress', 'input', 'change', 'focusin', 'focusout', 'wheel', 'paste']) {
    host.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
  }
  box.addEventListener('mousedown', (e) => { if (e.target !== findInput) e.preventDefault(); });   // the field keeps the focus
  rowsEl.addEventListener('click', (e) => {
    const r = (e.target as HTMLElement).closest<HTMLElement>('.row');
    if (r) pick(shown[Number(r.dataset.i)]);
  });
  rowsEl.addEventListener('mousemove', (e) => {
    const r = (e.target as HTMLElement).closest<HTMLElement>('.row');
    if (r && Number(r.dataset.i) !== active) setActive(Number(r.dataset.i), false);
  });
  rowsEl.addEventListener('scroll', () => { if (rowsEl.scrollTop + rowsEl.clientHeight > rowsEl.scrollHeight - 300) drawMore(); });
  findInput.addEventListener('input', () => { query = findInput.value; render(); });
  findInput.addEventListener('keydown', onKey);
}

function drawMore(upTo = drawn + CHUNK) {
  const end = Math.min(shown.length, upTo);
  const frag = document.createDocumentFragment();
  for (let i = drawn; i < end; i++) {
    const r = shown[i];
    if (r.group && r.group !== shown[i - 1]?.group) {
      const g = document.createElement('div');
      g.className = 'group';
      g.textContent = r.group;
      frag.append(g);
    }
    const d = document.createElement('div');
    d.className = `row${r.selected ? ' sel' : ''}${r.disabled ? ' off' : ''}${i === active ? ' on' : ''}`;
    d.dataset.i = String(i);
    d.setAttribute('role', 'option');
    d.setAttribute('aria-selected', String(r.selected));
    d.textContent = r.text || '—';
    if (r.note) { const n = document.createElement('small'); n.textContent = r.note; d.append(n); }
    frag.append(d);
  }
  drawn = end;
  rowsEl.append(frag);
}

function setActive(i: number, scroll = true) {
  rowsEl.querySelector('.row.on')?.classList.remove('on');
  active = i;
  if (i < 0) return;
  if (i >= drawn) drawMore(i + 20);
  const el = rowsEl.querySelector<HTMLElement>(`.row[data-i="${i}"]`);
  el?.classList.add('on');
  if (scroll) el?.scrollIntoView({ block: 'nearest' });
}

function render() {
  if (!anchor || !host) return;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  shown = rows.filter((r) => words.every((w) => r.search.includes(w)));
  const typing = anchor instanceof HTMLInputElement;
  // Free text box: nothing (more) to offer, so the list steps aside.
  const idle = typing && (shown.length === 0 || (words.length > 0 && shown.length === 1 && shown[0].value === anchor.value));
  host.style.display = idle ? 'none' : '';
  rowsEl.textContent = '';
  drawn = 0;
  active = -1;
  if (shown.length) drawMore(CHUNK);
  else {
    const n = document.createElement('div');
    n.className = 'none';
    n.textContent = rows.length ? `Nothing matches "${query.trim()}"` : 'Nothing to choose yet';
    rowsEl.append(n);
  }
  rowsEl.scrollTop = 0;
  const chosen = words.length ? -1 : shown.findIndex((r) => r.selected);
  if (chosen >= 0) {
    if (typing) { if (chosen >= drawn) drawMore(chosen + 20); rowsEl.querySelector(`.row[data-i="${chosen}"]`)?.scrollIntoView({ block: 'center' }); }
    else { setActive(chosen, false); rowsEl.querySelector('.row.on')?.scrollIntoView({ block: 'center' }); }
  } else if (!typing && words.length) setActive(shown.findIndex((r) => !r.disabled), false);
  place();
}

/** Next to the field, always whole on the screen; never narrower while it is open. */
function place(fresh = false) {
  if (!anchor || !host) return;
  const r = anchor.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (fresh) { box.style.minWidth = ''; box.style.minHeight = ''; }
  box.style.maxWidth = `${vw - 2 * EDGE}px`;
  box.style.maxHeight = `${Math.min(MAX_H, vh - 2 * EDGE)}px`;
  if (fresh || !box.style.minWidth) box.style.minWidth = `${Math.min(Math.max(r.width, 220), vw - 2 * EDGE)}px`;
  box.style.left = '0px';
  const wide = box.offsetWidth;
  box.style.minWidth = `${wide}px`;
  const below = vh - r.bottom - GAP - EDGE;
  const above = r.top - GAP - EDGE;
  if (fresh) {
    const want = box.offsetHeight;
    side = want <= below ? 'below' : want <= above ? 'above' : Math.max(below, above) >= 300 ? (below >= above ? 'below' : 'above')
      : anchor instanceof HTMLInputElement ? (below >= above ? 'below' : 'above') : 'over';
  }
  if (side !== 'over') box.style.maxHeight = `${Math.max(120, Math.min(MAX_H, side === 'below' ? below : above))}px`;
  if (fresh && side !== 'below' && anchor instanceof HTMLSelectElement) box.style.minHeight = `${box.offsetHeight}px`;   // the search field stays put
  const high = box.offsetHeight;
  box.style.left = `${Math.max(EDGE, Math.min(r.left, vw - EDGE - wide))}px`;
  box.style.top = `${side === 'below' ? r.bottom + GAP : side === 'above' ? Math.max(EDGE, r.top - GAP - high) : Math.max(EDGE, Math.min(r.top, vh - EDGE - high))}px`;
}

function quietly(fn: () => void) { quiet = true; try { fn(); } finally { quiet = false; } }

function open(el: Anchor, typed = '') {
  if (anchor === el) return;
  close();
  if (!host) build();
  anchor = el;
  query = typed;
  rows = readRows(el);
  const select = el instanceof HTMLSelectElement;
  find.style.display = select ? '' : 'none';
  findInput.value = typed;
  // Inside whatever is on top: a full-screen element or an open <dialog> hides everything outside it.
  (el.closest('dialog[open]') ?? document.fullscreenElement ?? document.body).append(host!);
  host!.style.display = '';
  rowsEl.textContent = '';
  render();
  place(true);
  // Options that arrive or change while the list is open; a field that goes away takes its list along.
  watcher = new MutationObserver(() => {
    if (!anchor) return;
    if (!anchor.isConnected) { close(); return; }
    const next = readRows(anchor);
    if (next.length !== rows.length || next.some((r, i) => r.text !== rows[i].text || r.note !== rows[i].note || r.disabled !== rows[i].disabled)) {
      const top = rowsEl.scrollTop;
      rows = next;
      render();
      rowsEl.scrollTop = top;
    }
  });
  watcher.observe(document.body, { childList: true, subtree: true });
  if (select) {
    el.focus({ preventScroll: true });
    // On a phone the keyboard would cover the list: there the search field waits for a tap.
    if (typed || !window.matchMedia('(pointer: coarse)').matches) quietly(() => findInput.focus({ preventScroll: true }));
  }
}

function close() {
  const el = anchor;
  if (!el) return;
  anchor = null;
  watcher?.disconnect();
  watcher = null;
  if (el instanceof HTMLSelectElement && el.isConnected && document.activeElement === host) quietly(() => el.focus({ preventScroll: true }));
  host?.remove();
}

function pick(r: Row | undefined) {
  const el = anchor;
  if (!r || r.disabled || !el) return;
  if (el instanceof HTMLSelectElement) {
    close();
    if (el.selectedIndex === r.index) return;
    el.selectedIndex = r.index;
  } else {
    close();
    if (el.value === r.value) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, r.value);
  }
  picking = true;
  try {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } finally { picking = false; }
}
let picking = false;

function step(by: number) {
  let i = active;
  for (let n = 0; n < shown.length; n++) {
    i = i < 0 ? (by > 0 ? 0 : shown.length - 1) : (i + by + shown.length) % shown.length;
    if (!shown[i].disabled) { setActive(i); return; }
  }
}

/** Keys while a list is open. */
function onKey(e: KeyboardEvent) {
  if (!anchor || e.isComposing) return;
  const typing = anchor instanceof HTMLInputElement;
  const hidden = host?.style.display === 'none';
  const take = () => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
  if (e.key === 'Escape') { if (hidden) { close(); return; } take(); close(); }
  else if (e.key === 'ArrowDown' && !hidden) { take(); step(1); }
  else if (e.key === 'ArrowUp' && !hidden) { take(); step(-1); }
  else if ((e.key === 'PageDown' || e.key === 'PageUp') && !hidden && shown.length) {
    take();
    setActive(Math.max(0, Math.min(shown.length - 1, Math.max(active, 0) + (e.key === 'PageDown' ? 10 : -10))));
  } else if (e.key === 'Enter') {
    if (active >= 0 && !hidden) { take(); pick(shown[active]); } else if (!typing) take(); else close();
  } else if (e.key === 'Tab') {
    if (!typing && query.trim() && active >= 0) pick(shown[active]); else close();   // focus is back on the field, so Tab moves on from it
  }
}

/** The browser's own list of a text box is switched off while the box is in use. */
function takeList(el: HTMLInputElement) {
  const id = el.getAttribute('list');
  if (id === null) return;
  el.setAttribute(LIST_ATTR, id);
  el.removeAttribute('list');
  if (!el.hasAttribute('autocomplete')) { el.setAttribute('autocomplete', 'off'); el.setAttribute('data-search-auto', ''); }
}
function giveList(el: HTMLInputElement) {
  const id = el.getAttribute(LIST_ATTR);
  if (id === null) return;
  if (!el.hasAttribute('list')) el.setAttribute('list', id);
  el.removeAttribute(LIST_ATTR);
  if (el.hasAttribute('data-search-auto')) { el.removeAttribute('data-search-auto'); el.removeAttribute('autocomplete'); }
}

let installed = false;
export function installSearchDropdowns() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const on = <K extends keyof WindowEventMap>(t: K, fn: (e: WindowEventMap[K]) => void) => window.addEventListener(t, fn, { capture: true });
  const inBox = (e: Event) => host !== null && e.composedPath().includes(host);

  on('mousedown', (e) => {
    if (inBox(e)) return;
    const t = e.target;
    if (e.button === 0 && isSelect(t)) {
      e.preventDefault();      // keeps the browser's list shut
      if (anchor === t) close(); else open(t);
      return;
    }
    if (anchor && t !== anchor) close();
    if (e.button === 0 && isListInput(t)) {
      takeList(t);
      if (document.activeElement !== t) {
        // First click: the current text is selected, so typing replaces it. A second click places the cursor.
        t.addEventListener('mouseup', () => { if (document.activeElement === t && t.selectionStart === t.selectionEnd) t.select(); }, { once: true });
      }
    }
  });
  on('click', (e) => { if (!inBox(e) && isListInput(e.target) && document.activeElement === e.target) { takeList(e.target); open(e.target); } });
  on('focusin', (e) => {
    if (quiet) { e.stopImmediatePropagation(); return; }
    if (inBox(e)) return;
    const t = e.target;
    if (anchor && t !== anchor) close();
    if (isListInput(t)) takeList(t);
  });
  on('focusout', (e) => {
    // The select did not really lose the focus: it only went to its search field (or comes back from it).
    if (quiet) { e.stopImmediatePropagation(); return; }
    const t = e.target;
    if (t instanceof HTMLInputElement && t.hasAttribute(LIST_ATTR)) {
      if (anchor === t) close();
      giveList(t);
    }
  });
  on('input', (e) => {
    const t = e.target;
    if (picking || inBox(e) || !isListInput(t) || document.activeElement !== t) return;
    takeList(t);
    if (anchor !== t) open(t, t.value);
    else { query = t.value; render(); }
  });
  on('keydown', (e) => {
    if (inBox(e)) return;
    const t = e.target;
    if (anchor && t === anchor) {
      if (anchor instanceof HTMLInputElement) { onKey(e); return; }
      // phone with a keyboard: the list is open but its search field has no focus
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); query += e.key; findInput.value = query; quietly(() => findInput.focus()); render(); return; }
      onKey(e);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    if (isSelect(t)) {
      if (e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'F4') { e.preventDefault(); open(t); }
      else if (e.key.length === 1 && !e.altKey) { e.preventDefault(); open(t, e.key); }
    } else if (isListInput(t) && e.key === 'ArrowDown') { e.preventDefault(); takeList(t); open(t); }
  });
  on('scroll', (e) => {
    if (!anchor || e.target === host) return;
    const r = anchor.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) close(); else place();
  });
  on('resize', () => { if (anchor) place(true); });
  window.addEventListener('popstate', close);
}
