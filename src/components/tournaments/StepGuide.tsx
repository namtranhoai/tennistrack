import { tr } from '@/lib/i18n';
import { Check } from 'lucide-react';
import { registrationState } from '@/components/tournaments/RegisterForm';
import type { TournamentBundle } from '@/services/tournamentService';
import { cn } from '@/lib/utils';

export type OrganiserTab = 'events' | 'entries' | 'schedule' | 'run' | 'results' | 'info';

/** Where the tournament stands and what the organiser does next. */
export default function StepGuide({ bundle, onGo }: { bundle: TournamentBundle; onGo: (tab: OrganiserTab) => void }) {
    const { tournament: t, events, matches, pairs } = bundle;
    const pending = pairs.filter(p => p.status === 'pending').length;
    const undrawn = events.filter(e => !matches.some(m => m.event_id === e.id));
    const noTime = matches.filter(m => m.status === 'scheduled' && !m.scheduled_time).length;
    const left = matches.filter(m => m.status !== 'completed').length;
    const drawn = events.length > 0 && undrawn.length === 0;

    const steps: { name: string; tab: OrganiserTab; done: boolean; todo: string }[] = [
        { name: tr('Events'), tab: 'events', done: events.length > 0, todo: tr('Choose the events people can play in.') },
        {
            name: tr('Entries'), tab: 'entries', done: drawn,
            todo: pending ? tr('{pending} {x} for your approval.', { pending, x: pending === 1 ? tr('entry waits') : tr('entries wait') })
                : registrationState(t, events) === 'open' ? tr('Registration is open. When everyone is in, make the draw.')
                : tr('Open registration, or add the entries yourself.'),
        },
        { name: tr('Draw'), tab: 'events', done: drawn, todo: tr('Make the draw of {map}.', { map: undrawn.map(e => e.name).join(', ') }) },
        { name: tr('Schedule'), tab: 'schedule', done: drawn && noTime === 0, todo: tr('Give {noTime} {x} a time and a court.', { noTime, x: noTime === 1 ? tr('match') : tr('matches') }) },
        { name: tr('Play'), tab: 'run', done: drawn && left === 0, todo: tr('{left} {x} left. Call matches to court and enter results.', { left, x: left === 1 ? tr('match') : tr('matches') }) },
        { name: tr('Results'), tab: 'results', done: !!t.results_published_at, todo: tr('Check the final places and publish them.') },
    ];
    // With enough entries everywhere and nobody waiting, the draw is what comes next
    const enough = undrawn.every(e => pairs.filter(p => p.event_id === e.id && p.status === 'confirmed').length >= 2);
    const next = steps.find(s => !s.done && !(s.tab === 'entries' && s.name === tr('Entries') && events.length > 0 && enough && !pending && registrationState(t, events) !== 'open'));
    if (!next) return null;
    return (
        <nav aria-label={tr('Steps')} className="rounded-xl border bg-white p-3 print:hidden" data-testid="step-guide">
            <ol className="grid grid-cols-6 gap-1">
                {steps.map((s, i) => (
                    <li key={s.name}>
                        <button type="button" onClick={() => onGo(s.tab)} aria-current={s === next ? 'step' : undefined} className="flex w-full flex-col items-center gap-1 rounded-md py-1 hover:bg-gray-50">
                            <span className={cn(
                                'grid h-7 w-7 place-items-center rounded-full text-xs font-semibold',
                                s.done ? 'bg-[#a3cf08] text-[#132d24]' : s === next ? 'bg-[#132d24] text-white' : 'bg-gray-200 text-gray-600'
                            )}>
                                {s.done ? <Check className="h-4 w-4" aria-label={tr('done')} /> : i + 1}
                            </span>
                            <span className={cn('text-[11px] leading-tight sm:text-xs', s === next ? 'font-semibold' : 'text-muted-foreground')}>{s.name}</span>
                        </button>
                    </li>
                ))}
            </ol>
            <p className="mt-2 border-t pt-2 text-sm">
                <span className="font-semibold">{tr('Next:')}</span> {next.todo}{' '}
                <button type="button" className="font-medium text-[#132d24] underline" onClick={() => onGo(next.tab)}>{tr('Go to {x}', { x: next.tab === 'run' ? tr('Run') : tr(next.tab) })}</button>
            </p>
        </nav>
    );
}
