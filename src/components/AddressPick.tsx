import { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { addAddress, allCompanyAddresses, companyAddresses, forgetCompanyAddresses, removeCompanyAddress } from '@/lib/companyAddresses';

/** Every company's addresses (name in small letters -> addresses), for lists that show one row per office. */
export function useAllCompanyAddresses(): Map<string, string[]> | null {
  const { company } = useAuth();
  const [map, setMap] = useState<Map<string, string[]> | null>(null);
  useEffect(() => {
    let off = false;
    void allCompanyAddresses(company?.id).then((m) => { if (!off) setMap(m); }).catch(() => undefined);
    return () => { off = true; };
  }, [company?.id]);
  return map;
}

/** Every address of a company, for choosing which office a document is for. */
export function useCompanyAddresses(name: string, current = '', version = 0): string[] {
  const { company } = useAuth();
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    let off = false;
    if (!name.trim()) { setList([]); return; }
    void companyAddresses(name, company?.id).then((l) => { if (!off) setList(l); });
    return () => { off = true; };
  }, [name, company?.id, version]);
  return current.trim() ? addAddress(list, current) : list;
}

export { forgetCompanyAddresses, removeCompanyAddress };

/** A small "2 addresses" chooser beside an address. Shows nothing while the company has only one address. */
export function AddressPick({ name, value, onPick, className = '' }: { name: string; value: string; onPick: (address: string) => void; className?: string }) {
  const list = useCompanyAddresses(name, value);
  if (list.length < 2) return null;
  const k = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const now = list.findIndex((a) => k(a) === k(value) || k(a).includes(k(value)) && !!k(value));
  return (
    <label className={`relative inline-flex shrink-0 items-center ${className}`} title="This company has more than one address: choose the one for this document">
      <span className="pointer-events-none inline-flex h-6 items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-1.5 text-[10px] font-bold text-blue-700">
        <MapPin size={11} />{list.length} addresses ▾
      </span>
      <select aria-label="Choose the address" data-testid="address-pick" value={now < 0 ? '' : String(now)} onChange={(e) => { const a = list[Number(e.target.value)]; if (a) onPick(a); }}
        className="absolute inset-0 cursor-pointer opacity-0">
        {now < 0 && <option value="">Choose the address…</option>}
        {list.map((a, i) => <option key={i} value={String(i)}>{a}</option>)}
      </select>
    </label>
  );
}

/** A plain company select where a company with more than one office has one line per address.
 *  `value` is the company name; `address` picks the office line. onChange gives the name and that office's address. */
export function CompanySelect({ companies, value, address = '', onChange, className, placeholder = 'Select company...' }: {
  companies: { id?: string; name: string; address?: string; city?: string; state?: string; pincode?: string; billing_address?: string }[];
  value: string; address?: string; onChange: (name: string, address: string) => void; className?: string; placeholder?: string;
}) {
  const offices = useAllCompanyAddresses();
  const k = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const rows = companies.flatMap((c, ci) => {
    let l: string[] = [];
    for (const a of [c.address, c.billing_address, [c.city, c.state, c.pincode].filter(Boolean).join(', '), c.city]) l = addAddress(l, a);
    for (const a of offices?.get(String(c.name || '').trim().toLowerCase()) || []) l = addAddress(l, a);
    return l.length > 1 ? l.map((a, i) => ({ key: `${ci}:${i}`, name: c.name, address: a, label: `${c.name} — ${a}` })) : [{ key: `${ci}`, name: c.name, address: '', label: c.name }];
  });
  const mine = rows.filter((r) => r.name === value);
  const now = (mine.find((r) => r.address && address && k(r.address) === k(address)) || mine[0])?.key ?? (value ? '__typed' : '');
  return (
    <select className={className} title={address || undefined} value={now} onChange={(e) => {
      const r = rows.find((x) => x.key === e.target.value);
      onChange(r ? r.name : '', r ? r.address : '');
    }}>
      <option value="">{placeholder}</option>
      {rows.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
      {value && !mine.length && <option value="__typed">{value}</option>}
    </select>
  );
}
