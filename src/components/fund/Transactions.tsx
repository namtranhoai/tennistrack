import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Download, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDeleteEntry, type FundTransaction } from '@/hooks/useFund';
import { toCsv } from '@/lib/csv';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import { dayText, today } from './dates';

const PAGE = 20;
const signed = (t: FundTransaction) => (t.kind === 'expense' ? -t.amount_cents : t.amount_cents);

function download(transactions: FundTransaction[]) {
    const csv = toCsv([[tr('Date'), tr('What for'), tr('Amount ($)')], ...transactions.map(t => [t.date, t.description, signed(t) / 100])]);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${tr('Club fund')} ${today()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}

/** Money in and out, newest first. They add up to the balance. */
export function Transactions({ transactions, isAdmin, onEdit }: { transactions: FundTransaction[]; isAdmin: boolean; onEdit: (t: FundTransaction) => void }) {
    const del = useDeleteEntry();
    const [shown, setShown] = useState(PAGE);
    return (
        <section aria-labelledby="transactions-heading" className="space-y-3">
            <div className="flex items-center justify-between gap-3">
                <h2 id="transactions-heading" className="text-lg font-semibold">{tr('Transactions')}</h2>
                {transactions.length > 0 && <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => download(transactions)}><Download className="h-4 w-4" /> CSV</Button>}
            </div>
            {del.isError && <p role="alert" className="text-sm text-red-600">{del.error.message}</p>}
            {transactions.length === 0 ? (
                <p className="rounded-xl border bg-white px-4 py-8 text-center text-sm text-muted-foreground">
                    {isAdmin ? tr('Nothing recorded yet. Start with the money the club has now, as "Money in".') : tr('Nothing recorded yet.')}
                </p>
            ) : (
                <ul className="divide-y rounded-xl border bg-white">
                    {transactions.slice(0, shown).map(t => (
                        <li key={t.id ?? `${t.dues_id}-${t.date}`} className="flex items-center gap-2 px-4 py-3">
                            <div className="min-w-0 flex-1">
                                <p className="break-words text-sm font-medium">{t.description}</p>
                                <p className="text-xs text-muted-foreground">
                                    {[dayText(t.date), t.kind === 'dues' && tr('payments: {n}', { n: t.people }), t.recorded_by].filter(Boolean).join(' · ')}
                                </p>
                            </div>
                            <span className={cn('shrink-0 text-sm font-semibold tabular-nums', t.kind === 'expense' ? 'text-red-700' : 'text-green-700')}>
                                {t.kind === 'expense' ? '−' : '+'}{formatMoney(t.amount_cents)}
                            </span>
                            {isAdmin && t.id !== null && (
                                <span className="flex shrink-0">
                                    <button type="button" onClick={() => onEdit(t)} aria-label={tr('Change {name}', { name: t.description })} className="grid h-10 w-9 place-items-center rounded-md text-gray-500 hover:bg-gray-100"><Pencil className="h-4 w-4" /></button>
                                    <button
                                        type="button" disabled={del.isPending} aria-label={tr('Delete {name}', { name: t.description })} className="grid h-10 w-9 place-items-center rounded-md text-gray-500 hover:bg-gray-100"
                                        onClick={() => window.confirm(tr('Delete "{name}"? This cannot be undone.', { name: t.description })) && del.mutate(t.id!)}
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </button>
                                </span>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {transactions.length > shown && <Button type="button" variant="outline" className="w-full" onClick={() => setShown(shown + 50)}>{tr('Show more')}</Button>}
        </section>
    );
}
