import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCreateDues, useUpdateDues, type FundDues } from '@/hooks/useFund';
import { usePlayers } from '@/hooks/usePlayers';
import { usePastSessions, useSessions, type ClubSession } from '@/hooks/useSessions';
import { formatMoney, parseAmount } from '@/lib/money';
import { dayText } from './dates';

/** Everyone who was there; those who signed up when no attendance was taken. */
const cameTo = (s: ClubSession) => (s.present.length ? s.present : s.going.map(p => p.player_id));

/** Who pays: picked by name, or everyone who came to a session. */
function PeoplePicker({ selected, onChange, onSession }: { selected: Set<number>; onChange: (ids: Set<number>) => void; onSession: (s: ClubSession) => void }) {
    const { data: players = [] } = usePlayers();
    const { data: upcoming } = useSessions();
    const { data: past } = usePastSessions(true);
    const sessions = [...(upcoming?.sessions.filter(s => s.check_in && !s.cancelled) ?? []), ...(past?.sessions ?? [])].filter(s => cameTo(s).length > 0);
    return (
        <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{tr('Who pays')} <span className="font-normal text-muted-foreground">{tr('({n} selected)', { n: selected.size })}</span></legend>
            <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => onChange(new Set(players.map(p => p.player_id)))}>{tr('Everyone')}</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => onChange(new Set())}>{tr('Nobody')}</Button>
                {sessions.length > 0 && (
                    <select
                        aria-label={tr('People from a session')}
                        value=""
                        onChange={e => {
                            const session = sessions.find(s => s.id === Number(e.target.value));
                            if (!session) return;
                            const exists = new Set(players.map(p => p.player_id));
                            onChange(new Set(cameTo(session).filter(id => exists.has(id))));
                            onSession(session);
                        }}
                        className="h-9 min-w-0 max-w-full flex-1 rounded-md border border-input bg-background px-2 text-sm"
                    >
                        <option value="">{tr('People from a session')}…</option>
                        {sessions.map(s => <option key={s.id} value={s.id}>{dayText(s.session_date)} · {s.title} ({cameTo(s).length})</option>)}
                    </select>
                )}
            </div>
            <ul className="grid max-h-64 overflow-y-auto rounded-md border p-1 sm:grid-cols-2">
                {players.map(p => (
                    <li key={p.player_id}>
                        <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-gray-50">
                            <input
                                type="checkbox"
                                checked={selected.has(p.player_id)}
                                onChange={() => {
                                    const next = new Set(selected);
                                    if (!next.delete(p.player_id)) next.add(p.player_id);
                                    onChange(next);
                                }}
                                className="h-4 w-4 accent-[#132d24]"
                            />
                            <span className="min-w-0 break-words">{p.full_name}</span>
                        </label>
                    </li>
                ))}
            </ul>
        </fieldset>
    );
}

/** Asks people to pay something, or changes the name, date and notes of it (admins only). */
export function DuesForm({ dues, onDone }: { dues?: FundDues; onDone: () => void }) {
    const create = useCreateDues();
    const update = useUpdateDues();
    const save = dues ? update : create;
    const [title, setTitle] = useState(dues?.title ?? '');
    const [dueDate, setDueDate] = useState(dues?.due_date ?? '');
    const [notes, setNotes] = useState(dues?.notes ?? '');
    const [split, setSplit] = useState(false);
    const [amount, setAmount] = useState('');
    const [people, setPeople] = useState(new Set<number>());
    const [problem, setProblem] = useState<string | null>(null);
    const typed = parseAmount(amount);
    // Rounded up, so the total is always covered
    const each = typed && split ? (people.size ? Math.ceil(typed / people.size) : null) : typed;
    const heading = dues ? tr('Change dues') : tr('New dues');

    return (
        <form
            aria-label={heading}
            className="space-y-4 rounded-xl border bg-white p-4"
            onSubmit={e => {
                e.preventDefault();
                const values = { title, due_date: dueDate || null, notes: notes || null };
                if (dues) return update.mutate({ id: dues.id, values }, { onSuccess: onDone });
                const wrong = !typed ? tr('Enter an amount like 12.50') : !people.size ? tr('Choose who pays') : null;
                setProblem(wrong);
                if (!wrong && each) create.mutate({ ...values, player_ids: [...people], amount_cents: each }, { onSuccess: onDone });
            }}
        >
            <div>
                <h2 className="font-semibold">{heading}</h2>
                {!dues && <p className="text-sm text-muted-foreground">{tr('Everyone you choose is told what to pay. You mark who has paid.')}</p>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                    <label className="text-sm font-medium" htmlFor="dues-title">{tr('What for')}</label>
                    <Input id="dues-title" required maxLength={100} value={title} onChange={e => setTitle(e.target.value)} placeholder={tr('Yearly fee, courts on Saturday…')} />
                </div>
                <div className="space-y-1">
                    <label className="text-sm font-medium" htmlFor="dues-date">{tr('Pay by')} <span className="font-normal text-muted-foreground">{tr('(optional)')}</span></label>
                    <Input id="dues-date" type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} />
                </div>
                <div className="space-y-1 sm:col-span-2">
                    <label className="text-sm font-medium" htmlFor="dues-notes">{tr('How to pay')} <span className="font-normal text-muted-foreground">{tr('(optional)')}</span></label>
                    <textarea id="dues-notes" rows={2} maxLength={1000} value={notes} onChange={e => setNotes(e.target.value)} placeholder={tr('Cash, or a transfer to…')} className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
                </div>
            </div>
            {!dues && (
                <>
                    <PeoplePicker selected={people} onChange={setPeople} onSession={s => setTitle(t => t || `${s.title}, ${dayText(s.session_date)}`.slice(0, 100))} />
                    <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-1">
                            <label className="text-sm font-medium" htmlFor="dues-split">{tr('Amount is')}</label>
                            <select id="dues-split" value={split ? 'total' : 'each'} onChange={e => setSplit(e.target.value === 'total')} className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                                <option value="each">{tr('for each person')}</option>
                                <option value="total">{tr('a total to split evenly')}</option>
                            </select>
                        </div>
                        <div className="space-y-1">
                            <label className="text-sm font-medium" htmlFor="dues-amount">{tr('Amount ($)')}</label>
                            <Input id="dues-amount" inputMode="decimal" required value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" />
                        </div>
                    </div>
                    {each && people.size > 0 && (
                        <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">
                            {tr('Each pays {each}; {n} people, {total} in total.', { each: formatMoney(each), n: people.size, total: formatMoney(each * people.size) })}
                        </p>
                    )}
                </>
            )}
            {problem && <p role="alert" className="text-sm text-red-600">{problem}</p>}
            {save.isError && <p role="alert" className="text-sm text-red-600">{save.error.message}</p>}
            <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={onDone} disabled={save.isPending}>{tr('Cancel')}</Button>
                <Button type="submit" disabled={save.isPending}>{save.isPending ? tr('Saving…') : tr('Save')}</Button>
            </div>
        </form>
    );
}
