import { useState, useEffect, useRef } from 'react';
import {
  useUsers,
  useCreateUser,
  useUpdateUser,
  useResetPassword,
  useOpds,
  useScopeOptions,
} from '../../hooks/planning';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { Modal } from '../../components/ui/modal';
import { RoleBadge, Badge } from '../../components/ui/badge';
import { Skeleton } from '../../components/ui/skeleton';
import { notify } from '../../components/ui/toast';
import { Plus, KeyRound, ChevronDown, ChevronUp } from 'lucide-react';
import type { UserRecord } from '../../lib/types';
import { createPortal } from 'react-dom';

export default function UsersPage() {
  const { data: users, isLoading: usersLoading } = useUsers();
  const { data: opds } = useOpds();
  const { data: scopeOptions, isLoading: scopeLoading } = useScopeOptions();
  const createUser = useCreateUser();
  const updateUser = useUpdateUser();
  const resetPassword = useResetPassword();

  const [showNew, setShowNew] = useState(false);
  const [editUser, setEditUser] = useState<UserRecord | null>(null);
  const [resetUser, setResetUser] = useState<UserRecord | null>(null);
  const [resetPw, setResetPw] = useState('');

  // Extended form state untuk role baru
  const [form, setForm] = useState({
    username: '',
    nama: '',
    role: 'operator',
    opdIds: [] as string[],
    aktif: true,
    password: '',
    // scope fields
    scopeUnitId: '' as string,
    scopeKecamatan: '' as string,
    jenjang: 'SD' as 'SD' | 'SMP',
  });

  const opdOptions = (opds ?? []).map((o) => ({ value: o.id, label: o.nama }));
  const uptUnitOptions = (scopeOptions?.uptUnits ?? []).map((u) => ({ value: u.id, label: `${u.nama} (${u.opd_nama})` }));
  const smpUnitOptions = (scopeOptions?.smpUnits ?? []).map((u) => ({ value: u.id, label: `${u.nama} (${u.opd_nama})` }));
  const kecamatanOptions = (scopeOptions?.kecamatanList ?? []).map((k) => ({
    value: k,
    label: k === 'LAINNYA' ? 'LAINNYA (SD tanpa kecamatan)' : k,
  }));

  const isUnitOperatorRole = (role: string) => role === 'upt_kesehatan' || role === 'operator_pendidikan';
  const isUPTKesehatan = form.role === 'upt_kesehatan';
  const isOpPendidikan = form.role === 'operator_pendidikan';
  const isOpPendidikanSD = isOpPendidikan && form.jenjang === 'SD';
  const isOpPendidikanSMP = isOpPendidikan && form.jenjang === 'SMP';

  const openCreate = () => {
    setForm({
      username: '',
      nama: '',
      role: 'operator',
      opdIds: [],
      aktif: true,
      password: '',
      scopeUnitId: '',
      scopeKecamatan: '',
      jenjang: 'SD',
    });
    setShowNew(true);
  };

  const openEdit = (u: UserRecord) => {
    const opdIds = (u.opd ?? []).map((o) => o.id);
    setForm({
      username: u.username,
      nama: u.nama,
      role: u.role,
      opdIds,
      aktif: u.aktif,
      password: '',
      scopeUnitId: u.scopeUnitId || '',
      scopeKecamatan: u.scopeKecamatan || '',
      jenjang: u.scopeKecamatan ? 'SD' : (u.scopeUnitId ? 'SMP' : 'SD'),
    });
    setEditUser(u);
  };

  const submitCreate = async () => {
    try {
      const payload: any = {
        username: form.username,
        nama: form.nama,
        role: form.role,
        opdIds: form.opdIds,
        aktif: form.aktif,
        password: form.password,
      };

      // Tambahkan scope fields untuk role baru
      if (form.role === 'upt_kesehatan') {
        payload.scopeUnitId = form.scopeUnitId;
      }
      if (form.role === 'operator_pendidikan') {
        payload.jenjang = form.jenjang;
        if (form.jenjang === 'SD') {
          payload.scopeKecamatan = form.scopeKecamatan;
        } else {
          payload.scopeUnitId = form.scopeUnitId;
          payload.jenjang = 'SMP';
        }
      }

      await createUser.mutateAsync(payload);
      notify.success('Pengguna berhasil dibuat');
      setShowNew(false);
    } catch (e: any) {
      notify.error(e?.response?.data?.message || 'Gagal membuat pengguna');
    }
  };

  const submitEdit = async () => {
    if (!editUser) return;
    try {
      const dto: any = {
        nama: form.nama,
        role: form.role,
        opdIds: form.opdIds,
        aktif: form.aktif,
      };

      // Scope fields bisa diubah
      if (form.role === 'upt_kesehatan') {
        dto.scopeUnitId = form.scopeUnitId;
      } else {
        dto.scopeUnitId = null;
      }
      if (form.role === 'operator_pendidikan') {
        if (form.jenjang === 'SD') {
          dto.scopeKecamatan = form.scopeKecamatan;
          dto.scopeUnitId = null;
        } else {
          dto.scopeUnitId = form.scopeUnitId;
          dto.scopeKecamatan = null;
        }
      } else {
        dto.scopeKecamatan = null;
      }

      await updateUser.mutateAsync({
        id: editUser.id,
        dto,
      });
      notify.success('Perubahan disimpan');
      setEditUser(null);
    } catch (e: any) {
      notify.error(e?.response?.data?.message || 'Gagal menyimpan perubahan');
    }
  };

  const submitReset = async () => {
    if (!resetUser || resetPw.length < 6) return;
    try {
      await resetPassword.mutateAsync({ id: resetUser.id, newPassword: resetPw });
      notify.success(`Password ${resetUser.username} direset`);
      setResetUser(null);
      setResetPw('');
    } catch {
      notify.error('Gagal reset password');
    }
  };

  // Render scope label untuk tabel
  const getScopeLabel = (u: UserRecord): string => {
    if (u.role === 'upt_kesehatan' && u.scopeUnit) {
      return `UPT: ${u.scopeUnit.nama}`;
    }
    if (u.role === 'operator_pendidikan') {
      if (u.scopeKecamatan && u.scopeKecamatan !== 'LAINNYA') {
        return `SD Kec. ${u.scopeKecamatan}`;
      }
      if (u.scopeKecamatan === 'LAINNYA') {
        return 'SD: Lainnya';
      }
      if (u.scopeUnit) {
        return `SMP: ${u.scopeUnit.nama}`;
      }
    }
    return '-';
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Pengguna</h2>
          <p className="text-sm text-slate-500">Kelola akun admin, operator, dan unit perencana.</p>
        </div>
        <Button size="sm" onClick={openCreate}>
          <Plus className="h-4 w-4 mr-1" />
          Tambah Pengguna
        </Button>
      </div>

      {(usersLoading || scopeLoading) && <Skeleton className="h-64 w-full" />}

      {users && users.length === 0 && (
        <Card className="py-16 text-center text-sm text-slate-400">Belum ada pengguna.</Card>
      )}

      {users && users.length > 0 && (
        <Card className="overflow-hidden">
          <div className="scroll-thin overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2.5">Username</th>
                  <th className="px-4 py-2.5">Nama</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Scope</th>
                  <th className="px-4 py-2.5">OPD</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-700">{u.username}</td>
                    <td className="px-4 py-2.5 text-slate-700">{u.nama}</td>
                    <td className="px-4 py-2.5">
                      <RoleBadge role={u.role} />
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 max-w-[200px] truncate">{getScopeLabel(u)}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {(u.opd ?? []).slice(0, 2).map((o) => (
                          <Badge key={o.id} variant="slate">
                            {o.nama}
                          </Badge>
                        ))}
                        {(u.opd ?? []).length > 2 && (
                          <Badge variant="slate">+{u.opd!.length - 2}</Badge>
                        )}
                        {(u.opd ?? []).length === 0 && (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant={u.aktif ? 'green' : 'red'}>{u.aktif ? 'Aktif' : 'Nonaktif'}</Badge>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" onClick={() => openEdit(u)}>
                          Edit
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setResetUser(u)}>
                          <KeyRound className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Create modal */}
      <Modal open={showNew} onOpenChange={setShowNew} title="Tambah Pengguna">
        <div className="space-y-3">
          <Field label="Username">
            <Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
          </Field>
          <Field label="Nama lengkap">
            <Input value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} required />
          </Field>
          <Field label="Role">
            <Select
              value={form.role}
              onValueChange={(v) => setForm({ ...form, role: v, scopeUnitId: '', scopeKecamatan: '' })}
              options={[
                { value: 'admin', label: 'Admin' },
                { value: 'operator', label: 'Operator OPD' },
                { value: 'upt_kesehatan', label: 'UPT Dinas Kesehatan' },
                { value: 'operator_pendidikan', label: 'Operator Bidang Pendidikan' },
              ]}
            />
          </Field>
          <Field label="Password awal (min. 6 karakter)">
            <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
          </Field>

          {/* OPD field - hanya untuk admin dan operator */}
          {(form.role === 'admin' || form.role === 'operator') && (
            <Field label="OPD">
              <OpdMultiSelect value={form.opdIds} onChange={(ids) => setForm({ ...form, opdIds: ids })} options={opdOptions} />
            </Field>
          )}

          {/* Scope fields untuk role baru */}
          {isUPTKesehatan && (
            <Field label="Unit UPT / Puskesmas (wajib)">
              <Select
                value={form.scopeUnitId}
                onValueChange={(v) => setForm({ ...form, scopeUnitId: v })}
                options={uptUnitOptions}
                placeholder="Pilih unit UPT/Puskesmas"
              />
            </Field>
          )}

          {isOpPendidikan && (
            <Field label="Jenjang">
              <Select
                value={form.jenjang}
                onValueChange={(v) => setForm({ ...form, jenjang: v as 'SD' | 'SMP', scopeUnitId: '', scopeKecamatan: '' })}
                options={[
                  { value: 'SD', label: 'SD (berdasarkan Kecamatan)' },
                  { value: 'SMP', label: 'SMP (berdasarkan UNOR/Unit)' },
                ]}
              />
            </Field>
          )}

          {isOpPendidikanSD && (
            <Field label="Kecamatan (wajib)">
              <Select
                value={form.scopeKecamatan}
                onValueChange={(v) => setForm({ ...form, scopeKecamatan: v })}
                options={kecamatanOptions}
                placeholder="Pilih kecamatan"
              />
            </Field>
          )}

          {isOpPendidikanSMP && (
            <Field label="Unit SMP (wajib)">
              <Select
                value={form.scopeUnitId}
                onValueChange={(v) => setForm({ ...form, scopeUnitId: v })}
                options={smpUnitOptions}
                placeholder="Pilih unit SMP"
              />
            </Field>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button variant="secondary" size="sm" onClick={() => setShowNew(false)}>
              Batal
            </Button>
            <Button size="sm" onClick={submitCreate} disabled={createUser.isPending}>
              {createUser.isPending ? 'Memproses…' : 'Buat'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Edit modal */}
      <Modal open={!!editUser} onOpenChange={(o) => !o && setEditUser(null)} title={`Edit ${editUser?.username ?? ''}`}>
        <div className="space-y-3">
          <Field label="Nama lengkap">
            <Input value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} />
          </Field>
          <Field label="Role">
            <Select
              value={form.role}
              onValueChange={(v) => setForm({ ...form, role: v, scopeUnitId: '', scopeKecamatan: '' })}
              options={[
                { value: 'admin', label: 'Admin' },
                { value: 'operator', label: 'Operator OPD' },
                { value: 'upt_kesehatan', label: 'UPT Dinas Kesehatan' },
                { value: 'operator_pendidikan', label: 'Operator Bidang Pendidikan' },
              ]}
            />
          </Field>

          {/* OPD field - hanya untuk admin dan operator */}
          {(form.role === 'admin' || form.role === 'operator') && (
            <Field label="OPD">
              <OpdMultiSelect value={form.opdIds} onChange={(ids) => setForm({ ...form, opdIds: ids })} options={opdOptions} />
            </Field>
          )}

          {/* Scope fields untuk role baru */}
          {isUPTKesehatan && (
            <Field label="Unit UPT / Puskesmas (wajib)">
              <Select
                value={form.scopeUnitId}
                onValueChange={(v) => setForm({ ...form, scopeUnitId: v })}
                options={uptUnitOptions}
                placeholder="Pilih unit UPT/Puskesmas"
              />
            </Field>
          )}

          {isOpPendidikan && (
            <Field label="Jenjang">
              <Select
                value={form.jenjang}
                onValueChange={(v) => setForm({ ...form, jenjang: v as 'SD' | 'SMP', scopeUnitId: '', scopeKecamatan: '' })}
                options={[
                  { value: 'SD', label: 'SD (berdasarkan Kecamatan)' },
                  { value: 'SMP', label: 'SMP (berdasarkan UNOR/Unit)' },
                ]}
              />
            </Field>
          )}

          {isOpPendidikanSD && (
            <Field label="Kecamatan (wajib)">
              <Select
                value={form.scopeKecamatan}
                onValueChange={(v) => setForm({ ...form, scopeKecamatan: v })}
                options={kecamatanOptions}
                placeholder="Pilih kecamatan"
              />
            </Field>
          )}

          {isOpPendidikanSMP && (
            <Field label="Unit SMP (wajib)">
              <Select
                value={form.scopeUnitId}
                onValueChange={(v) => setForm({ ...form, scopeUnitId: v })}
                options={smpUnitOptions}
                placeholder="Pilih unit SMP"
              />
            </Field>
          )}

          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={form.aktif}
              onChange={(e) => setForm({ ...form, aktif: e.target.checked })}
              className="h-4 w-4 accent-[#30AFFF]"
            />
            Aktif
          </label>
          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button variant="secondary" size="sm" onClick={() => setEditUser(null)}>
              Batal
            </Button>
            <Button size="sm" onClick={submitEdit} disabled={updateUser.isPending}>
              {updateUser.isPending ? 'Memproses…' : 'Simpan'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Reset password modal */}
      <Modal open={!!resetUser} onOpenChange={(o) => !o && setResetUser(null)} title={`Reset password ${resetUser?.username ?? ''}`}>
        <div className="space-y-3">
          <Field label="Password baru (min. 6 karakter)">
            <Input type="password" value={resetPw} onChange={(e) => setResetPw(e.target.value)} required />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setResetUser(null)}>
              Batal
            </Button>
            <Button size="sm" onClick={submitReset} disabled={resetPassword.isPending || resetPw.length < 6}>
              {resetPassword.isPending ? 'Memproses…' : 'Reset'}
            </Button>
          </div>
        </div>
      </Modal>

      <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
        Halaman ini hanya dapat diakses oleh admin.
      </p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium text-slate-700">{label}</label>
      {children}
    </div>
  );
}

function OpdMultiSelect({
  value,
  onChange,
  options,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  options: { value: string; label: string }[];
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const selectedLabels = options.filter((o) => value.includes(o.value)).map((o) => o.label).join(', ');

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (triggerRef.current && !triggerRef.current.contains(event.target as Node)) {
        if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
          setOpen(false);
        }
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  // Calculate dropdown position
  const getDropdownStyles = () => {
    if (!triggerRef.current) return {};
    
    const triggerRect = triggerRef.current.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const dropdownMaxHeight = 200; // max-h-48 = 192px, but let's use 200 for calculation
    const spaceBelow = viewportHeight - triggerRect.bottom;
    const spaceAbove = triggerRect.top;
    
    const shouldOpenUpward = spaceBelow < dropdownMaxHeight && spaceAbove > spaceBelow;
    
    return {
      top: shouldOpenUpward ? undefined : triggerRect.bottom + window.scrollY + 4,
      bottom: shouldOpenUpward ? viewportHeight - triggerRect.top + window.scrollY + 4 : undefined,
      left: triggerRect.left + window.scrollX,
      width: triggerRect.width,
      maxHeight: dropdownMaxHeight,
    };
  };

  const dropdownStyles = getDropdownStyles();

  const dropdownContent = (
    <div
      ref={dropdownRef}
      className="rounded-lg border border-slate-200 bg-white shadow-lg overflow-auto z-[60]"
      style={{
        position: 'fixed',
        top: dropdownStyles.top,
        bottom: dropdownStyles.bottom,
        left: dropdownStyles.left,
        width: dropdownStyles.width,
        maxHeight: dropdownStyles.maxHeight,
      }}
    >
      {options.map((o) => (
        <label key={o.value} className="flex items-center gap-2 px-3 py-2 hover:bg-slate-50 cursor-pointer">
          <input
            type="checkbox"
            checked={value.includes(o.value)}
            onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))}
            className="h-4 w-4 accent-[#30AFFF]"
          />
          <span className="text-sm text-slate-700">{o.label}</span>
        </label>
      ))}
    </div>
  );

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-left hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
      >
        <span className={selectedLabels ? 'text-slate-700' : 'text-slate-400'}>{selectedLabels || 'Pilih OPD…'}</span>
        <span className="flex items-center gap-1 text-slate-400">
          <span>{value.length} dipilih</span>
          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </span>
      </button>
      {open && createPortal(dropdownContent, document.body)}
    </div>
  );
}