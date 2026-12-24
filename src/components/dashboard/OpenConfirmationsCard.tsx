import { dateLocale, tr } from '@/lib/i18n';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useOpenConfirmations } from '@/hooks/useConfirmations';
import { parseLocalDate } from '@/lib/utils';

/** Results waiting for my confirmation, and reported ones I can sort out. Hidden while there are none. */
export function OpenConfirmationsCard() {
    const { data: items = [] } = useOpenConfirmations();
    if (!items.length) return null;

    return (
        <section aria-labelledby="confirm-heading" className="rounded-xl border-2 border-amber-300 bg-white shadow-sm">
            <h2 id="confirm-heading" className="px-4 pt-4 font-semibold">{tr('Results to check ({n})', { n: items.length })}</h2>
            <ul className="divide-y divide-gray-100">
                {items.map(i => (
                    <li key={i.match_id}>
                        <Link to={`/dashboard/matches/${i.match_id}`} className="flex items-center gap-3 px-4 py-3 active:bg-gray-50 hover:bg-gray-50">
                            <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium">{tr('{side_a} vs {side_b}', { side_a: i.side_a, side_b: i.side_b })}</p>
                                <p className="text-xs text-muted-foreground">
                                    {[tr('{x} won', { x: i.winner === 'A' ? i.side_a : i.side_b }), i.score, parseLocalDate(i.match_date).toLocaleDateString(dateLocale)].filter(Boolean).join(' · ')}
                                </p>
                            </div>
                            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${i.kind === 'disputed' ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-800'}`}>
                                {i.kind === 'disputed' ? tr('Reported') : tr('Confirm')}
                            </span>
                            <ChevronRight className="h-5 w-5 shrink-0 text-gray-400" />
                        </Link>
                    </li>
                ))}
            </ul>
        </section>
    );
}
