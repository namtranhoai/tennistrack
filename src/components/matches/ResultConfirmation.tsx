import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Check, CheckCircle2, Clock, Flag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAnswerResult, useMatchConfirmation } from '@/hooks/useConfirmations';
import { cn } from '@/lib/utils';

const STATE = {
    pending: { icon: Clock, box: 'border-gray-200 bg-white', title: tr('Waiting for the other side to confirm the result') },
    confirmed: { icon: CheckCircle2, box: 'border-green-200 bg-green-50', title: tr('Result confirmed') },
    disputed: { icon: Flag, box: 'border-amber-300 bg-amber-50', title: tr('A player says this result is wrong') },
};

/** What the other side says about the result, with their buttons to confirm it or report a mistake. */
export function ResultConfirmation({ matchId, canEdit }: { matchId: number; canEdit: boolean }) {
    const { data } = useMatchConfirmation(matchId);
    const answer = useAnswerResult(matchId);
    const [reporting, setReporting] = useState(false);
    const [note, setNote] = useState('');
    if (!data || data.state === 'none') return null;

    const { icon: Icon, box, title } = STATE[data.state];
    const asksMe = data.can_answer && !data.my_answer;
    const send = (status: 'confirmed' | 'disputed') =>
        answer.mutate({ status, note, key: data.key }, { onSuccess: () => { setReporting(false); setNote(''); } });

    return (
        <section aria-label={tr('Result confirmation')} className={cn('rounded-xl border p-4 shadow-sm', box)}>
            <div className="flex flex-wrap items-center gap-3">
                <Icon className="h-5 w-5 shrink-0" aria-hidden />
                <div className="min-w-[12rem] flex-1">
                    <p className="font-medium">{asksMe && data.state === 'pending' ? tr('Is this result right?') : title}</p>
                    {data.answers.map(a => (
                        <p key={`${a.name}-${a.created_at}`} className="text-sm text-gray-700">
                            {a.status === 'confirmed' ? tr('Confirmed by') : tr('Reported by')} {a.name}{a.note && `: “${a.note}”`}
                        </p>
                    ))}
                    {data.state === 'disputed' && canEdit && (
                        <p className="text-sm text-gray-700">
                            {tr('Correct the match{x}', { x: data.can_settle ? tr(', or keep it as it is.') : '.' })}
                        </p>
                    )}
                </div>
                {!reporting && (
                    <div className="flex flex-wrap gap-2">
                        {data.can_answer && data.my_answer !== 'confirmed' && (
                            <Button size="sm" className="gap-1.5" disabled={answer.isPending} onClick={() => send('confirmed')}>
                                <Check className="h-4 w-4" /> {tr('Confirm result')}
                            </Button>
                        )}
                        {data.can_answer && data.my_answer !== 'disputed' && (
                            <Button size="sm" variant="outline" className="gap-1.5" disabled={answer.isPending} onClick={() => setReporting(true)}>
                                <Flag className="h-4 w-4" /> {tr('Report a mistake')}
                            </Button>
                        )}
                        {data.can_settle && !data.can_answer && (
                            <Button size="sm" variant="outline" disabled={answer.isPending} onClick={() => send('confirmed')}>{tr('Keep this result')}</Button>
                        )}
                    </div>
                )}
            </div>
            {reporting && (
                <form className="mt-4 space-y-3" onSubmit={e => { e.preventDefault(); send('disputed'); }}>
                    <label className="block text-sm font-medium">
                        {tr('What is wrong?')}
                        <textarea
                            autoFocus
                            required
                            rows={2}
                            maxLength={500}
                            value={note}
                            onChange={e => setNote(e.target.value)}
                            placeholder={tr('For example: the second set was 6-4')}
                            className="mt-1 w-full rounded-lg border border-gray-300 bg-white p-2 text-base font-normal sm:text-sm"
                        />
                    </label>
                    <div className="flex gap-2">
                        <Button type="submit" size="sm" disabled={answer.isPending}>{tr('Send report')}</Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setReporting(false)}>{tr('Cancel')}</Button>
                    </div>
                </form>
            )}
            {answer.isError && <p role="alert" className="mt-3 text-sm text-red-700">{answer.error.message}</p>}
        </section>
    );
}
