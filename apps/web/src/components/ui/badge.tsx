import { cn } from '../../lib/utils';
import type { Role, PlanningRow } from '../../lib/types';

type BadgeVariant = 'primary' | 'green' | 'amber' | 'slate' | 'red';

const badgeStyles: Record<BadgeVariant, string> = {
  primary: 'bg-primary/10 text-[#1683d6]',
  green: 'bg-emerald-50 text-emerald-700',
  amber: 'bg-amber-50 text-amber-700',
  slate: 'bg-slate-100 text-slate-600',
  red: 'bg-red-50 text-red-600',
};

export function Badge({
  variant = 'slate',
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { variant?: BadgeVariant }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium',
        badgeStyles[variant],
        className
      )}
      {...props}
    />
  );
}

export function JenisBadge({ jenis }: { jenis: PlanningRow['jenis'] }) {
  if (jenis === 'Struktural') return <Badge variant="primary">Struktural</Badge>;
  if (jenis === 'Fungsional') return <Badge variant="green">Fungsional</Badge>;
  if (jenis === 'Pelaksana') return <Badge variant="slate">Pelaksana</Badge>;
  return <Badge>{jenis || '-'}</Badge>;
}

export function RoleBadge({ role }: { role: Role }) {
  if (role === 'admin') return <Badge variant="primary">Admin</Badge>;
  if (role === 'operator') return <Badge variant="amber">Operator</Badge>;
  if (role === 'upt_kesehatan') return <Badge variant="green">UPT Kesehatan</Badge>;
  if (role === 'operator_pendidikan') return <Badge variant="primary">Op. Pendidikan</Badge>;
  return <Badge variant="slate">{role}</Badge>;
}
