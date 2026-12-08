import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Users, User, Camera, Edit2, Trash2 } from 'lucide-react';
import { employeeService } from '../services/employeeService';
import type { AttendanceEmployee } from '../types/employee.types';
import { EmployeeModal } from '../components/modals/EmployeeModal';
import { FaceEnrollModal } from '../components/modals/FaceEnrollModal';
import { printPageCopies } from '@/lib/printCopies';
import { escapeHtml, exportCsv } from '@/lib/reportExport';

interface Props {
  companyId: string;
  companyName?: string;
  quotaLimit?: number;
  headerExtra?: React.ReactNode;
}

type SortKey =
  | 'employee_code'
  | 'enrolled'
  | 'employee_name'
  | 'designation'
  | 'is_active'
  | 'salary_type'
  | 'hourly_salary'
  | 'day_salary'
  | 'half_day_salary'
  | 'monthly_salary';

const SALARY_LABELS: Record<string, string> = {
  daily: 'Day-Based',
  day: 'Day-Based',
  hourly: 'Hourly',
  half_day: 'Half-Day',
  monthly: 'Monthly',
};

function salaryBasisLabel(raw?: string): string {
  return SALARY_LABELS[String(raw || 'daily').toLowerCase()] || 'Day-Based';
}

export const EmployeeDirectoryPage: React.FC<Props> = ({
  companyId,
  companyName,
  quotaLimit = 25,
  headerExtra,
}) => {
  const [employees, setEmployees] = useState<AttendanceEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Inactive'>('All');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [sortBy, setSortBy] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const [entriesLimit, setEntriesLimit] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Modals state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<AttendanceEmployee | null>(null);
  const [enrollingEmployee, setEnrollingEmployee] = useState<AttendanceEmployee | null>(null);

  const fetchEmployees = useCallback(async () => {
    if (!companyId) {
      setEmployees([]);
      setLoadError('');
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setLoadError('');
      const data = await employeeService.getEmployees(companyId);
      setEmployees(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Error fetching employees:', err);
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    setSelectedIds([]);
    setCurrentPage(1);
    void fetchEmployees();
  }, [fetchEmployees]);

  const handleDelete = async (id: string, name: string) => {
    if (!window.confirm(`Are you sure you want to delete employee "${name}"?`)) return;
    try {
      await employeeService.deleteEmployee(id);
      setSelectedIds((prev) => prev.filter((x) => x !== id));
      await fetchEmployees();
    } catch (err) {
      alert('Failed to delete employee: ' + (err instanceof Error ? err.message : String(err)));
    }
  };

  const handleBulkDelete = async () => {
    if (!selectedIds.length) return;
    if (!window.confirm(`Delete ${selectedIds.length} selected employee(s)?`)) return;
    try {
      await Promise.all(selectedIds.map((id) => employeeService.deleteEmployee(id)));
      setSelectedIds([]);
      await fetchEmployees();
    } catch (err) {
      alert('Failed to delete selected employees: ' + (err instanceof Error ? err.message : String(err)));
    }
  };

  const activeCount = useMemo(() => employees.filter((e) => e.is_active !== false).length, [employees]);
  const inactiveCount = useMemo(() => employees.filter((e) => e.is_active === false).length, [employees]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = employees.filter((emp) => {
      const matchesSearch =
        !q ||
        emp.employee_name?.toLowerCase().includes(q) ||
        emp.employee_code?.toLowerCase().includes(q) ||
        emp.designation?.toLowerCase().includes(q) ||
        emp.department?.toLowerCase().includes(q);

      const matchesStatus =
        statusFilter === 'All' ||
        (statusFilter === 'Active' && emp.is_active !== false) ||
        (statusFilter === 'Inactive' && emp.is_active === false);

      return matchesSearch && matchesStatus;
    });

    if (!sortBy) return list;
    const { key, dir } = sortBy;
    const mul = dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (key === 'enrolled') {
        const av = a.is_enrolled || a.face_embeddings?.length ? 1 : 0;
        const bv = b.is_enrolled || b.face_embeddings?.length ? 1 : 0;
        return (av - bv) * mul;
      }
      if (key === 'is_active') {
        return ((a.is_active !== false ? 1 : 0) - (b.is_active !== false ? 1 : 0)) * mul;
      }
      if (key === 'hourly_salary' || key === 'day_salary' || key === 'half_day_salary' || key === 'monthly_salary') {
        return ((Number(a[key]) || 0) - (Number(b[key]) || 0)) * mul;
      }
      const sa = String(a[key] ?? '');
      const sb = String(b[key] ?? '');
      return sa.localeCompare(sb) * mul;
    });
  }, [employees, search, statusFilter, sortBy]);

  const totalPages = Math.ceil(filtered.length / entriesLimit) || 1;
  const safePage = Math.min(currentPage, totalPages);
  const paginated = filtered.slice((safePage - 1) * entriesLimit, safePage * entriesLimit);

  const toggleSort = (key: SortKey) => {
    setSortBy((prev) =>
      prev && prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' },
    );
    setCurrentPage(1);
  };

  const allPageChecked =
    paginated.length > 0 && paginated.every((p) => selectedIds.includes(p.id));

  const toggleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    const pageIds = paginated.map((p) => p.id);
    if (e.target.checked) {
      setSelectedIds((prev) => [...new Set([...prev, ...pageIds])]);
    } else {
      const pageSet = new Set(pageIds);
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleExport = async (type: 'copy' | 'csv' | 'excel' | 'pdf' | 'print') => {
    const slug = (companyName || companyId || 'company').replace(/[^a-z0-9_-]+/gi, '_');
    const headers = [
      'ID',
      'Employee Name',
      'Designation',
      'Status',
      'Salary Basis',
      'Hourly Salary',
      'Day Salary',
      'Half Day Salary',
      'Monthly Salary',
    ];
    const rows = filtered.map((e) => [
      e.employee_code || e.id.slice(0, 8),
      e.employee_name || '',
      e.designation || 'Staff',
      e.is_active !== false ? 'Active' : 'Inactive',
      salaryBasisLabel(e.salary_type),
      Number(e.hourly_salary || 0).toFixed(2),
      Number(e.day_salary || 0),
      Number(e.half_day_salary || 0),
      Number(e.monthly_salary || 0),
    ]);

    if (type === 'copy') {
      try {
        const text = [headers.join('\t'), ...rows.map((r) => r.join('\t'))].join('\n');
        await navigator.clipboard.writeText(text);
        alert('Copied employee records to clipboard!');
      } catch {
        alert('Clipboard permission denied in this browser.');
      }
      return;
    }

    if (type === 'csv') {
      exportCsv(`Employees_${slug}`, [headers, ...rows]);
      return;
    }

    if (type === 'excel') {
      const th = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
      const tr = rows
        .map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`)
        .join('');
      const html = `<html><head><meta charset="utf-8"></head><body><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></body></html>`;
      const blob = new Blob(['\uFEFF' + html], { type: 'application/vnd.ms-excel;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Employees_${slug}.xls`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return;
    }

    if (type === 'pdf') {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ]);
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      doc.setFontSize(14);
      doc.text(`${companyName || 'Employee Details'} — Directory`, 14, 15);
      doc.setFontSize(9);
      doc.text(`Active Quota: ${activeCount} / ${quotaLimit} Active · ${filtered.length} employee(s)`, 14, 21);
      autoTable(doc, {
        startY: 26,
        head: [headers],
        body: rows.map((r) => r.map(String)),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [15, 23, 42] },
      });
      doc.save(`Employees_${slug}.pdf`);
      return;
    }

    if (type === 'print') {
      void printPageCopies();
    }
  };

  const renderAvatar = (emp: AttendanceEmployee) => {
    const enrolled = Boolean(emp.is_enrolled || emp.face_embeddings?.length || emp.enrolled_samples_count > 0);
    if (emp.avatar_url) {
      return (
        <img
          src={emp.avatar_url}
          alt={emp.employee_name || 'Employee'}
          className="w-full h-full object-cover"
        />
      );
    }
    if (enrolled) {
      return (
        <span className="w-full h-full bg-gradient-to-tr from-sky-400 to-indigo-500 flex items-center justify-center text-white">
          {emp.employee_name?.slice(0, 1).toUpperCase()}
        </span>
      );
    }
    return <User className="w-4 h-4 text-slate-400" />;
  };

  const sortArrow = (key: SortKey) =>
    sortBy?.key === key ? (sortBy.dir === 'asc' ? '↑' : '↓') : '⇅';

  return (
    <div className="space-y-4">
      {/* 1. Top Employee Details Banner */}
      <div className="content-banner-card">
        <div className="banner-left">
          <div className="banner-icon-badge">
            <Users className="w-5 h-5 text-[#0284c7]" />
          </div>
          <div className="banner-text-group">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="banner-title">EMPLOYEE DETAILS</h2>
              <div className="quota-badge" title="Active employees vs Allocated restriction limit">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
                <span>Active Quota:</span>
                <span className="font-extrabold text-emerald-800">
                  {activeCount} / {quotaLimit} Active
                </span>
              </div>
            </div>
            <p className="banner-subtitle">
              Manage employee information, salary details and attendance settings
            </p>
          </div>
        </div>

        <div className="banner-actions flex items-center gap-2 flex-wrap">
          {headerExtra}
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => void handleBulkDelete()}
              className="px-3 py-1.5 rounded-md text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
            >
              Delete Selected ({selectedIds.length})
            </button>
          )}
          <button
            type="button"
            className="btn-primary-action"
            disabled={!companyId}
            onClick={() => {
              setEditingEmployee(null);
              setIsModalOpen(true);
            }}
          >
            <Plus className="w-4 h-4" />
            <span>New Entry</span>
          </button>
        </div>
      </div>

      {loadError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          Could not load employees: {loadError}
        </div>
      )}

      {/* 2. Employee Data Table Card */}
      <div className="table-card">
        {/* Toolbar */}
        <div className="table-toolbar">
          <div className="table-toolbar-left">
            <div className="flex items-center gap-2">
              <label htmlFor="tableSearch" className="text-xs font-semibold text-slate-600">
                Search:
              </label>
              <input
                id="tableSearch"
                type="text"
                placeholder="Search employees..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setCurrentPage(1);
                }}
                className="filter-input w-44"
              />
            </div>

            <div className="flex items-center gap-1.5 text-xs text-slate-600 ml-2">
              <span>Show</span>
              <select
                value={entriesLimit}
                onChange={(e) => {
                  setEntriesLimit(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="filter-input text-xs"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              <span>entries</span>
            </div>

            {/* List / Grid Switcher */}
            <div className="flex items-center border border-slate-200 rounded-md p-0.5 ml-2 bg-slate-50">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`px-2 py-1 text-xs rounded ${
                  viewMode === 'list'
                    ? 'bg-white font-bold text-slate-800 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
                title="List View"
              >
                ≡
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`px-2 py-1 text-xs rounded ${
                  viewMode === 'grid'
                    ? 'bg-white font-bold text-slate-800 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
                title="Grid View"
              >
                ⊞
              </button>
            </div>
          </div>

          <div className="table-toolbar-right">
            {/* Status Filter Tabs */}
            <div className="inline-flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('All');
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 rounded-md font-bold transition-all ${
                  statusFilter === 'All'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({employees.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('Active');
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 rounded-md font-bold transition-all ${
                  statusFilter === 'Active'
                    ? 'bg-white text-emerald-700 shadow-sm'
                    : 'text-emerald-700 hover:text-emerald-900'
                }`}
              >
                Active ({activeCount})
              </button>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('Inactive');
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 rounded-md font-bold transition-all ${
                  statusFilter === 'Inactive'
                    ? 'bg-white text-rose-700 shadow-sm'
                    : 'text-rose-600 hover:text-rose-900'
                }`}
              >
                Inactive ({inactiveCount})
              </button>
            </div>

            {/* Export Buttons */}
            <div className="export-btn-group">
              <button
                type="button"
                onClick={() => void handleExport('copy')}
                className="btn-export"
                title="Copy to clipboard"
              >
                Copy
              </button>
              <button
                type="button"
                onClick={() => void handleExport('csv')}
                className="btn-export"
                title="Download CSV"
              >
                CSV
              </button>
              <button
                type="button"
                onClick={() => void handleExport('excel')}
                className="btn-export text-emerald-700"
                title="Download Excel"
              >
                Excel
              </button>
              <button
                type="button"
                onClick={() => void handleExport('pdf')}
                className="btn-export text-rose-700"
                title="Download PDF"
              >
                PDF
              </button>
              <button
                type="button"
                onClick={() => void handleExport('print')}
                className="btn-export"
                title="Print table"
              >
                Print
              </button>
            </div>
          </div>
        </div>

        {/* 3. Data View (12-Column Table or Card Grid) */}
        {viewMode === 'list' ? (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="att-data-table">
              <thead>
                <tr>
                  <th style={{ width: '38px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      onChange={toggleSelectAll}
                      checked={allPageChecked}
                      className="accent-blue-600 cursor-pointer"
                    />
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('employee_code')}>
                    ID {sortArrow('employee_code')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('enrolled')}>
                    PHOTO {sortArrow('enrolled')}
                  </th>
                  <th style={{ minWidth: '140px' }} className="cursor-pointer select-none" onClick={() => toggleSort('employee_name')}>
                    EMPLOYEE NAME {sortArrow('employee_name')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('designation')}>
                    DESIGNATION {sortArrow('designation')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('is_active')}>
                    STATUS {sortArrow('is_active')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('salary_type')}>
                    SALARY BASIS {sortArrow('salary_type')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('hourly_salary')}>
                    HOURLY SALARY {sortArrow('hourly_salary')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('day_salary')}>
                    DAY SALARY {sortArrow('day_salary')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('half_day_salary')}>
                    HALF DAY SALARY {sortArrow('half_day_salary')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('monthly_salary')}>
                    MONTHLY SALARY {sortArrow('monthly_salary')}
                  </th>
                  <th style={{ textAlign: 'center', minWidth: '110px' }}>ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={12} className="text-center py-8 text-slate-400 font-mono">
                      Loading employee directory...
                    </td>
                  </tr>
                ) : paginated.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="text-center py-8 text-slate-400">
                      No employees matching filter criteria
                    </td>
                  </tr>
                ) : (
                  paginated.map((emp) => {
                    const isChecked = selectedIds.includes(emp.id);
                    return (
                      <tr key={emp.id} className={isChecked ? 'bg-sky-50/50' : ''}>
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectOne(emp.id)}
                            className="accent-blue-600 cursor-pointer"
                          />
                        </td>
                        <td className="font-mono text-[11px] text-slate-500 font-semibold">
                          {emp.employee_code || emp.id.slice(0, 8)}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <div className="w-8 h-8 rounded-full overflow-hidden bg-slate-100 border border-slate-300 mx-auto flex items-center justify-center text-slate-500 font-bold text-xs">
                            {renderAvatar(emp)}
                          </div>
                        </td>
                        <td className="font-bold text-slate-900">{emp.employee_name}</td>
                        <td className="text-slate-600">{emp.designation || 'Staff'}</td>
                        <td>
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10.5px] font-bold ${
                              emp.is_active !== false
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                : 'bg-rose-100 text-rose-800 border border-rose-200'
                            }`}
                          >
                            {emp.is_active !== false ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td>
                          <span className="inline-block px-2 py-0.5 rounded text-[10.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {salaryBasisLabel(emp.salary_type)}
                          </span>
                        </td>
                        <td className="text-slate-700">₹{Number(emp.hourly_salary || 0).toFixed(2)}</td>
                        <td className="font-semibold text-slate-900">₹{Number(emp.day_salary || 0)}</td>
                        <td className="text-slate-700">₹{Number(emp.half_day_salary || 0)}</td>
                        <td className="font-semibold text-slate-900">₹{Number(emp.monthly_salary || 0)}</td>
                        <td style={{ textAlign: 'center' }}>
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEnrollingEmployee(emp)}
                              className="p-1.5 rounded-md hover:bg-sky-50 text-[#0284c7] transition-colors"
                              title="Enroll Face Biometrics"
                            >
                              <Camera className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingEmployee(emp);
                                setIsModalOpen(true);
                              }}
                              className="p-1.5 rounded-md hover:bg-amber-50 text-amber-600 transition-colors"
                              title="Edit Employee"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(emp.id, emp.employee_name || 'Employee')}
                              className="p-1.5 rounded-md hover:bg-rose-50 text-rose-600 transition-colors"
                              title="Delete Employee"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {loading ? (
              <div className="col-span-full text-center py-8 text-xs text-slate-400 font-mono">
                Loading employee directory...
              </div>
            ) : paginated.length === 0 ? (
              <div className="col-span-full text-center py-8 text-xs text-slate-400 border border-slate-200 rounded-lg">
                No employees matching filter criteria
              </div>
            ) : (
              paginated.map((emp) => (
                <div key={emp.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-full overflow-hidden bg-slate-100 border border-slate-300 flex items-center justify-center text-slate-500 font-bold text-xs shrink-0">
                      {renderAvatar(emp)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-slate-900 truncate">{emp.employee_name}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {emp.employee_code} · {emp.designation || 'Staff'}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        emp.is_active !== false
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {emp.is_active !== false ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-600 bg-slate-50 rounded p-2">
                    <div>Basis: <strong>{salaryBasisLabel(emp.salary_type)}</strong></div>
                    <div>Hourly: <strong>₹{Number(emp.hourly_salary || 0).toFixed(2)}</strong></div>
                    <div>Day: <strong>₹{Number(emp.day_salary || 0)}</strong></div>
                    <div>Monthly: <strong>₹{Number(emp.monthly_salary || 0)}</strong></div>
                  </div>
                  <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEnrollingEmployee(emp)}
                      className="p-1.5 rounded-md hover:bg-sky-50 text-[#0284c7]"
                      title="Enroll Face Biometrics"
                    >
                      <Camera className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingEmployee(emp);
                        setIsModalOpen(true);
                      }}
                      className="p-1.5 rounded-md hover:bg-amber-50 text-amber-600"
                      title="Edit Employee"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(emp.id, emp.employee_name || 'Employee')}
                      className="p-1.5 rounded-md hover:bg-rose-50 text-rose-600"
                      title="Delete Employee"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* 4. Pagination */}
        <div className="flex items-center justify-between mt-3 text-xs text-slate-600">
          <div>
            Showing {(safePage - 1) * entriesLimit + (filtered.length ? 1 : 0)} to{' '}
            {Math.min(safePage * entriesLimit, filtered.length)} of {filtered.length} entries
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white disabled:opacity-50 text-slate-700 font-semibold"
            >
              Previous
            </button>
            {Array.from({ length: totalPages }).map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setCurrentPage(idx + 1)}
                className={`w-7 h-7 rounded text-xs font-bold ${
                  safePage === idx + 1
                    ? 'bg-blue-600 text-white'
                    : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                {idx + 1}
              </button>
            ))}
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white disabled:opacity-50 text-slate-700 font-semibold"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Modals */}
      {isModalOpen && (
        <EmployeeModal
          companyId={companyId}
          employee={editingEmployee}
          onClose={() => {
            setIsModalOpen(false);
            setEditingEmployee(null);
          }}
          onSaved={() => {
            setIsModalOpen(false);
            setEditingEmployee(null);
            void fetchEmployees();
          }}
        />
      )}

      {enrollingEmployee && (
        <FaceEnrollModal
          employee={enrollingEmployee}
          onClose={() => setEnrollingEmployee(null)}
          onSuccess={() => {
            setEnrollingEmployee(null);
            void fetchEmployees();
          }}
        />
      )}
    </div>
  );
};
