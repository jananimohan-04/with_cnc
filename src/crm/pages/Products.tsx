// Products and their amount: what the quotations and proforma invoices are filled from.
import { useMemo, useState, type FormEvent } from "react";
import { Package, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { QUOTE_UNITS } from "@/lib/quotationCalc";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import type { CrmProduct } from "../lib/quotes";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { ConfirmDialog } from "../components/ui/Modal";
import { PageHeader, TableWrap, Td, Th } from "../components/ui/pagebits";
import { Button, Card, EmptyState, ErrorState, Field, Input, Select, TableSkeleton } from "../components/ui/primitives";
import { QuotesSetupCard, rupees } from "../components/QuoteBits";

const BLANK = { name: "", description: "", hsn: "", unit: "Nos", price: "" };

export default function Products() {
  const { role, currentCompany } = useAuth();
  const toast = useToast();
  const res = useAsync<{ ready: boolean; message?: string; data: CrmProduct[] }>((signal) => api.get("/products", undefined, { signal }), [currentCompany?.id]);
  const [form, setForm] = useState(BLANK);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<CrmProduct | null>(null);
  const [search, setSearch] = useState("");
  const canEdit = role === "owner" || role === "admin" || role === "manager";

  const products = res.data?.data ?? [];
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? products.filter((p) => [p.name, p.description, p.hsn].some((v) => v?.toLowerCase().includes(q))) : products;
  }, [products, search]);
  const units = [...new Set<string>([...QUOTE_UNITS, form.unit])];
  const set = (key: keyof typeof BLANK, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const reset = () => { setForm(BLANK); setEditing(null); };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      if (editing) await api.patch(`/products/${editing}`, form);
      else await api.post("/products", form);
      toast.success(editing ? "Product changed." : "Product added.");
      reset();
      await res.refetch();
      document.getElementById("p-name")?.focus();
    } catch (e) {
      toast.fromError(e, "Could not save the product.");
    } finally {
      setSaving(false);
    }
  }
  async function remove() {
    if (!removing) return;
    try {
      await api.delete(`/products/${removing.id}`);
      if (editing === removing.id) reset();
      setRemoving(null);
      await res.refetch();
    } catch (e) {
      toast.fromError(e, "Could not delete the product.");
    }
  }

  return (
    <div className="space-y-3">
      <PageHeader title="Products" subtitle="Add your products and their amount. Quotations and proforma invoices are filled from this list." />
      {res.error ? <ErrorState description={res.errorMessage} onRetry={() => void res.refetch()} /> : null}
      {res.data && !res.data.ready ? <QuotesSetupCard message={res.data.message} /> : null}
      {res.data?.ready && canEdit ? (
        <Card className="p-3">
          <form onSubmit={(e) => void save(e)} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-12 lg:items-end">
            <Field label="Product name" htmlFor="p-name" required className="lg:col-span-3"><Input id="p-name" value={form.name} maxLength={200} required onChange={(e) => set("name", e.target.value)} /></Field>
            <Field label="Details (printed under the name)" htmlFor="p-desc" className="lg:col-span-3"><Input id="p-desc" value={form.description} maxLength={1000} onChange={(e) => set("description", e.target.value)} /></Field>
            <Field label="HSN / SAC" htmlFor="p-hsn"><Input id="p-hsn" value={form.hsn} maxLength={20} onChange={(e) => set("hsn", e.target.value)} /></Field>
            <Field label="Unit" htmlFor="p-unit"><Select id="p-unit" value={form.unit} onChange={(e) => set("unit", e.target.value)}>{units.map((u) => <option key={u}>{u}</option>)}</Select></Field>
            <Field label="Amount ₹ (before GST)" htmlFor="p-price" required className="lg:col-span-2"><Input id="p-price" inputMode="decimal" value={form.price} required onChange={(e) => set("price", e.target.value)} /></Field>
            <div className="flex gap-1.5 lg:col-span-2">
              <Button type="submit" variant="primary" loading={saving} icon={editing ? undefined : <Plus className="size-3.5" />}>{editing ? "Save" : "Add product"}</Button>
              {editing ? <Button variant="ghost" onClick={reset}>Cancel</Button> : null}
            </div>
          </form>
        </Card>
      ) : null}
      {res.loading && !res.data ? <TableSkeleton /> : null}
      {res.data?.ready && products.length === 0 ? (
        <EmptyState icon={<Package className="size-6" />} title="No products yet" description={canEdit ? "Add the first product with its amount above." : "An owner, admin or manager adds the products."} />
      ) : null}
      {products.length ? (
        <>
          <div className="relative max-w-xs">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
            <Input className="w-full pl-7" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products" aria-label="Search products" />
          </div>
          <TableWrap>
            <thead><tr><Th>Product</Th><Th>HSN / SAC</Th><Th>Unit</Th><Th className="text-right">Amount</Th>{canEdit ? <Th className="text-right">Action</Th> : null}</tr></thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id} className={editing === p.id ? "bg-brand-50" : "hover:bg-slate-50"}>
                  <Td><b className="text-ink">{p.name}</b>{p.description ? <p className="text-[11px] text-ink-3">{p.description}</p> : null}</Td>
                  <Td>{p.hsn || "-"}</Td>
                  <Td>{p.unit}</Td>
                  <Td className="text-right font-bold tabular-nums text-ink">{rupees(p.price)}</Td>
                  {canEdit ? (
                    <Td className="text-right">
                      <Button size="sm" variant="ghost" aria-label={`Edit ${p.name}`} icon={<Pencil className="size-3.5" />}
                        onClick={() => { setEditing(p.id); setForm({ name: p.name, description: p.description ?? "", hsn: p.hsn ?? "", unit: p.unit, price: String(p.price) }); document.getElementById("p-name")?.focus(); }} />
                      <Button size="sm" variant="ghost" aria-label={`Delete ${p.name}`} icon={<Trash2 className="size-3.5 text-rose-600" />} onClick={() => setRemoving(p)} />
                    </Td>
                  ) : null}
                </tr>
              ))}
              {shown.length === 0 ? <tr><Td className="py-4 text-ink-3">No product matches.</Td></tr> : null}
            </tbody>
          </TableWrap>
        </>
      ) : null}
      <ConfirmDialog open={Boolean(removing)} onClose={() => setRemoving(null)} onConfirm={remove} title="Delete this product?"
        description={`"${removing?.name ?? ""}" leaves the list. Quotations already made keep it.`} confirmLabel="Delete" tone="danger" />
    </div>
  );
}
