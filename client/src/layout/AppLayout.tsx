import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import logoMark from '../../../logo/billio-mark.svg';
import { RsPinDialog } from '../components/RsPinDialog.tsx';
import { WhatsNewDialog } from '../components/WhatsNewDialog.tsx';
import { useCompanies } from '../CompanyContext.tsx';
import { CompanySwitcher } from './CompanySwitcher.tsx';

const NAV_ITEMS = [
  { to: '/invoices', label: 'ინვოისები', end: true },
  { to: '/invoices/new', label: 'ახალი ინვოისი', end: true },
  { to: '/quotes', label: 'წინადადებები', end: false },
  { to: '/customers', label: 'მყიდველები', end: false },
  { to: '/products', label: 'პროდუქტები', end: false },
  { to: '/reports', label: 'ანგარიშგება', end: false },
  { to: '/rs', label: 'RS', end: false, rsOnly: true },
  { to: '/settings', label: 'პარამეტრები', end: false },
];

function Brand() {
  return (
    <div className="brand">
      <img className="brand__mark" src={logoMark} alt="" width={32} height={32} />
      <span className="brand__name">Billio</span>
    </div>
  );
}

export function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const { backupWarning, activeCompany } = useCompanies();
  // RS documents only for a company whose RS access is filled in.
  const navItems = NAV_ITEMS.filter((item) => !('rsOnly' in item) || activeCompany?.rsEnabled);

  // Close the phone menu after navigating.
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <Brand />
        <button
          type="button"
          className="topbar__menu-button"
          aria-expanded={menuOpen}
          aria-controls="main-menu"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
            {menuOpen ? (
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            ) : (
              <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            )}
          </svg>
          <span className="visually-hidden">{menuOpen ? 'მენიუს დახურვა' : 'მენიუს გახსნა'}</span>
        </button>
      </header>

      <nav
        id="main-menu"
        className={menuOpen ? 'sidebar sidebar--open' : 'sidebar'}
        aria-label="მთავარი მენიუ"
      >
        <div className="sidebar__brand">
          <Brand />
        </div>
        <CompanySwitcher />
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => (isActive ? 'nav-link nav-link--active' : 'nav-link')}
          >
            {item.label}
          </NavLink>
        ))}
      </nav>

      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} />}

      <main className="app-main">
        {backupWarning && (
          <p className="banner banner--error app-warning" role="alert">
            {backupWarning}{' '}
            <Link to="/settings">პარამეტრები</Link>
          </p>
        )}
        <Outlet />
      </main>
      <RsPinDialog />
      <WhatsNewDialog />
    </div>
  );
}
