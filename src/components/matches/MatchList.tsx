import { parseLocalDate } from '@/lib/utils';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { MatchWithPlayer } from '@/types/extended';
import { Users, User } from 'lucide-react';
import { MatchStatusBadge } from './MatchStatusBadge';
import { MatchTimer } from './MatchTimer';

interface MatchListProps {
    matches: MatchWithPlayer[] | undefined;
    isLoading: boolean;
}

export function MatchList({ matches, isLoading }: MatchListProps) {
    // Helper to get tracked players (side A)
    const getTrackedPlayers = (matchPlayers: MatchWithPlayer['match_players']) => {
        return matchPlayers.filter(mp => mp.is_tracked && mp.side === 'A');
    };

    // Helper to get opponents (side B or non-tracked)
    const getOpponents = (matchPlayers: MatchWithPlayer['match_players']) => {
        return matchPlayers.filter(mp => mp.side === 'B' || !mp.is_tracked);
    };

    const name = (mp: MatchWithPlayer['match_players'][number]) => mp.players?.full_name || mp.display_name;

    return (
        <>
        {/* Phones: one card per match */}
        <div className="space-y-2 md:hidden">
            {isLoading ? (
                <div className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">Loading…</div>
            ) : matches?.length === 0 ? (
                <div className="rounded-xl border bg-white p-6 text-center text-sm text-muted-foreground">No matches found.</div>
            ) : (
                matches?.map(match => {
                    const sideA = getTrackedPlayers(match.match_players);
                    const sideB = getOpponents(match.match_players);
                    const won = match.final_result === 'win';
                    const lost = match.final_result === 'loss';
                    return (
                        <Link
                            key={match.match_id}
                            to={`/dashboard/matches/${match.match_id}`}
                            className={`block rounded-xl border bg-white p-3 active:bg-gray-50 ${match.status === 'in_progress' ? 'border-green-300 bg-green-50/60' : ''}`}
                        >
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                <span className="whitespace-nowrap">{match.match_date ? parseLocalDate(match.match_date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '-'}</span>
                                <span>·</span>
                                <span className="capitalize">{match.format || 'singles'}</span>
                                {match.tournament_name && <span className="min-w-0 truncate">· {match.tournament_name}</span>}
                                <span className="ml-auto shrink-0"><MatchStatusBadge status={match.status || 'scheduled'} /></span>
                            </div>
                            <div className="mt-2 flex items-start gap-3">
                                <div className="flex-1 min-w-0 space-y-1 text-[15px] leading-snug">
                                    <p className={won ? 'font-semibold text-gray-900' : lost ? 'text-gray-500' : 'font-medium'}>
                                        {sideA.length ? sideA.map(name).join(' & ') : 'Unknown'}
                                    </p>
                                    <p className={lost ? 'font-semibold text-gray-900' : won ? 'text-gray-500' : 'font-medium'}>
                                        {sideB.length ? sideB.map(name).join(' & ') : 'Unknown'}
                                    </p>
                                </div>
                                {match.score_line && (
                                    <span className="shrink-0 self-center font-mono text-sm font-semibold tabular-nums">{match.score_line}</span>
                                )}
                            </div>
                        </Link>
                    );
                })
            )}
        </div>

        <div className="hidden md:block rounded-md border bg-white overflow-x-auto">
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead>Status</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Player / Partner</TableHead>
                        <TableHead>Opponent(s)</TableHead>
                        <TableHead>Surface</TableHead>
                        <TableHead>Result</TableHead>
                        <TableHead>Score</TableHead>
                        <TableHead>Duration</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {isLoading ? (
                        <TableRow>
                            <TableCell colSpan={10} className="text-center h-24">
                                Loading...
                            </TableCell>
                        </TableRow>
                    ) : matches?.length === 0 ? (
                        <TableRow>
                            <TableCell colSpan={10} className="text-center h-24">
                                No matches found.
                            </TableCell>
                        </TableRow>
                    ) : (
                        matches?.map((match) => {
                            const trackedPlayers = getTrackedPlayers(match.match_players);
                            const opponents = getOpponents(match.match_players);
                            const isDoubles = match.format === 'doubles' || trackedPlayers.length > 1;

                            return (
                                <TableRow key={match.match_id} className={match.status === 'in_progress' ? 'bg-green-50' : ''}>
                                    <TableCell>
                                        <MatchStatusBadge status={match.status || 'scheduled'} />
                                    </TableCell>
                                    <TableCell>
                                        {match.match_date ? parseLocalDate(match.match_date).toLocaleDateString() : '-'}
                                    </TableCell>
                                    <TableCell>
                                        <div className="flex items-center gap-2" title={isDoubles ? "Doubles" : "Singles"}>
                                            {isDoubles ? <Users className="h-4 w-4 text-blue-500" /> : <User className="h-4 w-4 text-gray-500" />}
                                            <span className="capitalize text-xs text-muted-foreground">{match.format || 'singles'}</span>
                                        </div>
                                    </TableCell>
                                    <TableCell className="font-medium">
                                        {trackedPlayers.length > 0 ? (
                                            trackedPlayers.map((player, idx) => (
                                                <div key={player.match_player_id}>
                                                    {player.players?.full_name || player.display_name}
                                                    {idx < trackedPlayers.length - 1 && <span className="text-xs text-muted-foreground"> + </span>}
                                                </div>
                                            ))
                                        ) : (
                                            <div>Unknown</div>
                                        )}
                                    </TableCell>
                                    <TableCell>
                                        {opponents.length > 0 ? (
                                            opponents.map((opp, idx) => (
                                                <span key={opp.match_player_id}>
                                                    {opp.players?.full_name || opp.display_name}
                                                    {idx < opponents.length - 1 && ' + '}
                                                </span>
                                            ))
                                        ) : (
                                            'Unknown'
                                        )}
                                    </TableCell>
                                    <TableCell className="capitalize">{match.surface || '-'}</TableCell>
                                    <TableCell>
                                        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${match.final_result === 'win'
                                            ? 'bg-green-100 text-green-800'
                                            : match.final_result === 'loss'
                                                ? 'bg-red-100 text-red-800'
                                                : 'bg-gray-100 text-gray-800'
                                            }`}>
                                            {match.final_result?.toUpperCase() || '-'}
                                        </span>
                                    </TableCell>
                                    <TableCell>{match.score_line || '-'}</TableCell>
                                    <TableCell>
                                        <MatchTimer
                                            startedAt={match.started_at}
                                            completedAt={match.completed_at}
                                            status={match.status || 'scheduled'}
                                        />
                                    </TableCell>
                                    <TableCell className="text-right">
                                        <Link to={`/dashboard/matches/${match.match_id}`}>
                                            <Button variant="ghost" size="sm">
                                                View
                                            </Button>
                                        </Link>
                                    </TableCell>
                                </TableRow>
                            );
                        })
                    )}
                </TableBody>
            </Table>
        </div>
        </>
    );
}
