import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}

export function Modal({ open, onOpenChange, title, description, children, className }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    if (open) {
      document.addEventListener('keydown', handleEscape);
      document.body.style.overflow = 'hidden';
    }
    return () => {
      document.removeEventListener('keydown', handleEscape);
      document.body.style.overflow = '';
    };
  }, [open, onOpenChange]);

  const onClose = () => onOpenChange(false);

  if (!open) return null;

  return createPortal(
    <>
      <div
        ref={backdropRef}
        className="fixed inset-0 bg-black/30 backdrop-blur-sm z-50"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={ref}
        className={cn(
          'fixed inset-0 m-auto w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl z-[55] max-h-[90vh]',
          className
        )}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        style={{ maxHeight: '90vh', height: 'fit-content' }}
      >
        <div className="flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200/70 flex-shrink-0">
            <div>
              <h2 id="modal-title" className="text-base font-semibold text-slate-900">{title}</h2>
              {description && <p className="text-xs text-slate-500 mt-0.5">{description}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              aria-label="Tutup"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="px-4 py-3 overflow-y-auto">{children}</div>
        </div>
      </div>
    </>,
    document.body
  );
}
