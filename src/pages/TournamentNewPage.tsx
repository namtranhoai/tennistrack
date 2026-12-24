import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Pencil, Plus, Trash2, Trophy, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import EventForm from '@/components/tournaments/EventForm';
import { useCreateTournament } from '@/hooks/useTournaments';
import { describeDraw, describeScoring, EVENT_PRESETS, newEvent, normalizeScoring } from '@/lib/tournament';
import { toISODate } from '@/lib/elo';
import type { EventInput } from '@/services/tournamentService';

/** Step 1 of a tournament: when, where, which events, and whether people can sign up. */
export default function TournamentNewPage() {
    const navigate = useNavigate();
    const create = useCreateTournament();
    const [name, setName] = useState('');
    const [date, setDate] = useState(toISODate(new Date()));
    const [endDate, setEndDate] = useState('');
    const [location, setLocation] = useState('');
    const [surface, setSurface] = useState('hard');
    const [courts, setCourts] = useState(2);
    const [events, setEvents] = useState<EventInput[]>([]);
    const [editing, setEditing] = useState<number | null>(null);
    const [openNow, setOpenNow] = useState(true);
    const [publicLink, setPublicLink] = useState(true);

    const lastDay = endDate && endDate !== date ? endDate : null;
    const problem = !name.trim() ? tr('Give the tournament a name.')
        : !date ? tr('Choose a date.')
        : lastDay && lastDay < date ? tr('The last day is before the first day.')
        : !events.length ? tr('Add at least one event.')
        : editing !== null ? tr('Save or cancel the event you are editing.') : null;

    const save = () => {
        if (problem) return;
        create.mutate(
            {
                input: {
                    name: name.trim(), event_date: date, end_date: lastDay, location: location.trim() || null, surface, courts, start_time: null, notes: null,
                    registration_open: openNow, public_token: publicLink ? crypto.randomUUID() : null,
                },
                events: events.map((e, i) => ({ ...e, position: i + 1 })),
            },
            { onSuccess: id => navigate(`/dashboard/tournaments/${id}?tab=entries`) }
        );
    };

    return (
        <div className="mx-auto max-w-4xl space-y-6 pb-32 lg:pb-12">
            <div className="flex items-center gap-2 sm:gap-4">
                <Button variant="ghost" size="icon" className="-ml-2" aria-label={tr('Back to tournaments')} onClick={() => navigate('/dashboard/tournaments')}><ArrowLeft className="h-5 w-5" /></Button>
                <h2 className="text-2xl font-bold tracking-tight sm:text-3xl"><Trophy className="-mt-1 mr-2 inline h-6 w-6 text-[#a3cf08]" />{tr('New tournament')}</h2>
            </div>

            <Link to="/dashboard/tournaments/new/quick" className="flex items-start gap-3 rounded-xl border bg-white p-4 hover:border-[#132d24]">
                <Zap className="mt-0.5 h-5 w-5 shrink-0 text-[#7fa106]" />
                <span className="text-sm">
                    <span className="block font-medium">{tr('Quick round robin')}</span>
                    <span className="text-muted-foreground">{tr('You already know who plays: enter the pairs, get the schedule, start. You can also paste a schedule.')}</span>
                </span>
            </Link>

            <Card>
                <CardHeader><CardTitle className="text-lg">{tr('When and where')}</CardTitle></CardHeader>
                <CardContent className="grid gap-4 md:grid-cols-2">
                    <label className="block space-y-1 md:col-span-2">
                        <span className="text-sm font-medium">{tr('Name')}</span>
                        <Input maxLength={200} placeholder={tr('Winter Open 2027')} value={name} onChange={e => setName(e.target.value)} />
                    </label>
                    <label className="block space-y-1">
                        <span className="text-sm font-medium">{tr('First day')}</span>
                        <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
                    </label>
                    <label className="block space-y-1">
                        <span className="text-sm font-medium">{tr('Last day')} <span className="font-normal text-muted-foreground">{tr('(if more than one)')}</span></span>
                        <Input type="date" min={date} value={endDate} onChange={e => setEndDate(e.target.value)} />
                    </label>
                    <label className="block space-y-1 md:col-span-2">
                        <span className="text-sm font-medium">{tr('Venue')}</span>
                        <Input placeholder={tr('Club / courts')} value={location} onChange={e => setLocation(e.target.value)} />
                    </label>
                    <label className="block space-y-1">
                        <span className="text-sm font-medium">{tr('Courts')}</span>
                        <Input type="number" min={1} max={20} value={courts} onChange={e => setCourts(Math.min(20, Math.max(1, parseInt(e.target.value, 10) || 1)))} />
                    </label>
                    <label className="block space-y-1">
                        <span className="text-sm font-medium">{tr('Surface')}</span>
                        <select value={surface} onChange={e => setSurface(e.target.value)} className="flex h-10 w-full rounded-md border border-input bg-background px-2 text-sm">
                            <option value="hard">{tr('Hard')}</option>
                            <option value="clay">{tr('Clay')}</option>
                            <option value="grass">{tr('Grass')}</option>
                            <option value="carpet">{tr('Carpet')}</option>
                        </select>
                    </label>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="text-lg">{tr('Events')}</CardTitle>
                    <p className="text-sm text-muted-foreground">{tr('Everything here can be changed until the draw is made.')}</p>
                </CardHeader>
                <CardContent className="space-y-3">
                    {events.map((e, i) => editing === i ? (
                        <div key={i} className="rounded-lg border p-3 sm:p-4">
                            <EventForm value={e} onCancel={() => setEditing(null)} onSave={v => { setEvents(prev => prev.map((x, k) => (k === i ? v : x))); setEditing(null); }} />
                        </div>
                    ) : (
                        <div key={i} className="flex items-center gap-2 rounded-lg border p-3" data-testid={`new-event-${e.name}`}>
                            <div className="min-w-0 flex-1">
                                <p className="font-medium leading-snug">{e.name}</p>
                                <p className="text-sm text-muted-foreground">
                                    {[describeDraw(e.draw_type, e.settings), describeScoring(normalizeScoring(e.scoring)), e.max_entries ? tr('{max_entries} places', { max_entries: e.max_entries }) : null, e.fee].filter(Boolean).join(' · ')}
                                </p>
                            </div>
                            <Button variant="outline" size="sm" disabled={editing !== null} aria-label={tr('Edit {name}', { name: e.name })} onClick={() => setEditing(i)}><Pencil className="mr-1 h-4 w-4" /> {tr('Edit')}</Button>
                            <Button variant="ghost" size="icon" disabled={editing !== null} aria-label={tr('Remove {name}', { name: e.name })} onClick={() => setEvents(prev => prev.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4 text-gray-400" /></Button>
                        </div>
                    ))}
                    <div className="flex flex-wrap gap-2">
                        {EVENT_PRESETS.filter(p => !events.some(e => e.name === p.name)).map(p => (
                            <Button key={p.name} size="sm" variant="outline" disabled={editing !== null} onClick={() => setEvents(prev => [...prev, newEvent(p, prev.length + 1)])}>
                                <Plus className="mr-1 h-4 w-4" />{p.name}
                            </Button>
                        ))}
                    </div>
                </CardContent>
            </Card>

            <Card>
                <CardHeader><CardTitle className="text-lg">{tr('Registration')}</CardTitle></CardHeader>
                <CardContent className="space-y-3 text-sm">
                    <label className="flex items-start gap-3">
                        <input type="checkbox" className="mt-1" checked={openNow} onChange={e => setOpenNow(e.target.checked)} />
                        <span><span className="block font-medium">{tr('Open registration now')}</span><span className="text-muted-foreground">{tr('You can set a deadline, or approve entries one by one, on the next page.')}</span></span>
                    </label>
                    <label className="flex items-start gap-3">
                        <input type="checkbox" className="mt-1" checked={publicLink} onChange={e => setPublicLink(e.target.checked)} />
                        <span><span className="block font-medium">{tr('Create a public link')}</span><span className="text-muted-foreground">{tr('Anyone with the link can sign up without an account, and follow the schedule and results.')}</span></span>
                    </label>
                </CardContent>
            </Card>

            {create.error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{(create.error as Error).message}</div>}
            <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t bg-white/95 px-4 py-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0">
                <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
                    <p className="text-xs leading-snug text-muted-foreground">{problem ?? tr('Ready to create.')}</p>
                    <Button size="lg" className="shrink-0" disabled={!!problem || create.isPending} onClick={save}>{create.isPending ? tr('Creating…') : tr('Create tournament')}</Button>
                </div>
            </div>
        </div>
    );
}
