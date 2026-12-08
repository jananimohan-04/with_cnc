import { LifeBuoy, Wrench } from 'lucide-react';
import type { SupportType, TicketStatus } from '@/lib/support';

export function SupportStatusBadge({ status }: { status: TicketStatus }) {
  switch (status) {
    case 'Completed':
    case 'Resolved':
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
          {status}
        </span>
      );
    case 'Scheduled':
    case 'Assigned':
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 border border-blue-200">
          {status}
        </span>
      );
    case 'In Progress':
    case 'In Review':
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-200">
          {status}
        </span>
      );
    case 'Revisit Required':
    case 'Need Information':
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-800 border border-rose-200">
          {status}
        </span>
      );
    case 'Open':
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-cyan-100 text-cyan-800 border border-cyan-200">
          Open
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-800 border border-slate-200">
          {status}
        </span>
      );
  }
}

export function SupportTypeBadge({ type }: { type: SupportType }) {
  if (type === 'onsite') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
        <Wrench size={12} /> On-site
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
      <LifeBuoy size={12} /> Technical
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: string }) {
  const cls =
    priority === 'Critical'
      ? 'bg-rose-100 text-rose-800'
      : priority === 'High'
        ? 'bg-amber-100 text-amber-800'
        : 'bg-slate-100 text-slate-700';
  return <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold ${cls}`}>{priority}</span>;
}
