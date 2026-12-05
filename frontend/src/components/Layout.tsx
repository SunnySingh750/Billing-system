import React from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { ReceiptText, Package, History, Settings, LogOut, Wrench } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function Layout() {
  const { settings, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
      isActive
        ? 'bg-amber-500 text-slate-950 shadow-xs'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
    }`;

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <header className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            {settings?.shop_logo ? (
              <img src={settings.shop_logo} alt="Logo" className="h-9 w-9 rounded-lg object-cover border border-slate-200" />
            ) : (
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500 text-slate-950">
                <Wrench className="h-5 w-5" />
              </div>
            )}
            <span className="text-base font-bold text-slate-900">
              {settings?.shop_name || 'Hardware Shop'}
            </span>
          </div>

          <nav className="flex items-center gap-1.5">
            <NavLink to="/" end className={navLinkClass}>
              <ReceiptText className="h-4 w-4" />
              <span>Billing</span>
            </NavLink>
            <NavLink to="/products" className={navLinkClass}>
              <Package className="h-4 w-4" />
              <span>Products</span>
            </NavLink>
            <NavLink to="/sales" className={navLinkClass}>
              <History className="h-4 w-4" />
              <span>Bills</span>
            </NavLink>
          </nav>

          <div className="flex items-center gap-1.5">
            <NavLink
              to="/settings"
              className={({ isActive }) =>
                `rounded-xl p-2 transition ${
                  isActive ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                }`
              }
              title="Shop Settings"
            >
              <Settings className="h-5 w-5" />
            </NavLink>
            <button
              onClick={handleLogout}
              className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              title="Logout"
            >
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
        <Outlet />
      </main>
    </div>
  );
}
