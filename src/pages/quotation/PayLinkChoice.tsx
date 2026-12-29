import { useState, type Dispatch, type SetStateAction } from 'react';
import { IndianRupee, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { API_BASE } from '@/retail/api';
import { addPayLink, removePayLink, type ShareDoc } from '@/lib/shareDoc';

/** "Without payment link" / "With payment link" in the WhatsApp and e-mail windows. With: a link for the amount is made
    with the company's own Razorpay account (Digital Store > Payment) and put into the message. */
export function PayLinkChoice({ share, phone, email, message, onMessage, onBusy }: {
  share: ShareDoc;
  phone?: string;
  email?: string;
  message: string;
  onMessage: Dispatch<SetStateAction<string>>;
  /** true while the link is being made: the window must not send yet */
  onBusy: (busy: boolean) => void;
}) {
  const { company } = useAuth();
  const [amount, setAmount] = useState(() => String(share.payAmount ?? ''));
  const [made, setMade] = useState<{ link: string; amount: number; test?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!share.payAmount) return null;

  const on = !!made && message.includes(made.link); // what the message really holds is what counts
  const typed = Number(amount.replace(/[,\s₹]/g, ''));
  const changed = on && typed !== made.amount;

  const make = async () => {
    if (busy) return;
    if (!(typed >= 1)) { setError('Enter an amount of at least ₹1.'); return; }
    setBusy(true); onBusy(true); setError('');
    try {
      const { data } = await supabase.auth.getSession();
      const r = await fetch(`${API_BASE}/api/digital-pay/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
        body: JSON.stringify({ company_id: company?.id, kind: share.kind, doc_no: share.no, amount: typed, name: share.clientName, phone, email }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok || !j.link) throw new Error(j.error || `The payment link could not be made (${r.status}).`);
      onMessage(m => addPayLink(made ? removePayLink(m, made.link) : m, j.link, j.amount));
      setMade({ link: j.link, amount: j.amount, test: j.test });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false); onBusy(false);
  };
  const without = () => { if (made) onMessage(m => removePayLink(m, made.link)); setError(''); };

  const tab = (active: boolean) => `flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:cursor-default ${active ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600 hover:bg-white'}`;
  return (
    <div className="space-y-1.5">
      <div className="flex gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1" role="group" aria-label="Payment link">
        <button type="button" aria-pressed={!on} disabled={busy} onClick={without} className={tab(!on && !busy)}>Without payment link</button>
        <button type="button" aria-pressed={on} disabled={busy || on} onClick={() => void make()} className={tab(on || busy)}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <IndianRupee size={13} />} {busy ? 'Making the link…' : 'With payment link'}
        </button>
      </div>
      {on && (
        <div className="flex items-center gap-2 text-xs text-slate-700">
          <label htmlFor="pay-link-amount" className="font-bold">Amount to pay ₹</label>
          <input id="pay-link-amount" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} className="w-28 rounded-lg border border-slate-300 bg-white px-2 py-1 font-bold text-slate-900" />
          {changed && <button type="button" onClick={() => void make()} className="rounded-lg bg-emerald-600 px-2.5 py-1 font-bold text-white hover:bg-emerald-700 cursor-pointer">Update link</button>}
          <span className="min-w-0 truncate text-emerald-700" title={made.link}>{made.link}</span>
        </div>
      )}
      {on && made.test && <p className="text-[11px] font-semibold text-amber-700">Razorpay is in Test mode: no real money is taken with this link.</p>}
      {error && <p role="alert" className="text-[11px] font-semibold text-red-600">{error}</p>}
    </div>
  );
}
