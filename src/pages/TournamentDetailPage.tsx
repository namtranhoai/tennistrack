import { tr } from '@/lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
    ArrowLeft,
    CalendarDays,
    Copy,
    ExternalLink,
    Link2,
    Link2Off,
    MapPin,
    Pencil,
    Printer,
    Trash2,
    Trophy,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDeleteTournament, useSetPublicLink, useTournament, useTournamentActions } from '@/hooks/useTournaments';
import { describeScoring, normalizeScoring, pendingQualifiers } from '@/lib/tournament';
import {
    EventChips,
    EventResults,
    formatEventDates,
    Podium,
    publicUrl,
    ScheduleList,
    STATUS_LABEL,
    tournamentAsText,
    UpNextCard,
} from '@/components/tournaments/TournamentViews';
import { cn } from '@/lib/utils';
import EntriesTab from '@/components/tournaments/EntriesTab';
import EventsTab from '@/components/tournaments/EventsTab';
import MatchEditor from '@/components/tournaments/MatchEditor';
import PublishCard from '@/components/tournaments/PublishCard';
import RunTab from '@/components/tournaments/RunTab';
import SchedulePlanner from '@/components/tournaments/SchedulePlanner';
import StepGuide from '@/components/tournaments/StepGuide';
import { useAuth } from '@/contexts/AuthContext';
import { useTeamRole } from '@/hooks/useTeamRole';
import { hasInfo, TournamentInfoView } from '@/components/tournaments/TournamentInfo';
import TournamentInfoEditor from '@/components/tournaments/TournamentInfoEditor';
import { assetUrl } from '@/lib/db';

const EDITOR_TABS = ['events', 'entries', 'schedule', 'run', 'results', 'info'] as const;
const VIEWER_TABS = ['schedule', 'results', 'entries', 'info'] as const;
type Tab = (typeof EDITOR_TABS)[number];

export default function TournamentDetailPage() {
    const { canEdit, isAdmin } = useTeamRole();
    const { user } = useAuth();
    const { id } = useParams<{ id: string }>();
    const tournamentId = parseInt(id || '0', 10);
    const navigate = useNavigate();
    const { data: bundle, isLoading, error } = useTournament(tournamentId);
    const actions = useTournamentActions(tournamentId);
    const setPublicLink = useSetPublicLink();
    const deleteTournament = useDeleteTournament();

    const [params, setParams] = useSearchParams();
    const setTab = (tab: Tab) => setParams({ tab }, { replace: true });
    const [resultsEvent, setResultsEvent] = useState<number | null>(null);
    const [openMatch, setOpenMatch] = useState<number | null>(null);
    const [flash, setFlash] = useState<string | null>(null);
    const [editingInfo, setEditingInfo] = useState(false);

    useEffect(() => {
        if (!flash) return;
        const t = setTimeout(() => setFlash(null), 2500);
        return () => clearTimeout(t);
    }, [flash]);

    // A match finished on the live scoring page does not move group qualifiers on: do it here, once per change.
    const qualifiers = canEdit && bundle ? bundle.events.filter(e => e.draw_type === 'groups_knockout').flatMap(e => pendingQualifiers(e, bundle.pairs, bundle.matches)) : [];
    const qualifierKey = JSON.stringify(qualifiers);
    const triedQualifiers = useRef('[]');
    const refreshQualifiers = actions.refreshQualifiers.mutate;
    useEffect(() => {
        if (qualifierKey === '[]' || qualifierKey === triedQualifiers.current) return;
        // Entering a result does the same: give it time to finish first
        const timer = setTimeout(() => {
            triedQualifiers.current = qualifierKey;
            refreshQualifiers();
        }, 1500);
        return () => clearTimeout(timer);
    }, [qualifierKey, refreshQualifiers]);

    if (isLoading) return <div className="p-8 text-center text-muted-foreground">{tr('Loading tournament…')}</div>;
    if (error || !bundle) {
        return (
            <div className="p-8 text-center space-y-2">
                <p className="text-red-600">{tr('Could not load this tournament.')}</p>
                <p className="text-xs text-muted-foreground">{(error as any)?.message}</p>
                <Button variant="outline" onClick={() => navigate('/dashboard/tournaments')}>{tr('Back to tournaments')}</Button>
            </div>
        );
    }

    const t = bundle.tournament;
    const done = bundle.matches.filter(m => m.status === 'completed').length;
    const allDone = bundle.matches.length > 0 && done === bundle.matches.length;
    const tabs: readonly Tab[] = canEdit ? EDITOR_TABS : VIEWER_TABS;
    const asked = tabs.find(x => x === params.get('tab'));
    // Without a choice, open on what matters now
    const tab: Tab = asked ?? (allDone ? 'results' : canEdit ? (t.status === 'in_progress' ? 'run' : bundle.matches.length ? 'schedule' : bundle.events.length ? 'entries' : 'events') : bundle.matches.length ? 'schedule' : 'entries');
    const event = bundle.events.length === 1 ? bundle.events[0] : null;
    const shownEvent = bundle.events.find(e => e.id === resultsEvent) ?? bundle.events[0];
    const pending = bundle.pairs.filter(p => p.status === 'pending').length;
    const podium = t.results_published_at ? bundle.events.filter(e => e.results?.length).map(e => ({ name: e.name, places: e.results! })) : [];
    const finish = (message: string) => { if (message) setFlash(message); };

    const copy = async (text: string, message: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setFlash(message);
        } catch {
            window.prompt(tr('Copy this:'), text);
        }
    };

    const openInSchedule = (m: { match_id: number }) => {
        setTab('schedule');
        setOpenMatch(m.match_id);
        setTimeout(() => document.getElementById(`match-${m.match_id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    };

    const togglePublic = () => {
        const enabling = !t.public_token;
        if (!enabling && !window.confirm(tr('Turn off the public link? People who have it will no longer see the tournament.'))) return;
        setPublicLink.mutate(
            { id: t.id, enabled: enabling },
            { onSuccess: token => token && copy(publicUrl(token), tr('Public link created and copied')) }
        );
    };

    const handleDelete = () => {
        if (!window.confirm(tr('Delete "{name}" with all {n} matches and their results? Elo ratings are recalculated. This cannot be undone.', { name: t.name, n: bundle.matches.length }))) return;
        deleteTournament.mutate(t.id, { onSuccess: () => navigate('/dashboard/tournaments') });
    };

    return (
        <div className="max-w-4xl mx-auto space-y-6 pb-12">
            <div className="flex items-start gap-2 sm:gap-4">
                <Button variant="ghost" size="icon" className="-ml-2 shrink-0 print:hidden" aria-label={tr('Back to tournaments')} onClick={() => navigate('/dashboard/tournaments')}>
                    <ArrowLeft className="h-5 w-5" />
                </Button>
                <div className="flex-1 min-w-0">
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight leading-tight break-words">
                        <Trophy className="inline h-6 w-6 sm:h-7 sm:w-7 mr-2 -mt-1 text-[#a3cf08]" />
                        {t.name}
                    </h2>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
                        <span className="inline-flex items-center gap-1"><CalendarDays className="h-4 w-4" />{formatEventDates(t)}</span>
                        {t.location && <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{t.location}</span>}
                        {event ? (
                            <>
                                <span className="capitalize">{tr(event.format)}</span>
                                <span>{describeScoring(normalizeScoring(event.scoring))}</span>
                            </>
                        ) : <span>{tr('{n} events', { n: bundle.events.length })}</span>}
                    </div>
                    {t.notes && <p className="mt-2 rounded-md bg-[#a3cf08]/10 px-3 py-2 text-sm">{t.notes}</p>}
                </div>
                {t.poster_url && (
                    <button
                        type="button"
                        onClick={() => setTab('info')}
                        className="shrink-0 overflow-hidden rounded-lg border bg-[#132d24] print:hidden"
                        aria-label={tr('Show poster and info')}
                    >
                        <img src={assetUrl(t.poster_url)!} alt="" className="h-20 w-16 sm:h-28 sm:w-20 object-cover" />
                    </button>
                )}
            </div>

            {podium.length > 0 && <Podium events={podium} pairs={bundle.pairs} />}
            {canEdit && <StepGuide bundle={bundle} onGo={setTab} />}

            {/* Progress */}
            <div className={cn('space-y-1', !bundle.matches.length && 'hidden')}>
                <div className="flex items-center justify-between text-xs">
                    <span className={cn(
                        'rounded-full px-2 py-0.5 font-medium',
                        t.status === 'completed' ? 'bg-gray-100 text-gray-700' : t.status === 'in_progress' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'
                    )}>
                        {STATUS_LABEL[t.status]}
                    </span>
                    <span className="text-muted-foreground tabular-nums">{tr('{done} of {n} matches played', { done, n: bundle.matches.length })}</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-gray-200">
                    <div className="h-full rounded-full bg-[#a3cf08] transition-all" style={{ width: `${bundle.matches.length ? (done / bundle.matches.length) * 100 : 0}%` }} />
                </div>
            </div>

            {/* Toolbar: one scrollable row on phones */}
            <div className="-mx-4 px-4 flex items-center gap-2 overflow-x-auto no-scrollbar sm:mx-0 sm:px-0 sm:flex-wrap print:hidden">
                {t.public_token ? (
                    <>
                        <Button size="sm" className="shrink-0" onClick={() => copy(publicUrl(t.public_token!), tr('Public link copied'))}>
                            <Link2 className="h-4 w-4 mr-1" /> {tr('Copy public link')}
                        </Button>
                        <a href={publicUrl(t.public_token)} target="_blank" rel="noreferrer" className="shrink-0 inline-flex h-9 items-center rounded-md border bg-white px-3 text-sm hover:bg-gray-50">
                            <ExternalLink className="h-4 w-4 mr-1" /> {tr('Open')}
                        </a>
                    </>
                ) : canEdit ? (
                    <Button size="sm" variant="outline" className="shrink-0" onClick={togglePublic} disabled={setPublicLink.isPending}>
                        <Link2 className="h-4 w-4 mr-1" /> {tr('Create public link')}
                    </Button>
                ) : null}
                <Button size="sm" variant="outline" className="shrink-0" onClick={() => copy(tournamentAsText(bundle), tr('Schedule copied as text'))}>
                    <Copy className="h-4 w-4 mr-1" /> {tr('Copy as text')}
                </Button>
                <Button size="sm" variant="outline" className="shrink-0" onClick={() => window.print()}>
                    <Printer className="h-4 w-4 mr-1" /> {tr('Print / PDF')}
                </Button>
                {canEdit && t.public_token && (
                    <Button size="sm" variant="ghost" className="shrink-0" onClick={togglePublic} disabled={setPublicLink.isPending}>
                        <Link2Off className="h-4 w-4 mr-1" /> {tr('Turn off link')}
                    </Button>
                )}
            </div>
            {flash && (
                <div role="status" className="fixed inset-x-4 bottom-24 z-40 mx-auto max-w-sm rounded-lg bg-[#132d24] px-4 py-3 text-center text-sm font-medium text-white shadow-lg lg:bottom-8 print:hidden">
                    {flash}
                </div>
            )}

            {actions.refreshQualifiers.error && (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-yellow-300 bg-yellow-50 p-3 text-sm text-yellow-900 print:hidden">
                    <span className="flex-1">{tr('The group results changed, but the bracket could not follow: {message}', { message: actions.refreshQualifiers.error.message })}</span>
                    <Button size="sm" variant="outline" disabled={actions.refreshQualifiers.isPending} onClick={() => refreshQualifiers()}>{tr('Try again')}</Button>
                </div>
            )}

            {/* Tabs (stick under the phone header while scrolling) */}
            <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] lg:top-0 z-20 -mx-4 px-4 bg-gray-50/95 backdrop-blur sm:mx-0 sm:px-0 print:hidden">
                <div className="my-2 flex gap-1 overflow-x-auto rounded-lg bg-gray-200/70 p-1 no-scrollbar">
                    {tabs.map(key => (
                        <button
                            key={key}
                            onClick={() => setTab(key)}
                            aria-current={tab === key ? 'page' : undefined}
                            className={cn(
                                'flex-1 shrink-0 rounded-md px-1.5 py-2 text-[13px] sm:px-2.5 sm:text-sm font-medium capitalize transition-colors',
                                tab === key ? 'bg-white text-[#132d24] shadow-sm' : 'text-gray-600'
                            )}
                        >
                            {tr(key)}
                            {key === 'entries' && canEdit && pending > 0 && <span aria-hidden="true" className="ml-1 rounded-full bg-yellow-300 px-1.5 text-xs text-yellow-950">{pending}</span>}
                        </button>
                    ))}
                </div>
            </div>

            {canEdit && tab === 'events' && (
                <div className="space-y-6 print:hidden">
                    <EventsTab bundle={bundle} actions={actions} onDone={(message, goTo) => { finish(message); if (goTo) setTab(goTo); }} />
                    {(isAdmin || t.created_by === user?.id) && <div className="rounded-xl border border-red-200 bg-white p-4 flex flex-wrap items-center gap-3">
                        <div className="flex-1 min-w-[12rem]">
                            <p className="text-sm font-medium">{tr('Delete tournament')}</p>
                            <p className="text-xs text-muted-foreground">{tr('Removes every entry, match and result. Elo is recalculated.')}</p>
                        </div>
                        <Button size="sm" variant="outline" className="border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700" onClick={handleDelete} disabled={deleteTournament.isPending}>
                            <Trash2 className="h-4 w-4 mr-1" /> {tr('Delete')}
                        </Button>
                    </div>}
                </div>
            )}

            {tab === 'entries' && (
                <div className="print:hidden">
                    <EntriesTab
                        bundle={bundle} actions={actions} canEdit={canEdit} onDone={finish}
                        onPublicLink={() => (t.public_token ? copy(publicUrl(t.public_token), tr('Public link copied')) : togglePublic())}
                    />
                </div>
            )}

            {canEdit && tab === 'run' && <div className="print:hidden"><RunTab bundle={bundle} actions={actions} onDone={finish} /></div>}

            {/* Results on screen: one event at a time. Printed: all of them, above the schedule */}
            {tab === 'results' && (
                <div className="space-y-4 print:hidden">
                    {canEdit && <PublishCard bundle={bundle} actions={actions} onDone={finish} />}
                    {bundle.events.length > 1 && <EventChips events={bundle.events} value={shownEvent?.id ?? null} onChange={setResultsEvent} />}
                    {shownEvent && <EventResults bundle={bundle} event={shownEvent} onMatchClick={canEdit ? openInSchedule : undefined} />}
                </div>
            )}
            <div className="hidden space-y-4 print:block">
                {bundle.events.filter(e => bundle.matches.some(m => m.event_id === e.id)).map(e => (
                    <section key={e.id} className="space-y-2">
                        <h3 className="text-lg font-semibold">{bundle.events.length > 1 ? e.name : tr('Standings')}</h3>
                        <EventResults bundle={bundle} event={e} />
                    </section>
                ))}
            </div>

            <div className={cn(tab === 'schedule' ? 'block' : 'hidden', 'print:block')}>
                <h3 className="hidden print:block text-lg font-semibold my-2">{tr('Schedule')}</h3>
                <div className="mb-4 print:hidden">
                    <UpNextCard bundle={bundle} onMatchClick={openInSchedule} />
                </div>
                {canEdit && <div className="mb-4"><SchedulePlanner bundle={bundle} actions={actions} onDone={finish} /></div>}
                <ScheduleList
                    bundle={bundle}
                    onMatchClick={canEdit ? m => setOpenMatch(prev => (prev === m.match_id ? null : m.match_id)) : undefined}
                    renderBelow={m =>
                        canEdit && openMatch === m.match_id ? (
                            <MatchEditor
                                key={m.match_id}
                                bundle={bundle}
                                match={m}
                                onDone={message => {
                                    setOpenMatch(null);
                                    if (message) setFlash(message);
                                }}
                            />
                        ) : null
                    }
                />
                {bundle.matches.some(m => m.status === 'completed') && (
                    <p className="mt-3 text-xs text-muted-foreground print:hidden">
                        {tr('Results count for team Elo like any other match. See')} <Link to="/dashboard/rankings" className="underline">{tr('Rankings')}</Link>.
                    </p>
                )}
            </div>

            <div className={cn(tab === 'info' ? 'block' : 'hidden', hasInfo(t) && 'print:block')}>
                <h3 className="hidden print:block text-lg font-semibold my-2">{tr('Info')}</h3>
                {editingInfo && canEdit ? (
                    <TournamentInfoEditor
                        tournament={t}
                        onDone={message => {
                            setEditingInfo(false);
                            if (message) setFlash(message);
                        }}
                    />
                ) : (
                    <div className="space-y-4">
                        {canEdit && (
                            <div className="flex items-center justify-between gap-3 print:hidden">
                                <p className="text-sm text-muted-foreground">
                                    {hasInfo(t) ? tr('Shown on the public page too.') : tr('Add a poster, rules and prizes. They show on the public page too.')}
                                </p>
                                <Button size="sm" variant="outline" className="shrink-0" onClick={() => setEditingInfo(true)}>
                                    <Pencil className="h-4 w-4 mr-1" /> {tr('Edit info')}
                                </Button>
                            </div>
                        )}
                        {hasInfo(t) ? (
                            <TournamentInfoView tournament={t} />
                        ) : (
                            !canEdit && <p className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">{tr('No poster or rules yet.')}</p>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
