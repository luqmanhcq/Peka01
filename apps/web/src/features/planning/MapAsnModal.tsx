import { useMemo, useState } from 'react';
import { useAuthStore } from '../../store/auth';
import { Modal } from '../../components/ui/modal';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Skeleton } from '../../components/ui/skeleton';
import { notify } from '../../components/ui/toast';
import { useMappingCandidates, useMappingManual, useAssignAsn } from '../../hooks/planning';
import { Search, Loader2, AlertTriangle, Check, UserPlus } from 'lucide-react';

interface MapAsnModalProps {
  /** true jika modal terbuka */
  open: boolean;
  /** Slot tujuan. null = user memilih slot dari rekomendasi (mode toolbar). */
  targetJsId: string | null;
  opdId: string;
  onClose: () => void;
  onAssigned: (count: number) => void;
}

interface Candidate {
  id: string;
  jabatan: string;
  jenis_jabatan: string;
  abk: number;
  bezetting: number;
  unit_name: string;
  score: number;
  alasan: string;
  sisa_formasi: number;
}

export default function MapAsnModal({ open, targetJsId, opdId, onClose, onAssigned }: MapAsnModalProps) {
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role === 'admin';
  const [search, setSearch] = useState('');
  const [showAuto, setShowAuto] = useState(false);
  const [selectedNips, setSelectedNips] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  const { data: queue, isLoading: queueLoading, refetch: refetchQueue } = useMappingManual(
    open ? opdId : null,
    showAuto
  );
  const assignMut = useAssignAsn();
  const candNip = selectedNips.size === 1 ? Array.from(selectedNips)[0] : null;
  const { data: candData, isLoading: candLoading } = useMappingCandidates(candNip);

  const candidates = useMemo<Candidate[]>(() => {
    if (!candData || !Array.isArray(candData)) return [];
    return candData as unknown as Candidate[];
  }, [candData]);

  const filtered = useMemo(() => {
    if (!queue) return [];
    if (!search) return queue;
    const q = search.toLowerCase();
    return queue.filter(
      (r: any) =>
        (r.nip || '').includes(q) ||
        (r.nama || '').toLowerCase().includes(q) ||
        (r.jabatan_nama || '').toLowerCase().includes(q) ||
        (r.unor_nama || '').toLowerCase().includes(q)
    );
  }, [queue, search]);

  const toggleNip = (nip: string) => {
    setSelectedNips((prev) => {
      const next = new Set(prev);
      if (next.has(nip)) next.delete(nip);
      else next.add(nip);
      return next;
    });
  };

  const doAssign = async (nip: string, jsId: string, confirmOverAbk = false): Promise<boolean> => {
    const res = await assignMut.mutateAsync({ nip, jabatanSatuanId: jsId, confirmOverAbk });
    if (res?.ok) return true;
    if (res?.code === 'OVER_ABK' && !confirmOverAbk) {
      if (window.confirm(res.error)) {
        const r2 = await assignMut.mutateAsync({ nip, jabatanSatuanId: jsId, confirmOverAbk: true });
        return !!r2?.ok;
      }
      return false;
    }
    if (res?.error) notify(res.error);
    return false;
  };

  const handleAssign = async (nip: string, jsId: string, confirmOverAbk = false) => {
    setSaving(true);
    try {
      const ok = await doAssign(nip, jsId, confirmOverAbk);
      if (ok) {
        notify(`ASN ${nip} dipetakan ke slot`);
        refetchQueue();
        onAssigned(1);
      }
    } catch {
      notify('Gagal memetakan ASN');
    } finally {
      setSaving(false);
    }
  };

  const handleBulk = async () => {
    if (selectedNips.size === 0) return;
    if (!targetJsId) {
      notify('Pilih slot tujuan terlebih dahulu.');
      return;
    }
    setSaving(true);
    let ok = 0;
    let fail = 0;
    for (const nip of selectedNips) {
      const success = await doAssign(nip, targetJsId, true);
      if (success) ok++;
      else fail++;
    }
    setSaving(false);
    refetchQueue();
    onAssigned(ok);
    setSelectedNips(new Set());
    if (fail > 0) notify(`${ok} sukses, ${fail} gagal`);
    else notify(`${ok} ASN dipetakan`);
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Petakan ASN ke Slot Jabatan"
      description={
        targetJsId
          ? 'Pilih ASN dari antrean di bawah, lalu assign ke slot tujuan.'
          : 'Pilih ASN dari antrean, lalu klik rekomendasi slot atau assign ke slot tujuan.'
      }
      className="max-w-2xl"
    >
      <div className="space-y-4">
        {/* Search */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari NIP / nama / jabatan…"
              className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            />
          </div>
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={showAuto}
              onChange={(e) => setShowAuto(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#1683d6]"
            />
            Tampilkan auto
          </label>
        </div>

        {/* Queue list */}
        {queueLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-xs text-slate-400">
            <Check className="mx-auto mb-2 h-6 w-6 text-emerald-500" />
            Tidak ada ASN antre di OPD ini.
          </div>
        ) : (
          <div className="max-h-[40vh] space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
            {filtered.map((r: any) => (
              <div
                key={r.nip}
                className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-slate-50"
              >
                <label className="flex flex-1 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={selectedNips.has(r.nip)}
                    onChange={() => toggleNip(r.nip)}
                    className="h-3.5 w-3.5 accent-[#1683d6]"
                    disabled={!isAdmin}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-xs font-medium">{r.nip}</div>
                    <div className="truncate text-[11px] text-slate-500">
                      {r.nama || '—'}
                      {r.jabatan_nama ? ` · ${r.jabatan_nama}` : ''}
                    </div>
                  </div>
                  <Badge
                    variant={
                      r.mapping_status === 'review'
                        ? 'amber'
                        : r.mapping_status === 'exception'
                        ? 'red'
                        : 'slate'
                    }
                    className="text-[10px]"
                  >
                    {r.mapping_status || 'unlinked'}
                  </Badge>
                </label>
                {isAdmin && targetJsId && (
                  <Button size="sm" variant="outline" disabled={saving} onClick={() => handleAssign(r.nip, targetJsId)}>
                    {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <UserPlus className="h-3 w-3" />}
                    Assign
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Bulk bar (hanya jika targetJsId diketahui) */}
        {isAdmin && selectedNips.size > 0 && targetJsId && (
          <div className="flex items-center justify-between rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs">
            <span className="text-slate-700">
              <b>{selectedNips.size}</b> ASN dipilih untuk di-assign
            </span>
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={handleBulk} disabled={saving}>
                {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                Assign {selectedNips.size}
              </Button>
              <button
                onClick={() => setSelectedNips(new Set())}
                className="text-slate-400 hover:text-slate-600"
              >
                Batal
              </button>
            </div>
          </div>
        )}

        {/* Candidate recommendations (hanya jika 1 ASN dipilih) */}
        {candNip && (
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="mb-2 text-xs font-semibold text-slate-700">
              Rekomendasi slot untuk {candNip}
            </div>
            {candLoading ? (
              <Skeleton className="h-8 w-full" />
            ) : candidates.length === 0 ? (
              <div className="text-[11px] text-slate-400">
                Tidak ada rekomendasi yang cocok. Gunakan assign manual di atas.
              </div>
            ) : (
              <div className="space-y-1">
                {candidates.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-slate-800">{c.jabatan}</div>
                        <div className="truncate text-[10px] text-slate-500">
                          {c.unit_name} · skor {c.score} · sisa {c.sisa_formasi}
                        </div>
                        <div className="truncate text-[10px] text-slate-400">{c.alasan}</div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={saving}
                      onClick={() => handleAssign(candNip, c.id)}
                    >
                      <Check className="mr-1 h-3 w-3" />
                      Pilih
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Over-ABK warning */}
        {isAdmin && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Jika slot sudah penuh (bezetting ≥ ABK), sistem akan meminta konfirmasi sebelum simpan.
            </span>
          </div>
        )}
      </div>
    </Modal>
  );
}