// "PDF Template" button for invoices and delivery challans: opens the same template &
// colour picker the quotation uses (plus the classic layout) and saves the choice.

import { useState } from 'react';
import { LayoutTemplate } from 'lucide-react';
import { PdfTemplateSelectorModal } from '@/pages/quotation/PdfTemplateSelectorModal';
import { PDF_TEMPLATES, PDF_THEMES } from '@/lib/quotationDocument';
import { getDocTemplate, setDocColor, setDocTemplate, type PrintDocKind } from '@/lib/invoiceTemplate';
import { useAuth } from '@/contexts/AuthContext';

export function InvoiceTemplateButton({ onChanged, className = '', kind = 'invoice' }: { onChanged?: () => void; className?: string; kind?: PrintDocKind }) {
  const { company } = useAuth();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(() => getDocTemplate(kind));
  const name = pick.templateId === 'classic'
    ? 'Classic'
    : `${PDF_TEMPLATES.find((t) => t.id === pick.templateId)?.name || 'Template 1'} · ${PDF_THEMES[pick.colorId]?.label || 'Orange'}`;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={kind === 'dc' ? 'Choose the delivery challan PDF layout and colour' : 'Choose the invoice PDF layout and colour'}
        className={`inline-flex items-center gap-1.5 rounded-md border border-orange-200 bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-700 hover:bg-orange-100 ${className}`}
      >
        <LayoutTemplate size={13} /> {kind === 'dc' ? 'DC Template' : 'PDF Template'} · {name}
      </button>
      <PdfTemplateSelectorModal
        open={open}
        onClose={() => setOpen(false)}
        kind={kind}
        companyName={company?.company_name || 'Your Company'}
        activeTemplateId={pick.templateId}
        onSelectTemplate={(id) => {
          setDocTemplate(kind, id);
          setPick((p) => ({ ...p, templateId: id }));
          onChanged?.();
        }}
        activeColorId={pick.colorId}
        onSelectColor={(id) => {
          setDocColor(kind, id);
          setPick((p) => ({ ...p, colorId: id }));
          onChanged?.();
        }}
      />
    </>
  );
}
