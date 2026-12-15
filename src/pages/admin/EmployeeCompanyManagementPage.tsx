import { useNavigate } from 'react-router-dom';
import { Building2, IdCard, UserCog } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { UserAdminPage } from './UserAdminPage';
import { CompaniesPage, UsersPage } from './AdminPages';

type Tab = 'employees' | 'users' | 'companies';

/**
 * Employee and User Management: the former "Employee and Company Management" and "User Management" menus in one place.
 * - Employees: the employee directory, biometrics, salary and exports (/admin/user-admin).
 * - Users: who signs in to Argus BI, their roles and access (/admin/users).
 * - Companies (Super Admins): each company, and inside it its own users, details and partners (/admin/companies).
 * Each tab is the original page, unchanged, at its own address, so links, access rights and every function stay.
 */
export function EmployeeCompanyManagementPage({ tab }: { tab: Tab }) {
  const navigate = useNavigate();
  const { isSuperAdmin, canView } = useAuth();
  const tabs = ([
    { key: 'employees', label: 'Employees', Icon: IdCard, path: '/admin/user-admin', show: isSuperAdmin || canView('admin-user-admin') },
    { key: 'users', label: 'Users', Icon: UserCog, path: '/admin/users', show: isSuperAdmin || canView('admin-users') },
    { key: 'companies', label: 'Companies', Icon: Building2, path: '/admin/companies', show: !!isSuperAdmin },
  ] as const).filter((t) => t.show);
  const current: Tab = tabs.some((t) => t.key === tab) ? tab : (tabs[0]?.key ?? tab);

  return (
    <div>
      {tabs.length > 1 && (
        <div className="flex items-center gap-2 px-3 sm:px-4 pt-2" role="tablist" aria-label="Employee and User Management">
          {tabs.map(({ key, label, Icon, path }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={current === key}
              onClick={() => { if (current !== key) navigate(path); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                current === key ? 'bg-brand-600 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
      )}
      {current === 'companies' ? <CompaniesPage /> : current === 'users' ? <UsersPage /> : <UserAdminPage />}
    </div>
  );
}
