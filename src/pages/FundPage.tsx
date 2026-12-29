import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Plus, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DuesCard } from '@/components/fund/DuesCard';
import { DuesForm } from '@/components/fund/DuesForm';
import { EntryForm } from '@/components/fund/EntryForm';
import { Transactions } from '@/components/fund/Transactions';
import { useFund, type FundDues, type FundTransaction } from '@/hooks/useFund';
import { useTeamRole } from '@/hooks/useTeamRole';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';

type Editing = { form: 'dues'; dues?: FundDues } | { form: 'entry'; entry?: FundTransaction };

export default function FundPage() {
    const { isAdmin } = useTeamRole();
    const { data, isLoading, error } = useFund();
    const [editing, setEditing] = useState<Editing | null>(null);
    const [showPaid, setShowPaid] = useState(false);

    const edit = (next: Editing) => { setEditing(next); window.scrollTo({ top: 0 }); };
    const done = () => setEditing(null);
    // Dues nobody is left in (everyone was taken off) stay above, so they can be deleted
    const isPaid = (d: FundDues) => d.people > 0 && d.paid === d.people;
    const open = data?.dues.filter(d => !isPaid(d)) ?? [];
    const paid = data?.dues.filter(isPaid) ?? [];
    const outstanding = open.reduce((sum, d) => sum + d.total_cents - d.paid_cents, 0);
    const card = (d: FundDues) => <DuesCard key={d.id} dues={d} onEdit={() => edit({ form: 'dues', dues: d })} />;

    return (
        <div className="mx-auto max-w-3xl space-y-6 pb-12">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl"><Wallet className="h-7 w-7 text-[#a3cf08]" /> {tr('Club fund')}</h1>
                    <p className="text-sm text-muted-foreground">{tr('What the club has, what it spent, and what you still have to pay.')}</p>
                </div>
                {isAdmin && !editing && (
                    <div className="flex w-full gap-2 sm:w-auto">
                        <Button className="flex-1 gap-1.5" onClick={() => edit({ form: 'dues' })}><Plus className="h-4 w-4" /> {tr('New dues')}</Button>
                        <Button className="flex-1 gap-1.5" variant="outline" onClick={() => edit({ form: 'entry' })}><Plus className="h-4 w-4" /> {tr('New transaction')}</Button>
                    </div>
                )}
            </div>

            {editing?.form === 'dues' && <DuesForm key={editing.dues?.id ?? 'new'} dues={editing.dues} onDone={done} />}
            {editing?.form === 'entry' && <EntryForm key={editing.entry?.id ?? 'new'} entry={editing.entry} onDone={done} />}

            {isLoading && <p className="text-muted-foreground">{tr('Loading…')}</p>}
            {error && !data && <p role="alert" className="text-sm text-red-600">{error.message}</p>}

            {data && (
                <>
                    <dl className="grid grid-cols-2 gap-4 rounded-xl bg-[#132d24] p-5 text-white">
                        <div>
                            <dt className="text-sm text-white/80">{tr('Balance')}</dt>
                            <dd className="text-2xl font-bold tabular-nums sm:text-3xl">{formatMoney(data.balance_cents)}</dd>
                        </div>
                        <div>
                            <dt className="text-sm text-white/80">{tr('Still to come in')}</dt>
                            <dd className="text-2xl font-bold tabular-nums text-[#a3cf08] sm:text-3xl">{formatMoney(outstanding)}</dd>
                        </div>
                    </dl>

                    {!data.me && (
                        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                            {tr('To see what you have to pay, first choose which player you are.')} <Link className="font-medium underline" to="/dashboard/me">{tr('My Profile')}</Link>
                        </p>
                    )}

                    <section aria-labelledby="dues-heading" className="space-y-3">
                        <h2 id="dues-heading" className="text-lg font-semibold">{tr('Dues')}</h2>
                        {open.length === 0 && <p className="rounded-xl border bg-white px-4 py-8 text-center text-sm text-muted-foreground">{tr('Nothing to pay right now.')}</p>}
                        {open.map(card)}
                        {paid.length > 0 && (
                            <button type="button" aria-expanded={showPaid} onClick={() => setShowPaid(!showPaid)} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium">
                                {tr('Paid by everyone ({n})', { n: paid.length })} <ChevronDown className={cn('h-4 w-4 transition-transform', showPaid && 'rotate-180')} />
                            </button>
                        )}
                        {showPaid && paid.map(card)}
                    </section>

                    <Transactions transactions={data.transactions} isAdmin={isAdmin} onEdit={entry => edit({ form: 'entry', entry })} />
                </>
            )}
        </div>
    );
}
