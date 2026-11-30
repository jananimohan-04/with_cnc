// "PDF Template" button for invoices: opens the same template & colour picker
// the quotation uses (plus the classic invoice) and saves the choice.

import { useState } from 'react';
import { LayoutTemplate } from 'lucide-react';
import { PdfTemplateSelectorModal } from '@/pages/quotation/PdfTemplateSelectorModal';
import { PDF_TEMPLATES, PDF_THEMES } from '@/lib/quotationDocument';
import { getInvoiceTemplate, setInvoiceColor, setInvoiceTemplate } from '@/lib/invoiceTemplate';
import { useAuth } from '@/contexts/AuthContext';

export function InvoiceTemplateButton({ onChanged, className = '' }: { onChanged?: () => void; className?: string }) {
  const { company } = useAuth();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(getInvoiceTemplate);
  const name = pick.templateId === 'classic'
    ? 'Classic'
    : `${PDF_TEMPLATES.find((t) => t.id === pick.templateId)?.name || 'Template 1'} · ${PDF_THEMES[pick.colorId]?.label || 'Orange'}`;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Choose the invoice PDF layout and colour"
        className={`inline-flex items-center gap-1.5 rounded-md border border-orange-200 bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-700 hover:bg-orange-100 ${className}`}
      >
        <LayoutTemplate size={13} /> PDF Template · {name}
      </button>
      <PdfTemplateSelectorModal
        open={open}
        onClose={() => setOpen(false)}
        kind="invoice"
        companyName={company?.company_name || 'Your Company'}
        activeTemplateId={pick.templateId}
        onSelectTemplate={(id) => {
          setInvoiceTemplate(id);
          setPick((p) => ({ ...p, templateId: id }));
          onChanged?.();
        }}
        activeColorId={pick.colorId}
        onSelectColor={(id) => {
          setInvoiceColor(id);
          setPick((p) => ({ ...p, colorId: id }));
          onChanged?.();
        }}
      />
    </>
  );
}
