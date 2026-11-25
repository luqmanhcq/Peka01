import { forwardRef, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';

interface SelectProps {
  value: string;
  onValueChange: (val: string) => void;
  options: { value: string; label: string; group?: string }[];
  placeholder?: string;
  className?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ value, onValueChange, options, placeholder = 'Pilih...', className }, ref) => (
    <div className={cn('relative', className)}>
      <select
        ref={ref}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        className={cn(
          'h-10 w-full appearance-none rounded-lg border border-slate-200 bg-white pl-3 pr-9 text-sm text-slate-800 shadow-sm',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
          'disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400'
        )}
      >
        <option value="">{placeholder}</option>
        {(() => {
          const out: ReactNode[] = [];
          let i = 0;
          while (i < options.length) {
            const g = options[i].group;
            if (!g) {
              out.push(<option key={options[i].value} value={options[i].value}>{options[i].label}</option>);
              i++;
              continue;
            }
            const items: typeof options = [];
            while (i < options.length && options[i].group === g) items.push(options[i++]);
            out.push(
              <optgroup key={`group-${g}`} label={g}>
                {items.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </optgroup>
            );
          }
          return out;
        })()}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  )
);
Select.displayName = 'Select';
