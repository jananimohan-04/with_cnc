import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MessageSquare, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import type { CallSession, ChatMessage } from '../types';
import { callTopicForCompany, callTopicForUser } from '../services/chatService';
import { playEndCallTone, playNotificationChime, stopRingtone } from '../services/soundService';
import { isViewingConversation, setOnlineUsers } from '../services/chatPresence';
import { CallOverlay } from './CallOverlay';

type IncomingMsg = ChatMessage & { preview?: string; conversation_name?: string };

/**
 * Incoming BI Chat calls, on every page of the app. A call rings here whether the person is in BI Chat, Sales, Inventory or
 * anywhere else (as long as Argus BI is open). Outgoing calls are still placed and shown from the BI Chat page.
 * New chat messages also arrive here: a chime, an alert card (and a desktop notification when the tab is in the background),
 * except for the chat that is open on screen.
 */
export function CallHost() {
  const { profile, company, companies } = useAuth();
  const navigate = useNavigate();
  const me = profile?.id || '';
  const myName = profile?.full_name || profile?.email?.split('@')[0] || 'Argus User';
  const companyId = company?.id || profile?.company_id || companies?.[0]?.id || '';
  const [call, setCall] = useState<CallSession | null>(null);
  const callRef = useRef<CallSession | null>(null);
  callRef.current = call;
  const [notice, setNotice] = useState<IncomingMsg | null>(null);
  const noticeTimer = useRef<number | null>(null);

  const openChat = (conversationId: string) => {
    sessionStorage.setItem('bi-chat-open', conversationId);
    setNotice(null);
    navigate('/bi-chat');
  };

  // Presence: everyone with the app open is "Online" to their colleagues; "Last seen" is saved about once a minute
  useEffect(() => {
    if (!me || !companyId) return;
    const ch = supabase.channel(`bi_presence_${companyId}`, { config: { presence: { key: me } } });
    ch.on('presence', { event: 'sync' }, () => setOnlineUsers(Object.keys(ch.presenceState())))
      .subscribe((status) => { if (status === 'SUBSCRIBED') void ch.track({ at: new Date().toISOString() }); });
    const touch = () => { void supabase.rpc('bi_chat_touch_seen').then(() => undefined, () => undefined); };
    const onVisible = () => { touch(); };
    touch();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') touch(); }, 60_000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', touch);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', touch);
      void supabase.removeChannel(ch);
      setOnlineUsers([]);
    };
  }, [me, companyId]);

  useEffect(() => {
    if (!me) return;
    const seen = new Set<string>();
    const seenMsgs = new Set<string>();
    const onIncoming = ({ payload }: { payload: CallSession }) => {
      if (!payload?.id || payload.caller_id === me || seen.has(payload.id)) return;
      if (payload.recipient_id && payload.recipient_id !== 'all' && payload.recipient_id !== me) return;
      // already in a call: let this one ring out on the caller's side
      if (callRef.current) return;
      // a call announced long ago (a stale message) is not shown
      if (payload.started_at && Date.now() - new Date(payload.started_at).getTime() > 60_000) return;
      seen.add(payload.id);
      setCall({ ...payload, status: 'ringing' });
    };
    const onCancel = ({ payload }: { payload: { callId?: string } }) => {
      if (payload?.callId && callRef.current?.id === payload.callId) {
        stopRingtone();
        playEndCallTone();
        setCall(null);
      }
    };
    const onMessage = ({ payload }: { payload: IncomingMsg }) => {
      if (!payload?.id || payload.sender_id === me || seenMsgs.has(payload.id)) return;
      seenMsgs.add(payload.id);
      window.dispatchEvent(new CustomEvent('argus:chat-new-message', { detail: payload }));
      if (isViewingConversation(payload.conversation_id)) return;   // already reading this chat
      playNotificationChime();
      const who = payload.sender_name || 'Colleague';
      const text = payload.preview || payload.content || 'New message';
      if (document.visibilityState !== 'visible' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          const n = new Notification(payload.conversation_name ? `${who} · ${payload.conversation_name}` : who, { body: text, tag: `bi-chat-${payload.conversation_id}` });
          n.onclick = () => { window.focus(); openChat(payload.conversation_id); n.close(); };
        } catch { /* not supported */ }
      }
      setNotice(payload);
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
      noticeTimer.current = window.setTimeout(() => setNotice(null), 6000);
    };
    const channels = [
      supabase.channel(callTopicForUser(me)),
      ...(companyId ? [supabase.channel(callTopicForCompany(companyId))] : []),
    ];
    channels.forEach((ch, i) => {
      ch.on('broadcast', { event: 'incoming_call' }, onIncoming as never)
        .on('broadcast', { event: 'cancel_call' }, onCancel as never);
      if (i === 0) ch.on('broadcast', { event: 'new_message' }, onMessage as never);   // messages come on the personal channel
      ch.subscribe();
    });
    return () => {
      for (const ch of channels) void supabase.removeChannel(ch);
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, companyId]);

  return (
    <>
      {notice && (
        <div className="fixed bottom-14 right-4 z-[110] w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white shadow-2xl animate-fade-in print:hidden" role="status">
          <button type="button" onClick={() => openChat(notice.conversation_id)} className="w-full flex items-start gap-2.5 p-3 text-left hover:bg-slate-50 rounded-xl">
            <span className="w-8 h-8 shrink-0 rounded-full bg-gradient-to-tr from-brand-600 to-orange-500 text-white flex items-center justify-center">
              <MessageSquare size={15} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold text-slate-900 truncate">
                {notice.sender_name || 'Colleague'}{notice.conversation_name ? ` · ${notice.conversation_name}` : ''}
              </span>
              <span className="block text-xs text-slate-600 line-clamp-2">{notice.preview || notice.content}</span>
              <span className="block text-[10px] font-semibold text-brand-600 mt-0.5">Open in BI Chat</span>
            </span>
          </button>
          <button type="button" onClick={() => setNotice(null)} className="absolute top-1.5 right-1.5 p-0.5 rounded text-slate-400 hover:text-slate-700" aria-label="Close">
            <X size={13} />
          </button>
        </div>
      )}
      {call && (
        <CallOverlay
          call={call}
          currentUserId={me}
          currentUserName={myName}
          // the caller's side records the call in the chat history (missed / declined / duration)
          onEndCall={() => { stopRingtone(); setCall(null); }}
        />
      )}
    </>
  );
}
