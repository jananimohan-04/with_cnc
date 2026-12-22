import { COMPANY_MODULES, PERM_CATEGORIES, withSubsAfterHeading, type ModuleDef } from '@/config/permissions';
import { api as retailApi } from '@/retail/api';
import { MENU_CATALOG } from '@/retail/menuCatalog';

export interface AccessPackage {
  id: string;
  name: string;
  description: string;
  bi_enabled: boolean;
  retail_enabled: boolean;
  attendance_enabled: boolean;
  support_open: boolean;
  bi_modules: string[];
  retail_menus: string[];
  updated_by?: string;
  created_at?: string;
  updated_at?: string;
}

export type AccessPackageDraft = Omit<AccessPackage, 'id' | 'created_at' | 'updated_at'> & {
  id?: string | null;
};

export interface RetailCategoryGroup {
  id: string;
  label: string;
  items: { id: string; label: string; path?: string }[];
}

export interface BiCategoryGroup {
  category: string;
  modules: ModuleDef[];
}

export const RETAIL_COMPANY_CATEGORY_IDS: readonly string[] = [
  'overview',
  'operations',
  'commerce',
  'publishing',
  'storefront',
  'browse_categories',
];

export function getAvailableBiCategories(globalDisabledBi: Set<string>): BiCategoryGroup[] {
  return PERM_CATEGORIES.map((cat) => ({
    category: cat,
    modules: withSubsAfterHeading(COMPANY_MODULES.filter((m) => m.category === cat && !globalDisabledBi.has(m.key))),
  })).filter((g) => g.modules.length > 0);
}

export function getAvailableRetailCategories(globalDisabledRetail: Set<string>): RetailCategoryGroup[] {
  return (MENU_CATALOG as unknown as RetailCategoryGroup[])
    .filter((cat) => (RETAIL_COMPANY_CATEGORY_IDS as readonly string[]).includes(cat.id))
    .map((cat) => ({
      id: cat.id,
      label: cat.label,
      items: (cat.items || []).filter((item) => !item.id.startsWith('super_') && !globalDisabledRetail.has(item.id)),
    }))
    .filter((cat) => cat.items.length > 0);
}

export async function fetchAccessPackages(): Promise<AccessPackage[]> {
  const rows = await retailApi.get('/api/admin/access-packages');
  return Array.isArray(rows) ? (rows as AccessPackage[]) : [];
}

export async function saveAccessPackage(pkg: AccessPackageDraft): Promise<AccessPackage> {
  return (await retailApi.post('/api/admin/access-packages', {
    ...pkg,
    id: pkg.id || undefined,
  })) as AccessPackage;
}

export async function deleteAccessPackage(id: string): Promise<void> {
  await retailApi.del('/api/admin/access-packages/' + encodeURIComponent(id));
}
