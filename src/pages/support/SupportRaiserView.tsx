import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Film,
  Inbox,
  LifeBuoy,
  Pencil,
  RefreshCw,
  Search,
  Send,
  Trash2,
  UploadCloud,
  Wrench,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { AnnotationEditor } from '@/components/support/AnnotationEditor';
import { CameraCaptureButton } from '@/components/ui/CameraModal';
import { Modal } from '@/components/ui/Modal';
import {
  fileLimitError,
  filterTicketsForRaiser,
  moduleLabel,
  removePending,
  supportApi,
  supportModules,
  TICKET_ISSUE_TYPES,
  TICKET_PRIORITIES,
  uploadPending,
  type AttachmentKind,
  type PendingUpload,
  type SupportTicket,
  type SupportType,
} from '@/lib/support';
import { PriorityBadge, SupportStatusBadge, SupportTypeBadge } from './supportBadges';
import { TicketDetail } from './TicketDetail';

interface StagedFile extends PendingUpload {
  id: string;
  of?: string;
}

const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;

export function SupportRaiserView({ defaultType = 'technical' }: { defaultType?: SupportType }) {
  const { company, profile, isSuperAdmin, isCompanyAdmin, isSupport, canView } = useAuth();
  const navigate = useNavigate();

  const canOpenReceiver =
    isSuperAdmin || isCompanyAdmin || isSupport || canView('onsite-support');

  // Raiser's own submitted queries
  const [allTickets, setAllTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | SupportType>('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // Send query form state
  const [supportType, setSupportType] = useState<SupportType>(defaultType);
  const [subject, setSubject] = useState('');
  const [module, setModule] = useState('');
  const [issueType, setIssueType] = useState<string>('Machine Breakdown');
  const [priority, setPriority] = useState<string>('High');
  const [description, setDescription] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [siteAddress, setSiteAddress] = useState('');
  const [visitDate, setVisitDate] = useState(new Date().toISOString().slice(0, 10));
  const [visitTime, setVisitTime] = useState('10:00 AM');
  const [files, setFiles] = useState<StagedFile[]>([]);
  const [marking, setMarking] = useState<StagedFile | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formErr, setFormErr] = useState('');
  const [submittedNo, setSubmittedNo] = useState('');

  const fileRef = useRef<HTMLInputElement>(null);
  const modules = useMemo(() => supportModules(), []);

  useEffect(() => {
    setSupportType(defaultType);
  }, [defaultType]);

  const loadTickets = useCallback(async () => {
    setLoading(true);
    try {
      const list = await supportApi.listTickets();
      setAllTickets(list);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const myQueries = useMemo(
    () => filterTicketsForRaiser(allTickets, profile?.id),
    [allTickets, profile?.id],
  );

  const filteredQueries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return myQueries.filter((t) => {
      if (typeFilter !== 'all' && t.support_type !== typeFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return `${t.ticket_no} ${t.subject} ${t.description} ${moduleLabel(t.module)} ${t.customer_name ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [myQueries, search, typeFilter, statusFilter]);

  const addFiles = (picked: FileList | File[]) => {
    const list = Array.from(picked || []);
    if (!list.length) return;
    setFormErr('');
    const staged: StagedFile[] = [];
    for (const f of list) {
      const err = fileLimitError(f);
      if (err) {
        setFormErr(err);
        continue;
      }
      const kind: AttachmentKind = f.type.startsWith('video/') ? 'video' : 'original';
      staged.push({ id: uid(), file: f, kind, preview: URL.createObjectURL(f) });
    }
    if (staged.length) setFiles((prev) => [...prev, ...staged]);
  };

  const removeFile = (id: string) => {
    setFiles((prev) => {
      prev.filter((f) => f.id === id || f.of === id).forEach((f) => URL.revokeObjectURL(f.preview));
      return prev.filter((f) => f.id !== id && f.of !== id);
    });
  };

  const saveMarked = (blob: Blob) => {
    if (!marking) return;
    const base = marking.file.name.replace(/\.[a-zA-Z0-9]+$/, '') || 'screenshot';
    const file = new File([blob], `${base}-marked.png`, { type: 'image/png' });
    setFiles((prev) => {
      prev.filter((f) => f.of === marking.id).forEach((f) => URL.revokeObjectURL(f.preview));
      return [
        ...prev.filter((f) => f.of !== marking.id),
        { id: uid(), file, kind: 'annotated', preview: URL.createObjectURL(file), of: marking.id },
      ];
    });
    setMarking(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormErr('');
    setSubmittedNo('');

    if (!subject.trim()) {
      setFormErr('Please enter a short summary/subject for your query.');
      return;
    }
    if (!description.trim()) {
      setFormErr('Please describe the issue or query details.');
      return;
    }
    if (supportType === 'onsite' && !siteAddress.trim()) {
      setFormErr('Site address is required for an On-site Support query.');
      return;
    }

    setSubmitting(true);
    const uploaded: { path: string; kind: AttachmentKind; mime: string; size: number }[] = [];
    try {
      for (const f of files) {
        const up = await uploadPending(f.file);
        uploaded.push({ path: up.path, kind: f.kind, mime: up.mime, size: up.size });
      }
      const created = await supportApi.createSupportRequest({
        support_type: supportType,
        subject: subject.trim(),
        module: module || (supportType === 'onsite' ? 'machine-log' : 'engineering'),
        issue_type: issueType,
        priority,
        description: description.trim(),
        customer_name: customerName.trim() || company?.company_name || undefined,
        contact_person: supportType === 'onsite' ? contactPerson.trim() || undefined : undefined,
        contact_phone: supportType === 'onsite' ? contactPhone.trim() || undefined : undefined,
        site_address: supportType === 'onsite' ? siteAddress.trim() : undefined,
        scheduled_visit_date: supportType === 'onsite' ? visitDate : undefined,
        scheduled_visit_time: supportType === 'onsite' ? visitTime : undefined,
        created_by_user_id: profile?.id ?? null,
        created_by_name: profile?.full_name || profile?.email || 'Raiser',
        files: uploaded,
      });

      files.forEach((f) => URL.revokeObjectURL(f.preview));
      setSubject('');
      setDescription('');
      setCustomerName('');
      setContactPerson('');
      setContactPhone('');
      setSiteAddress('');
      setFiles([]);
      setSubmittedNo(created.ticket_no);
      await loadTickets();
    } catch (err) {
      for (const u of uploaded) {
        if (u.path.startsWith('pending/')) await removePending(u.path);
      }
      setFormErr(err instanceof Error ? err.message : 'Failed to send support query.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 bg-slate-50 min-h-screen">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <Send size={22} className="text-cyan-600" />
              Support Raiser
            </h1>
            <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-cyan-100 text-cyan-800 border border-cyan-200">
              Send Queries
            </span>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Raise Technical Support or On-site Support queries for the support team, attach screenshots or videos, and track replies on queries you raised.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadTickets()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          {canOpenReceiver && (
            <button
              type="button"
              onClick={() => navigate('/support/receive')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
            >
              <Inbox size={14} />
              Open Support Receiver
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>

      {submittedNo && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            Query <strong className="font-bold">{submittedNo}</strong> sent to the Support Receiver team. You can track replies and status updates on the right.
          </span>
          <button
            type="button"
            onClick={() => setSubmittedNo('')}
            className="text-emerald-700 hover:text-emerald-950 font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Raise / Send Query Form */}
        <div className="xl:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900">Raise a New Support Query</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Raising as <strong>{profile?.full_name || profile?.email || 'User'}</strong>
              {company?.company_name ? ` (${company.company_name})` : ''}
            </p>
          </div>

          {/* Query Type Switch */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200">
            <button
              type="button"
              onClick={() => setSupportType('technical')}
              className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                supportType === 'technical'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LifeBuoy size={15} /> Technical Support
            </button>
            <button
              type="button"
              onClick={() => setSupportType('onsite')}
              className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                supportType === 'onsite'
                  ? 'bg-white text-emerald-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Wrench size={15} /> On-site Support
            </button>
          </div>

          {formErr && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-lg flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" /> {formErr}
            </div>
          )}

          {isSuperAdmin && !company && (
            <div className="p-3 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" />
              <span>You are currently viewing <strong>All companies</strong>. Pick a company in the top-right bar before sending a query on behalf of a company.</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                Query Subject *
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Brief title of your query or machine issue"
                className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-brand-500 focus:outline-none"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Module</label>
                <select
                  value={module}
                  onChange={(e) => setModule(e.target.value)}
                  className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
                >
                  <option value="">General / Auto</option>
                  {modules.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Category</label>
                <select
                  value={issueType}
                  onChange={(e) => setIssueType(e.target.value)}
                  className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
                >
                  {TICKET_ISSUE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
                >
                  {TICKET_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {supportType === 'onsite' && (
              <div className="space-y-3 rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Customer / Plant Name
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder={company?.company_name || 'Customer / facility name'}
                    className="w-full text-sm border border-slate-200 rounded-lg px-3 py-1.5 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Site Address *
                  </label>
                  <input
                    type="text"
                    value={siteAddress}
                    onChange={(e) => setSiteAddress(e.target.value)}
                    placeholder="Factory / machine bay address for engineer visit"
                    className="w-full text-sm border border-slate-200 rounded-lg px-3 py-1.5 bg-white"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                      Contact Person
                    </label>
                    <input
                      type="text"
                      value={contactPerson}
                      onChange={(e) => setContactPerson(e.target.value)}
                      placeholder="On-site contact"
                      className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                      Contact Phone
                    </label>
                    <input
                      type="text"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="+91..."
                      className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                      Preferred Date
                    </label>
                    <input
                      type="date"
                      value={visitDate}
                      onChange={(e) => setVisitDate(e.target.value)}
                      className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                      Preferred Time
                    </label>
                    <input
                      type="text"
                      value={visitTime}
                      onChange={(e) => setVisitTime(e.target.value)}
                      placeholder="10:00 AM"
                      className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
                    />
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                Query Details *
              </label>
              <textarea
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Explain what happened, alarm codes, machine details, or what assistance you need..."
                className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-brand-500 focus:outline-none"
                required
              />
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1.5">
                Screenshots / Photos / Video <span className="font-normal lowercase text-slate-400">(optional)</span>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-brand-400 hover:text-brand-700">
                  <UploadCloud size={14} /> Attach Files
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    accept="image/*,video/*"
                    className="hidden"
                    onChange={(e) => {
                      addFiles(e.target.files || []);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
                <CameraCaptureButton
                  size="sm"
                  iconSize={14}
                  onCapture={(captured) => addFiles(captured)}
                  title="Take photo of machine or screen error"
                />
              </div>

              {files.some((f) => f.kind !== 'annotated') && (
                <ul className="mt-2 space-y-1.5">
                  {files
                    .filter((f) => f.kind !== 'annotated')
                    .map((f) => {
                      const marked = files.find((m) => m.of === f.id);
                      return (
                        <li
                          key={f.id}
                          className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5"
                        >
                          {f.kind === 'video' ? (
                            <Film size={14} className="text-slate-400 shrink-0" />
                          ) : (
                            <img
                              src={(marked ?? f).preview}
                              alt=""
                              className="h-8 w-8 rounded object-cover border border-slate-200 shrink-0"
                            />
                          )}
                          <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-700">
                            {f.file.name}
                          </span>
                          {f.kind === 'original' && (
                            <button
                              type="button"
                              onClick={() => setMarking(f)}
                              className="inline-flex items-center gap-1 rounded border border-brand-200 bg-white px-2 py-0.5 text-[11px] font-bold text-brand-700"
                            >
                              <Pencil size={11} /> {marked ? 'Marked' : 'Mark'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeFile(f.id)}
                            className="p-1 text-slate-400 hover:text-rose-600"
                            title="Remove file"
                          >
                            <Trash2 size={13} />
                          </button>
                        </li>
                      );
                    })}
                </ul>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-white bg-brand-600 hover:bg-brand-700 rounded-xl shadow-sm disabled:opacity-50 transition-colors"
            >
              <Send size={15} />
              {submitting ? 'Sending Query...' : 'Send Support Query'}
            </button>
          </form>
        </div>

        {/* Right: Queries Raised by Me */}
        <div className="xl:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  My Raised Queries ({myQueries.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Only queries sent by you appear here. Click any query to view replies or confirm resolution.
                </p>
              </div>
              <div className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-semibold">
                {(['all', 'technical', 'onsite'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    className={`px-2.5 py-1 rounded-md transition-all ${
                      typeFilter === t ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    {t === 'all' ? 'All' : t === 'technical' ? 'Technical' : 'On-site'}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search my queries by # or subject..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs sm:text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700"
              >
                <option value="all">All Statuses</option>
                <option value="Open">Open</option>
                <option value="Assigned">Assigned</option>
                <option value="Scheduled">Scheduled</option>
                <option value="In Progress">In Progress</option>
                <option value="Resolved">Resolved</option>
                <option value="Completed">Completed</option>
                <option value="Closed">Closed</option>
              </select>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {loading ? (
              <div className="p-10 text-center text-sm text-slate-400">Loading your raised queries...</div>
            ) : filteredQueries.length === 0 ? (
              <div className="p-10 text-center space-y-1.5">
                <LifeBuoy size={30} className="mx-auto text-slate-300" />
                <p className="text-sm font-semibold text-slate-700">
                  {myQueries.length === 0 ? 'No queries raised yet' : 'No queries match the filter'}
                </p>
                <p className="text-xs text-slate-500">
                  {myQueries.length === 0
                    ? 'Use the form on the left to send your first Technical or On-site support query.'
                    : 'Clear filters to view all queries you have raised.'}
                </p>
              </div>
            ) : (
              filteredQueries.map((ticket) => (
                <button
                  key={ticket.id}
                  type="button"
                  onClick={() => setSelectedTicket(ticket)}
                  className="w-full text-left px-4 py-3.5 hover:bg-slate-50 transition-colors flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-brand-700">{ticket.ticket_no}</span>
                      <SupportTypeBadge type={ticket.support_type} />
                      <SupportStatusBadge status={ticket.status} />
                      <PriorityBadge priority={ticket.priority} />
                    </div>
                    <p className="text-sm font-semibold text-slate-900 truncate">{ticket.subject}</p>
                    <p className="text-xs text-slate-500 truncate">{ticket.description}</p>
                    <div className="text-[11px] text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5 pt-0.5">
                      <span>Sent {new Date(ticket.created_at).toLocaleDateString()}</span>
                      {ticket.assigned_to_name && (
                        <span>Handled by: {ticket.assigned_to_name}</span>
                      )}
                      {ticket.resolution && (
                        <span className="text-emerald-700 font-medium truncate max-w-xs">
                          Resolution: {ticket.resolution}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 shrink-0 mt-1">
                    Track <ChevronRight size={14} />
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Raiser Query Detail Drawer */}
      {selectedTicket && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/40 backdrop-blur-xs"
          onClick={() => setSelectedTicket(null)}
        >
          <div
            className="w-full max-w-xl bg-white h-full shadow-2xl p-6 overflow-y-auto space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-brand-600 uppercase tracking-wider">
                    {selectedTicket.ticket_no}
                  </span>
                  <SupportTypeBadge type={selectedTicket.support_type} />
                  <SupportStatusBadge status={selectedTicket.status} />
                </div>
                <h3 className="text-lg font-bold text-slate-900 mt-1">{selectedTicket.subject}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTicket(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X size={18} />
              </button>
            </div>

            {selectedTicket.resolution && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <div className="font-bold uppercase tracking-wide text-emerald-700 mb-0.5">
                  Resolution from Support Receiver
                </div>
                <p>{selectedTicket.resolution}</p>
              </div>
            )}

            <TicketDetail
              ticket={selectedTicket}
              isAdmin={false}
              isCreator={true}
              companyName={company?.company_name || selectedTicket.customer_name || 'Your Company'}
              onChanged={() => void loadTickets()}
            />
          </div>
        </div>
      )}

      <Modal
        open={marking !== null}
        onClose={() => setMarking(null)}
        title="Mark Screenshot"
        subtitle="Draw arrows or highlights on the screenshot before sending."
        size="xl"
        width={920}
      >
        {marking && (
          <AnnotationEditor
            src={marking.preview}
            onCancel={() => setMarking(null)}
            onSave={(blob) => saveMarked(blob)}
          />
        )}
      </Modal>
    </div>
  );
}
