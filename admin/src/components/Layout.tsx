import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router';

import { useMe } from '@/api/hooks';
import type { Me, Permission, StaffTask } from '@/api/types';
import { request, ApiError, errorMessage } from '@/api/client';
import { clearToken, getToken, markPasswordReset, passwordResetPending } from '@/lib/session';
import { disableWebPush } from '@/lib/webPush';
import { LoginPage } from '@/pages/Login';
import { ChangePasswordModal, PasswordSetupPage } from '@/pages/SetPassword';

import { DriverPromptHost } from './DriverContact';
import { OrderAlertsBar } from './OrderAlerts';
import { Async, Empty, Icon } from './ui';

const NAV: {
  to: string;
  label: string;
  icon: Parameters<typeof Icon>[0]['name'];
  permission: Permission;
  /** Also shown with this permission instead (e.g. a store owner's own numbers). */
  orPermission?: Permission;
  /** Only for staff tied to one store (e.g. «إعدادات متجري»). */
  storeOnly?: boolean;
  /** Only for staff given this task in «الموظفون والصلاحيات» (focused task screen). */
  task?: StaffTask;
}[] = [
  { to: '/', label: 'الرئيسية', icon: 'dashboard', permission: 'dashboard.view' },
  { to: '/catalog', label: 'مهمة المنتجات', icon: 'products', permission: 'products.write', task: 'products' },
  { to: '/operations', label: 'إدارة العمليات', icon: 'drivers', permission: 'operations.view' },
  { to: '/orders', label: 'الطلبات', icon: 'orders', permission: 'orders.read' },
  { to: '/products', label: 'المنتجات والمقاسات', icon: 'products', permission: 'products.read' },
  { to: '/categories', label: 'الأقسام', icon: 'categories', permission: 'categories.manage' },
  { to: '/looks', label: 'كمّل اللوك', icon: 'looks', permission: 'looks.manage' },
  { to: '/banners', label: 'بنرات الرئيسية', icon: 'banners', permission: 'banners.manage' },
  { to: '/delivery-pricing', label: 'التوصيل والعروض', icon: 'drivers', permission: 'delivery.pricing' },
  { to: '/reviews', label: 'التقييمات', icon: 'star', permission: 'reviews.manage' },
  { to: '/reports', label: 'التقارير والأرباح', icon: 'reports', permission: 'reports.view' },
  { to: '/visitors', label: 'الزوار والضغطات', icon: 'reports', permission: 'analytics.view', orPermission: 'analytics.store' },
  { to: '/payouts', label: 'مستحقات المتاجر', icon: 'payouts', permission: 'payouts.read' },
  { to: '/custody', label: 'عُهدة المناديب', icon: 'custody', permission: 'custody.read' },
  { to: '/my-store', label: 'إعدادات متجري', icon: 'settings', permission: 'store.profile', storeOnly: true },
  { to: '/stores', label: 'المتاجر', icon: 'stores', permission: 'stores.read' },
  { to: '/staff', label: 'الموظفون والصلاحيات', icon: 'staff', permission: 'staff.read' },
  { to: '/drivers', label: 'السائقون', icon: 'drivers', permission: 'drivers.read' },
];

/** Re-renders when the session token changes (sign-in, sign-out, expiry). */
function useSessionToken(): string | null {
  const [token, set] = useState(getToken);
  useEffect(() => {
    const sync = () => set(getToken());
    window.addEventListener('stylo-session', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('stylo-session', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return token;
}

export function Layout() {
  const token = useSessionToken();
  const qc = useQueryClient();
  // A new session (or none) must never see the previous user's cached data. Clear it *before*
  // rendering the signed-in screens: clearing in an effect would cancel their first requests.
  const [lastToken, setLastToken] = useState(token);
  if (lastToken !== token) {
    setLastToken(token);
    qc.clear();
  }
  if (!token) return <LoginPage />;
  return <SignedIn key={token} />;
}

function SignedIn() {
  const me = useMe();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  // «نسيت كلمة المرور؟»: signed in with a code to choose a new password first.
  const [resetting, setResetting] = useState(passwordResetPending);
  const [changingPassword, setChangingPassword] = useState(false);
  const contentRef = useRef<HTMLElement>(null);
  // Phones: the menu is a drawer; it closes on navigation and with Escape.
  useEffect(() => setMenuOpen(false), [location.pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);
  useTableCardLabels(contentRef);
  if (me.isError) {
    const err = me.error;
    // Signed in, but not (or no longer) allowed into the back office.
    if (err instanceof ApiError && err.status === 403) {
      clearToken();
      return <LoginPage notice={errorMessage(err)} />;
    }
  }
  const m = me.data;
  // «كلمة مرور الطاقم»: no back office until the person has a password (first sign-in, or reset).
  if (m && (m.passwordSet === false || resetting)) {
    return (
      <PasswordSetupPage
        reset={resetting && m.passwordSet !== false}
        onDone={() => setResetting(false)}
        onSignOut={() => {
          markPasswordReset(false);
          void signOut();
        }}
      />
    );
  }
  if (m && location.pathname === '/' && !m.permissions.includes('dashboard.view') && m.tasks?.includes('products')) {
    return <Navigate to="/catalog" replace />;
  }
  // «مهمة المنتجات»: a focused screen — no menu, no order alerts, nothing else of the back office.
  if (location.pathname === '/catalog' || location.pathname.startsWith('/catalog/')) {
    const others = m ? NAV.filter((n) => !n.task && navAllowed(m, n)).length : 0;
    return (
      <div className="focus-shell">
        <header className="focus-bar">
          <img className="focus-logo" src={`${import.meta.env.BASE_URL}brand/logo-horizontal-reversed.svg`} alt="STYLO" />
          <span className="focus-title">مهمة المنتجات</span>
          <span className="focus-spacer" />
          {others > 0 && (
            <Link className="focus-link" to="/">
              اللوحة الكاملة
            </Link>
          )}
          {m?.passwordSet && (
            <button className="focus-link" onClick={() => setChangingPassword(true)}>
              كلمة المرور
            </button>
          )}
          <button className="focus-link" onClick={() => void signOut()}>
            تسجيل الخروج
          </button>
        </header>
        {changingPassword && <ChangePasswordModal onClose={() => setChangingPassword(false)} />}
        <main className="content focus-content" ref={contentRef}>
          <Async query={me}>
            {(mm) =>
              canOpen(mm, location.pathname) ? (
                <Outlet />
              ) : (
                <Empty title="هذه المهمة غير مُسندة إليك" hint="اطلبها من مدير ستايلو في «الموظفون والصلاحيات»." />
              )
            }
          </Async>
        </main>
      </div>
    );
  }
  return (
    <div className={`shell${menuOpen ? ' menu-open' : ''}`}>
      <aside className="sidebar" id="admin-menu">
        <div className="brand">
          <img className="brand-logo" src={`${import.meta.env.BASE_URL}brand/logo-horizontal-reversed.svg`} alt="STYLO — MORE THAN FASHION" />
          {/* STYLO Admin for Stylo staff, STYLO Store for a store's own team. */}
          <div className="brand-sub">
            <span className="brand-pill">{me.data?.store ? 'STYLO STORE' : 'STYLO ADMIN'}</span>
            {me.data?.store ? 'لوحة المتجر' : 'لوحة الإدارة والعمل'}
          </div>
        </div>
        {NAV.filter(
          (n) => !!me.data && navAllowed(me.data, n),
        ).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'} className="nav-link">
            <Icon name={n.icon} />
            {n.label}
          </NavLink>
        ))}
        <div className="sidebar-foot">ستايلو — كل ستايل في مكان واحد</div>
      </aside>

      <div className="menu-backdrop" onClick={() => setMenuOpen(false)} aria-hidden="true" />

      <div className="main">
        <header className="topbar">
          <button
            type="button"
            className="menu-btn"
            aria-label="القائمة"
            aria-expanded={menuOpen}
            aria-controls="admin-menu"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <Icon name={menuOpen ? 'x' : 'menu'} size={22} />
          </button>
          {me.data ? <Who me={me.data} /> : <span />}
          <div className="row">
            {me.data?.passwordSet && (
              <button className="btn btn-ghost btn-sm" onClick={() => setChangingPassword(true)}>
                كلمة المرور
              </button>
            )}
            <button className="btn btn-ghost btn-sm" onClick={() => void signOut()}>
              تسجيل الخروج
            </button>
          </div>
        </header>
        <main className="content" ref={contentRef}>
          <Async query={me}>
            {(m) =>
              canOpen(m, location.pathname) ? (
                <>
                  <OrderAlertsBar me={m} />
                  <Outlet />
                  <DriverPromptHost />
                  {changingPassword && <ChangePasswordModal onClose={() => setChangingPassword(false)} />}
                </>
              ) : (
                <Empty title="ليست لديك صلاحية لهذه الصفحة" hint="اطلب الصلاحية من مدير ستايلو إن كنت تحتاجها." />
              )
            }
          </Async>
        </main>
      </div>
    </div>
  );
}

/**
 * Phones show tables as cards (CSS, ≤ 700 px): each cell needs its column title as `data-label`.
 * Pages keep plain <table className="table"> markup; this copies the <th> text onto the cells
 * whenever the content changes. Add `table-scroll` to a table that must stay a grid (inputs matrix).
 */
function useTableCardLabels(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const label = () => {
      for (const table of root.querySelectorAll<HTMLTableElement>('table.table:not(.table-scroll)')) {
        const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent?.trim() ?? '');
        for (const row of table.querySelectorAll<HTMLTableRowElement>('tbody tr, tfoot tr')) {
          [...row.cells].forEach((cell, i) => {
            const text = cell.colSpan > 1 ? '' : (heads[i] ?? '');
            if (cell.dataset.label !== text) cell.dataset.label = text;
          });
        }
      }
    };
    label();
    const observer = new MutationObserver(label);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [ref]);
}

/**
 * A page typed directly in the address bar is opened only with its permission (the same one that
 * shows it in the menu), so it never fires requests the API would refuse. The API stays the guard.
 */
function canOpen(me: Me, pathname: string): boolean {
  const item = NAV.find((n) => n.to !== '/' && (pathname === n.to || pathname.startsWith(`${n.to}/`)));
  return !item || navAllowed(me, item);
}

async function signOut() {
  await disableWebPush();
  try {
    await request('POST', '/auth/logout');
  } catch {
    /* the session may already be gone */
  }
  clearToken();
}

function Who({ me }: { me: Me }) {
  return (
    <div className="who">
      <div className="avatar">{me.fullName.charAt(0)}</div>
      <div>
        <div className="who-name">{me.fullName}</div>
        <div className="who-role">
          {me.role.name}
          {me.store ? ` · ${me.store.name}` : ''}
        </div>
      </div>
    </div>
  );
}

function navAllowed(me: Me, n: (typeof NAV)[number]): boolean {
  return (
    (me.permissions.includes(n.permission) || (!!n.orPermission && me.permissions.includes(n.orPermission))) &&
    (!n.storeOnly || !!me.store) &&
    (!n.task || (me.tasks ?? []).includes(n.task))
  );
}

/** Hides children unless the signed-in staff member has the permission. */
export function Can({ permission, children }: { permission: Permission; children: React.ReactNode }) {
  const me = useMe();
  return me.data?.permissions.includes(permission) ? <>{children}</> : null;
}

export function useCan(permission: Permission): boolean {
  return useMe().data?.permissions.includes(permission) ?? false;
}
