import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, UserCheck } from 'lucide-react';
import { useClaimPlayer, useMyPlayer } from '@/hooks/usePlayerProfile';
import { usePlayers } from '@/hooks/usePlayers';
import { PlayerAvatar } from '@/components/players/PlayerAvatar';
import { PlayerProfileView } from './PlayerDetailPage';

/** /dashboard/me: your own player profile, or pick which player you are. */
export default function MyProfilePage() {
    const { data: mine, isLoading } = useMyPlayer();
    if (isLoading) return <div className="p-8">Loading…</div>;
    if (mine) return <PlayerProfileView playerId={mine.player_id} backLink={false} />;
    return <ChoosePlayer />;
}

function ChoosePlayer() {
    const { data: players = [], isLoading } = usePlayers();
    const claim = useClaimPlayer();
    const [q, setQ] = useState('');
    const free = players.filter(p => !p.user_id);
    const shown = free.filter(p => p.full_name.toLowerCase().includes(q.trim().toLowerCase()));

    return (
        <div className="max-w-xl space-y-5">
            <div className="space-y-1">
                <h2 className="text-2xl font-bold tracking-tight">My profile</h2>
                <p className="text-sm text-muted-foreground">
                    Your account is not linked to a player yet. Find your name below and tap <b>This is me</b> to see your
                    record, rating and head-to-heads. A team admin can change this later if you pick the wrong one.
                </p>
            </div>
            <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <input
                    value={q}
                    onChange={e => setQ(e.target.value)}
                    placeholder="Search your name"
                    aria-label="Search players"
                    className="w-full rounded-lg border bg-white pl-9 pr-3 py-2 text-sm"
                />
            </div>
            {claim.error && <p className="text-sm text-red-600">{(claim.error as Error).message}</p>}
            <div className="rounded-xl border bg-white divide-y">
                {isLoading ? (
                    <p className="p-4 text-sm text-muted-foreground">Loading players…</p>
                ) : shown.length === 0 ? (
                    <p className="p-4 text-sm text-muted-foreground">
                        {free.length === 0 ? 'Every player is already linked to an account.' : 'No player matches that name.'} Ask a team admin to add you as a player.
                    </p>
                ) : shown.map(p => (
                    <div key={p.player_id} className="flex items-center gap-3 p-3">
                        <PlayerAvatar url={p.avatar_url} alt={p.full_name} size="sm" />
                        <Link to={`/dashboard/players/${p.player_id}`} className="flex-1 min-w-0 truncate font-medium hover:underline">{p.full_name}</Link>
                        <button
                            type="button"
                            disabled={claim.isPending}
                            onClick={() => claim.mutate(p.player_id)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#132d24] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#1a3d32] disabled:opacity-60"
                        >
                            <UserCheck className="h-4 w-4" />This is me
                        </button>
                    </div>
                ))}
            </div>
        </div>
    );
}
