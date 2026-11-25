import { useEffect, useRef, useState } from 'react';
import { X, Save, Loader2, Undo2, Pencil } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { notify } from '../../components/ui/toast';
import { cn } from '../../lib/utils';
import { useSaveAbkBulk, useSaveCells } from '../../hooks/planning';
import type { PlanningRow } from '../../lib/types';

/**
 * JabatanEditPanel — v2.3: panel edit per-jabatan (ABK + 5 pensiun + 5 kebutuhan + prioritas).
 * Satu tombol simpan → bulk save (ABK via saveAbkBulk, sel via saveCells).
 */
export default function JabatanEditPanel({
  tahun,
  opdId,
  rows,
  tahunKolom,
  onClose,
}: {
  tahun: number;
  opdId: string;
  rows: PlanningRow[];
  tahunKolom: number[];
  onClose: () => void;
}) {
  const bulkAbk = useSaveAbkBulk();
  const saveCells = useSaveCells();
  const [abkMap, setAbkMap] = useState<Record<string, string>>({});
  const [pensMap, setPensMap] = useState<Record<string, Record<number, number>>>({});
  const [kebMap, setKebMap] = useState<Record<string, Record<number, number>>>({});
  const [prioMap, setPrioMap] = useState<Record<string, number | null>>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Init from rows
  useEffect(() => {
    const a: Record<string, string> = {};
    const p: Record<string, Record<number, number>> = {};
    const k: Record<string, Record<number, number>> = {};
    const pr: Record<string, number | null> = {};
    for (const row of rows) {
      a[row.jabatanSatuanId] = String(row.abk);
      p[row.jabatanSatuanId] = {};
      k[row.jabatanSatuanId] = {};
      pr[row.jabatanSatuanId] = row.prioritas;
      tahunKolom.forEach((t, i) => {
        p[row.jabatanSatuanId][t] = row.cells[i]?.pensiun ?? 0;
        k[row.jabatanSatuanId][t] = row.cells[i]?.kebutuhan ?? 0;
      });
    }
    setAbkMap(a);
    setPensMap(p);
    setKebMap(k);
    setPrioMap(pr);
  }, [rows, tahunKolom]);

  // Close on Escape
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const isAbkDirty = (jsId: string) => abkMap[jsId] !== String(rows.find(r => r.jabatanSatuanId === jsId)?.abk ?? '');
  const isPensDirty = (jsId: string, t: number) => {
    const row = rows.find(r => r.jabatanSatuanId === jsId);
    const idx = tahunKolom.indexOf(t);
    if (!row || idx === -1) return false;
    return pensMap[jsId]?.[t] !== (row.cells[idx]?.pensiun ?? 0);
  };
  const isKebDirty = (jsId: string, t: number) => {
    const row = rows.find(r => r.jabatanSatuanId === jsId);
    const idx = tahunKolom.indexOf(t);
    if (!row || idx === -1) return false;
    return kebMap[jsId]?.[t] !== (row.cells[idx]?.kebutuhan ?? 0);
  };
  const isPrioDirty = (jsId: string) => {
    const row = rows.find(r => r.jabatanSatuanId === jsId);
    if (!row) return false;
    return prioMap[jsId] !== row.prioritas;
  };

  const totalDirty = rows.reduce((acc, r) => {
    let d = 0;
    if (isAbkDirty(r.jabatanSatuanId)) d++;
    for (const t of tahunKolom) {
      if (isPensDirty(r.jabatanSatuanId, t)) d++;
      if (isKebDirty(r.jabatanSatuanId, t)) d++;
    }
    if (isPrioDirty(r.jabatanSatuanId)) d++;
    return acc + d;
  }, 0);

  const handleSave = async () => {
    // 1. Save ABK bulk
    const abkItems = rows
      .filter(r => isAbkDirty(r.jabatanSatuanId))
      .map(r => ({ jabatanSatuanId: r.jabatanSatuanId, abk: Math.max(0, parseInt(abkMap[r.jabatanSatuanId]) || 0) }));
    let abkResult: { saved?: number; failed?: number; errors?: string[] } = {};
    if (abkItems.length > 0) {
      try {
        abkResult = await bulkAbk.mutateAsync(abkItems);
      } catch (e: any) {
        notify.error(`Gagal menyimpan ABK: ${e?.message || 'unknown'}`);
        return;
      }
    }

    // 2. Save cells (pensiun/kebutuhan/prioritas yang dirty)
    const cellItems: any[] = [];
    for (const row of rows) {
      for (const t of tahunKolom) {
        const item: any = { jabatanSatuanId: row.jabatanSatuanId, tahunTarget: t };
        if (isPensDirty(row.jabatanSatuanId, t)) item.pensiun = pensMap[row.jabatanSatuanId]?.[t] ?? 0;
        if (isKebDirty(row.jabatanSatuanId, t)) item.kebutuhan = kebMap[row.jabatanSatuanId]?.[t] ?? 0;
        if (Object.keys(item).length > 2) cellItems.push(item);
      }
      if (isPrioDirty(row.jabatanSatuanId)) {
        cellItems.push({ jabatanSatuanId: row.jabatanSatuanId, prioritas: prioMap[row.jabatanSatuanId] });
      }
    }
    if (cellItems.length > 0) {
      try {
        await saveCells.mutateAsync({ tahun, opdId, items: cellItems });
      } catch {
        notify.error('Gagal menyimpan sel (pensiun/kebutuhan/prioritas)');
        return;
      }
    }

    notify.success(
      `${abkResult.saved ?? 0} ABK + ${cellItems.length} sel disimpan`
    );
    onClose();
  };

  const handleReset = () => {
    // Re-init from rows
    const a: Record<string, string> = {};
    const p: Record<string, Record<number, number>> = {};
    const k: Record<string, Record<number, number>> = {};
    const pr: Record<string, number | null> = {};
    for (const row of rows) {
      a[row.jabatanSatuanId] = String(row.abk);
      p[row.jabatanSatuanId] = {};
      k[row.jabatanSatuanId] = {};
      pr[row.jabatanSatuanId] = row.prioritas;
      tahunKolom.forEach((t, i) => {
        p[row.jabatanSatuanId][t] = row.cells[i]?.pensiun ?? 0;
        k[row.jabatanSatuanId][t] = row.cells[i]?.kebutuhan ?? 0;
      });
    }
    setAbkMap(a);
    setPensMap(p);
    setKebMap(k);
    setPrioMap(pr);
    notify.info('Perubahan direset ke nilai sistem');
  };

  const pending = bulkAbk.isPending || saveCells.isPending;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <div className="flex items-center gap-2">
            <Pencil className="h-4 w-4 text-[#1683d6]" />
            <h3 className="text-sm font-semibold text-slate-800">Edit Jabatan</h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
              {rows.length} jabatan
            </span>
            {totalDirty > 0 && (
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-[#1683d6]">
                {totalDirty} perubahan
              </span>
            )}
          </div>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable content */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <div className="space-y-3">
            {rows.map((row) => {
              const jsId = row.jabatanSatuanId;
              const rowAbkDirty = isAbkDirty(jsId);
              const rowPrioDirty = isPrioDirty(jsId);
              const anyCellDirty = tahunKolom.some((t) => isPensDirty(jsId, t) || isKebDirty(jsId, t));
              const rowDirty = rowAbkDirty || rowPrioDirty || anyCellDirty;

              return (
                <div
                  key={jsId}
                  className={cn(
                    'rounded-lg border p-3 transition-colors',
                    rowDirty ? 'border-primary/40 bg-primary/5' : 'border-slate-100 bg-slate-50/50'
                  )}
                >
                  {/* Row header */}
                  <div className="mb-2 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="max-w-[180px] truncate font-semibold text-slate-700">{row.unit}</span>
                      <span className="max-w-[200px] truncate text-slate-600">{row.jabatan}</span>
                      <span className="text-[10px] text-slate-400">
                        kelas {row.kelas} · {row.jenis}
                      </span>
                    </div>
                    <span className={cn('text-[10px]', rowDirty ? 'text-[#1683d6] font-semibold' : 'text-slate-400')}>
                      {rowDirty ? '●' : '○'}
                    </span>
                  </div>

                  {/* ABK */}
                  <div className="mb-3 flex items-center gap-3">
                    <label className="w-14 text-[11px] font-medium text-slate-500">ABK</label>
                    <input
                      type="number"
                      min={0}
                      value={abkMap[jsId] ?? ''}
                      onChange={(e) => setAbkMap((m) => ({ ...m, [jsId]: e.target.value }))}
                      className={cn(
                        'w-16 rounded-md border px-2 py-1 text-center text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-primary/60',
                        rowAbkDirty ? 'border-primary bg-primary/10 font-semibold text-[#1683d6]' : 'border-slate-200 bg-white'
                      )}
                    />
                    <span className="text-[10px] text-slate-400">
                      bezetting: {row.bezettingTotal} (CPNS {row.cpns} · PNS {row.pns} · PPPK {row.pppk})
                    </span>
                  </div>

                  {/* Pensiun + Kebutuhan per tahun */}
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Pensiun</div>
                      <div className="flex gap-1.5">
                        {tahunKolom.map((t) => (
                          <div key={t} className="flex flex-col items-center gap-0.5">
                            <input
                              type="number"
                              min={0}
                              max={row.bezettingTotal}
                              value={pensMap[jsId]?.[t] ?? 0}
                              onChange={(e) =>
                                setPensMap((m) => ({
                                  ...m,
                                  [jsId]: { ...m[jsId], [t]: Math.max(0, parseInt(e.target.value) || 0) },
                                }))
                              }
                              className={cn(
                                'w-10 rounded border px-1 py-0.5 text-center text-[11px] tabular-nums focus:outline-none focus:ring-1 focus:ring-primary/60',
                                isPensDirty(jsId, t)
                                  ? 'border-primary bg-primary/10 font-semibold text-[#1683d6]'
                                  : 'border-slate-200 bg-white'
                              )}
                            />
                            <span className="text-[9px] text-slate-400">{t}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Kebutuhan</div>
                      <div className="flex gap-1.5">
                        {tahunKolom.map((t) => (
                          <div key={t} className="flex flex-col items-center gap-0.5">
                            <input
                              type="number"
                              min={0}
                              max={parseInt(abkMap[jsId]) || row.abk}
                              value={kebMap[jsId]?.[t] ?? 0}
                              onChange={(e) =>
                                setKebMap((m) => ({
                                  ...m,
                                  [jsId]: { ...m[jsId], [t]: Math.max(0, parseInt(e.target.value) || 0) },
                                }))
                              }
                              className={cn(
                                'w-10 rounded border px-1 py-0.5 text-center text-[11px] tabular-nums focus:outline-none focus:ring-1 focus:ring-primary/60',
                                isKebDirty(jsId, t)
                                  ? 'border-primary bg-primary/10 font-semibold text-[#1683d6]'
                                  : 'border-slate-200 bg-white'
                              )}
                            />
                            <span className="text-[9px] text-slate-400">{t}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Prioritas */}
                  <div className="mt-3 flex items-center gap-3">
                    <label className="w-14 text-[11px] font-medium text-slate-500">Prioritas</label>
                    <input
                      type="number"
                      min={0}
                      value={prioMap[jsId] ?? ''}
                      placeholder="—"
                      onChange={(e) =>
                        setPrioMap((m) => ({ ...m, [jsId]: e.target.value === '' ? null : parseInt(e.target.value) }))
                      }
                      className={cn(
                        'w-14 rounded-md border px-2 py-1 text-center text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-primary/60',
                        rowPrioDirty
                          ? 'border-primary bg-primary/10 font-semibold text-[#1683d6]'
                          : 'border-slate-200 bg-white'
                      )}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3">
          <Button variant="ghost" size="sm" onClick={handleReset} disabled={pending}>
            <Undo2 className="h-3.5 w-3.5" />
            Reset
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              Batal
            </Button>
            <Button size="sm" onClick={handleSave} disabled={pending || totalDirty === 0}>
              {pending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Simpan ({totalDirty})
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
