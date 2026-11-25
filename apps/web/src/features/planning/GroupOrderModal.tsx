import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Loader2, RotateCcw } from 'lucide-react';
import { Modal } from '../../components/ui/modal';
import { Button } from '../../components/ui/button';
import { notify } from '../../components/ui/toast';
import { useGroupOrder, useResetGroupOrder, useSaveGroupOrder } from '../../hooks/planning';
import { applyGroupOrder, moveGroupKey, shiftGroupKey } from '../../lib/groupOrder';
import type { PlanningGroupOrder } from '../../lib/types';

interface Props {
  open: boolean;
  opdId: string | null;
  onClose: () => void;
}

/**
 * v3.4: Atur urutan semua grup pengelompokan jabatan dalam satu OPD.
 * Dipakai juga saat filter tabel aktif (header grup tidak semua terlihat).
 */
export default function GroupOrderModal({ open, opdId, onClose }: Props) {
  const { data: groups = [], isLoading } = useGroupOrder(open ? opdId : null);
  const [order, setOrder] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const save = useSaveGroupOrder();
  const reset = useResetGroupOrder();

  useEffect(() => {
    setOrder(null);
    setDragging(null);
  }, [opdId, open]);

  const ordered = applyGroupOrder<PlanningGroupOrder>(groups, order);
  const disabled = save.isPending || reset.isPending || isLoading;
  const hasOverride = groups.some((g) => g.urutan !== null);

  const commit = (keys: string[]) => {
    if (!opdId) return;
    setOrder(keys);
    save.mutate(
      { opdId, orderedGroupKeys: keys },
      {
        onSuccess: (res: any) => {
          setOrder(null);
          if (res?.changed === 0) notify.info('Urutan tidak berubah');
          else notify.success('Urutan grup disimpan');
        },
        onError: (err: any) => {
          const msg = err?.response?.data?.message;
          notify.error(Array.isArray(msg) ? msg[0] : msg || 'Gagal menyimpan urutan grup');
          setOrder(null);
        },
      }
    );
  };

  const handleReset = () => {
    if (!opdId) return;
    reset.mutate(opdId, {
      onSuccess: (res: any) => {
        setOrder(null);
        notify.success(res?.changed ? 'Urutan dikembalikan ke asli Excel' : 'Belum ada urutan kustom');
      },
      onError: (err: any) => {
        const msg = err?.response?.data?.message;
        notify.error(Array.isArray(msg) ? msg[0] : msg || 'Gagal mereset urutan grup');
      },
    });
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Atur Urutan Grup Jabatan"
      description="Tarik grup atau gunakan tombol panah. Berlaku untuk semua tahun di OPD ini."
      className="max-w-xl"
    >
      {isLoading ? (
        <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Memuat grup…
        </div>
      ) : ordered.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">Belum ada grup jabatan di OPD ini.</p>
      ) : (
        <>
          <ol className="scroll-thin max-h-[55vh] space-y-1.5 overflow-y-auto pr-1">
            {ordered.map((g, i) => (
              <li
                key={g.groupKey}
                draggable={!disabled}
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', g.groupKey);
                  e.dataTransfer.effectAllowed = 'move';
                  setDragging(g.groupKey);
                }}
                onDragOver={(e) => {
                  if (!disabled) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const from = e.dataTransfer.getData('text/plain') || dragging;
                  setDragging(null);
                  if (from && from !== g.groupKey) commit(moveGroupKey(ordered.map((x) => x.groupKey), from, g.groupKey));
                }}
                onDragEnd={() => setDragging(null)}
                className={`flex items-center gap-2 rounded-lg border px-2 py-2 text-xs ${
                  dragging === g.groupKey ? 'border-primary bg-primary/5 opacity-60' : 'border-slate-200 bg-white'
                }`}
              >
                <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-slate-400" />
                <span className="w-6 shrink-0 text-center font-semibold tabular-nums text-slate-400">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-slate-700" title={g.nama}>
                  {g.nama}
                </span>
                <span className="shrink-0 text-[10px] text-slate-400">{g.jumlahJabatan} jabatan</span>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    disabled={disabled || i === 0}
                    onClick={() => commit(shiftGroupKey(ordered.map((x) => x.groupKey), g.groupKey, -1))}
                    title="Naik"
                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={disabled || i === ordered.length - 1}
                    onClick={() => commit(shiftGroupKey(ordered.map((x) => x.groupKey), g.groupKey, 1))}
                    title="Turun"
                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <Button variant="ghost" size="sm" onClick={handleReset} disabled={disabled || !hasOverride}>
              <RotateCcw className="h-3.5 w-3.5" /> Reset urutan
            </Button>
            <Button variant="outline" size="sm" onClick={onClose}>
              Tutup
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}
