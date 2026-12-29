import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Check, ChevronDown, Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAddToDues, useDeleteDues, useRemindDues, useRemoveCharge, useUpdateCharge, type FundCharge, type FundDues } from '@/hooks/useFund';
import { usePlayers } from '@/hooks/usePlayers';
import { amountInput, formatMoney, parseAmount } from '@/lib/money';
import { cn } from '@/lib/utils';
import { dayText, today } from './dates';

/** One person: paid or not, and while not paid another amount or off the list. */
function ChargeRow({ charge: c, receivedOn }: { charge: FundCharge; receivedOn: string }) {
    const update = useUpdateCharge();
    const remove = useRemoveCharge();
    const [amount, setAmount] = useState<string | null>(null);
    const [invalid, setInvalid] = useState(false);
    const busy = update.isPending || remove.isPending;
    const error = update.error ?? remove.error;
    const { name } = c;

    return (
        <li className="py-2">
            <div className="flex min-h-10 items-center gap-2">
                <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">{name}</p>
                    <p className="text-xs tabular-nums text-muted-foreground">
                        {formatMoney(c.amount_cents)}{c.paid_on && ` · ${tr('paid {date}', { date: dayText(c.paid_on) })}`}
                    </p>
                </div>
                {!c.paid_on && amount === null && (
                    <>
                        <button type="button" disabled={busy} onClick={() => setAmount(amountInput(c.amount_cents))} aria-label={tr('Change the amount for {name}', { name })} className="grid h-10 w-9 place-items-center rounded-md text-gray-500 hover:bg-gray-100">
                            <Pencil className="h-4 w-4" />
                        </button>
                        <button
                            type="button" disabled={busy} aria-label={tr('Remove {name}', { name })} className="grid h-10 w-9 place-items-center rounded-md text-gray-500 hover:bg-gray-100"
                            onClick={() => window.confirm(tr('{name} does not have to pay this?', { name })) && remove.mutate(c.id)}
                        >
                            <X className="h-4 w-4" />
                        </button>
                    </>
                )}
                {amount === null && (
                    <Button
                        type="button" variant="outline" aria-pressed={!!c.paid_on} aria-label={tr('{name} has paid', { name })} disabled={busy || (!c.paid_on && !receivedOn)}
                        onClick={() => (!c.paid_on || window.confirm(tr('Undo the payment of {name}?', { name }))) && update.mutate({ id: c.id, paid_on: c.paid_on ? null : receivedOn })}
                        className={cn('h-10 gap-1.5', c.paid_on && 'border-[#132d24] bg-[#132d24] text-white hover:bg-[#132d24] hover:text-white')}
                    >
                        {c.paid_on ? <><Check className="h-4 w-4" /> {tr('Paid##dues')}</> : tr('Mark as paid')}
                    </Button>
                )}
            </div>
            {amount !== null && (
                <form
                    className="mt-1 flex gap-2"
                    onSubmit={e => {
                        e.preventDefault();
                        const amount_cents = parseAmount(amount);
                        setInvalid(!amount_cents);
                        if (amount_cents) update.mutate({ id: c.id, amount_cents }, { onSuccess: () => setAmount(null) });
                    }}
                >
                    <Input autoFocus inputMode="decimal" aria-label={tr('Amount for {name}', { name })} value={amount} onChange={e => setAmount(e.target.value)} className="w-28" />
                    <Button type="submit" disabled={busy}>{tr('Save')}</Button>
                    <Button type="button" variant="ghost" onClick={() => { setAmount(null); setInvalid(false); }}>{tr('Cancel')}</Button>
                </form>
            )}
            {invalid && <p role="alert" className="mt-1 text-sm text-red-600">{tr('Enter an amount like 12.50')}</p>}
            {error && <p role="alert" className="mt-1 text-sm text-red-600">{error.message}</p>}
        </li>
    );
}

function AdminTools({ dues: d, charges, onEdit }: { dues: FundDues; charges: FundCharge[]; onEdit: () => void }) {
    const { data: players = [] } = usePlayers();
    const add = useAddToDues();
    const remind = useRemindDues();
    const del = useDeleteDues();
    const [receivedOn, setReceivedOn] = useState(today());
    const listed = new Set(charges.map(c => c.player_id));
    // Someone who joins later pays what most people pay
    const counts = new Map<number, number>();
    for (const c of charges) counts.set(c.amount_cents, (counts.get(c.amount_cents) ?? 0) + 1);
    const usual = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    const error = add.error ?? remind.error ?? del.error;

    return (
        <div className="space-y-3 border-t pt-3">
            {d.paid < d.people && (
                <label className="flex flex-wrap items-center gap-2 text-sm">
                    {tr('Payments received on')}
                    <Input type="date" required value={receivedOn} onChange={e => setReceivedOn(e.target.value)} className="w-40" />
                </label>
            )}
            <ul className="divide-y">
                {[...charges].sort((a, b) => Number(!!a.paid_on) - Number(!!b.paid_on)).map(c => <ChargeRow key={c.id} charge={c} receivedOn={receivedOn} />)}
            </ul>
            {usual !== undefined && (
                <select
                    aria-label={tr('Add a player')} value="" disabled={add.isPending}
                    onChange={e => add.mutate({ id: d.id, player_ids: [Number(e.target.value)], amount_cents: usual })}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm sm:w-64"
                >
                    <option value="">{tr('Add a player')} ({formatMoney(usual)})…</option>
                    {players.filter(p => !listed.has(p.player_id)).map(p => <option key={p.player_id} value={p.player_id}>{p.full_name}</option>)}
                </select>
            )}
            <div className="flex flex-wrap gap-2">
                {d.paid < d.people && <Button type="button" size="sm" variant="outline" disabled={remind.isPending} onClick={() => remind.mutate(d.id)}>{tr('Remind who has not paid')}</Button>}
                <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={onEdit}><Pencil className="h-4 w-4" /> {tr('Change')}</Button>
                {d.paid === 0 && (
                    <Button
                        type="button" size="sm" variant="ghost" className="text-red-700" disabled={del.isPending}
                        onClick={() => window.confirm(tr('Delete "{name}"? This cannot be undone.', { name: d.title })) && del.mutate(d.id)}
                    >
                        {tr('Delete')}
                    </Button>
                )}
            </div>
            {remind.isSuccess && (
                <p role="status" className="text-sm">
                    {remind.data.told > 0
                        ? tr('Reminders sent: {n}. People without a linked account are not reached.', { n: remind.data.told })
                        : tr('No reminder sent: they were reminded today already, turned these off, or have no linked account.')}
                </p>
            )}
            {error && <p role="alert" className="text-sm text-red-600">{error.message}</p>}
        </div>
    );
}

export function DuesCard({ dues: d, onEdit }: { dues: FundDues; onEdit: () => void }) {
    const [open, setOpen] = useState(false);
    const late = !!d.due_date && d.due_date < today();
    return (
        <article aria-label={d.title} className="space-y-3 rounded-xl border bg-white p-4 shadow-sm">
            <div>
                <h3 className="break-words font-semibold leading-snug">{d.title}</h3>
                {d.due_date && <p className={cn('text-sm', late && d.paid < d.people ? 'font-medium text-red-700' : 'text-muted-foreground')}>{tr('Pay by {date}', { date: dayText(d.due_date) })}</p>}
            </div>
            {d.mine && (d.mine.paid_on ? (
                <p className="flex items-center gap-1.5 rounded-lg bg-[#a3cf08]/15 px-3 py-2 text-sm font-medium"><Check className="h-4 w-4 shrink-0" /> {tr('You paid {amount}.', { amount: formatMoney(d.mine.amount_cents) })}</p>
            ) : (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">{tr('You still have to pay {amount}.', { amount: formatMoney(d.mine.amount_cents) })}</p>
            ))}
            {d.notes && <p className="whitespace-pre-line break-words text-sm">{d.notes}</p>}
            <div className="space-y-1.5">
                <p className="flex flex-wrap justify-between gap-x-3 text-sm tabular-nums">
                    <span>{tr('{n} of {total} people paid', { n: d.paid, total: d.people })}</span>
                    <span className="text-muted-foreground">{tr('{paid} of {total}', { paid: formatMoney(d.paid_cents), total: formatMoney(d.total_cents) })}</span>
                </p>
                <div aria-hidden className="h-2 overflow-hidden rounded-full bg-gray-100"><div className="h-full bg-[#a3cf08]" style={{ width: `${d.total_cents ? (d.paid_cents / d.total_cents) * 100 : 0}%` }} /></div>
            </div>
            {d.charges && (
                <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex min-h-10 items-center gap-1 text-sm font-medium">
                    {tr('Who has paid')} <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} />
                </button>
            )}
            {d.charges && open && <AdminTools dues={d} charges={d.charges} onEdit={onEdit} />}
        </article>
    );
}
