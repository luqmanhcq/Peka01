import { useState } from 'react';
import {
  useUsers,
  useCreateUser,
  useUpdateUser,
  useResetPassword,
  useOpds,
} from '../../hooks/planning';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { Modal } from '../../components/ui/modal';
import { RoleBadge, Badge } from '../../components/ui/badge';
import { Skeleton } from '../../components/ui/skeleton';
import { notify } from '../../components/ui/toast';
import { Plus, KeyRound, ShieldCheck } from 'lucide-react';
import type { UserRecord } from '../../lib/types';

export default function UsersPage() {
  const { data: users, isLoading } = useUsers();
  const { data: opds } = useOpds();
  const createUser = useCreateUser();
  const updateUser = useUpdateUser();
  const resetPassword = useResetPassword();

  const [showNew, setShowNew] = useState(false);
  const [editUser, setEditUser] = useState<UserRecord | null>(null);
  const [resetUser, setResetUser] = useState<UserRecord | null>(null);
  const [resetPw, setResetPw] = useState('');

  const [form, setForm] = useState({
    username: '',
    nama: '',
    role: 'operator',
    opdIds: [] as string[],
    aktif: true,
    password: '',
  });

  const opdOptions = (opds ?? []).map((o) => ({ value: o.id, label: o.nama }));

  const openCreate = () => {
    setForm({ username: '', nama: '', role: 'operator', opdIds: [], aktif: true, password: '' });
    setShowNew(true);
  };

  const openEdit = (u: UserRecord) => {
    setForm({
      username: u.username,
      nama: u.nama,
      role: u.role,
      opdIds: (u.opd ?? []).map((o) => o.id),
      aktif: u.aktif,
      password: '',
    });
    setEditUser(u);
  };

  const submitCreate = async () => {
    try {
      await createUser.mutateAsync({
        username: form.username,
        nama: form.nama,
        role: form.role,
        opdIds: form.opdIds,
        aktif: form.aktif,
        password: form.password,
      });
      notify.success('Pengguna berhasil dibuat');
      setShowNew(false);
    } catch {
      notify.error('Gagal membuat pengguna');
    }
  };

  const submitEdit = async () => {
    if (!editUser) return;
    try {
      await updateUser.mutateAsync({
        id: editUser.id,
        dto: {
          nama: form.nama,
          role: form.role,
          opdIds: form.opdIds,
          aktif: form.aktif,
        },
      });
      notify.success('Perubahan disimpan');
      setEditUser(null);
    } catch {
      notify.error('Gagal menyimpan perubahan');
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

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Pengguna</h2>
          <p className="text-sm text-slate-500">Kelola akun admin dan operator.</p>
        </div>
        <Button size="sm" onClick={openCreate}>
          <Plus className="h-4 w-4 mr-1" />
          Tambah Pengguna
        </Button>
      </div>

      {isLoading && <Skeleton className="h-64 w-full" />}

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
              onValueChange={(v) => setForm({ ...form, role: v })}
              options={[
                { value: 'operator', label: 'Operator' },
                { value: 'admin', label: 'Admin' },
              ]}
            />
          </Field>
          <Field label="Password awal">
            <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
          </Field>
          <Field label="OPD (untuk operator)">
            <OpdMultiSelect value={form.opdIds} onChange={(ids) => setForm({ ...form, opdIds: ids })} options={opdOptions} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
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
              onValueChange={(v) => setForm({ ...form, role: v })}
              options={[
                { value: 'operator', label: 'Operator' },
                { value: 'admin', label: 'Admin' },
              ]}
            />
          </Field>
          <Field label="OPD">
            <OpdMultiSelect value={form.opdIds} onChange={(ids) => setForm({ ...form, opdIds: ids })} options={opdOptions} />
          </Field>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={form.aktif}
              onChange={(e) => setForm({ ...form, aktif: e.target.checked })}
              className="h-4 w-4 accent-[#30AFFF]"
            />
            Aktif
          </label>
          <div className="flex justify-end gap-2 pt-2">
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
        <ShieldCheck className="h-3.5 w-3.5" />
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
  return (
    <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
      {options.map((o) => (
        <label key={o.value} className="flex items-center gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 accent-[#30AFFF]"
            checked={value.includes(o.value)}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? [...value, o.value]
                  : value.filter((x) => x !== o.value)
              )
            }
          />
          <span className="line-clamp-1">{o.label}</span>
        </label>
      ))}
      {options.length === 0 && <p className="text-xs text-slate-400">Belum ada OPD</p>}
    </div>
  );
}
