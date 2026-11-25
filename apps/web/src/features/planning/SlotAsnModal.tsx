import { useState } from 'react';
import { useAuthStore } from '../../store/auth';
import { Modal } from '../../components/ui/modal';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Skeleton } from '../../components/ui/skeleton';
import { notify } from '../../components/ui/toast';
import { useSlotAsn, useUnassignAsn, type SlotAsnRow } from '../../hooks/planning';
import { Users, Search, Loader2, AlertTriangle, X, UserPlus } from 'lucide-react';

interface SlotAsnModalProps {
  jabatanSatuanId: string | null;
  onClose: () => void;
  /** Buka modal Petakan ASN dengan slot ini sebagai target. */
  onAssignToSlot?: (jsId: string) => void;
}

function statusVariant(s?: string) {
  if (s === 'linked') return 'green' as const;
  if (s === 'review') return 'amber' as const;
  if (s === 'exception') return 'red' as const;
  if (s === 'unmapped' || s === 'unlinked') return 'slate' as const;
  return 'primary' as const;
}

export default function SlotAsnModal({ jabatanSatuanId, onClose, onAssignToSlot }: SlotAsnModalProps) {
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role === 'admin';
  const { data, isLoading, refetch } = useSlotAsn(jabatanSatuanId);
  const unassignMut = useUnassignAsn();
  const [search, setSearch] = useState('');

  const open = jabatanSatuanId !== null;
  const s = data?.slot;

  const filtered: SlotAsnRow[] = (() => {
    if (!data) return [];
    if (!search) return data.asn;
    const q = search.toLowerCase();
    return data.asn.filter(
      (a) =>
        a.nip.includes(q) ||
        a.nama.toLowerCase().includes(q) ||
        (a.jabatan_nama || '').toLowerCase().includes(q) ||
        (a.unor_nama || '').toLowerCase().includes(q)
    );
  })();

  const overAbk = s ? s.bezetting_total > s.abk : false;
  const sisa = s ? s.abk - s.bezetting_total : 0;

  const handleUnassign = async (nip: string) => {
    try {
      const r = await unassignMut.mutateAsync(nip);
      if (r.ok) {
        notify(`ASN ${nip} dilepas (status: review)`);
        refetch();
      }
    } catch {
      notify('Gagal melepas ASN');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={s ? `${s.jabatan} — ${s.unit}` : 'Detail Bezetting'}
      description={
        s
          ? `ABK ${s.abk} · Bezetting ${s.bezetting_total} (CPNS ${s.cpns} · PNS ${s.pns} · PPPK ${s.pppk})`
          : ''
      }
      className="max-w-2xl"
    >
      <div className="space-y-4">
        {isLoading && !data && (
          <div className="space-y-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
          </div>
        )}

        {data && s && (
          <>
            {/* KPI bar */}
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded-lg bg-slate-50 p-2">
                <div className="text-[10px] uppercase text-slate-500">ABK</div>
                <div className="text-base font-bold tabular-nums">{s.abk}</div>
              </div>
              <div className="rounded-lg bg-slate-50 p-2">
                <div className="text-[10px] uppercase text-slate-500">Bezetting</div>
                <div
                  className={
                    'text-base font-bold tabular-nums ' +
                    (overAbk ? 'text-red-600' : 'text-slate-900')
                  }
                >
                  {s.bezetting_total}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-2">
                <div className="text-[10px] uppercase text-slate-500">Sisa</div>
                <div
                  className={
                    'text-base font-bold tabular-nums ' +
                    (sisa < 0 ? 'text-red-600' : sisa === 0 ? 'text-amber-600' : 'text-emerald-600')
                  }
                >
                  {sisa}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-2">
                <div className="text-[10px] uppercase text-slate-500">ASN</div>
                <div className="text-base font-bold tabular-nums">{data.total_asn}</div>
              </div>
            </div>

            {/* Over-ABK banner */}
            {overAbk && (
              <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  Bezetting melebihi ABK ({s.bezetting_total} &gt; {s.abk}) — perlu review manual.
                </span>
              </div>
            )}

            {/* Search */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari NIP / nama / jabatan…"
                className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              />
            </div>

            {/* ASN table */}
            <div className="max-h-[40vh] overflow-y-auto rounded-lg border border-slate-200">
              {filtered.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  {data.asn.length === 0
                    ? 'Tidak ada ASN di slot ini.'
                    : 'Tidak cocok dengan pencarian.'}
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50">
                    <tr>
                      <th className="border-b border-slate-200 px-2 py-1.5 text-left font-semibold text-slate-500">
                        NIP
                      </th>
                      <th className="border-b border-slate-200 px-2 py-1.5 text-left font-semibold text-slate-500">
                        Nama
                      </th>
                      <th className="border-b border-slate-200 px-2 py-1.5 text-center font-semibold text-slate-500">
                        Jenis
                      </th>
                      <th className="border-b border-slate-200 px-2 py-1.5 text-left font-semibold text-slate-500">
                        Jabatan Simegilan
                      </th>
                      <th className="border-b border-slate-200 px-2 py-1.5 text-left font-semibold text-slate-500">
                        Unit Simegilan
                      </th>
                      <th className="border-b border-slate-200 px-2 py-1.5 text-center font-semibold text-slate-500">
                        Status
                      </th>
                      {isAdmin && <th className="border-b border-slate-200 px-2 py-1.5" />}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((a) => (
                      <tr key={a.nip} className="border-b border-slate-100 hover:bg-slate-50/60">
                        <td className="px-2 py-1.5 font-mono text-slate-600">{a.nip}</td>
                        <td className="px-2 py-1.5 text-slate-800">{a.nama}</td>
                        <td className="px-2 py-1.5 text-center text-slate-500">{a.jenis || '-'}</td>
                        <td className="px-2 py-1.5 text-slate-600">{a.jabatan_nama || '—'}</td>
                        <td className="px-2 py-1.5 text-slate-600">{a.unor_nama || '—'}</td>
                        <td className="px-2 py-1.5 text-center">
                          <Badge variant={statusVariant(a.mapping_status)} className="text-[10px]">
                            {a.mapping_status || '—'}
                          </Badge>
                        </td>
                        {isAdmin && (
                          <td className="px-2 py-1.5 text-center">
                            <button
                              onClick={() => handleUnassign(a.nip)}
                              disabled={unassignMut.isPending}
                              title="Lepas ASN dari slot"
                              className="rounded p-0.5 text-slate-300 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                            >
                              {unassignMut.isPending ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <X className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>
                <Users className="mr-1 inline h-3 w-3" />
                {data.total_asn} ASN di slot ini
              </span>
              {isAdmin && jabatanSatuanId && onAssignToSlot && (
                <Button size="sm" variant="outline" onClick={() => onAssignToSlot(jabatanSatuanId)}>
                  <UserPlus className="h-3 w-3" />
                  Petakan ASN ke slot ini
                </Button>
              )}
            </div>
          </>
        )}

        {!data && !isLoading && (
          <div className="text-center text-sm text-slate-400">Gagal memuat detail slot.</div>
        )}
      </div>
    </Modal>
  );
}