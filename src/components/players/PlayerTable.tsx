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
import { Database } from '@/types/db';
import { PlayerAvatar } from './PlayerAvatar';
import type { PlayerStanding } from '@/lib/elo';
import { TierBadge, RatingDelta, formatRating } from '@/components/rankings/RatingBits';

type Player = Database['public']['Tables']['players']['Row'];

interface PlayerTableProps {
    players: Player[] | undefined;
    isLoading: boolean;
    onEdit: (player: Player) => void;
    standings?: Map<number, PlayerStanding>;
}

export function PlayerTable({ players, isLoading, onEdit, standings }: PlayerTableProps) {
    return (
        <div className="rounded-md border bg-white">
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead>Avatar</TableHead>
                        <TableHead>Name</TableHead>
                        <TableHead className="text-right">Elo</TableHead>
                        <TableHead>Tier</TableHead>
                        <TableHead className="text-right">±7d</TableHead>
                        <TableHead>Gender</TableHead>
                        <TableHead>Level</TableHead>
                        <TableHead>Dominant Hand</TableHead>
                        <TableHead>Backhand</TableHead>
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
                    ) : players?.length === 0 ? (
                        <TableRow>
                            <TableCell colSpan={10} className="text-center h-24">
                                No players found.
                            </TableCell>
                        </TableRow>
                    ) : (
                        players?.map((player) => (
                            <TableRow key={player.player_id}>
                                <TableCell>
                                    <PlayerAvatar
                                        url={player.avatar_url}
                                        alt={player.full_name}
                                        size="sm"
                                    />
                                </TableCell>
                                <TableCell className="font-medium">{player.full_name}</TableCell>
                                <TableCell className="text-right font-semibold tabular-nums">
                                    {formatRating(standings?.get(player.player_id)?.rating)}
                                </TableCell>
                                <TableCell><TierBadge tier={standings?.get(player.player_id)?.tier} /></TableCell>
                                <TableCell className="text-right">
                                    <RatingDelta value={standings?.get(player.player_id)?.change7d} />
                                </TableCell>
                                <TableCell className="capitalize">{player.gender || '-'}</TableCell>
                                <TableCell>{player.level || '-'}</TableCell>
                                <TableCell className="capitalize">{player.dominant_hand || '-'}</TableCell>
                                <TableCell className="capitalize">{player.backhand_type || '-'}</TableCell>
                                <TableCell className="text-right space-x-2">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => onEdit(player)}
                                    >
                                        Edit
                                    </Button>
                                    <Link to={`/dashboard/players/${player.player_id}`}>
                                        <Button variant="ghost" size="sm">
                                            View
                                        </Button>
                                    </Link>
                                </TableCell>
                            </TableRow>
                        ))
                    )}
                </TableBody>
            </Table>
        </div>
    );
}
