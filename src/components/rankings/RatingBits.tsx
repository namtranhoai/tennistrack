import { tr } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { Tier } from '@/lib/elo';

const tierStyles: Record<Tier, { label: string; className: string; emoji: string }> = {
    gold: { label: tr('Gold'), emoji: '🥇', className: 'bg-yellow-100 text-yellow-800 border-yellow-300' },
    silver: { label: tr('Silver'), emoji: '🥈', className: 'bg-slate-100 text-slate-700 border-slate-300' },
    bronze: { label: tr('Bronze'), emoji: '🥉', className: 'bg-orange-100 text-orange-800 border-orange-300' },
};

export function TierBadge({ tier, className }: { tier: Tier | null | undefined; className?: string }) {
    if (!tier) return <span className="text-xs text-muted-foreground">{tr('Unranked')}</span>;
    const t = tierStyles[tier];
    return (
        <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold', t.className, className)}>
            <span aria-hidden>{t.emoji}</span>
            {t.label}
        </span>
    );
}

export function RatingDelta({ value, className }: { value: number | null | undefined; className?: string }) {
    if (value == null) return <span className={cn('text-muted-foreground', className)}>—</span>;
    const rounded = Math.round(value * 10) / 10;
    if (rounded === 0) return <span className={cn('text-muted-foreground', className)}>±0</span>;
    return (
        <span className={cn(rounded > 0 ? 'text-green-600' : 'text-red-600', 'font-medium tabular-nums', className)}>
            {rounded > 0 ? '+' : ''}
            {rounded.toFixed(1)}
        </span>
    );
}

export function formatRating(r: number | null | undefined): string {
    return r == null ? '—' : Math.round(r).toString();
}
