// "WhatsApp" button next to a document preview: sends that PDF to a customer from the
// company's linked WhatsApp number (see the WhatsApp menu).

import { useState } from 'react';
import { Loader2, MessageCircle, Send, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { sendWhatsAppDocument } from '@/lib/whatsapp';

export function WhatsAppSendButton({ getPdf, getPhone, defaultPhone = '', defaultCaption = '', className = '' }: {
  getPdf: () => Promise<{ blob: Blob; filename: string } | null>;
  /** Looks up the customer's number when the box opens (e.g. from the company library). */
  getPhone?: () => Promise<string>;
  defaultPhone?: string;
  defaultCaption?: string;
  className?: string;
}) {
  const { company, canDo } = useAuth();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(defaultPhone);
  const [caption, setCaption] = useState(defaultCaption);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!canDo('whatsapp', 'create')) return null;

  const send = async () => {
    if (to.replace(/\D/g, '').length < 10) { setMsg({ ok: false, text: 'Type the customer\'s WhatsApp number (10 digits).' }); return; }
    setBusy(true); setMsg(null);
    try {
      const pdf = await getPdf();
      if (!pdf) throw new Error('The document could not be made.');
      await sendWhatsAppDocument(company?.id, to, pdf.blob, pdf.filename, caption.trim());
      setMsg({ ok: true, text: 'Sent on WhatsApp.' });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  };

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); setTo(defaultPhone || to); setCaption(defaultCaption || caption); setMsg(null); if (getPhone && !(defaultPhone || to)) void getPhone().then((p) => { if (p) setTo((cur) => cur || p); }).catch(() => {}); }} title="Send this document on WhatsApp"
        className={`inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 ${className}`}>
        <MessageCircle size={13} /> WhatsApp
      </button>
      {open && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setOpen(false); }}>
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="flex items-center gap-2 font-bold text-slate-800"><MessageCircle size={16} className="text-emerald-600" /> Send on WhatsApp</div>
              <button type="button" disabled={busy} onClick={() => setOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="Close"><X size={16} /></button>
            </div>
            <div className="space-y-3 px-4 py-4">
              <label className="block text-xs font-semibold text-slate-600">Customer's WhatsApp number
                <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="98765 43210" autoFocus className="mt-1 w-full h-10 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-800 focus:border-emerald-500 focus:outline-none" />
              </label>
              <label className="block text-xs font-semibold text-slate-600">Message with the document (optional)
                <textarea value={caption} onChange={(e) => setCaption(e.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
              </label>
              {msg && <p className={`text-xs ${msg.ok ? 'text-emerald-700' : 'text-rose-600'}`}>{msg.text}</p>}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-4 py-3">
              <button type="button" disabled={busy} onClick={() => setOpen(false)} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700">Close</button>
              <button type="button" disabled={busy} onClick={() => void send()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-sm font-bold text-white disabled:opacity-60">
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
