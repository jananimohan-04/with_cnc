import { Fragment, type ReactNode } from 'react';

/** **bold**, *italic* / _italic_, `code` inside one line. */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (t.startsWith('**')) out.push(<strong key={k} className="font-semibold text-slate-900">{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) out.push(<code key={k} className="rounded bg-slate-100 px-1 py-px font-mono text-[12px] text-slate-800">{t.slice(1, -1)}</code>);
    else out.push(<em key={k}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * A small Markdown reader for the assistant's answers: headings, bullet and numbered lists, bold, italic, code
 * and paragraphs. Anything else stays plain text, so an answer without Markdown looks exactly as written.
 */
export function MiniMarkdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let para: string[] = [];
  const flushPara = () => {
    if (!para.length) return;
    const k = `p${blocks.length}`;
    blocks.push(<p key={k} className="whitespace-pre-wrap">{para.map((l, i) => <Fragment key={i}>{i > 0 && <br />}{inline(l, `${k}-${i}`)}</Fragment>)}</p>);
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    const k = `l${blocks.length}`;
    const items = list.items.map((it, i) => <li key={i} className="pl-0.5">{inline(it, `${k}-${i}`)}</li>);
    blocks.push(list.ordered
      ? <ol key={k} className="ml-5 list-decimal space-y-1 marker:text-slate-400">{items}</ol>
      : <ul key={k} className="ml-5 list-disc space-y-1 marker:text-orange-400">{items}</ul>);
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const b = /^\s*(?:[-*•])\s+(.*)$/.exec(line);
    const n = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if (h) {
      flushPara(); flushList();
      const k = `h${blocks.length}`;
      blocks.push(<p key={k} className={`font-bold text-slate-900 ${h[1].length <= 2 ? 'text-[14.5px]' : 'text-[13.5px]'}`}>{inline(h[2], k)}</p>);
      continue;
    }
    if (b || n) {
      flushPara();
      const ordered = !!n;
      if (!list || list.ordered !== ordered) { flushList(); list = { ordered, items: [] }; }
      list.items.push((b ? b[1] : n![1]).trim());
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara(); flushList();
  return <div className="space-y-2">{blocks}</div>;
}
