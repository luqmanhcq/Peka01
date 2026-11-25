import { forwardRef } from 'react';
import { cn } from '../../lib/utils';

export const Dialog = forwardRef<HTMLDialogElement, React.HTMLAttributes<HTMLDialogElement>>(
  ({ className, ...props }, ref) => (
    <dialog
      ref={ref}
      className={cn(
        'overflow-y:auto rounded-xl border border-slate-200 bg-white shadow-xl',
        'backdrop:bg-black/45',
        className
      )}
      {...props}
    />
  )
);
Dialog.displayName = 'Dialog';
