import { winnerOf, type DbMatchForElo } from './elo';

type MatchForResult = DbMatchForElo & { result_type?: string | null };

/** Winning side of a match that was actually played, or null (not finished, walkover, no winner). */
export function playedWinner(match: MatchForResult): 'A' | 'B' | null {
    if (match.status !== 'completed' || match.result_type === 'walkover') return null;
    return winnerOf(match);
}

/** The player's result. final_result is written from side A's view, so it can't be used directly. */
export function resultForPlayer(match: MatchForResult, playerId: number): 'win' | 'loss' | null {
    const side = match.match_players?.find(mp => mp.player_id === playerId)?.side;
    const winner = playedWinner(match);
    if (!side || !winner) return null;
    return side === winner ? 'win' : 'loss';
}
