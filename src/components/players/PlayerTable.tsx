import { tr } from '@/lib/i18n';
import { Pencil } from 'lucide-react';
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
import type { Tables } from '@/types/db';
import { PlayerAvatar } from './PlayerAvatar';
import type { PlayerStanding } from '@/lib/elo';
import { TierBadge, RatingDelta, formatRating } from '@/components/rankings/RatingBits';

type Player = Tables<'players'>;

interface PlayerTableProps {
    players: Player[] | undefined;
    isLoading: boolean;
    /** Left out for viewers: no edit buttons. */
    onEdit?: (player: Player) => void;
    standings?: Map<number, PlayerStanding>;
}

export function PlayerTable({ players, isLoading, onEdit, standings }: PlayerTableProps) {
    return (
        <div className="rounded-md border bg-white overflow-x-auto">
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead>{tr('Player')}</TableHead>
                        <TableHead className="text-right">{tr('Elo')}</TableHead>
                        <TableHead className="hidden sm:table-cell">{tr('Tier')}</TableHead>
                        <TableHead className="hidden sm:table-cell text-right">±7d</TableHead>
                        <TableHead className="hidden lg:table-cell">{tr('Gender')}</TableHead>
                        <TableHead className="hidden md:table-cell">{tr('Level')}</TableHead>
                        <TableHead className="hidden lg:table-cell">{tr('Dominant Hand')}</TableHead>
                        <TableHead className="hidden lg:table-cell">{tr('Backhand')}</TableHead>
                        <TableHead className="text-right"><span className="sr-only sm:not-sr-only">{tr('Actions')}</span></TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {isLoading ? (
                        <TableRow>
                            <TableCell colSpan={9} className="text-center h-24">
                                {tr('Loading...')}
                            </TableCell>
                        </TableRow>
                    ) : players?.length === 0 ? (
                        <TableRow>
                            <TableCell colSpan={9} className="text-center h-24">
                                {tr('No players found.')}
                            </TableCell>
                        </TableRow>
                    ) : (
                        players?.map((player) => (
                            <TableRow key={player.player_id}>
                                <TableCell>
                                    <Link to={`/dashboard/players/${player.player_id}`} className="flex items-center gap-3 hover:underline">
                                        <PlayerAvatar url={player.avatar_url} alt={player.full_name} size="sm" className="shrink-0" />
                                        <span className="min-w-0">
                                            <span className="block font-medium leading-snug">{player.full_name}</span>
                                            <span className="sm:hidden"><TierBadge tier={standings?.get(player.player_id)?.tier} className="px-1.5 py-0 text-[10px]" /></span>
                                        </span>
                                    </Link>
                                </TableCell>
                                <TableCell className="text-right">
                                    <span className="block font-semibold tabular-nums">{formatRating(standings?.get(player.player_id)?.rating)}</span>
                                    <RatingDelta value={standings?.get(player.player_id)?.change7d} className="text-xs sm:hidden" />
                                </TableCell>
                                <TableCell className="hidden sm:table-cell"><TierBadge tier={standings?.get(player.player_id)?.tier} /></TableCell>
                                <TableCell className="hidden sm:table-cell text-right">
                                    <RatingDelta value={standings?.get(player.player_id)?.change7d} />
                                </TableCell>
                                <TableCell className="hidden lg:table-cell capitalize">{tr(player.gender || '-')}</TableCell>
                                <TableCell className="hidden md:table-cell">{player.level || '-'}</TableCell>
                                <TableCell className="hidden lg:table-cell capitalize">{tr(player.dominant_hand || '-')}</TableCell>
                                <TableCell className="hidden lg:table-cell capitalize">{tr(player.backhand_type || '-')}</TableCell>
                                <TableCell className="text-right whitespace-nowrap">
                                    {onEdit && <Button variant="ghost" size="icon" className="sm:hidden" aria-label={tr('Edit {full_name}', { full_name: player.full_name })} onClick={() => onEdit(player)}>
                                        <Pencil className="h-4 w-4" />
                                    </Button>}
                                    <span className="hidden sm:inline-flex gap-2">
                                        {onEdit && <Button variant="outline" size="sm" onClick={() => onEdit(player)}>
                                            {tr('Edit')}
                                        </Button>}
                                        <Link to={`/dashboard/players/${player.player_id}`}>
                                            <Button variant="ghost" size="sm">
                                                {tr('View')}
                                            </Button>
                                        </Link>
                                    </span>
                                </TableCell>
                            </TableRow>
                        ))
                    )}
                </TableBody>
            </Table>
        </div>
    );
}
