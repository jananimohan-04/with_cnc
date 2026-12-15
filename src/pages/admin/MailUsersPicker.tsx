// Who may read and send from a connected mail ID: everyone, chosen people, or only me. All three choices are always in view.

import { useRef, useState } from 'react';
import { Building2, Filter, Loader2, Search, User, Users, X } from 'lucide-react';

export interface MailColleague { id: string; full_name: string; email: string; role: string }
/** `rules`: for a chosen person, the companies ("@abc.com") or people whose mails they may see; none = every mail.
 *  Leave it out where rules are not offered (connecting a new mail ID). */
export type MailAccess = 'read' | 'send' | 'both';
/** `access`: a chosen person may only receive ('read') or only send ('send'); missing = both. Offered together with rules. */
export interface MailUsers { shared: boolean; ids: string[]; rules?: Record<string, string[]>; access?: Record<string, 'read' | 'send'> }
type Mode = 'all' | 'some' | 'me';

/** Something is chosen: everyone, or at least one person. */
export const mailUsersReady = (v: MailUsers) => v.shared || v.ids.length > 0;

export interface MailDomain { domain: string; mails: number }

export function MailUsersPicker({ value, onChange, colleagues, myId, companyName, domains, domainsLoading }: {
  value: MailUsers; onChange: (v: MailUsers) => void; colleagues: MailColleague[]; myId: string; companyName?: string;
  /** The companies found in this mail ID's mails (each once), offered in the rules list. */
  domains?: MailDomain[]; domainsLoading?: boolean;
}) {
  const [mode, setMode] = useState<Mode>(value.shared ? 'all' : value.ids.length === 1 && value.ids[0] === myId ? 'me' : 'some');
  const [find, setFind] = useState('');
  const withRules = !!value.rules;
  const pick = (m: Mode) => {
    if (m === mode) return;
    setMode(m);
    onChange({ ...value, shared: m === 'all', ids: m === 'me' ? [myId] : value.ids });
  };
  const toggle = (id: string) => onChange({ ...value, shared: false, ids: value.ids.includes(id) ? value.ids.filter((x) => x !== id) : [...value.ids, id] });
  const setRules = (id: string, list: string[]) => {
    const next = { ...(value.rules || {}) };
    if (list.length) next[id] = list; else delete next[id];
    onChange({ ...value, rules: next });
  };
  const setAccess = (id: string, v: MailAccess) => {
    const next = { ...(value.access || {}) };
    if (v === 'both') delete next[id]; else next[id] = v;
    const rules = { ...(value.rules || {}) };
    if (v === 'send') delete rules[id];          // rules only limit what is read
    onChange({ ...value, access: next, rules });
  };
  const q = find.trim().toLowerCase();
  const shown = colleagues.filter((c) => !q || `${c.full_name} ${c.email} ${c.role}`.toLowerCase().includes(q));
  const chosen = colleagues.filter((c) => value.ids.includes(c.id)).length;

  const choices = [
    { id: 'all', Icon: Building2, title: 'All users', help: `Every active employee in ${companyName || 'the company'} can read and send mail with this mail ID.` },
    { id: 'some', Icon: Users, title: 'Only selected users', help: 'Choose the people who can use this mail ID, and for each one: Receive, Send or Both. The person who connected it can always do both.' },
    { id: 'me', Icon: User, title: 'Only me', help: 'Nobody else is given this mailbox.' },
  ] as const;

  return (
    <div role="radiogroup" aria-label="Who can use this mail ID" className="space-y-2">
      {choices.map(({ id, Icon, title, help }) => (
        <div key={id} className={`rounded-xl border ${mode === id ? 'border-blue-400 bg-blue-50/70 ring-1 ring-blue-200' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
          <label className="flex cursor-pointer items-start gap-3 p-3">
            <input type="radio" name="mail-users" checked={mode === id} onChange={() => pick(id)} className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 text-xs font-bold text-slate-900"><Icon className="h-4 w-4 shrink-0 text-blue-600" />{title}{id === 'some' && mode === 'some' && <span className="font-semibold text-blue-700">({chosen} selected)</span>}</span>
              <span className="mt-0.5 block text-[11px] text-slate-600">{help}</span>
            </span>
          </label>
          {id === 'some' && mode === 'some' && (
            <div className="space-y-2 px-3 pb-3">
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input type="text" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search by name, e-mail or role"
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 !pl-8 pr-3 text-xs text-slate-800 focus:border-blue-500 focus:outline-none" />
                </div>
                <button type="button" onClick={() => onChange({ ...value, shared: false, ids: Array.from(new Set([...value.ids, ...shown.map((c) => c.id)])) })} className="shrink-0 text-[11px] font-bold text-blue-700 hover:underline">Select all</button>
                <button type="button" onClick={() => onChange({ ...value, shared: false, ids: [] })} className="shrink-0 text-[11px] font-bold text-slate-600 hover:underline">Clear</button>
              </div>
              <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                {shown.map((c) => {
                  const on = value.ids.includes(c.id);
                  const rules = value.rules?.[c.id] || [];
                  const access: MailAccess = value.access?.[c.id] || 'both';
                  return (
                    <div key={c.id} className={on ? 'bg-blue-50/60' : 'hover:bg-slate-50'}>
                      <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-xs">
                        <input type="checkbox" checked={on} onChange={() => toggle(c.id)} className="h-4 w-4 shrink-0 rounded text-blue-600" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-bold text-slate-900">{c.full_name || 'Staff user'}{c.id === myId && ' (me)'}</span>
                          <span className="block truncate text-[11px] text-slate-500">{c.email}</span>
                        </span>
                        {withRules && on && access !== 'send' && <span className={`shrink-0 text-[10px] font-semibold ${rules.length ? 'text-blue-700' : 'text-slate-400'}`}>{rules.length ? `${rules.length} rule${rules.length > 1 ? 's' : ''}` : 'All mails'}</span>}
                      </label>
                      {withRules && on && (
                        <div className="flex items-center gap-2 px-3 pb-2 pl-10">
                          <span className="text-[10px] font-semibold text-slate-500">Can</span>
                          <div role="radiogroup" aria-label={`What ${c.full_name || c.email} can do`} className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
                            {([['read', 'Receive'], ['send', 'Send'], ['both', 'Both']] as const).map(([v, t]) => (
                              <button key={v} type="button" role="radio" aria-checked={access === v} data-testid={`mail-access-${c.id}-${v}`} onClick={() => setAccess(c.id, v)}
                                className={`rounded px-2 py-0.5 text-[10px] font-bold ${access === v ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{t}</button>
                            ))}
                          </div>
                          <span className="truncate text-[10px] text-slate-400">{access === 'read' ? 'reads mails, cannot send' : access === 'send' ? 'sends mails, cannot read the inbox' : 'reads and sends'}</span>
                        </div>
                      )}
                      {withRules && on && access !== 'send' && (
                        <div className="flex items-start gap-2 px-3 pb-2 pl-10">
                          <Filter className="mt-1.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <RuleBox label={`Mail rules for ${c.full_name || c.email}`} testId={`mail-rules-${c.id}`} value={rules} onChange={(l) => setRules(c.id, l)}
                            domains={domains} loading={domainsLoading} />
                        </div>
                      )}
                    </div>
                  );
                })}
                {!shown.length && <p className="p-4 text-center text-xs text-slate-500">{q ? `Nobody matches "${find.trim()}".` : 'There are no active users yet.'}</p>}
              </div>
              {!value.ids.length && <p className="text-[11px] font-semibold text-amber-800">Choose at least one person.</p>}
              {withRules && value.ids.length > 0 && <p className="text-[11px] text-slate-500">Rules: a person with rules sees only mails from, to or copied to those companies (@abc.com) or people (name@abc.com). Pick them from the list, or type one and press Enter.</p>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** One person's mail rules: chosen companies as chips, and a list of the companies found in the mails to pick from.
 *  Something not in the list (a company that has not written yet, or one person's address) can be typed + Enter. */
const RULE_OK = /^(@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}|[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,})$/;
const asRule = (t: string) => { const x = t.trim().toLowerCase().replace(/^mailto:/, ''); return x.includes('@') ? x : `@${x}`; };

function RuleBox({ label, testId, value, onChange, domains, loading }: {
  label: string; testId: string; value: string[]; onChange: (v: string[]) => void; domains?: MailDomain[]; loading?: boolean;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [bad, setBad] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const q = text.trim().toLowerCase().replace(/^@/, '');
  const offers = (domains || []).filter((d) => !value.includes(d.domain) && (!q || d.domain.includes(q))).slice(0, 50);
  const add = (r: string) => {
    const rule = asRule(r);
    if (!r.trim()) return;
    if (!RULE_OK.test(rule)) { setBad(`"${r.trim()}" is not a company (@abc.com) or an e-mail address.`); return; }
    if (!value.includes(rule)) onChange([...value, rule]);
    setText(''); setBad('');
    input.current?.focus();
  };
  return (
    <div className="relative min-w-0 flex-1">
      <div className="flex min-h-[28px] flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-1 focus-within:border-blue-500" onClick={() => input.current?.focus()}>
        {value.map((r) => (
          <span key={r} className="inline-flex items-center gap-0.5 rounded bg-blue-50 py-0.5 pl-1.5 pr-0.5 text-[11px] font-semibold text-blue-800">
            {r}
            <button type="button" aria-label={`Remove ${r}`} onClick={(e) => { e.stopPropagation(); onChange(value.filter((x) => x !== r)); }} className="rounded p-0.5 hover:bg-blue-100"><X className="h-3 w-3" /></button>
          </span>
        ))}
        <input ref={input} type="text" aria-label={label} data-testid={testId} value={text}
          onChange={(e) => { setText(e.target.value); setOpen(true); setBad(''); }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',' || e.key === 'Tab') { if (text.trim()) { e.preventDefault(); add(offers.length === 1 && !text.includes('@') ? offers[0].domain : text); } }
            else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
            else if (e.key === 'Escape') setOpen(false);
          }}
          placeholder={value.length ? 'Add another…' : 'All mails (pick companies to limit)'}
          className="min-w-[8rem] flex-1 border-0 bg-transparent px-0.5 py-0 text-[11px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-0" />
      </div>
      {open && (
        <div role="listbox" className="mt-1 max-h-44 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-sm">
          {loading && <p className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] text-slate-500"><Loader2 className="h-3 w-3 animate-spin" />Reading the companies in this mailbox…</p>}
          {offers.map((d) => (
            <button key={d.domain} type="button" role="option" aria-selected={false} onMouseDown={(e) => e.preventDefault()} onClick={() => add(d.domain)}
              className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] hover:bg-slate-50">
              <span className="truncate font-semibold text-slate-800">{d.domain}</span>
              <span className="shrink-0 text-slate-400">{d.mails} mail{d.mails === 1 ? '' : 's'}</span>
            </button>
          ))}
          {!loading && text.trim() && RULE_OK.test(asRule(text)) && !offers.some((d) => d.domain === asRule(text)) && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => add(text)} className="block w-full px-2.5 py-1.5 text-left text-[11px] text-blue-700 hover:bg-slate-50">Add "{asRule(text)}"</button>
          )}
          {!loading && !offers.length && !text.trim() && <p className="px-2.5 py-1.5 text-[11px] text-slate-500">{domains?.length ? 'All companies in the list are chosen.' : 'No companies found in the mails. Type one, for example @abc.com, and press Enter.'}</p>}
        </div>
      )}
      {bad && <p className="mt-0.5 text-[10px] font-semibold text-red-700">{bad}</p>}
    </div>
  );
}
