import { useNavigate } from 'react-router-dom';
import { Building2, Users } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { UserAdminPage } from './UserAdminPage';
import { CompaniesPage } from './AdminPages';

/**
 * Employee and Company Management: the former "User Admin" (employee directory, biometrics, salary, exports) and
 * "Company Management" (companies, branches, menus) menus in one place, as two tabs. Each tab is the original page,
 * unchanged, at its own address (/admin/user-admin and /admin/companies), so links, access rights and every function stay.
 * The Companies tab is for Super Admins only, as before.
 */
export function EmployeeCompanyManagementPage({ tab }: { tab: 'employees' | 'companies' }) {
  const navigate = useNavigate();
  const { isSuperAdmin } = useAuth();
  const showCompanies = !!isSuperAdmin;
  const current = tab === 'companies' && showCompanies ? 'companies' : 'employees';

  const tabBtn = (key: 'employees' | 'companies', label: string, Icon: typeof Users, path: string) => (
    <button
      type="button"
      onClick={() => { if (current !== key) navigate(path); }}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
        current === key ? 'bg-brand-600 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
      }`}
    >
      <Icon size={14} /> {label}
    </button>
  );

  return (
    <div>
      {showCompanies && (
        <div className="flex items-center gap-2 px-3 sm:px-4 pt-2">
          {tabBtn('employees', 'Employees', Users, '/admin/user-admin')}
          {tabBtn('companies', 'Companies', Building2, '/admin/companies')}
        </div>
      )}
      {current === 'companies' ? <CompaniesPage /> : <UserAdminPage />}
    </div>
  );
}
