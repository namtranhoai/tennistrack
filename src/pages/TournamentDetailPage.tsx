import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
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
import { useDeleteTournament, useSetPublicLink, useTournament } from '@/hooks/useTournaments';
import { describeScoring, normalizeScoring } from '@/lib/tournament';
import {
    publicUrl,
    STATUS_LABEL,
    ScheduleList,
    StandingsTable,
    tournamentAsText,
    useStandings,
    formatEventDate,
    UpNextCard,
} from '@/components/tournaments/TournamentViews';
import { cn } from '@/lib/utils';
import MatchEditor from '@/components/tournaments/MatchEditor';
import PairsEditor from '@/components/tournaments/PairsEditor';
import { useTeamRole } from '@/hooks/useTeamRole';
import { hasInfo, TournamentInfoView } from '@/components/tournaments/TournamentInfo';
import TournamentInfoEditor from '@/components/tournaments/TournamentInfoEditor';
import { assetUrl } from '@/lib/db';

type Tab = 'schedule' | 'standings' | 'info' | 'pairs';

export default function TournamentDetailPage() {
    const { canEdit } = useTeamRole();
    const { id } = useParams<{ id: string }>();
    const tournamentId = parseInt(id || '0', 10);
    const navigate = useNavigate();
    const { data: bundle, isLoading, error } = useTournament(tournamentId);
    const standings = useStandings(bundle);
    const setPublicLink = useSetPublicLink();
    const deleteTournament = useDeleteTournament();

    const [chosenTab, setTab] = useState<Tab | null>(null);
    const [openMatch, setOpenMatch] = useState<number | null>(null);
    const [flash, setFlash] = useState<string | null>(null);
    const [editingInfo, setEditingInfo] = useState(false);

    useEffect(() => {
        if (!flash) return;
        const t = setTimeout(() => setFlash(null), 2500);
        return () => clearTimeout(t);
    }, [flash]);

    if (isLoading) return <div className="p-8 text-center text-muted-foreground">Loading tournament…</div>;
    if (error || !bundle) {
        return (
            <div className="p-8 text-center space-y-2">
                <p className="text-red-600">Could not load this tournament.</p>
                <p className="text-xs text-muted-foreground">{(error as any)?.message}</p>
                <Button variant="outline" onClick={() => navigate('/dashboard/tournaments')}>Back to tournaments</Button>
            </div>
        );
    }

    const t = bundle.tournament;
    const scoring = normalizeScoring(t.scoring);
    const done = bundle.matches.filter(m => m.status === 'completed').length;
    // Once every match is played, open on the final standings
    const tab: Tab = chosenTab ?? (bundle.matches.length > 0 && done === bundle.matches.length ? 'standings' : 'schedule');

    const copy = async (text: string, message: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setFlash(message);
        } catch {
            window.prompt('Copy this:', text);
        }
    };

    const togglePublic = () => {
        const enabling = !t.public_token;
        if (!enabling && !window.confirm('Turn off the public link? People who have it will no longer see the tournament.')) return;
        setPublicLink.mutate(
            { id: t.id, enabled: enabling },
            { onSuccess: token => token && copy(publicUrl(token), 'Public link created and copied') }
        );
    };

    const handleDelete = () => {
        if (!window.confirm(`Delete "${t.name}" with all ${bundle.matches.length} matches and their results? Elo ratings are recalculated. This cannot be undone.`)) return;
        deleteTournament.mutate(t.id, { onSuccess: () => navigate('/dashboard/tournaments') });
    };

    return (
        <div className="max-w-4xl mx-auto space-y-6 pb-12">
            <div className="flex items-start gap-2 sm:gap-4">
                <Button variant="ghost" size="icon" className="-ml-2 shrink-0 print:hidden" aria-label="Back to tournaments" onClick={() => navigate('/dashboard/tournaments')}>
                    <ArrowLeft className="h-5 w-5" />
                </Button>
                <div className="flex-1 min-w-0">
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight leading-tight break-words">
                        <Trophy className="inline h-6 w-6 sm:h-7 sm:w-7 mr-2 -mt-1 text-[#a3cf08]" />
                        {t.name}
                    </h2>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
                        <span className="inline-flex items-center gap-1"><CalendarDays className="h-4 w-4" />{formatEventDate(t.event_date)}</span>
                        {t.location && <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{t.location}</span>}
                        <span className="capitalize">{t.format}</span>
                        <span>{describeScoring(scoring)}</span>
                    </div>
                    {t.notes && <p className="mt-2 rounded-md bg-[#a3cf08]/10 px-3 py-2 text-sm">{t.notes}</p>}
                </div>
                {t.poster_url && (
                    <button
                        type="button"
                        onClick={() => setTab('info')}
                        className="shrink-0 overflow-hidden rounded-lg border bg-[#132d24] print:hidden"
                        aria-label="Show poster and info"
                    >
                        <img src={assetUrl(t.poster_url)!} alt="" className="h-20 w-16 sm:h-28 sm:w-20 object-cover" />
                    </button>
                )}
            </div>

            {/* Progress */}
            <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                    <span className={cn(
                        'rounded-full px-2 py-0.5 font-medium',
                        t.status === 'completed' ? 'bg-gray-100 text-gray-700' : t.status === 'in_progress' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'
                    )}>
                        {STATUS_LABEL[t.status]}
                    </span>
                    <span className="text-muted-foreground tabular-nums">{done} of {bundle.matches.length} matches played</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-gray-200">
                    <div className="h-full rounded-full bg-[#a3cf08] transition-all" style={{ width: `${bundle.matches.length ? (done / bundle.matches.length) * 100 : 0}%` }} />
                </div>
            </div>

            {/* Toolbar: one scrollable row on phones */}
            <div className="-mx-4 px-4 flex items-center gap-2 overflow-x-auto no-scrollbar sm:mx-0 sm:px-0 sm:flex-wrap print:hidden">
                {t.public_token ? (
                    <>
                        <Button size="sm" className="shrink-0" onClick={() => copy(publicUrl(t.public_token!), 'Public link copied')}>
                            <Link2 className="h-4 w-4 mr-1" /> Copy public link
                        </Button>
                        <a href={publicUrl(t.public_token)} target="_blank" rel="noreferrer" className="shrink-0 inline-flex h-9 items-center rounded-md border bg-white px-3 text-sm hover:bg-gray-50">
                            <ExternalLink className="h-4 w-4 mr-1" /> Open
                        </a>
                    </>
                ) : canEdit ? (
                    <Button size="sm" variant="outline" className="shrink-0" onClick={togglePublic} disabled={setPublicLink.isPending}>
                        <Link2 className="h-4 w-4 mr-1" /> Create public link
                    </Button>
                ) : null}
                <Button size="sm" variant="outline" className="shrink-0" onClick={() => copy(tournamentAsText(bundle, standings), 'Schedule copied as text')}>
                    <Copy className="h-4 w-4 mr-1" /> Copy as text
                </Button>
                <Button size="sm" variant="outline" className="shrink-0" onClick={() => window.print()}>
                    <Printer className="h-4 w-4 mr-1" /> Print / PDF
                </Button>
{canEdit && t.public_token && (
                    <Button size="sm" variant="ghost" className="shrink-0" onClick={togglePublic} disabled={setPublicLink.isPending}>
                        <Link2Off className="h-4 w-4 mr-1" /> Turn off link
                    </Button>
                )}
            </div>
            {flash && (
                <div role="status" className="fixed inset-x-4 bottom-24 z-40 mx-auto max-w-sm rounded-lg bg-[#132d24] px-4 py-3 text-center text-sm font-medium text-white shadow-lg lg:bottom-8 print:hidden">
                    {flash}
                </div>
            )}

            {/* Tabs (stick under the phone header while scrolling) */}
            <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] lg:top-0 z-20 -mx-4 px-4 bg-gray-50/95 backdrop-blur sm:mx-0 sm:px-0 print:hidden">
                <div className={cn('grid gap-1 rounded-lg bg-gray-200/70 p-1 my-2', canEdit ? 'grid-cols-4' : 'grid-cols-3')}>
                    {((canEdit ? ['schedule', 'standings', 'info', 'pairs'] : ['schedule', 'standings', 'info']) as Tab[]).map(key => (
                        <button
                            key={key}
                            onClick={() => setTab(key)}
                            className={cn(
                                'rounded-md py-2 text-sm font-medium capitalize transition-colors',
                                tab === key ? 'bg-white text-[#132d24] shadow-sm' : 'text-gray-600'
                            )}
                        >
                            {key === 'pairs' && t.format === 'singles' ? 'players' : key}
                        </button>
                    ))}
                </div>
            </div>

            {/* Printed version shows standings above the schedule */}
            <div className={cn(tab === 'standings' ? 'block' : 'hidden', 'print:block')}>
                <h3 className="hidden print:block text-lg font-semibold mb-2">Standings</h3>
                <StandingsTable bundle={bundle} standings={standings} />
            </div>

            <div className={cn(tab === 'schedule' ? 'block' : 'hidden', 'print:block')}>
                <h3 className="hidden print:block text-lg font-semibold my-2">Schedule</h3>
                <div className="mb-4 print:hidden">
                    <UpNextCard
                        bundle={bundle}
                        onMatchClick={m => {
                            setOpenMatch(m.match_id);
                            setTimeout(() => document.getElementById(`match-${m.match_id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
                        }}
                    />
                </div>
                {canEdit && <p className="mb-3 text-sm text-muted-foreground print:hidden">Tap a match to enter its score or change the time and court.</p>}
                <ScheduleList
                    bundle={bundle}
                    onMatchClick={canEdit ? m => setOpenMatch(prev => (prev === m.match_id ? null : m.match_id)) : undefined}
                    renderBelow={m =>
                        canEdit && openMatch === m.match_id ? (
                            <MatchEditor
                                key={m.match_id}
                                bundle={bundle}
                                match={m}
                                scoring={scoring}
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
                        Results count for team Elo like any other match. See <Link to="/dashboard/rankings" className="underline">Rankings</Link>.
                    </p>
                )}
            </div>

            <div className={cn(tab === 'info' ? 'block' : 'hidden', hasInfo(t) && 'print:block')}>
                <h3 className="hidden print:block text-lg font-semibold my-2">Info</h3>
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
                                    {hasInfo(t) ? 'Shown on the public page too.' : 'Add a poster, rules and prizes. They show on the public page too.'}
                                </p>
                                <Button size="sm" variant="outline" className="shrink-0" onClick={() => setEditingInfo(true)}>
                                    <Pencil className="h-4 w-4 mr-1" /> Edit info
                                </Button>
                            </div>
                        )}
                        {hasInfo(t) ? (
                            <TournamentInfoView tournament={t} />
                        ) : (
                            !canEdit && <p className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">No poster or rules yet.</p>
                        )}
                    </div>
                )}
            </div>

            {canEdit && tab === 'pairs' && (
                <div className="print:hidden space-y-6">
                    <PairsEditor bundle={bundle} />
                    <div className="rounded-xl border border-red-200 bg-white p-4 flex flex-wrap items-center gap-3">
                        <div className="flex-1 min-w-[12rem]">
                            <p className="text-sm font-medium">Delete tournament</p>
                            <p className="text-xs text-muted-foreground">Removes every match and result. Elo is recalculated.</p>
                        </div>
                        <Button size="sm" variant="outline" className="border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700" onClick={handleDelete} disabled={deleteTournament.isPending}>
                            <Trash2 className="h-4 w-4 mr-1" /> Delete
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}
