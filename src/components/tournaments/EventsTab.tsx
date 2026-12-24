import { tr } from '@/lib/i18n';
import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus, Shuffle, Trash2, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import EventForm from '@/components/tournaments/EventForm';
import { useTeamStandings } from '@/hooks/useRatings';
import type { TournamentActions } from '@/hooks/useTournaments';
import {
    bracketRoundName, describeDraw, describeScoring, drawProblem, EVENT_PRESETS, groupName, makeDraw, newEvent, normalizeDrawSettings, normalizeScoring, pairLabel, shuffleUnseeded, sourceLabel,
} from '@/lib/tournament';
import type { EventInput, TournamentBundle, TournamentEvent, TournamentPair } from '@/services/tournamentService';

const toInput = (e: TournamentEvent): EventInput => ({
    position: e.position, name: e.name, format: e.format, category: e.category, draw_type: e.draw_type, settings: e.settings, scoring: e.scoring,
    points_for_win: e.points_for_win, slot_minutes: e.slot_minutes, max_entries: e.max_entries, fee: e.fee, eligibility: e.eligibility,
});

/** Organiser's tab: the events of the tournament, their rules and their draws. */
export default function EventsTab({ bundle, actions, onDone }: { bundle: TournamentBundle; actions: TournamentActions; onDone: (message: string, goTo?: 'schedule' | 'results' | 'entries') => void }) {
    const [editing, setEditing] = useState<number | 'new' | null>(null);
    const [draft, setDraft] = useState<EventInput | null>(null);
    const [drawing, setDrawing] = useState<number | null>(null);
    const nextPosition = Math.max(0, ...bundle.events.map(e => e.position)) + 1;

    const startNew = (preset: (typeof EVENT_PRESETS)[number]) => {
        actions.createEvent.reset();
        setDraft(newEvent(preset, nextPosition));
        setEditing('new');
    };

    return (
        <div className="space-y-4">
            {bundle.events.map(e => {
                const matches = bundle.matches.filter(m => m.event_id === e.id);
                const started = matches.some(m => m.status !== 'scheduled');
                const played = matches.some(m => m.status === 'completed');
                const entries = bundle.pairs.filter(p => p.event_id === e.id && p.status === 'confirmed');
                const waiting = bundle.pairs.filter(p => p.event_id === e.id && p.status === 'pending').length;
                if (editing === e.id) {
                    return (
                        <div key={e.id} className="rounded-xl border bg-white p-4">
                            <EventForm
                                value={toInput(e)} drawn={matches.length > 0} played={played}
                                busy={actions.updateEvent.isPending} error={actions.updateEvent.error?.message}
                                onCancel={() => setEditing(null)}
                                onSave={v => actions.updateEvent.mutate({ id: e.id, patch: v }, { onSuccess: () => { setEditing(null); onDone(tr('Event saved')); } })}
                            />
                        </div>
                    );
                }
                return (
                    <section key={e.id} className="space-y-3 rounded-xl border bg-white p-4" data-testid={`event-${e.name}`}>
                        <div className="flex items-start gap-2">
                            <div className="min-w-0 flex-1">
                                <h3 className="font-semibold leading-snug">{e.name}</h3>
                                <p className="text-sm text-muted-foreground">
                                    {[e.format === 'singles' ? tr('Singles') : tr('Doubles'), describeDraw(e.draw_type, e.settings), describeScoring(normalizeScoring(e.scoring))].join(' · ')}
                                </p>
                                <p className="text-sm text-muted-foreground">
                                    {tr('{n}{x} confirmed{x2}{x3}{x4}', { n: entries.length, x: e.max_entries ? tr(' of {max_entries}', { max_entries: e.max_entries }) : '', x2: waiting ? tr(', {waiting} waiting for you', { waiting }) : '', x3: e.fee ? ` · ${e.fee}` : '', x4: e.eligibility ? ` · ${e.eligibility}` : '' })}
                                </p>
                            </div>
                            <Button size="icon" variant="ghost" aria-label={tr('Edit {name}', { name: e.name })} onClick={() => { actions.updateEvent.reset(); setEditing(e.id); }}><Pencil className="h-4 w-4" /></Button>
                            <Button
                                size="icon" variant="ghost" aria-label={tr('Delete {name}', { name: e.name })} disabled={actions.deleteEvent.isPending}
                                onClick={() => {
                                    const what = [matches.length && tr('{n} matches{x}', { n: matches.length, x: played ? tr(' and their results') : '' }), tr('{n} entries', { n: bundle.pairs.filter(p => p.event_id === e.id).length })].filter(Boolean).join(', ');
                                    if (window.confirm(tr('Delete "{name}" with {what}? This cannot be undone.', { name: e.name, what }))) actions.deleteEvent.mutate({ id: e.id, hadResults: played });
                                }}
                            >
                                <Trash2 className="h-4 w-4 text-gray-400" />
                            </Button>
                        </div>
                        {matches.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                                <span className="text-sm font-medium text-green-700">{tr('Draw made: {n} matches', { n: matches.length })}</span>
                                <Button size="sm" variant="outline" onClick={() => onDone('', 'results')}>{tr('See the draw')}</Button>
                                {!started && (
                                    <Button
                                        size="sm" variant="ghost" disabled={actions.removeDraw.isPending}
                                        onClick={() => window.confirm(tr('Remove the draw of "{name}"? Its matches are deleted; the entries stay.', { name: e.name })) && actions.removeDraw.mutate(e.id, { onSuccess: () => onDone(tr('Draw removed')) })}
                                    >
                                        {tr('Remove draw')}
                                    </Button>
                                )}
                                {actions.removeDraw.error && <p className="w-full text-sm text-red-700">{actions.removeDraw.error.message}</p>}
                            </div>
                        ) : drawing === e.id ? (
                            <DrawPanel
                                key={entries.map(p => p.id).sort((a, b) => a - b).join()} event={e} entries={entries} actions={actions} onCancel={() => setDrawing(null)}
                                onSaved={() => { setDrawing(null); onDone(tr('Draw of {name} saved', { name: e.name }), 'schedule'); }}
                            />
                        ) : (
                            <div className="flex flex-wrap items-center gap-3 border-t pt-3">
                                <Button size="sm" disabled={!!drawProblem(e.draw_type, entries.length, normalizeDrawSettings(e.settings))} onClick={() => { actions.saveDraw.reset(); setDrawing(e.id); }}>
                                    <Shuffle className="mr-1 h-4 w-4" /> {tr('Make the draw')}
                                </Button>
                                <span className="text-sm text-muted-foreground">
                                    {drawProblem(e.draw_type, entries.length, normalizeDrawSettings(e.settings)) ?? tr('Seeds and groups can be checked before saving.')}
                                </span>
                            </div>
                        )}
                    </section>
                );
            })}

            {editing === 'new' && draft ? (
                <div className="rounded-xl border bg-white p-4">
                    <EventForm
                        key={draft.name} value={draft} saveLabel="Add event" busy={actions.createEvent.isPending} error={actions.createEvent.error?.message}
                        onCancel={() => setEditing(null)}
                        onSave={v => actions.createEvent.mutate(v, { onSuccess: () => { setEditing(null); onDone(tr('Event added')); } })}
                    />
                </div>
            ) : (
                <div className="space-y-2 rounded-xl border border-dashed bg-white p-4">
                    <p className="text-sm font-medium">{tr('Add an event')}</p>
                    <div className="flex flex-wrap gap-2">
                        {EVENT_PRESETS.filter(p => !bundle.events.some(e => e.name === p.name)).map(p => (
                            <Button key={p.name} size="sm" variant="outline" onClick={() => startNew(p)}><Plus className="mr-1 h-4 w-4" />{p.name}</Button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

/** Order the entries (seeds first), preview groups or first round, save. */
function DrawPanel({ event, entries, actions, onCancel, onSaved }: { event: TournamentEvent; entries: TournamentPair[]; actions: TournamentActions; onCancel: () => void; onSaved: () => void }) {
    const { standings, rules } = useTeamStandings();
    const [order, setOrder] = useState<TournamentPair[]>(entries);
    const [seeded, setSeeded] = useState(Math.min(entries.length, entries.length >= 8 ? 4 : 2));
    const settings = normalizeDrawSettings(event.settings);
    const draw = useMemo(() => makeDraw(event.draw_type, order.map(p => p.id), normalizeDrawSettings(event.settings)), [order, event]);
    const byId = new Map(entries.map(p => [p.id, p]));

    /** Average Elo of the entry; guests and unrated players count as a new player. */
    const elo = (p: TournamentPair) => {
        const people = event.format === 'doubles' ? [p.player1_id, p.player2_id] : [p.player1_id];
        const initial = rules?.initialRating ?? 1000;
        return people.reduce<number>((s, id) => s + (id != null ? standings.get(id)?.rating ?? initial : initial), 0) / people.length;
    };
    const move = (i: number, d: -1 | 1) => setOrder(prev => {
        const next = prev.slice();
        [next[i], next[i + d]] = [next[i + d], next[i]];
        return next;
    });
    const name = (id: number | null, source: string | null) => (id ? pairLabel(byId.get(id)) : sourceLabel(source) ?? tr('Winner of an earlier match'));

    const firstRound = draw.matches.filter(m => m.stage === 'knockout' && (m.a !== null || m.b !== null));
    const rounds = Math.max(0, ...draw.matches.map(m => (m.stage === 'knockout' ? m.bracket_round ?? 0 : 0)));

    return (
        <div className="space-y-4 border-t pt-3" data-testid="draw-panel">
            <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                    <p className="text-sm font-medium">{tr('1. Order, strongest first')}</p>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" variant="outline" onClick={() => setOrder(prev => prev.slice().sort((a, b) => elo(b) - elo(a)))}>
                            <TrendingUp className="mr-1 h-4 w-4" /> {tr('Sort by Elo')}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setOrder(prev => shuffleUnseeded(prev, seeded))}>
                            <Shuffle className="mr-1 h-4 w-4" /> {tr('Draw lots')}
                        </Button>
                        <label className="inline-flex items-center gap-1 text-sm">{tr('keep the top')}
                            <select className="h-9 rounded-md border border-input bg-background px-1 text-sm" value={seeded} onChange={e => setSeeded(Number(e.target.value))}>
                                {Array.from({ length: Math.min(entries.length, 16) + 1 }, (_, i) => <option key={i} value={i}>{i}</option>)}
                            </select>
                        </label>
                    </div>
                    <ol className="divide-y rounded-lg border">
                        {order.map((p, i) => (
                            <li key={p.id} className="flex items-center gap-2 px-2 py-1 text-sm">
                                <span className="w-6 shrink-0 text-center font-semibold">{i + 1}</span>
                                <span className="min-w-0 flex-1 leading-snug">{pairLabel(p)}</span>
                                <span className="text-xs tabular-nums text-muted-foreground">{Math.round(elo(p))}</span>
                                <Button size="icon" variant="ghost" className="h-8 w-8" disabled={i === 0} aria-label={tr('Move {pairLabel} up', { pairLabel: pairLabel(p) })} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                                <Button size="icon" variant="ghost" className="h-8 w-8" disabled={i === order.length - 1} aria-label={tr('Move {pairLabel} down', { pairLabel: pairLabel(p) })} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                            </li>
                        ))}
                    </ol>
                </div>
                <div className="space-y-2">
                    <p className="text-sm font-medium">{tr('2. Check the draw ({n} matches)', { n: draw.matches.length })}</p>
                    {event.draw_type === 'groups_knockout' && (
                        <div className="grid gap-2 sm:grid-cols-2">
                            {Array.from({ length: settings.groups }, (_, i) => i + 1).map(g => (
                                <div key={g} className="rounded-lg border p-2 text-sm">
                                    <p className="font-semibold">{tr('Group {groupName}', { groupName: groupName(g) })}</p>
                                    {draw.entries.filter(e => e.group_no === g).map(e => <p key={e.pair_id} className="leading-snug">{e.seed}. {pairLabel(byId.get(e.pair_id))}</p>)}
                                </div>
                            ))}
                        </div>
                    )}
                    {event.draw_type === 'knockout' && (
                        <div className="space-y-2">
                            {firstRound.map(m => (
                                <div key={m.key} className="rounded-lg border p-2 text-sm">
                                    <p className="text-xs text-muted-foreground">{bracketRoundName(m.bracket_round!, rounds)}</p>
                                    <p className="leading-snug">{name(m.a, m.source_a)}</p>
                                    <p className="leading-snug">{name(m.b, m.source_b)}</p>
                                </div>
                            ))}
                        </div>
                    )}
                    {event.draw_type === 'round_robin' && <p className="text-sm text-muted-foreground">{tr('Everyone plays everyone{x}. The order only sets the numbers and the last tie-breaker.', { x: settings.legs === 2 ? tr(' twice') : '' })}</p>}
                </div>
            </div>
            {actions.saveDraw.error && <p className="text-sm text-red-700">{actions.saveDraw.error.message}</p>}
            <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onCancel}>{tr('Cancel')}</Button>
                <Button disabled={actions.saveDraw.isPending} onClick={() => actions.saveDraw.mutate({ eventId: event.id, draw }, { onSuccess: onSaved })}>
                    {actions.saveDraw.isPending ? tr('Saving…') : tr('Save draw')}
                </Button>
            </div>
        </div>
    );
}
