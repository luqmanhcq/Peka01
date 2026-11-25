import { useEffect, useRef, useState } from 'react';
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
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && el.open === false) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  const onClose = () => onOpenChange(false);

  return createPortal(
    <dialog
      ref={ref}
      className={cn(
        'fixed inset-0 m-auto w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl p-0 z-50',
        className
      )}
      onClose={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="flex flex-col">
        <div className="flex items-center justify-between p-5 border-b border-slate-200/70">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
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
        <div className="p-5">{children}</div>
      </div>
    </dialog>,
    document.body
  );
}
