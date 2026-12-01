// WhatsApp → Chats: chat list (filters, message search, chat actions) and the chat thread
// (media, replies, reactions, polls, locations, contact cards, ticks, message actions, composer).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, ArrowLeft, BarChart3, Check, CheckCheck, Clock, Contact as ContactIcon, Copy, CornerUpLeft, Download, FileText, Forward, Image as ImageIcon,
  Info, Loader2, MapPin, Mic, MoreVertical, Pencil, Pin, Plus, RefreshCw, Search, Send, Smile, Star, Trash2, Users, VolumeX, X,
} from 'lucide-react';
import {
  sendWhatsAppFile, waApi, waChatId, waDo, waMediaUrl, waPhone,
  type WaChat, type WaMessage,
} from '@/lib/whatsapp';

const fmtTime = (ts: number) => {
  if (!ts) return '';
  const d = new Date(ts > 1e12 ? ts : ts * 1000);
  return new Date().toDateString() === d.toDateString()
    ? d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
};
const fullTime = (ts: number) => (ts ? new Date(ts > 1e12 ? ts : ts * 1000).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const QUICK_EMOJI = ['👍', '❤️', '😂', '😮', '🙏', '✅'];
const useVisible = () => {
  const [v, setV] = useState(() => typeof document === 'undefined' || !document.hidden);
  useEffect(() => { const f = () => setV(!document.hidden); document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, []);
  return v;
};
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Can { send: boolean; admin: boolean }

export function WaChats({ companyId, can, openChatId, onOpened }: { companyId: string | null; can: Can; openChatId?: string; onOpened?: () => void }) {
  const [chats, setChats] = useState<WaChat[]>([]);
  const [labels, setLabels] = useState<{ id: string; name: string; hexColor?: string }[]>([]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'unread' | 'groups' | 'archived'>('all');
  const [active, setActive] = useState<WaChat | null>(null);
  const [newTo, setNewTo] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [hits, setHits] = useState<{ chatId: string; snippet?: string; body: string; timestamp: number }[] | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const visible = useVisible();

  const load = useCallback(async () => {
    try { const j = await waApi<{ chats: WaChat[] }>(companyId, 'chats'); setChats(j.chats); setErr(''); }
    catch (e) { setErr(errText(e)); }
    finally { setLoading(false); }
  }, [companyId]);
  useEffect(() => {
    void load();
    if (!visible) return;
    const t = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(t);
  }, [load, visible]);
  useEffect(() => { void waDo<{ id: string; name: string; hexColor?: string }[]>(companyId, 'view', 'labels.list').then((l) => setLabels(Array.isArray(l) ? l : [])).catch(() => setLabels([])); }, [companyId]);

  // another tab asked to open a chat (Contacts → Message)
  useEffect(() => {
    if (!openChatId) return;
    setActive(chats.find((c) => c.id === openChatId) || { id: openChatId, name: waPhone(openChatId), isGroup: openChatId.endsWith('@g.us'), unreadCount: 0, timestamp: 0 });
    onOpened?.();
  }, [openChatId]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return chats
      .filter((c) => (filter === 'archived' ? c.archived : !c.archived))
      .filter((c) => filter !== 'unread' || c.unreadCount > 0)
      .filter((c) => filter !== 'groups' || c.isGroup)
      .filter((c) => !s || `${c.name} ${c.id}`.toLowerCase().includes(s))
      .sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.timestamp - a.timestamp));
  }, [chats, q, filter]);

  const searchMessages = async () => {
    if (q.trim().length < 2) { setErr('Type at least 2 letters to search messages.'); return; }
    try { const j = await waApi<{ hits: { chatId: string; snippet?: string; body: string; timestamp: number }[] }>(companyId, 'search', { query: { q: q.trim() } }); setHits(j.hits); setErr(''); }
    catch (e) { setErr(errText(e)); }
  };

  const startNew = () => {
    const d = newTo.replace(/\D/g, '');
    if (d.length < 10) { setErr('Type a 10-digit mobile number.'); return; }
    const id = waChatId(newTo);
    setActive(chats.find((c) => c.id === id) || { id, name: waPhone(id), isGroup: false, unreadCount: 0, timestamp: 0 });
    setNewTo('');
  };

  const chatAction = async (c: WaChat, action: string, params: Record<string, unknown> = {}, perm: 'create' | 'approve' = 'create') => {
    setMenu(null);
    try { await waDo(companyId, perm, action, { chatId: c.id, ...params }); await load(); }
    catch (e) { setErr(errText(e)); }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden grid grid-cols-1 md:grid-cols-[340px_1fr] h-[calc(100dvh-230px)] min-h-[520px]">
      {/* chat list */}
      <div className={`border-r border-slate-100 flex flex-col min-h-0 ${active ? 'hidden md:flex' : 'flex'}`}>
        <div className="p-2 space-y-2 border-b border-slate-100">
          <div className="flex gap-1">
            <div className="relative flex-1"><Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => { setQ(e.target.value); setHits(null); }} onKeyDown={(e) => { if (e.key === 'Enter') void searchMessages(); }} placeholder="Search chats (Enter = search messages)" className="w-full h-8 rounded-lg border border-slate-200 pl-7 pr-2 text-xs" />
            </div>
            <button onClick={() => void load()} className="h-8 w-8 rounded-lg border border-slate-200 text-slate-500 flex items-center justify-center" aria-label="Refresh"><RefreshCw size={13} /></button>
          </div>
          <div className="flex gap-1">
            {(['all', 'unread', 'groups', 'archived'] as const).map((f) => (
              <button key={f} onClick={() => { setFilter(f); setHits(null); }} className={`h-6 px-2 rounded-full text-[11px] font-semibold ${filter === f ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{f[0].toUpperCase() + f.slice(1)}</button>
            ))}
          </div>
          {can.send && (
            <div className="flex gap-1">
              <input value={newTo} onChange={(e) => setNewTo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') startNew(); }} placeholder="New chat: mobile number" className="flex-1 h-8 rounded-lg border border-slate-200 px-2 text-xs" />
              <button onClick={startNew} className="h-8 px-2 rounded-lg bg-emerald-600 text-white" aria-label="Start chat"><Plus size={14} /></button>
            </div>
          )}
          {err && <div className="text-[11px] text-rose-600">{err}</div>}
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-slate-50">
          {hits && (
            <div className="p-2 bg-amber-50/60">
              <div className="flex items-center text-[11px] font-semibold text-slate-600 mb-1">Messages matching "{q}" ({hits.length})<button onClick={() => setHits(null)} className="ml-auto text-slate-400"><X size={12} /></button></div>
              {!hits.length && <div className="text-[11px] text-slate-400">No messages found.</div>}
              {hits.map((h, i) => (
                <button key={i} onClick={() => setActive(chats.find((c) => c.id === h.chatId) || { id: h.chatId, name: waPhone(h.chatId), isGroup: h.chatId.endsWith('@g.us'), unreadCount: 0, timestamp: 0 })} className="w-full text-left rounded-lg px-2 py-1 hover:bg-white">
                  <div className="text-[11px] font-semibold text-slate-700">{chats.find((c) => c.id === h.chatId)?.name || waPhone(h.chatId)} · <span className="font-normal text-slate-400">{fmtTime(h.timestamp)}</span></div>
                  <div className="text-[11px] text-slate-600 line-clamp-2">{(h.snippet || h.body || '').replace(/<\/?[^>]+>/g, '')}</div>
                </button>
              ))}
            </div>
          )}
          {loading && <div className="p-6 text-center text-slate-400"><Loader2 size={16} className="inline animate-spin" /></div>}
          {!loading && !shown.length && <div className="p-6 text-center text-xs text-slate-400">No chats here.</div>}
          {shown.map((c) => (
            <div key={c.id} className={`relative group flex items-center ${active?.id === c.id ? 'bg-emerald-50/60' : 'hover:bg-slate-50'}`}>
              <button onClick={() => setActive(c)} className="flex-1 min-w-0 text-left px-3 py-2 flex items-center gap-2">
                <div className="w-9 h-9 shrink-0 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-xs font-bold">{c.isGroup ? <Users size={15} /> : (c.name || '?').slice(0, 1).toUpperCase()}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span className="truncate text-sm font-semibold text-slate-800">{c.name || waPhone(c.id)}</span>
                    {c.pinned && <Pin size={10} className="text-slate-400 shrink-0" />}
                    {c.muted && <VolumeX size={10} className="text-slate-400 shrink-0" />}
                    <span className="ml-auto text-[10px] text-slate-400 shrink-0">{fmtTime(c.timestamp)}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="truncate text-[11px] text-slate-500">{c.lastMessage || (c.lastMessageType && c.lastMessageType !== 'text' ? `[${c.lastMessageType}]` : '')}</span>
                    {c.unreadCount > 0 && <span className="ml-auto shrink-0 rounded-full bg-emerald-600 px-1.5 text-[10px] font-bold text-white">{c.unreadCount}</span>}
                  </div>
                </div>
              </button>
              {can.send && <button onClick={() => setMenu(menu === c.id ? null : c.id)} className="p-1.5 mr-1 text-slate-400 opacity-0 group-hover:opacity-100 focus:opacity-100" aria-label="Chat options"><MoreVertical size={14} /></button>}
              {menu === c.id && (
                <div className="absolute right-2 top-9 z-20 w-48 rounded-lg border border-slate-200 bg-white py-1 shadow-xl text-xs">
                  <MenuItem icon={Pin} label={c.pinned ? 'Unpin chat' : 'Pin chat'} onClick={() => void chatAction(c, 'chat.pin', { pin: !c.pinned })} />
                  <MenuItem icon={Archive} label={c.archived ? 'Unarchive' : 'Archive'} onClick={() => void chatAction(c, 'chat.archive', { archive: !c.archived })} />
                  {c.muted
                    ? <MenuItem icon={VolumeX} label="Unmute" onClick={() => void chatAction(c, 'chat.mute', { muteUntil: null })} />
                    : <>
                        <MenuItem icon={VolumeX} label="Mute 8 hours" onClick={() => void chatAction(c, 'chat.mute', { muteUntil: Date.now() + 8 * 3600e3 })} />
                        <MenuItem icon={VolumeX} label="Mute 1 week" onClick={() => void chatAction(c, 'chat.mute', { muteUntil: Date.now() + 7 * 86400e3 })} />
                        <MenuItem icon={VolumeX} label="Mute always" onClick={() => void chatAction(c, 'chat.mute', { muteUntil: Number.MAX_SAFE_INTEGER })} />
                      </>}
                  <MenuItem icon={Info} label="Mark as unread" onClick={() => void chatAction(c, 'chat.unread')} />
                  {labels.map((l) => <MenuItem key={l.id} icon={Star} label={`Label: ${l.name}`} onClick={() => void chatAction(c, 'labels.add', { labelId: l.id })} />)}
                  {can.admin && !c.isGroup && <MenuItem icon={X} label="Block contact" danger onClick={() => { if (confirm(`Block ${c.name || waPhone(c.id)}?`)) void chatAction(c, 'contacts.block', {}, 'approve'); }} />}
                  {can.admin && <MenuItem icon={Trash2} label="Clear messages" danger onClick={() => { if (confirm('Clear all messages in this chat?')) void chatAction(c, 'chat.clear', {}, 'approve'); }} />}
                  {can.admin && <MenuItem icon={Trash2} label="Delete chat" danger onClick={() => { if (confirm('Delete this chat from the list?')) void chatAction(c, 'chat.delete', {}, 'approve'); }} />}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* thread */}
      <div className={`min-h-0 ${active ? 'flex' : 'hidden md:flex'} flex-col`}>
        {active
          ? <ChatThread key={active.id} companyId={companyId} chat={active} can={can} chats={chats} onBack={() => setActive(null)} onChanged={load} />
          : <div className="m-auto text-sm text-slate-400">Choose a chat</div>}
      </div>
    </div>
  );
}

function MenuItem({ icon: Icon, label, onClick, danger }: { icon: typeof Pin; label: string; onClick: () => void; danger?: boolean }) {
  return <button onClick={onClick} className={`w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-50 ${danger ? 'text-rose-600' : 'text-slate-700'}`}><Icon size={13} />{label}</button>;
}

// ---------------------------------------------------------------- the thread
function ChatThread({ companyId, chat, can, chats, onBack, onChanged }: { companyId: string | null; chat: WaChat; can: Can; chats: WaChat[]; onBack: () => void; onChanged: () => void }) {
  const [msgs, setMsgs] = useState<WaMessage[]>([]);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<WaMessage | null>(null);
  const [editing, setEditing] = useState<WaMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [attach, setAttach] = useState(false);
  const [panel, setPanel] = useState<'' | 'location' | 'contact' | 'poll'>('');
  const [info, setInfo] = useState<{ msg: WaMessage; data: any } | null>(null);
  const [forwarding, setForwarding] = useState<WaMessage | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const voiceRef = useRef<HTMLInputElement>(null);
  const lastTyping = useRef(0);
  const visible = useVisible();

  const lastIncoming = useRef('');
  const load = useCallback(async (markRead = true) => {
    try {
      const j = await waApi<{ messages: WaMessage[] }>(companyId, 'messages', { query: { chatId: chat.id, markRead: markRead ? '1' : '0' } });
      const sorted = [...j.messages].sort((a, b) => a.timestamp - b.timestamp);
      // a new message from them: mark the chat read on the next refresh
      const inc = [...sorted].reverse().find((m) => !m.fromMe)?.id || '';
      if (inc && inc !== lastIncoming.current) { if (lastIncoming.current) void waApi(companyId, 'messages', { query: { chatId: chat.id, limit: '1', markRead: '1' } }).catch(() => {}); lastIncoming.current = inc; }
      setMsgs(sorted); setErr('');
    } catch (e) { setErr(errText(e)); }
    finally { setLoading(false); }
  }, [companyId, chat.id]);
  useEffect(() => {
    void load(true);
    if (!visible) return;
    const t = window.setInterval(() => void load(false), 4000);   // new messages show within ~4 seconds
    return () => window.clearInterval(t);
  }, [load, visible]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs.length]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr('');
    try { await fn(); await load(false); onChanged(); return true; }
    catch (e) { setErr(errText(e)); return false; }
    finally { setBusy(false); }
  };
  const act = (perm: 'view' | 'create' | 'approve', action: string, params: Record<string, unknown>) => run(() => waDo(companyId, perm, action, { chatId: chat.id, ...params }));

  const send = async () => {
    const t = text.trim(); if (!t) return;
    let ok: boolean;
    if (editing) ok = await act('create', 'message.edit', { messageId: editing.id, text: t });
    else if (replyTo) ok = await act('create', 'message.reply', { messageId: replyTo.id, text: t });
    else ok = await run(() => waApi(companyId, 'send', { method: 'POST', body: { to: chat.id, text: t } }));
    if (ok) { setText(''); setReplyTo(null); setEditing(null); }
  };
  const typing = () => {
    if (!can.send || Date.now() - lastTyping.current < 4000) return;
    lastTyping.current = Date.now();
    void waDo(companyId, 'create', 'chat.typing', { chatId: chat.id, state: 'typing' }).catch(() => {});
  };
  const sendFile = async (f: File | undefined, voice = false) => {
    setAttach(false);
    if (!f) return;
    if (f.size > 3 * 1024 * 1024) { setErr('The file is too large to send from here (3 MB at most).'); return; }
    const ok = await run(() => sendWhatsAppFile(companyId, chat.id, f, text.trim(), voice));
    if (ok) setText('');
    if (fileRef.current) fileRef.current.value = '';
    if (voiceRef.current) voiceRef.current.value = '';
  };

  return (
    <>
      <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-100">
        <button onClick={onBack} className="md:hidden p-1 text-slate-500" aria-label="Back"><ArrowLeft size={16} /></button>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold text-slate-800 truncate">{chat.name || waPhone(chat.id)}</div>
          <div className="text-[11px] text-slate-500">{chat.isGroup ? 'Group' : waPhone(chat.id)}</div>
        </div>
        <button onClick={() => void load(true)} className="p-1.5 text-slate-400 hover:text-slate-600" aria-label="Refresh"><RefreshCw size={14} /></button>
      </div>

      <div className="flex-1 overflow-y-auto bg-[#efeae2] px-3 py-2 space-y-1.5" onClick={() => setAttach(false)}>
        {loading && <div className="p-6 text-center text-slate-500"><Loader2 size={16} className="inline animate-spin" /></div>}
        {!loading && !msgs.length && <div className="p-6 text-center text-xs text-slate-500">No messages yet. Say hello.</div>}
        {msgs.map((m) => (
          <Bubble key={m.id} m={m} chat={chat} companyId={companyId} can={can}
            onReply={() => { setReplyTo(m); setEditing(null); }}
            onEdit={() => { setEditing(m); setReplyTo(null); setText(m.body); }}
            onReact={(emoji) => void act('create', 'message.react', { messageId: m.id, emoji })}
            onForward={() => setForwarding(m)}
            onDelete={(everyone) => { if (confirm(everyone ? 'Delete this message for everyone?' : 'Delete this message for you?')) void act('create', 'message.delete', { messageId: m.id, forEveryone: everyone }); }}
            onPin={(pin) => void act('create', pin ? 'message.pin' : 'message.unpin', { messageId: m.id })}
            onStar={() => void act('create', 'message.star', { messageId: m.id, star: true })}
            onInfo={async () => { try { setInfo({ msg: m, data: await waDo(companyId, 'view', 'message.receipts', { chatId: chat.id, messageId: m.id }) }); } catch (e) { setErr(errText(e)); } }}
            onVote={(opt) => void act('create', 'message.vote', { messageId: m.id, options: [opt] })}
          />
        ))}
        <div ref={end} />
      </div>

      {err && <div className="px-3 py-1 text-[11px] text-rose-600 bg-rose-50">{err}</div>}

      {can.send ? (
        <div className="border-t border-slate-100">
          {(replyTo || editing) && (
            <div className="mx-2 mt-2 flex items-start gap-2 rounded-lg border-l-4 border-emerald-500 bg-slate-50 px-2 py-1">
              <div className="min-w-0 flex-1 text-[11px]"><div className="font-semibold text-emerald-700">{editing ? 'Editing your message' : `Replying to ${replyTo!.fromMe ? 'yourself' : chat.name || 'them'}`}</div><div className="truncate text-slate-600">{(editing || replyTo)!.body || `[${(editing || replyTo)!.type}]`}</div></div>
              <button onClick={() => { setReplyTo(null); setEditing(null); if (editing) setText(''); }} className="text-slate-400"><X size={13} /></button>
            </div>
          )}
          {panel && <ExtraSend kind={panel} onClose={() => setPanel('')} onSend={async (action, params) => { if (await act('create', action, params)) setPanel(''); }} />}
          <div className="relative flex items-end gap-1.5 p-2">
            <input ref={fileRef} type="file" className="hidden" onChange={(e) => void sendFile(e.target.files?.[0])} />
            <input ref={voiceRef} type="file" accept="audio/*" className="hidden" onChange={(e) => void sendFile(e.target.files?.[0], true)} />
            <button disabled={busy} onClick={(e) => { e.stopPropagation(); setAttach((v) => !v); }} className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 text-slate-600 flex items-center justify-center disabled:opacity-60" aria-label="Attach"><Plus size={16} /></button>
            {attach && (
              <div className="absolute bottom-12 left-2 z-20 w-52 rounded-lg border border-slate-200 bg-white py-1 shadow-xl text-xs">
                <MenuItem icon={ImageIcon} label="Photo, video or file" onClick={() => fileRef.current?.click()} />
                <MenuItem icon={Mic} label="Voice note (audio file)" onClick={() => voiceRef.current?.click()} />
                <MenuItem icon={MapPin} label="Location" onClick={() => { setAttach(false); setPanel('location'); }} />
                <MenuItem icon={ContactIcon} label="Contact card" onClick={() => { setAttach(false); setPanel('contact'); }} />
                <MenuItem icon={BarChart3} label="Poll" onClick={() => { setAttach(false); setPanel('poll'); }} />
              </div>
            )}
            <textarea value={text} onChange={(e) => { setText(e.target.value); typing(); }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} rows={1} placeholder={editing ? 'Edit the message' : 'Type a message (it becomes the caption when you attach a file)'} className="flex-1 max-h-32 min-h-9 rounded-lg border border-slate-200 px-2 py-2 text-sm resize-none" />
            <button disabled={busy || !text.trim()} onClick={() => void send()} className="h-9 w-9 shrink-0 rounded-lg bg-emerald-600 text-white flex items-center justify-center disabled:opacity-60" aria-label="Send">{busy ? <Loader2 size={15} className="animate-spin" /> : editing ? <Check size={15} /> : <Send size={15} />}</button>
          </div>
        </div>
      ) : <div className="p-2 text-center text-[11px] text-slate-400 border-t border-slate-100">You can read chats. Sending needs permission from your Company Admin.</div>}

      {info && (
        <Popup title="Message info" onClose={() => setInfo(null)}>
          <div className="text-xs text-slate-600 mb-2 line-clamp-3">{info.msg.body || `[${info.msg.type}]`}</div>
          {(['read', 'played', 'delivery'] as const).map((k) => (
            <div key={k} className="mb-2">
              <div className="text-[11px] font-bold uppercase text-slate-500">{k === 'delivery' ? 'Delivered' : k === 'read' ? 'Read' : 'Played'}</div>
              {((info.data?.[k] || []) as { participant: string; timestamp: number }[]).map((r) => <div key={r.participant} className="text-xs text-slate-700">{waPhone(r.participant)} · {fullTime(r.timestamp)}</div>)}
              {!(info.data?.[k] || []).length && <div className="text-xs text-slate-400">—</div>}
            </div>
          ))}
        </Popup>
      )}
      {forwarding && (
        <ForwardPicker chats={chats} onClose={() => setForwarding(null)} onPick={async (to) => { if (await act('create', 'message.forward', { messageId: forwarding.id, toChatId: to })) setForwarding(null); }} />
      )}
    </>
  );
}

// ---------------------------------------------------------------- one message
function Bubble({ m, chat, companyId, can, onReply, onEdit, onReact, onForward, onDelete, onPin, onStar, onInfo, onVote }: {
  m: WaMessage; chat: WaChat; companyId: string | null; can: Can;
  onReply: () => void; onEdit: () => void; onReact: (emoji: string) => void; onForward: () => void; onDelete: (everyone: boolean) => void;
  onPin: (pin: boolean) => void; onStar: () => void; onInfo: () => void; onVote: (opt: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [emojis, setEmojis] = useState(false);
  return (
    <div className={`group flex ${m.fromMe ? 'justify-end' : 'justify-start'}`}>
      <div className={`relative max-w-[78%] rounded-lg px-2.5 py-1.5 text-sm shadow-sm ${m.fromMe ? 'bg-[#d9fdd3]' : 'bg-white'}`}>
        {chat.isGroup && !m.fromMe && (m.author || m.senderPhone) && <div className="text-[11px] font-semibold text-emerald-700">{waPhone(m.author || m.senderPhone || '')}</div>}
        {m.isForwarded && <div className="text-[10px] italic text-slate-500 flex items-center gap-1"><Forward size={10} />Forwarded</div>}
        {m.quoted && <div className="mb-1 rounded border-l-4 border-emerald-500 bg-black/5 px-2 py-0.5 text-[11px] text-slate-600 line-clamp-2">{m.quoted.body || 'Message'}</div>}
        {m.hasMedia && <Media m={m} chatId={chat.id} companyId={companyId} />}
        {m.location && (
          <a href={m.location.url || `https://maps.google.com/?q=${m.location.latitude},${m.location.longitude}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-emerald-700 underline text-xs"><MapPin size={13} />{m.location.description || m.location.address || `${m.location.latitude}, ${m.location.longitude}`}</a>
        )}
        {m.poll && (
          <div className="space-y-1">
            <div className="font-semibold text-slate-800 flex items-center gap-1"><BarChart3 size={13} />{m.poll.name}</div>
            {m.poll.options.map((o) => <button key={o} disabled={!can.send} onClick={() => onVote(o)} className="block w-full rounded border border-slate-200 bg-white/70 px-2 py-1 text-left text-xs hover:bg-white disabled:cursor-default">{o}</button>)}
          </div>
        )}
        {m.type === 'contact' && !m.body && <div className="flex items-center gap-1 text-xs text-slate-700"><ContactIcon size={13} />Contact card</div>}
        {m.body && <div className="whitespace-pre-wrap break-words text-slate-800">{m.body}</div>}
        {!m.body && !m.hasMedia && !m.location && !m.poll && m.type !== 'contact' && <div className="text-[11px] italic text-slate-500">[{m.type}]</div>}
        <div className="flex items-center justify-end gap-1 text-[10px] text-slate-500">
          {fmtTime(m.timestamp)}
          {m.fromMe && <Ticks status={m.status} />}
        </div>
        {(can.send || m.fromMe) && (
          <button onClick={() => setOpen((v) => !v)} className={`absolute top-0.5 ${m.fromMe ? '-left-6' : '-right-6'} p-1 rounded-full bg-white/80 text-slate-500 opacity-0 group-hover:opacity-100 focus:opacity-100 shadow-sm`} aria-label="Message options"><MoreVertical size={12} /></button>
        )}
        {open && (
          <div className={`absolute z-20 top-6 ${m.fromMe ? 'right-0' : 'left-0'} w-44 rounded-lg border border-slate-200 bg-white py-1 shadow-xl text-xs`} onMouseLeave={() => { setOpen(false); setEmojis(false); }}>
            {can.send && <MenuItem icon={CornerUpLeft} label="Reply" onClick={() => { setOpen(false); onReply(); }} />}
            {can.send && <MenuItem icon={Smile} label="React" onClick={() => setEmojis((v) => !v)} />}
            {emojis && <div className="flex gap-1 px-2 py-1">{QUICK_EMOJI.map((e) => <button key={e} onClick={() => { setOpen(false); setEmojis(false); onReact(e); }} className="text-base hover:scale-125">{e}</button>)}</div>}
            {can.send && <MenuItem icon={Forward} label="Forward" onClick={() => { setOpen(false); onForward(); }} />}
            <MenuItem icon={Copy} label="Copy text" onClick={() => { setOpen(false); void navigator.clipboard.writeText(m.body || ''); }} />
            {can.send && m.fromMe && m.type === 'text' && <MenuItem icon={Pencil} label="Edit" onClick={() => { setOpen(false); onEdit(); }} />}
            {can.send && <MenuItem icon={Pin} label="Pin" onClick={() => { setOpen(false); onPin(true); }} />}
            {can.send && <MenuItem icon={Pin} label="Unpin" onClick={() => { setOpen(false); onPin(false); }} />}
            {can.send && <MenuItem icon={Star} label="Star" onClick={() => { setOpen(false); onStar(); }} />}
            {m.fromMe && <MenuItem icon={Info} label="Info (read by)" onClick={() => { setOpen(false); onInfo(); }} />}
            {can.send && <MenuItem icon={Trash2} label="Delete for me" danger onClick={() => { setOpen(false); onDelete(false); }} />}
            {can.send && m.fromMe && <MenuItem icon={Trash2} label="Delete for everyone" danger onClick={() => { setOpen(false); onDelete(true); }} />}
          </div>
        )}
      </div>
    </div>
  );
}

function Ticks({ status }: { status: WaMessage['status'] }) {
  if (status === 'read') return <CheckCheck size={13} className="text-sky-500" aria-label="Read" />;
  if (status === 'delivered') return <CheckCheck size={13} className="text-slate-400" aria-label="Delivered" />;
  if (status === 'sent') return <Check size={13} className="text-slate-400" aria-label="Sent" />;
  if (status === 'failed') return <span className="text-rose-600 font-bold" title="Not sent">!</span>;
  if (status === 'pending') return <Clock size={11} className="text-slate-400" aria-label="Sending" />;
  return null;
}

// photo / sticker / video / voice note / document of a message
function Media({ m, chatId, companyId }: { m: WaMessage; chatId: string; companyId: string | null }) {
  const inline = m.mediaData ? `data:${m.mimetype || 'application/octet-stream'};base64,${m.mediaData}` : '';
  const [url, setUrl] = useState(inline);
  const [state, setState] = useState<'' | 'loading' | 'error'>('');
  const kind = /^image\//.test(m.mimetype) || m.type === 'image' || m.type === 'sticker' ? 'image'
    : /^video\//.test(m.mimetype) || m.type === 'video' ? 'video'
    : /^audio\//.test(m.mimetype) || m.type === 'audio' || m.type === 'voice' ? 'audio' : 'file';
  const fetchIt = async () => {
    if (url || state === 'loading') return url;
    setState('loading');
    try { const u = await waMediaUrl(companyId, chatId, m.id); setUrl(u); setState(''); return u; }
    catch { setState('error'); return ''; }
  };
  // photos and stickers load by themselves; video, audio and files on a tap
  useEffect(() => { if (kind === 'image' && !inline) void fetchIt(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (url && url.startsWith('blob:')) URL.revokeObjectURL(url); }, [url]);

  if (state === 'error') return <div className="text-[11px] italic text-slate-500">[{m.filename || m.type} · not available]</div>;
  if (kind === 'image') return url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={m.filename || 'photo'} className={`rounded-md mb-1 ${m.type === 'sticker' ? 'w-28' : 'max-h-72'}`} /></a> : <div className="w-48 h-32 rounded-md bg-slate-200/60 flex items-center justify-center mb-1"><Loader2 size={16} className="animate-spin text-slate-400" /></div>;
  if (url && kind === 'video') return <video src={url} controls className="max-h-72 rounded-md mb-1" />;
  if (url && kind === 'audio') return <audio src={url} controls className="h-10 mb-1" />;
  return (
    <button onClick={async () => { const u = await fetchIt(); if (u && kind === 'file') { const a = document.createElement('a'); a.href = u; a.download = m.filename || 'file'; a.click(); } }}
      className="mb-1 flex items-center gap-2 rounded-md bg-black/5 px-2 py-1.5 text-xs text-slate-700 hover:bg-black/10">
      {state === 'loading' ? <Loader2 size={14} className="animate-spin" /> : kind === 'audio' ? <Mic size={14} /> : kind === 'video' ? <ImageIcon size={14} /> : <FileText size={14} />}
      <span className="truncate max-w-[200px]">{m.filename || (kind === 'audio' ? 'Voice note' : kind === 'video' ? 'Video' : 'Document')}</span>
      {kind === 'file' && <Download size={12} />}
    </button>
  );
}

// ---------------------------------------------------------------- location / contact / poll
function ExtraSend({ kind, onClose, onSend }: { kind: 'location' | 'contact' | 'poll'; onClose: () => void; onSend: (action: string, params: Record<string, unknown>) => Promise<void> }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [opts, setOpts] = useState(['', '']);
  const [multi, setMulti] = useState(false);
  const [locBusy, setLocBusy] = useState(false);
  const input = 'h-8 w-full rounded-lg border border-slate-200 px-2 text-xs';
  return (
    <div className="mx-2 mt-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-2 space-y-1.5">
      <div className="flex items-center text-xs font-bold text-slate-700">{kind === 'location' ? 'Send a location' : kind === 'contact' ? 'Send a contact card' : 'Send a poll'}<button onClick={onClose} className="ml-auto text-slate-400"><X size={13} /></button></div>
      {kind === 'location' && (
        <>
          <div className="flex gap-1">
            <input value={a} onChange={(e) => setA(e.target.value)} placeholder="Latitude (e.g. 11.0168)" className={input} />
            <input value={b} onChange={(e) => setB(e.target.value)} placeholder="Longitude (e.g. 76.9558)" className={input} />
          </div>
          <button disabled={locBusy} onClick={() => { setLocBusy(true); navigator.geolocation?.getCurrentPosition((p) => { setA(p.coords.latitude.toFixed(6)); setB(p.coords.longitude.toFixed(6)); setLocBusy(false); }, () => setLocBusy(false)); }} className="text-[11px] font-semibold text-emerald-700 underline">{locBusy ? 'Finding…' : 'Use my current location'}</button>
          <button onClick={() => void onSend('send.location', { latitude: Number(a), longitude: Number(b) })} disabled={!a || !b} className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold disabled:opacity-60">Send location</button>
        </>
      )}
      {kind === 'contact' && (
        <>
          <input value={a} onChange={(e) => setA(e.target.value)} placeholder="Name" className={input} />
          <input value={b} onChange={(e) => setB(e.target.value)} placeholder="Mobile number" className={input} />
          <button onClick={() => void onSend('send.contact', { contactName: a, contactNumber: b })} disabled={!a || !b} className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold disabled:opacity-60">Send contact</button>
        </>
      )}
      {kind === 'poll' && (
        <>
          <input value={a} onChange={(e) => setA(e.target.value)} placeholder="Question" className={input} />
          {opts.map((o, i) => <input key={i} value={o} onChange={(e) => setOpts(opts.map((x, k) => (k === i ? e.target.value : x)))} placeholder={`Option ${i + 1}`} className={input} />)}
          <div className="flex items-center gap-3">
            {opts.length < 12 && <button onClick={() => setOpts([...opts, ''])} className="text-[11px] font-semibold text-emerald-700">+ Add option</button>}
            <label className="flex items-center gap-1 text-[11px] text-slate-600"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} />Allow several answers</label>
          </div>
          <button onClick={() => void onSend('send.poll', { name: a, options: opts.filter((o) => o.trim()), allowMultipleAnswers: multi })} disabled={!a || opts.filter((o) => o.trim()).length < 2} className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold disabled:opacity-60">Send poll</button>
        </>
      )}
    </div>
  );
}

function ForwardPicker({ chats, onClose, onPick }: { chats: WaChat[]; onClose: () => void; onPick: (chatId: string) => void }) {
  const [q, setQ] = useState('');
  const list = chats.filter((c) => !q.trim() || `${c.name} ${c.id}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 60);
  const typed = q.replace(/\D/g, '').length >= 10 ? waChatId(q) : '';
  return (
    <Popup title="Forward to" onClose={onClose}>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a chat or type a number" autoFocus className="mb-2 h-8 w-full rounded-lg border border-slate-200 px-2 text-xs" />
      {typed && <button onClick={() => onPick(typed)} className="mb-1 w-full rounded-lg bg-emerald-50 px-2 py-1.5 text-left text-xs font-semibold text-emerald-700">Send to {waPhone(typed)}</button>}
      <div className="max-h-72 overflow-y-auto divide-y divide-slate-50">
        {list.map((c) => <button key={c.id} onClick={() => onPick(c.id)} className="w-full px-2 py-1.5 text-left text-xs hover:bg-slate-50">{c.name || waPhone(c.id)}</button>)}
      </div>
    </Popup>
  );
}

export function Popup({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3"><div className="font-bold text-slate-800 text-sm">{title}</div><button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="Close"><X size={16} /></button></div>
        <div className="px-4 py-3">{children}</div>
      </div>
    </div>
  );
}
