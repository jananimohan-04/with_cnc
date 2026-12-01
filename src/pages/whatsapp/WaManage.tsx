// WhatsApp → Groups, Contacts and Auto-replies.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Ban, CheckCircle2, Copy, Link2, Loader2, LogOut, MessageCircle, Plus, Search, Shield, ShieldOff, Trash2, UserMinus, UserPlus, Users } from 'lucide-react';
import { waDo, waPhone, type WaPerm } from '@/lib/whatsapp';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const input = 'h-8 w-full rounded-lg border border-slate-200 px-2 text-xs';
const btn = 'h-8 px-3 rounded-lg text-xs font-semibold flex items-center gap-1 disabled:opacity-60';

// ---------------------------------------------------------------- groups
interface GroupRow { id: string; name: string }
interface GroupInfo { id: string; name: string; description?: string; owner?: string; participants: { id: string; number?: string; name?: string; isAdmin?: boolean; isSuperAdmin?: boolean }[]; announce?: boolean; locked?: boolean }

export function WaGroups({ companyId, canAdmin, onOpenChat }: { companyId: string | null; canAdmin: boolean; onOpenChat: (chatId: string) => void }) {
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [sel, setSel] = useState<GroupInfo | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [members, setMembers] = useState('');
  const [add, setAdd] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try { const g = await waDo<GroupRow[]>(companyId, 'view', 'groups.list'); setGroups(Array.isArray(g) ? g : []); setErr(''); }
    catch (e) { setErr(errText(e)); }
    finally { setLoading(false); }
  }, [companyId]);
  useEffect(() => { void load(); }, [load]);

  const open = async (id: string) => {
    setErr(''); setMsg('');
    try { setSel(await waDo<GroupInfo>(companyId, 'view', 'groups.get', { chatId: id })); } catch (e) { setErr(errText(e)); }
  };
  const run = async (perm: WaPerm, action: string, params: Record<string, unknown>, done?: string, reopen = true) => {
    setBusy(true); setErr(''); setMsg('');
    try { const r = await waDo(companyId, perm, action, params); if (done) setMsg(done); if (sel && reopen) await open(sel.id); await load(); return r; }
    catch (e) { setErr(errText(e)); return null; }
    finally { setBusy(false); }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-[300px_1fr] gap-3">
      <div className="rounded-xl border border-slate-200 bg-white p-2 space-y-2">
        <div className="flex items-center gap-2"><div className="text-sm font-bold text-slate-800 flex-1">Groups ({groups.length})</div>
          {canAdmin && <button onClick={() => setCreating((v) => !v)} className={`${btn} bg-emerald-600 text-white`}><Plus size={13} />New group</button>}</div>
        {creating && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-2 space-y-1.5">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Group name" className={input} />
            <textarea value={members} onChange={(e) => setMembers(e.target.value)} rows={3} placeholder="Members' mobile numbers, one per line" className="w-full rounded-lg border border-slate-200 px-2 py-1 text-xs" />
            <button disabled={busy || !name.trim() || !members.trim()} onClick={async () => { if (await run('approve', 'groups.create', { name, participants: members }, 'Group created.')) { setCreating(false); setName(''); setMembers(''); } }} className={`${btn} bg-emerald-600 text-white`}>Create group</button>
          </div>
        )}
        <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-50">
          {loading && <div className="p-4 text-center text-slate-400"><Loader2 size={15} className="inline animate-spin" /></div>}
          {!loading && !groups.length && <div className="p-4 text-center text-xs text-slate-400">No groups.</div>}
          {groups.map((g) => (
            <button key={g.id} onClick={() => void open(g.id)} className={`w-full px-2 py-2 text-left text-sm flex items-center gap-2 hover:bg-slate-50 ${sel?.id === g.id ? 'bg-emerald-50/60' : ''}`}><Users size={14} className="text-emerald-600 shrink-0" /><span className="truncate">{g.name}</span></button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
        {!sel ? <div className="p-6 text-center text-sm text-slate-400">Choose a group</div> : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1"><div className="text-base font-bold text-slate-800">{sel.name}</div><div className="text-[11px] text-slate-500">{sel.participants.length} members</div></div>
              <button onClick={() => onOpenChat(sel.id)} className={`${btn} border border-slate-200 text-slate-700`}><MessageCircle size={13} />Open chat</button>
              {canAdmin && <button disabled={busy} onClick={async () => { const r = await run('approve', 'groups.invite', { chatId: sel.id }); const code = (r as { inviteCode?: string; code?: string } | null); const c = code && (code.inviteCode || code.code); if (c) { const link = String(c).startsWith('http') ? String(c) : `https://chat.whatsapp.com/${c}`; void navigator.clipboard.writeText(link); setMsg(`Invite link copied: ${link}`); } }} className={`${btn} border border-slate-200 text-slate-700`}><Link2 size={13} />Copy invite link</button>}
              {canAdmin && <button disabled={busy} onClick={() => { if (confirm(`Leave the group "${sel.name}"?`)) void run('approve', 'groups.leave', { chatId: sel.id }, 'You left the group.', false).then(() => { setSel(null); setErr(''); }); }} className={`${btn} border border-rose-200 text-rose-700`}><LogOut size={13} />Leave</button>}
            </div>
            {canAdmin && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <EditField label="Group name" value={sel.name} onSave={(v) => run('approve', 'groups.subject', { chatId: sel.id, subject: v }, 'Name changed.')} />
                <EditField label="Description" value={sel.description || ''} multiline onSave={(v) => run('approve', 'groups.description', { chatId: sel.id, description: v }, 'Description changed.')} />
                <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={!!sel.announce} onChange={(e) => void run('approve', 'groups.settings', { chatId: sel.id, announce: e.target.checked, locked: !!sel.locked })} />Only admins can send messages</label>
                <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={!!sel.locked} onChange={(e) => void run('approve', 'groups.settings', { chatId: sel.id, announce: !!sel.announce, locked: e.target.checked })} />Only admins can edit group info</label>
              </div>
            )}
            {!canAdmin && sel.description && <p className="text-xs text-slate-600 whitespace-pre-wrap">{sel.description}</p>}
            {canAdmin && (
              <div className="flex gap-1">
                <input value={add} onChange={(e) => setAdd(e.target.value)} placeholder="Add members: mobile numbers, comma separated" className={input} />
                <button disabled={busy || !add.trim()} onClick={async () => { if (await run('approve', 'groups.add', { chatId: sel.id, participants: add }, 'Members added.')) setAdd(''); }} className={`${btn} bg-emerald-600 text-white`}><UserPlus size={13} />Add</button>
              </div>
            )}
            <div className="divide-y divide-slate-50 rounded-lg border border-slate-100 max-h-[45vh] overflow-y-auto">
              {sel.participants.map((p) => (
                <div key={p.id} className="flex items-center gap-2 px-2 py-1.5 text-xs">
                  <span className="flex-1 truncate">{p.name || waPhone(p.id)}{p.name ? <span className="text-slate-400"> · {waPhone(p.id)}</span> : null}</span>
                  {(p.isAdmin || p.isSuperAdmin) && <span className="rounded-full bg-emerald-50 px-1.5 text-[10px] font-semibold text-emerald-700">{p.isSuperAdmin ? 'Owner' : 'Admin'}</span>}
                  {canAdmin && !p.isSuperAdmin && (p.isAdmin
                    ? <button title="Remove admin" disabled={busy} onClick={() => void run('approve', 'groups.demote', { chatId: sel.id, participants: [p.id] })} className="p-1 text-slate-500"><ShieldOff size={13} /></button>
                    : <button title="Make admin" disabled={busy} onClick={() => void run('approve', 'groups.promote', { chatId: sel.id, participants: [p.id] })} className="p-1 text-slate-500"><Shield size={13} /></button>)}
                  {canAdmin && !p.isSuperAdmin && <button title="Remove from group" disabled={busy} onClick={() => { if (confirm(`Remove ${p.name || waPhone(p.id)} from the group?`)) void run('approve', 'groups.remove', { chatId: sel.id, participants: [p.id] }); }} className="p-1 text-rose-500"><UserMinus size={13} /></button>}
                </div>
              ))}
            </div>
          </>
        )}
        {msg && <p className="text-xs text-emerald-700">{msg}</p>}
        {err && <p className="text-xs text-rose-600">{err}</p>}
      </div>
    </div>
  );
}

function EditField({ label, value, multiline, onSave }: { label: string; value: string; multiline?: boolean; onSave: (v: string) => Promise<unknown> }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <label className="block text-[11px] font-semibold text-slate-500">{label}
      <div className="mt-0.5 flex gap-1">
        {multiline ? <textarea value={v} onChange={(e) => setV(e.target.value)} rows={2} className="flex-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-normal text-slate-800" /> : <input value={v} onChange={(e) => setV(e.target.value)} className={`${input} font-normal text-slate-800`} />}
        <button disabled={v === value || !v.trim()} onClick={() => void onSave(v)} className={`${btn} bg-slate-800 text-white`}>Save</button>
      </div>
    </label>
  );
}

// ---------------------------------------------------------------- contacts
interface ContactRow { id: string; name?: string; pushName?: string; number?: string; isMyContact?: boolean; isBlocked?: boolean }

export function WaContacts({ companyId, canAdmin, canSend, onOpenChat }: { companyId: string | null; canAdmin: boolean; canSend: boolean; onOpenChat: (chatId: string) => void }) {
  const [list, setList] = useState<ContactRow[]>([]);
  const [q, setQ] = useState('');
  const [onlyBlocked, setOnlyBlocked] = useState(false);
  const [check, setCheck] = useState('');
  const [checked, setChecked] = useState<{ number: string; exists: boolean; whatsappId?: string } | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [pics, setPics] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try { const c = await waDo<ContactRow[]>(companyId, 'view', 'contacts.list'); setList(Array.isArray(c) ? c : []); setErr(''); }
    catch (e) { setErr(errText(e)); }
    finally { setLoading(false); }
  }, [companyId]);
  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return list
      .filter((c) => c.id && !c.id.endsWith('@g.us') && !c.id.endsWith('@lid'))
      .filter((c) => !onlyBlocked || c.isBlocked)
      .filter((c) => !s || `${c.name || ''} ${c.pushName || ''} ${c.number || ''} ${c.id}`.toLowerCase().includes(s))
      .sort((a, b) => Number(!!b.isMyContact) - Number(!!a.isMyContact) || String(a.name || a.pushName || '').localeCompare(String(b.name || b.pushName || '')))
      .slice(0, 300);
  }, [list, q, onlyBlocked]);

  const picture = async (id: string) => {
    if (pics[id] !== undefined) return;
    setPics((p) => ({ ...p, [id]: '' }));
    try { const r = await waDo<{ url?: string }>(companyId, 'view', 'contacts.picture', { chatId: id }); if (r?.url) setPics((p) => ({ ...p, [id]: r.url! })); } catch { /* no picture */ }
  };
  const block = async (c: ContactRow, on: boolean) => {
    if (!confirm(`${on ? 'Block' : 'Unblock'} ${c.name || c.pushName || waPhone(c.id)}?`)) return;
    try { await waDo(companyId, 'approve', on ? 'contacts.block' : 'contacts.unblock', { chatId: c.id }); await load(); } catch (e) { setErr(errText(e)); }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search contacts" className={`${input} pl-7`} /></div>
        <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" checked={onlyBlocked} onChange={(e) => setOnlyBlocked(e.target.checked)} />Blocked only</label>
        <div className="flex gap-1">
          <input value={check} onChange={(e) => { setCheck(e.target.value); setChecked(null); }} placeholder="Is this number on WhatsApp?" className="h-8 w-52 rounded-lg border border-slate-200 px-2 text-xs" />
          <button disabled={check.replace(/\D/g, '').length < 10} onClick={async () => { try { setChecked(await waDo(companyId, 'view', 'contacts.check', { number: check })); } catch (e) { setErr(errText(e)); } }} className={`${btn} bg-slate-800 text-white`}>Check</button>
        </div>
      </div>
      {checked && (
        <div className={`rounded-lg px-3 py-2 text-xs flex items-center gap-2 ${checked.exists ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>
          {checked.exists ? <CheckCircle2 size={14} /> : <Ban size={14} />}
          {checked.exists ? `${waPhone(checked.whatsappId || checked.number)} is on WhatsApp.` : `${check} is not on WhatsApp.`}
          {checked.exists && canSend && <button onClick={() => onOpenChat(checked.whatsappId || `${checked.number}@c.us`)} className="ml-auto font-semibold underline">Message</button>}
        </div>
      )}
      <div className="divide-y divide-slate-50 max-h-[60vh] overflow-y-auto">
        {loading && <div className="p-4 text-center text-slate-400"><Loader2 size={15} className="inline animate-spin" /></div>}
        {!loading && !shown.length && <div className="p-4 text-center text-xs text-slate-400">No contacts.</div>}
        {shown.map((c) => (
          <div key={c.id} className="flex items-center gap-2 px-1 py-1.5" onMouseEnter={() => void picture(c.id)}>
            {pics[c.id] ? <img src={pics[c.id]} alt="" className="w-8 h-8 rounded-full object-cover" /> : <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-xs font-bold">{(c.name || c.pushName || '?').slice(0, 1).toUpperCase()}</div>}
            <div className="min-w-0 flex-1">
              <div className="text-sm text-slate-800 truncate">{c.name || c.pushName || waPhone(c.id)}{c.isBlocked && <span className="ml-1 rounded-full bg-rose-50 px-1.5 text-[10px] font-semibold text-rose-700">Blocked</span>}</div>
              <div className="text-[11px] text-slate-500">{waPhone(c.id)}{c.isMyContact ? ' · saved on the phone' : ''}</div>
            </div>
            {canSend && <button onClick={() => onOpenChat(c.id)} className="p-1.5 text-emerald-600" title="Message"><MessageCircle size={15} /></button>}
            {canAdmin && <button onClick={() => void block(c, !c.isBlocked)} className={`p-1.5 ${c.isBlocked ? 'text-slate-500' : 'text-rose-500'}`} title={c.isBlocked ? 'Unblock' : 'Block'}><Ban size={15} /></button>}
          </div>
        ))}
      </div>
      {err && <p className="text-xs text-rose-600">{err}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- auto-replies
interface Rule { id: string; name: string; enabled: boolean; replyText: string; cooldownSeconds: number; conditions?: { conditions?: { field: string; operator: string; value: unknown }[] } }
const keywordOf = (r: Rule) => String((r.conditions?.conditions || []).find((c) => c.field === 'body')?.value ?? '');
const groupsOf = (r: Rule) => !(r.conditions?.conditions || []).some((c) => c.field === 'isGroup');

export function WaAutoReplies({ companyId, canEdit }: { companyId: string | null; canEdit: boolean }) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [edit, setEdit] = useState<{ id: string; name: string; keyword: string; replyText: string; cooldownMinutes: number; includeGroups: boolean; enabled: boolean } | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    try { const r = await waDo<Rule[]>(companyId, 'view', 'rules.list'); setRules(Array.isArray(r) ? r : []); setErr(''); }
    catch (e) { setErr(errText(e)); }
    finally { setLoading(false); }
  }, [companyId]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!edit) return;
    try {
      await waDo(companyId, 'edit', edit.id ? 'rules.update' : 'rules.create', { id: edit.id, name: edit.name, keyword: edit.keyword, replyText: edit.replyText, cooldownSeconds: edit.cooldownMinutes * 60, includeGroups: edit.includeGroups, enabled: edit.enabled });
      setEdit(null); await load();
    } catch (e) { setErr(errText(e)); }
  };
  const toggle = async (r: Rule) => {
    try { await waDo(companyId, 'edit', 'rules.update', { id: r.id, name: r.name, keyword: keywordOf(r), replyText: r.replyText, cooldownSeconds: r.cooldownSeconds, includeGroups: groupsOf(r), enabled: !r.enabled }); await load(); }
    catch (e) { setErr(errText(e)); }
  };
  const remove = async (r: Rule) => {
    if (!confirm(`Delete the auto-reply "${r.name}"?`)) return;
    try { await waDo(companyId, 'edit', 'rules.delete', { id: r.id }); await load(); } catch (e) { setErr(errText(e)); }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-3 max-w-3xl">
      <div className="flex items-center gap-2">
        <div className="flex-1"><div className="text-sm font-bold text-slate-800">Auto-replies</div><div className="text-[11px] text-slate-500">Answer customers automatically when their message contains a word, even when nobody is at the desk.</div></div>
        {canEdit && <button onClick={() => setEdit({ id: '', name: '', keyword: '', replyText: '', cooldownMinutes: 60, includeGroups: false, enabled: true })} className={`${btn} bg-emerald-600 text-white`}><Plus size={13} />New auto-reply</button>}
      </div>
      {edit && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 space-y-2">
          <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Name (e.g. Price enquiry)" className={input} />
          <label className="block text-[11px] text-slate-600">When the message contains (leave empty to answer every message)
            <input value={edit.keyword} onChange={(e) => setEdit({ ...edit, keyword: e.target.value })} placeholder="e.g. price" className={`${input} mt-0.5`} />
          </label>
          <label className="block text-[11px] text-slate-600">Reply with
            <textarea value={edit.replyText} onChange={(e) => setEdit({ ...edit, replyText: e.target.value })} rows={4} className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
          </label>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <label className="flex items-center gap-1">Do not repeat in the same chat for
              <select value={edit.cooldownMinutes} onChange={(e) => setEdit({ ...edit, cooldownMinutes: Number(e.target.value) })} className="h-7 rounded border border-slate-200 px-1">{[1, 10, 60, 240, 1440].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select>
            </label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={edit.includeGroups} onChange={(e) => setEdit({ ...edit, includeGroups: e.target.checked })} />Also in groups</label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={edit.enabled} onChange={(e) => setEdit({ ...edit, enabled: e.target.checked })} />On</label>
          </div>
          <div className="flex gap-2"><button onClick={() => void save()} disabled={!edit.name.trim() || !edit.replyText.trim()} className={`${btn} bg-emerald-600 text-white`}>Save</button><button onClick={() => setEdit(null)} className={`${btn} border border-slate-200 text-slate-600`}>Cancel</button></div>
          <p className="text-[11px] text-slate-500">One word or phrase per auto-reply. For "price" and "rate", make two auto-replies.</p>
        </div>
      )}
      {loading && <div className="p-4 text-center text-slate-400"><Loader2 size={15} className="inline animate-spin" /></div>}
      {!loading && !rules.length && !edit && <div className="p-4 text-center text-xs text-slate-400">No auto-replies yet.</div>}
      <div className="divide-y divide-slate-100">
        {rules.map((r) => (
          <div key={r.id} className="py-2 flex items-start gap-2">
            <label className="mt-0.5"><input type="checkbox" checked={r.enabled} disabled={!canEdit} onChange={() => void toggle(r)} title={r.enabled ? 'On' : 'Off'} /></label>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-800">{r.name} <span className="text-[11px] font-normal text-slate-500">· {keywordOf(r) ? `when the message contains "${keywordOf(r)}"` : 'every message'}{groupsOf(r) ? ', groups too' : ''}</span></div>
              <div className="text-xs text-slate-600 whitespace-pre-wrap line-clamp-3">{r.replyText}</div>
            </div>
            {canEdit && <button onClick={() => setEdit({ id: r.id, name: r.name, keyword: keywordOf(r), replyText: r.replyText, cooldownMinutes: Math.max(1, Math.round((r.cooldownSeconds || 3600) / 60)), includeGroups: groupsOf(r), enabled: r.enabled })} className="text-xs font-semibold text-emerald-700">Edit</button>}
            {canEdit && <button onClick={() => void remove(r)} className="p-1 text-rose-500" aria-label="Delete"><Trash2 size={14} /></button>}
          </div>
        ))}
      </div>
      {err && <p className="text-xs text-rose-600">{err}</p>}
      <p className="text-[11px] text-slate-400 flex items-center gap-1"><Copy size={11} />Auto-replies never answer your own messages or messages older than 5 minutes.</p>
    </div>
  );
}
