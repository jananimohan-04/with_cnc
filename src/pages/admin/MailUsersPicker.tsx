// Who may read and send from a connected mail ID: everyone, chosen people, or only me. All three choices are always in view.

import { useState } from 'react';
import { Building2, Search, User, Users } from 'lucide-react';

export interface MailColleague { id: string; full_name: string; email: string; role: string }
export interface MailUsers { shared: boolean; ids: string[] }
type Mode = 'all' | 'some' | 'me';

/** Something is chosen: everyone, or at least one person. */
export const mailUsersReady = (v: MailUsers) => v.shared || v.ids.length > 0;

export function MailUsersPicker({ value, onChange, colleagues, myId, companyName }: {
  value: MailUsers; onChange: (v: MailUsers) => void; colleagues: MailColleague[]; myId: string; companyName?: string;
}) {
  const [mode, setMode] = useState<Mode>(value.shared ? 'all' : value.ids.length === 1 && value.ids[0] === myId ? 'me' : 'some');
  const [find, setFind] = useState('');
  const pick = (m: Mode) => {
    if (m === mode) return;
    setMode(m);
    onChange({ shared: m === 'all', ids: m === 'me' ? [myId] : value.ids });
  };
  const toggle = (id: string) => onChange({ shared: false, ids: value.ids.includes(id) ? value.ids.filter((x) => x !== id) : [...value.ids, id] });
  const q = find.trim().toLowerCase();
  const shown = colleagues.filter((c) => !q || `${c.full_name} ${c.email} ${c.role}`.toLowerCase().includes(q));
  const chosen = colleagues.filter((c) => value.ids.includes(c.id)).length;

  const choices = [
    { id: 'all', Icon: Building2, title: 'All users', help: `Every active employee in ${companyName || 'the company'} can read and send mail with this mail ID.` },
    { id: 'some', Icon: Users, title: 'Only selected users', help: 'Choose the people who can read and send mail with this mail ID. The person who connected it can always use it.' },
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
                <button type="button" onClick={() => onChange({ shared: false, ids: Array.from(new Set([...value.ids, ...shown.map((c) => c.id)])) })} className="shrink-0 text-[11px] font-bold text-blue-700 hover:underline">Select all</button>
                <button type="button" onClick={() => onChange({ shared: false, ids: [] })} className="shrink-0 text-[11px] font-bold text-slate-600 hover:underline">Clear</button>
              </div>
              <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                {shown.map((c) => (
                  <label key={c.id} className={`flex cursor-pointer items-center gap-3 px-3 py-2 text-xs ${value.ids.includes(c.id) ? 'bg-blue-50/60' : 'hover:bg-slate-50'}`}>
                    <input type="checkbox" checked={value.ids.includes(c.id)} onChange={() => toggle(c.id)} className="h-4 w-4 shrink-0 rounded text-blue-600" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold text-slate-900">{c.full_name || 'Staff user'}{c.id === myId && ' (me)'}</span>
                      <span className="block truncate text-[11px] text-slate-500">{c.email}</span>
                    </span>
                  </label>
                ))}
                {!shown.length && <p className="p-4 text-center text-xs text-slate-500">{q ? `Nobody matches "${find.trim()}".` : 'There are no active users yet.'}</p>}
              </div>
              {!value.ids.length && <p className="text-[11px] font-semibold text-amber-800">Choose at least one person.</p>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
