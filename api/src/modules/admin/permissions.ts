import type { Ctx } from '../../lib/context.js';
import { forbidden, unauthorized } from '../../lib/errors.js';

/**
 * Back-office permissions. Roles (table `staff_roles`) are lists of these keys.
 * This list is the source of truth: adding a key here makes it assignable.
 */
export const PERMISSIONS = {
  'dashboard.view': 'عرض لوحة المؤشرات',
  'stores.read': 'عرض المتاجر',
  'stores.write': 'إضافة وتعديل المتاجر',
  'staff.read': 'عرض الموظفين',
  'staff.write': 'إضافة وتعديل الموظفين وأدوارهم',
  'drivers.read': 'عرض السائقين',
  'drivers.write': 'إضافة وتعديل السائقين وحالتهم',
  'orders.read': 'عرض الطلبات',
  'orders.update_status': 'تغيير حالة الطلب',
  'orders.assign_driver': 'إسناد الطلب لسائق',
  'products.read': 'عرض المنتجات',
  'products.write': 'إضافة وتعديل المنتجات والمقاسات',
  'categories.manage': 'إدارة الأقسام وترتيبها وإخفاؤها',
  'banners.manage': 'إدارة بنرات الصفحة الرئيسية',
  'looks.manage': 'إدارة «كمّل اللوك» (متجره فقط لموظفي المتاجر)',
  'reviews.manage': 'مراجعة التقييمات وإخفاء المسيء منها',
  'store.profile': 'تعديل إعدادات متجره',
  'reports.view': 'عرض التقارير والأرباح',
  'stores.commission': 'تحديد نسبة عمولة المتاجر',
  'payouts.read': 'عرض مستحقات المتاجر والتسويات',
  'payouts.manage': 'إنشاء التسويات وتسجيل الدفع',
  'custody.read': 'عرض عُهدة المناديب النقدية',
  'custody.manage': 'تقفيل عُهدة المناديب واستلام المبالغ',
  'finance.view': 'رؤية العمولات وإيراد ستايلو (المدير العام)',
  'returns.manage': 'تسجيل المرتجعات بعد التسليم',
  'customers.block': 'حظر الزبائن وإلغاء الحظر',
  'stores.bank': 'رؤية وتعديل وتوثيق الحسابات البنكية للمتاجر',
  'operations.view': 'إدارة العمليات: الخريطة والطلبات الحية والمناديب',
  'launch.reset': 'الاطلاع على أداة تصفير البيانات قبل الإطلاق (المدير العام)',
  'delivery.pricing': 'سقف رسوم التوصيل وعروض التوصيل',
  'analytics.view': 'عرض تقارير الزوار والضغطات ومسار الطلب',
  'analytics.store': 'أرقام زوار متجره (متجره فقط)',
} as const;

export type Permission = keyof typeof PERMISSIONS;

/**
 * «تكليف المهام»: extra work given to one staff member on top of their role (migration 0035).
 * A task adds its permissions to the role's; a store employee's task stays inside their store.
 */
export const STAFF_TASKS = {
  products: {
    label: 'إضافة وتعديل ونشر المنتجات',
    permissions: ['products.read', 'products.write'] as Permission[],
  },
} as const;
export type StaffTask = keyof typeof STAFF_TASKS;
export const STAFF_TASK_KEYS = Object.keys(STAFF_TASKS) as [StaffTask, ...StaffTask[]];

/** The signed-in back-office user, resolved once per request. */
export interface StaffContext {
  userId: string;
  fullName: string;
  roleKey: string;
  roleName: string;
  permissions: Set<Permission>;
  /** «تكليف المهام» given to this person (their permissions are already in `permissions`). */
  tasks: StaffTask[];
  /** Set for store employees: they only ever see this store's data. */
  storeId: string | null;
  storeName: string | null;
}

export async function loadStaff(ctx: Ctx): Promise<StaffContext> {
  if (!ctx.userId) throw unauthorized();
  const { rows } = await ctx.db.query(
    `SELECT u.id, u.full_name, sm.role_key, sm.store_id, sm.is_active, sm.tasks,
            r.name_ar AS role_name, r.permissions, s.name_ar AS store_name
       FROM staff_members sm
       JOIN users u ON u.id = sm.user_id
       JOIN staff_roles r ON r.key = sm.role_key
       LEFT JOIN stores s ON s.id = sm.store_id
      WHERE sm.user_id = $1`,
    [ctx.userId],
  );
  const r = rows[0];
  if (!r || !r.is_active) throw forbidden('هذا الحساب ليس لديه وصول إلى لوحة الإدارة');
  const tasks = ((r.tasks as string[] | null) ?? []).filter((t): t is StaffTask => t in STAFF_TASKS);
  return {
    userId: r.id,
    fullName: r.full_name,
    roleKey: r.role_key,
    roleName: r.role_name,
    permissions: new Set([
      ...(r.permissions as string[]).filter((p): p is Permission => p in PERMISSIONS),
      ...tasks.flatMap((t) => STAFF_TASKS[t].permissions),
    ]),
    tasks,
    storeId: r.store_id,
    storeName: r.store_name,
  };
}

export function requirePermission(staff: StaffContext, permission: Permission): void {
  if (!staff.permissions.has(permission)) throw forbidden();
}

/**
 * Commission is visible to the general manager only (`finance.view`). For everyone else — store
 * owners, operations, dispatchers — these keys are removed from every back-office response.
 */
export const FINANCE_KEYS = new Set([
  'commission',
  'commissionBps',
  'commissionAmount',
  'currentCommissionBps',
  'effectiveCommissionBps',
  'realisedCommission',
  'returnsCommission',
  'returnedCommission',
  'styloRevenue',
]);

export function redactFinance<T>(value: T): T {
  if (Array.isArray(value)) return value.map(redactFinance) as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (!FINANCE_KEYS.has(k)) out[k] = redactFinance(v);
    return out as T;
  }
  return value;
}
