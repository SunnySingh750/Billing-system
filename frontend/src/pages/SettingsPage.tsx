import React, { useCallback, useEffect, useState } from 'react';
import { Save, Upload, Database, KeyRound, UserPlus } from 'lucide-react';
import { api } from '../lib/api';
import { ShopSettings, Unit, User } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export default function SettingsPage() {
  const { user, settings, refreshSettings } = useAuth();
  const { showToast } = useToast();
  const isOwner = user?.role === 'owner';

  const [form, setForm] = useState<Partial<ShopSettings>>({});
  const [units, setUnits] = useState<Unit[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [saving, setSaving] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<'staff' | 'owner'>('staff');

  const loadExtras = useCallback(async () => {
    try {
      const uns = await api<Unit[]>('/api/catalog/units');
      setUnits(uns);
      if (isOwner) {
        const usrList = await api<User[]>('/api/auth/users');
        setUsers(usrList);
      }
    } catch {
      // ignore
    }
  }, [isOwner]);

  useEffect(() => {
    if (settings) setForm(settings);
    loadExtras();
  }, [settings, loadExtras]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      await refreshSettings();
      showToast('Shop settings saved', 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save settings', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('logo', file);
    try {
      const res = await api<{ shop_logo: string }>('/api/settings/logo', {
        method: 'POST',
        body: fd,
      });
      setForm((prev) => ({ ...prev, shop_logo: res.shop_logo }));
      await refreshSettings();
      showToast('Shop logo uploaded', 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Logo upload failed', 'error');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      showToast('Password updated successfully', 'success');
      setCurrentPassword('');
      setNewPassword('');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Password change failed', 'error');
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/auth/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          full_name: newFullName,
          password: newUserPass,
          role: newUserRole,
        }),
      });
      showToast('Staff user created', 'success');
      setNewUsername('');
      setNewFullName('');
      setNewUserPass('');
      loadExtras();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to create user', 'error');
    }
  };

  const toggleUserActive = async (u: User) => {
    try {
      await api(`/api/auth/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: u.is_active ? 0 : 1 }),
      });
      loadExtras();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Shop &amp; System Settings</h1>
          <p className="text-sm text-slate-500">Configure shop profile, GST, invoice numbering, printing, security, and backups</p>
        </div>
        {isOwner && (
          <a
            href="/api/settings/backup"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Database className="h-4 w-4" /> Download DB Backup
          </a>
        )}
      </div>

      <form onSubmit={handleSaveSettings} className="space-y-6">
        {/* Shop Profile */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
          <h2 className="text-base font-bold text-slate-900">Shop Profile &amp; Logo</h2>
          <div className="flex flex-wrap items-center gap-4">
            {form.shop_logo ? (
              <img src={form.shop_logo} alt="Shop Logo" className="h-16 w-16 rounded-xl object-contain border border-slate-200" />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-xl border border-dashed border-slate-300 text-xs text-slate-400">
                No Logo
              </div>
            )}
            {isOwner && (
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                <Upload className="h-4 w-4" /> Upload Shop Logo
                <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
              </label>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-slate-700">Shop Name</label>
              <input
                disabled={!isOwner}
                type="text"
                value={form.shop_name || ''}
                onChange={(e) => setForm({ ...form, shop_name: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">Contact Phone</label>
              <input
                disabled={!isOwner}
                type="text"
                value={form.shop_phone || ''}
                onChange={(e) => setForm({ ...form, shop_phone: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">Shop Address</label>
              <input
                disabled={!isOwner}
                type="text"
                value={form.shop_address || ''}
                onChange={(e) => setForm({ ...form, shop_address: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">GSTIN (Optional)</label>
              <input
                disabled={!isOwner}
                type="text"
                value={form.gstin || ''}
                onChange={(e) => setForm({ ...form, gstin: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50"
              />
            </div>
          </div>
        </div>

        {/* Billing, GST & Stock Preferences */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
          <h2 className="text-base font-bold text-slate-900">Billing, GST, Units &amp; Thermal Printer Preferences</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="text-xs font-semibold text-slate-700">Invoice Prefix</label>
              <input
                disabled={!isOwner}
                type="text"
                value={form.invoice_prefix || 'INV'}
                onChange={(e) => setForm({ ...form, invoice_prefix: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">Next Invoice Number</label>
              <input
                disabled={!isOwner}
                type="number"
                min="1"
                value={form.next_invoice_number ?? 1001}
                onChange={(e) => setForm({ ...form, next_invoice_number: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">Default Print Format</label>
              <select
                disabled={!isOwner}
                value={form.default_print_format || 'a4'}
                onChange={(e) =>
                  setForm({ ...form, default_print_format: e.target.value as 'a4' | '80mm' | '58mm' })
                }
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="a4">A4 Invoice</option>
                <option value="80mm">80mm Thermal Receipt</option>
                <option value="58mm">58mm Thermal Receipt</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700">Default GST (%)</label>
              <input
                disabled={!isOwner}
                type="number"
                step="0.01"
                value={form.default_gst_percent ?? 18}
                onChange={(e) => setForm({ ...form, default_gst_percent: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">Default Measurement Unit</label>
              <select
                disabled={!isOwner}
                value={form.default_unit_id || ''}
                onChange={(e) => setForm({ ...form, default_unit_id: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.symbol})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">Default Low Stock Alert</label>
              <input
                disabled={!isOwner}
                type="number"
                step="0.001"
                value={form.low_stock_threshold ?? 5}
                onChange={(e) => setForm({ ...form, low_stock_threshold: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700">Currency Symbol</label>
              <input
                disabled={!isOwner}
                type="text"
                value={form.currency_symbol || '₹'}
                onChange={(e) => setForm({ ...form, currency_symbol: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">WhatsApp Country Code</label>
              <input
                disabled={!isOwner}
                type="text"
                value={form.whatsapp_country_code || '91'}
                onChange={(e) => setForm({ ...form, whatsapp_country_code: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-2">
            <label className="flex items-center gap-2 rounded-xl border border-slate-200 p-3 text-xs font-medium text-slate-700">
              <input
                disabled={!isOwner}
                type="checkbox"
                checked={form.allow_negative_stock === 1}
                onChange={(e) => setForm({ ...form, allow_negative_stock: e.target.checked ? 1 : 0 })}
              />
              Allow negative inventory
            </label>
            <label className="flex items-center gap-2 rounded-xl border border-slate-200 p-3 text-xs font-medium text-slate-700">
              <input
                disabled={!isOwner}
                type="checkbox"
                checked={form.allow_rate_edit_in_pos !== 0}
                onChange={(e) => setForm({ ...form, allow_rate_edit_in_pos: e.target.checked ? 1 : 0 })}
              />
              Allow staff to edit selling rate in POS
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-slate-700">Invoice Footer Message</label>
              <input
                disabled={!isOwner}
                type="text"
                value={form.invoice_footer || ''}
                onChange={(e) => setForm({ ...form, invoice_footer: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">Terms &amp; Conditions</label>
              <input
                disabled={!isOwner}
                type="text"
                value={form.terms_and_conditions || ''}
                onChange={(e) => setForm({ ...form, terms_and_conditions: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {isOwner && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                <Save className="h-4 w-4" /> {saving ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          )}
        </div>
      </form>

      {/* Password & Staff Users */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
          <div className="mb-3 flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-slate-700" />
            <h2 className="text-base font-bold text-slate-900">Change Your Password</h2>
          </div>
          <form onSubmit={handleChangePassword} className="space-y-3">
            <input
              required
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current password"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              type="password"
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 6 characters)"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white">
              Update Password
            </button>
          </form>
        </div>

        {isOwner && (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-slate-700" />
              <h2 className="text-base font-bold text-slate-900">Staff &amp; Access Control</h2>
            </div>
            <form onSubmit={handleAddUser} className="grid grid-cols-2 gap-2">
              <input
                required
                type="text"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="Username"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="text"
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                placeholder="Full Name"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="password"
                minLength={6}
                value={newUserPass}
                onChange={(e) => setNewUserPass(e.target.value)}
                placeholder="Password"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as 'staff' | 'owner')}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="staff">Staff</option>
                <option value="owner">Owner</option>
              </select>
              <button
                type="submit"
                className="col-span-2 rounded-xl bg-slate-900 py-2 text-xs font-semibold text-white"
              >
                Add User
              </button>
            </form>
            <div className="divide-y divide-slate-100 text-xs">
              {users.map((u) => (
                <div key={u.id} className="flex items-center justify-between py-2">
                  <div>
                    <span className="font-semibold text-slate-900">{u.full_name}</span> ({u.username}) —{' '}
                    <span className="capitalize text-slate-500">{u.role}</span>
                  </div>
                  {u.id !== user?.id && (
                    <button
                      onClick={() => toggleUserActive(u)}
                      className={`rounded-lg px-2 py-1 font-semibold ${
                        u.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {u.is_active ? 'Active' : 'Disabled'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
