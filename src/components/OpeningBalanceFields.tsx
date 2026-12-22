import { FormField, inputClass } from '@/components/ui/Modal';
import { todayISO } from '@/lib/format';
import { sideLabel, type ExistingOpening, type OpeningInput } from '@/lib/openingBalances';

export const emptyOpening = (): OpeningInput => ({ amount: '', type: '', date: todayISO() });

/** Optional "Opening balance" block for the Add / Edit form of a company (customer) or supplier. */
export function OpeningBalanceFields({ kind, value, onChange, existing, className = 'col-span-2' }: {
  className?: string;
  kind: 'CUSTOMER' | 'SUPPLIER';
  value: OpeningInput;
  onChange: (v: OpeningInput) => void;
  existing: ExistingOpening | null;
}) {
  const options = kind === 'CUSTOMER'
    ? [['Receivable', 'Receivable - they owe us'], ['Credit Balance', 'Credit balance - we owe them']]
    : [['Payable', 'Payable - we owe them'], ['Debit Balance', 'Debit balance - they owe us']];
  const posted = existing?.status === 'Posted';
  const changing = posted && value.replace === true;
  return (
    <div className={`${className} rounded-lg border border-slate-200 bg-slate-50/60 p-3`}>
      <p className="text-sm font-semibold text-slate-800 mb-1">Opening balance <span className="font-normal text-slate-400">(optional)</span></p>
      {posted && !changing ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <span>Posted: <b>₹{Number(existing!.amount).toLocaleString('en-IN')} {sideLabel(existing!.side === 'DR' ? 1 : -1)}</b>{existing!.balance_type ? ` (${existing!.balance_type})` : ''}, as on {String(existing!.opening_date || '').slice(0, 10)}.</span>
          <button
            type="button"
            className="rounded-md border border-orange-300 bg-white px-2 py-0.5 text-xs font-semibold text-orange-700 hover:bg-orange-50"
            onClick={() => onChange({ amount: String(existing!.amount), type: existing!.balance_type ?? '', date: String(existing!.opening_date || '').slice(0, 10), replace: true })}
          >
            Change
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-3">
          <FormField label="Amount (₹)"><input type="number" min="0" step="0.01" className={inputClass} value={value.amount} onChange={e => onChange({ ...value, amount: e.target.value })} placeholder="0.00" /></FormField>
          <FormField label="Type">
            <select className={inputClass} value={value.type || options[0][0]} onChange={e => onChange({ ...value, type: e.target.value })}>
              {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </FormField>
          <FormField label="As on date"><input type="date" className={inputClass} value={value.date} onChange={e => onChange({ ...value, date: e.target.value })} /></FormField>
        </div>
      )}
      {changing && (
        <p className="text-xs text-amber-700 mt-1">
          Saving reverses the posted ₹{Number(existing!.amount).toLocaleString('en-IN')} (kept on record as Reversed) and posts this amount instead. Enter 0 to remove the opening balance.{' '}
          <button type="button" className="font-semibold underline" onClick={() => onChange({ ...value, replace: false })}>Keep the posted one</button>
        </p>
      )}
      {existing?.status === 'Draft' && <p className="text-xs text-amber-600 mt-1">A draft opening balance exists; saving updates it and posts it.</p>}
    </div>
  );
}
