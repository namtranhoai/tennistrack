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
        { name: 'Events', tab: 'events', done: events.length > 0, todo: 'Choose the events people can play in.' },
        {
            name: 'Entries', tab: 'entries', done: drawn,
            todo: pending ? `${pending} ${pending === 1 ? 'entry waits' : 'entries wait'} for your approval.`
                : registrationState(t, events) === 'open' ? 'Registration is open. When everyone is in, make the draw.'
                : 'Open registration, or add the entries yourself.',
        },
        { name: 'Draw', tab: 'events', done: drawn, todo: `Make the draw of ${undrawn.map(e => e.name).join(', ')}.` },
        { name: 'Schedule', tab: 'schedule', done: drawn && noTime === 0, todo: `Give ${noTime} ${noTime === 1 ? 'match' : 'matches'} a time and a court.` },
        { name: 'Play', tab: 'run', done: drawn && left === 0, todo: `${left} ${left === 1 ? 'match' : 'matches'} left. Call matches to court and enter results.` },
        { name: 'Results', tab: 'results', done: !!t.results_published_at, todo: 'Check the final places and publish them.' },
    ];
    // With enough entries everywhere and nobody waiting, the draw is what comes next
    const enough = undrawn.every(e => pairs.filter(p => p.event_id === e.id && p.status === 'confirmed').length >= 2);
    const next = steps.find(s => !s.done && !(s.name === 'Entries' && events.length > 0 && enough && !pending && registrationState(t, events) !== 'open'));
    if (!next) return null;
    return (
        <nav aria-label="Steps" className="rounded-xl border bg-white p-3 print:hidden" data-testid="step-guide">
            <ol className="grid grid-cols-6 gap-1">
                {steps.map((s, i) => (
                    <li key={s.name}>
                        <button type="button" onClick={() => onGo(s.tab)} aria-current={s === next ? 'step' : undefined} className="flex w-full flex-col items-center gap-1 rounded-md py-1 hover:bg-gray-50">
                            <span className={cn(
                                'grid h-7 w-7 place-items-center rounded-full text-xs font-semibold',
                                s.done ? 'bg-[#a3cf08] text-[#132d24]' : s === next ? 'bg-[#132d24] text-white' : 'bg-gray-200 text-gray-600'
                            )}>
                                {s.done ? <Check className="h-4 w-4" aria-label="done" /> : i + 1}
                            </span>
                            <span className={cn('text-[11px] leading-tight sm:text-xs', s === next ? 'font-semibold' : 'text-muted-foreground')}>{s.name}</span>
                        </button>
                    </li>
                ))}
            </ol>
            <p className="mt-2 border-t pt-2 text-sm">
                <span className="font-semibold">Next:</span> {next.todo}{' '}
                <button type="button" className="font-medium text-[#132d24] underline" onClick={() => onGo(next.tab)}>Go to {next.tab === 'run' ? 'Run' : next.tab}</button>
            </p>
        </nav>
    );
}
