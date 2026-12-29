import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSaveEntry, type FundTransaction } from '@/hooks/useFund';
import { amountInput, parseAmount } from '@/lib/money';
import { today } from './dates';

/** Money in or out that is not a payment of dues (admins only). */
export function EntryForm({ entry, onDone }: { entry?: FundTransaction; onDone: () => void }) {
    const save = useSaveEntry();
    const [kind, setKind] = useState<'income' | 'expense'>(entry?.kind === 'income' ? 'income' : 'expense');
    const [amount, setAmount] = useState(entry ? amountInput(entry.amount_cents) : '');
    const [date, setDate] = useState(entry?.date ?? today());
    const [description, setDescription] = useState(entry?.description ?? '');
    const [invalid, setInvalid] = useState(false);
    const title = entry ? tr('Change transaction') : tr('New transaction');

    return (
        <form
            aria-label={title}
            className="space-y-4 rounded-xl border bg-white p-4"
            onSubmit={e => {
                e.preventDefault();
                const amount_cents = parseAmount(amount);
                setInvalid(!amount_cents);
                if (amount_cents) save.mutate({ id: entry?.id ?? undefined, values: { kind, amount_cents, entry_date: date, description } }, { onSuccess: onDone });
            }}
        >
            <h2 className="font-semibold">{title}</h2>
            <fieldset className="flex gap-2">
                <legend className="sr-only">{tr('Money in or money out')}</legend>
                {(['expense', 'income'] as const).map(k => (
                    <label key={k} className="flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border px-3 text-sm font-medium has-[:checked]:border-[#132d24] has-[:checked]:bg-[#132d24]/5">
                        <input type="radio" name="fund-kind" checked={kind === k} onChange={() => setKind(k)} className="accent-[#132d24]" />
                        {k === 'expense' ? tr('Money out') : tr('Money in')}
                    </label>
                ))}
            </fieldset>
            <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                    <label className="text-sm font-medium" htmlFor="fund-amount">{tr('Amount ($)')}</label>
                    <Input id="fund-amount" inputMode="decimal" required value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" />
                </div>
                <div className="space-y-1">
                    <label className="text-sm font-medium" htmlFor="fund-date">{tr('Date')}</label>
                    <Input id="fund-date" type="date" required value={date} onChange={e => setDate(e.target.value)} />
                </div>
                <div className="col-span-2 space-y-1">
                    <label className="text-sm font-medium" htmlFor="fund-description">{tr('What for')}</label>
                    <Input id="fund-description" required maxLength={200} value={description} onChange={e => setDescription(e.target.value)} placeholder={kind === 'expense' ? tr('Balls, court rental…') : tr('Opening balance, sponsor…')} />
                </div>
            </div>
            {invalid && <p role="alert" className="text-sm text-red-600">{tr('Enter an amount like 12.50')}</p>}
            {save.isError && <p role="alert" className="text-sm text-red-600">{save.error.message}</p>}
            <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={onDone} disabled={save.isPending}>{tr('Cancel')}</Button>
                <Button type="submit" disabled={save.isPending}>{save.isPending ? tr('Saving…') : tr('Save')}</Button>
            </div>
        </form>
    );
}
