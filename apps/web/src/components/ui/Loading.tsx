import { cn } from '../../lib/utils';

export type SpinnerSize = 'sm' | 'md' | 'lg' | 'xl';

const sizeClasses: Record<SpinnerSize, string> = {
  sm: 'h-4 w-4 border-2',
  md: 'h-8 w-8 border-[3px]',
  lg: 'h-12 w-12 border-4',
  xl: 'h-16 w-16 border-4',
};

/**
 * Spinner ring berputar (gaya reactgo: border abu-abu, bagian atas biru primary).
 * Cocok untuk inline, button, atau overlay penuh.
 */
export function Spinner({ size = 'md', className, 'aria-label': ariaLabel = 'Memuat…' }: {
  size?: SpinnerSize;
  className?: string;
  'aria-label'?: string;
}) {
  return (
    <span
      className={cn(
        'inline-block rounded-full animate-spin border-slate-200 border-t-primary',
        sizeClasses[size],
        className
      )}
      role="status"
      aria-live="polite"
      aria-label={ariaLabel}
    >
      <span className="sr-only">{ariaLabel}</span>
    </span>
  );
}

export interface LoadingOverlayProps {
  /** Label yang dibaca screen-reader & ditampilkan di bawah spinner */
  label?: string;
  /** true = fixed full-screen (z-[100]), false = absolute di dalam parent relative (z-30) */
  fullscreen?: boolean;
  /** Ukuran spinner */
  size?: SpinnerSize;
  /** Tambahan className */
  className?: string;
}

/**
 * Overlay loading dengan spinner ring + label.
 * - fullscreen: menutupi seluruh viewport, backdrop blur, z-index tinggi.
 * - inline (fullscreen=false): menutupi area konten (parent harus relative), backdrop tipis.
 * Keduanya sudah include `pointer-events-none` agar tidak mengganggu interaksi di bawahnya
 * (tabel bisa di-scroll, tombol toolbar tetap klik).
 */
export function LoadingOverlay({
  label = 'Memuat…',
  fullscreen = false,
  size = 'lg',
  className,
}: LoadingOverlayProps) {
  const base = cn(
    'flex flex-col items-center justify-center transition-opacity duration-150 pointer-events-none',
    fullscreen
      ? 'fixed inset-0 z-[100] bg-white/90 backdrop-blur-sm'
      : 'absolute inset-0 z-30 bg-white/70 backdrop-blur-[1px]',
    className
  );

  return (
    <div className={base} role="status" aria-live="polite" aria-busy="true">
      <Spinner size={size} aria-label={label} />
      <span className="mt-3 text-sm font-medium text-slate-600 text-center px-4">
        {label}
      </span>
    </div>
  );
}

/**
 * Spinner inline kecil untuk toolbar / filter row (tanpa label visible, hanya sr-only).
 */
export function InlineSpinner({ size = 'sm', className, 'aria-label': ariaLabel = 'Memuat…' }: {
  size?: SpinnerSize;
  className?: string;
  'aria-label'?: string;
}) {
  return (
    <Spinner size={size} className={cn('mr-1.5', className)} aria-label={ariaLabel} />
  );
}