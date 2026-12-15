import React, { useEffect, useMemo, useState } from 'react';
import { Building2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { EmployeeDirectoryPage } from '@/modules/ai-attendance/pages/EmployeeDirectoryPage';
import '@/modules/ai-attendance/styles/exactAttendance.css';
import { UsersPage } from './AdminPages';

/**
 * User Admin page under Administration.
 * Renders the exact Employee Details directory, 8-section entry modal, salary columns,
 * biometric face enrollment, and exports inside the main Argus BI workspace.
 */
export const UserAdminPage: React.FC = () => {
  const { company, companies, isSuperAdmin } = useAuth();

  const defaultCompanyId = useMemo(() => {
    if (company?.id) return company.id;
    const active = companies.find((c) => c.status === 'Active');
    return active?.id || companies[0]?.id || '';
  }, [company?.id, companies]);

  const [pickedCompanyId, setPickedCompanyId] = useState<string>(defaultCompanyId);

  useEffect(() => {
    if (company?.id) {
      setPickedCompanyId(company.id);
      return;
    }
    if (companies.length === 0) return;
    if (!pickedCompanyId || !companies.some((c) => c.id === pickedCompanyId)) {
      setPickedCompanyId(defaultCompanyId);
    }
  }, [company?.id, companies, pickedCompanyId, defaultCompanyId]);

  const activeCompanyId = company?.id || (isSuperAdmin ? pickedCompanyId : '');
  const activeCompanyName = useMemo(() => {
    if (company?.company_name) return company.company_name;
    return companies.find((c) => c.id === activeCompanyId)?.company_name || '';
  }, [company?.company_name, companies, activeCompanyId]);

  const companyPicker =
    isSuperAdmin && !company?.id && companies.length > 0 ? (
      <label className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-xs text-slate-700">
        <Building2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        <select
          aria-label="Select company"
          value={activeCompanyId}
          onChange={(e) => setPickedCompanyId(e.target.value)}
          className="bg-transparent text-xs font-semibold text-slate-800 outline-none cursor-pointer"
        >
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.company_name}
            </option>
          ))}
        </select>
      </label>
    ) : undefined;

  if (!activeCompanyId) {
    return (
      <div className="att-view-split-2080 p-4 sm:p-6 bg-[#f1f5f9] min-h-full">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-lg mx-auto mt-10 shadow-sm">
          <Building2 className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h2 className="text-base font-bold text-slate-900 mb-1">User Admin</h2>
          <p className="text-sm text-slate-600">
            Select a company in the top bar or Company Management to view User Admin.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="att-view-split-2080 p-3 sm:p-4 bg-[#f1f5f9] min-h-full">
      {/* employees and their Argus BI sign-ins in one list (the Users page gives its forms and checks) */}
      <UsersPage
        embeddedCompanyId={activeCompanyId}
        people={{
          main: true,
          render: (link) => (
            <EmployeeDirectoryPage
              companyId={activeCompanyId}
              companyName={activeCompanyName}
              headerExtra={companyPicker}
              people={link}
            />
          ),
        }}
      />
    </div>
  );
};

export default UserAdminPage;
