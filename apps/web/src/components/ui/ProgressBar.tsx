import { Loader2, CheckCircle } from 'lucide-react';

interface ProgressBarProps {
  stage: string;
  percent: number;
  className?: string;
}

export function ProgressBar({ stage, percent, className }: ProgressBarProps) {
  const stageLabels: Record<string, string> = {
    'Inisialisasi': 'Mempersiapkan perhitungan...',
    'Menghitung bezetting': 'Menghitung bezetting ASN...',
    'Menghitung pensiun': 'Menghitung pensiun per jabatan...',
    'Memuat data jabatan': 'Memuat data jabatan & struktur...',
    'Memproses sel perencanaan': 'Memproses sel perencanaan...',
    'Menyelesaikan': 'Menyelesaikan & menyimpan cache...',
    'complete': 'Selesai!',
  };

  const isComplete = percent >= 100;
  const displayStage = stageLabels[stage] || stage;

  return (
    <div className={cn('fixed inset-0 z-[100] flex flex-col items-center justify-center bg-white/95 backdrop-blur-sm', className)}>
      <div className="w-full max-w-md mx-4">
        <div className="bg-white rounded-xl shadow-lg border border-slate-200 p-6">
          {/* Header */}
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-lg font-semibold text-slate-900">Memuat Perencanaan</h3>
            {isComplete && (
              <CheckCircle className="h-6 w-6 text-emerald-500 animate-bounce" />
            )}
          </div>

          {/* Progress Bar */}
          <div className="mb-4">
            <div className="flex justify-between text-sm mb-2">
              <span className="text-slate-600">{displayStage}</span>
              <span className="font-medium text-primary">{percent}%</span>
            </div>
            <div className="h-3 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-500 ease-out',
                  isComplete ? 'bg-emerald-500' : 'bg-primary'
                )}
                style={{ width: `${Math.min(percent, 100)}%` }}
              />
            </div>
          </div>

          {/* Animated dots for non-complete */}
          {!isComplete && (
            <div className="flex justify-center gap-1 mt-4">
              <Loader2 className="h-5 w-5 text-primary animate-spin" />
              <span className="text-sm text-slate-500 self-center">Mohon tunggu, perhitungan untuk OPD besar membutuhkan waktu...</span>
            </div>
          )}

          {isComplete && (
            <div className="text-center mt-4 text-sm text-emerald-600">
              Data siap ditampilkan. Mengalihkan...
            </div>
          )}
        </div>

        {/* Tips */}
        <p className="mt-4 text-center text-xs text-slate-400">
          OPD besar (Dinas Pendidikan/Kesehatan) memerlukan waktu lebih lama untuk perhitungan pensiun & kebutuhan.
        </p>
      </div>
    </div>
  );
}

// Need to import cn
import { cn } from '../../lib/utils';