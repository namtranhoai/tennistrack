import { useQuery } from '@tanstack/react-query';
import { db } from '../lib/db';
import type { MatchWithPlayer } from '../types/extended';
import { resultForPlayer } from '../lib/playerResults';
import { computePlayerStats, fetchPlayerMatches, type PlayerStats } from './usePlayerStats';
import { useTeamId } from './useTeamId';

interface TypeRecord {
    wins: number;
    losses: number;
    total: number;
    winRate: number;
}

export interface PlayerComparisonStats extends Pick<PlayerStats, 'totalMatches' | 'wins' | 'losses' | 'winRate' | 'technicalStats'> {
    playerName: string;
    bySurface: PlayerStats['matchesBySurface'];
    byType: { singles: TypeRecord; doubles: TypeRecord };
}

interface HeadToHeadRecord {
    totalMatches: number;
    player1Wins: number;
    player2Wins: number;
    matches: {
        matchId: number;
        date: string;
        winner: number;
        score: string | null;
        surface: string;
    }[];
}

interface PlayerComparison {
    player1: PlayerComparisonStats;
    player2: PlayerComparisonStats;
    headToHead: HeadToHeadRecord;
}

export function usePlayerComparison(player1Id?: number, player2Id?: number) {
    const teamId = useTeamId();

    return useQuery<PlayerComparison>({
        queryKey: ['playerComparison', player1Id, player2Id, teamId],
        queryFn: async () => {
            if (!player1Id || !player2Id) {
                throw new Error('Both player IDs are required');
            }
            if (!teamId) {
                throw new Error('No team membership found');
            }

            // Only finds players of this team
            const { data: players, error } = await db
                .from<{ player_id: number; full_name: string }[]>('players')
                .select('player_id, full_name')
                .in('player_id', [player1Id, player2Id])
                .eq('team_id', teamId);
            if (error) throw error;
            const nameOf = (id: number) => {
                const player = players.find(p => p.player_id === id);
                if (!player) throw new Error('One or both players do not belong to your team');
                return player.full_name;
            };

            const [player1Stats, player2Stats, headToHead] = await Promise.all([
                fetchComparisonStats(player1Id, nameOf(player1Id), teamId),
                fetchComparisonStats(player2Id, nameOf(player2Id), teamId),
                fetchHeadToHead(player1Id, player2Id, teamId),
            ]);

            return {
                player1: player1Stats,
                player2: player2Stats,
                headToHead,
            };
        },
        enabled: !!player1Id && !!player2Id && player1Id !== player2Id && !!teamId,
    });
}

async function fetchComparisonStats(playerId: number, playerName: string, teamId: string): Promise<PlayerComparisonStats> {
    const stats = computePlayerStats(await fetchPlayerMatches(playerId, teamId), playerId);
    const withRate = (r: { wins: number; losses: number; total: number }): TypeRecord => ({
        ...r,
        winRate: r.total > 0 ? (r.wins / r.total) * 100 : 0,
    });
    return {
        playerName,
        totalMatches: stats.totalMatches,
        wins: stats.wins,
        losses: stats.losses,
        winRate: stats.winRate,
        bySurface: stats.matchesBySurface,
        byType: { singles: withRate(stats.matchesByType.singles), doubles: withRate(stats.matchesByType.doubles) },
        technicalStats: stats.technicalStats,
    };
}

/** Finished matches the two played against each other (not the ones they played as partners). */
async function fetchHeadToHead(player1Id: number, player2Id: number, teamId: string): Promise<HeadToHeadRecord> {
    const { data: player1Rows, error: rowsError } = await db
        .from<{ match_id: number }[]>('match_players')
        .select('match_id')
        .eq('player_id', player1Id);
    if (rowsError) throw rowsError;

    const { data, error } = await db
        .from('matches')
        .select(`
            *,
            match_players(player_id, side),
            sets(games_side_a, games_side_b)
        `)
        .in('match_id', player1Rows.map(r => r.match_id))
        .eq('team_id', teamId)
        .order('match_date', { ascending: false });
    if (error) throw error;

    const matches: HeadToHeadRecord['matches'] = [];
    for (const match of data as unknown as MatchWithPlayer[]) {
        const result1 = resultForPlayer(match, player1Id);
        const result2 = resultForPlayer(match, player2Id);
        if (!result1 || !result2 || result1 === result2) continue;
        matches.push({
            matchId: match.match_id,
            date: match.match_date,
            winner: result1 === 'win' ? player1Id : player2Id,
            score: match.score_line,
            surface: match.surface,
        });
    }

    const player1Wins = matches.filter(m => m.winner === player1Id).length;
    return { totalMatches: matches.length, player1Wins, player2Wins: matches.length - player1Wins, matches };
}
