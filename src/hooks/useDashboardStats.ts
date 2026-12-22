import { useQuery } from '@tanstack/react-query';
import { db } from '../lib/db';
import { toISODate } from '../lib/elo';
import { playedWinner, resultForPlayer } from '../lib/playerResults';
import { isUndecidedMatch } from '../lib/query';
import { MatchWithPlayer } from '../types/extended';
import { useTeamId } from './useTeamId';

interface DashboardStats {
    totalPlayers: number;
    totalMatches: number;
    matchesThisMonth: number;
    matchesByType: {
        singles: number;
        doubles: number;
    };
    matchesBySurface: {
        [surface: string]: number;
    };
    topPlayers: {
        player_id: number;
        full_name: string;
        avatar_url: string | null;
        totalMatches: number;
        wins: number;
        losses: number;
        winRate: number;
    }[];
    recentMatches: MatchWithPlayer[];
    /** Players with a finished match this calendar month */
    activePlayersThisMonth: number;
}

export function useDashboardStats() {
    const teamId = useTeamId();

    return useQuery<DashboardStats>({
        queryKey: ['dashboardStats', teamId],
        queryFn: async () => {
            if (!teamId) throw new Error('No team membership found');

            // Fetch all players for this team only
            const { data: players, error: playersError } = await db
                .from('players')
                .select('player_id, full_name, avatar_url')
                .eq('team_id', teamId);

            if (playersError) throw playersError;

            // Fetch all matches for this team only
            const { data: matches, error: matchesError } = await db
                .from('matches')
                .select(`
                    *,
                    match_players (
                        *,
                        players:player_id (
                            full_name,
                            avatar_url
                        )
                    ),
                    sets (games_side_a, games_side_b)
                `)
                .eq('team_id', teamId)
                .order('match_date', { ascending: false });

            if (matchesError) throw matchesError;

            const matchesData = ((matches || []) as unknown as MatchWithPlayer[]).filter(m => !isUndecidedMatch(m));
            const playersData = players || [];

            // Results only make sense per player: the club's players are on both sides
            const playedMatches = matchesData.filter(m => playedWinner(m) !== null);
            const thisMonth = toISODate(new Date()).slice(0, 7);
            const playedThisMonth = playedMatches.filter(m => m.match_date.startsWith(thisMonth));
            const activePlayers = new Set(
                playedThisMonth.flatMap(m => m.match_players.map(mp => mp.player_id)).filter(id => id !== null)
            );

            // Calculate matches by type
            const matchesByType = {
                singles: matchesData.filter(m => m.format === 'singles').length,
                doubles: matchesData.filter(m => m.format === 'doubles').length,
            };

            // Calculate matches by surface
            const matchesBySurface: DashboardStats['matchesBySurface'] = {};
            matchesData.forEach(match => {
                const surface = match.surface || 'Unknown';
                matchesBySurface[surface] = (matchesBySurface[surface] || 0) + 1;
            });

            // Calculate top players (players with most wins and good win rate, minimum 3 matches)
            const playerStatsMap = new Map<number, {
                player_id: number;
                full_name: string;
                avatar_url: string | null;
                totalMatches: number;
                wins: number;
                losses: number;
            }>();

            playedMatches.forEach(match => {
                match.match_players.forEach(mp => {
                    if (!mp.player_id) return;
                    const result = resultForPlayer(match, mp.player_id);

                    if (!playerStatsMap.has(mp.player_id)) {
                        playerStatsMap.set(mp.player_id, {
                            player_id: mp.player_id,
                            full_name: mp.players?.full_name || mp.display_name,
                            avatar_url: mp.players?.avatar_url || null,
                            totalMatches: 0,
                            wins: 0,
                            losses: 0,
                        });
                    }

                    const playerStats = playerStatsMap.get(mp.player_id)!;
                    playerStats.totalMatches++;
                    if (result === 'win') playerStats.wins++;
                    else playerStats.losses++;
                });
            });

            // Convert to array and calculate win rates
            const topPlayers = Array.from(playerStatsMap.values())
                .filter(p => p.totalMatches >= 3) // Minimum 3 matches
                .map(p => ({
                    ...p,
                    winRate: p.totalMatches > 0 ? (p.wins / p.totalMatches) * 100 : 0,
                }))
                .sort((a, b) => {
                    // Sort by win rate, then by total matches
                    if (b.winRate !== a.winRate) {
                        return b.winRate - a.winRate;
                    }
                    return b.totalMatches - a.totalMatches;
                })
                .slice(0, 5); // Top 5 players

            const stats: DashboardStats = {
                totalPlayers: playersData.length,
                totalMatches: matchesData.length,
                matchesThisMonth: playedThisMonth.length,
                matchesByType,
                matchesBySurface,
                topPlayers,
                recentMatches: matchesData.slice(0, 10),
                activePlayersThisMonth: activePlayers.size,
            };

            return stats;
        },
        enabled: !!teamId,
    });
}
