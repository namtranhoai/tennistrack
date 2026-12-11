import { useMutation, useQueryClient } from '@tanstack/react-query';
import { db } from '../lib/db';
import { unwrap } from '../lib/query';
import type { Tables, TablesInsert, TablesUpdate } from '../types/db';

type SetRow = Tables<'sets'>;
type SetUpdate = TablesUpdate<'sets'>;

// Update Set Basic Info (games won/lost, tiebreak, etc.)
export function useUpdateSetBasicInfo() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ setId, data }: { setId: number; data: SetUpdate }) => {
            unwrap(await db.from('sets').update(data).eq('set_id', setId));
        },
        onSuccess: () => {
            // Invalidate the match query to refetch all data
            queryClient.invalidateQueries({ queryKey: ['matches'] });
        },
    });
}

type StatsTable = 'set_player_tech_stats' | 'set_player_tactical_stats' | 'set_player_physical_mental_stats';

/**
 * Saves one player's stats for one set: updates the existing row for
 * (set_id, match_player_id), or inserts it when there is none yet.
 */
function useSaveSetPlayerStats<T extends StatsTable>(table: T, idColumn: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ setId, matchPlayerId, data }: { setId: number; matchPlayerId: number; data: TablesUpdate<T> }) => {
            if (!matchPlayerId) throw new Error('Match Player ID is required');

            const { data: existing } = await db
                .from(table)
                .select(idColumn)
                .eq('set_id', setId)
                .eq('match_player_id', matchPlayerId)
                .maybeSingle();

            if (existing) {
                unwrap(
                    await db
                        .from(table)
                        .update(data)
                        .eq('set_id', setId)
                        .eq('match_player_id', matchPlayerId)
                );
            } else {
                unwrap(await db.from(table).insert({ ...data, set_id: setId, match_player_id: matchPlayerId }));
            }
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['matches'] });
        },
    });
}

// Update Set Technical Stats
export function useUpdateSetTechStats() {
    return useSaveSetPlayerStats('set_player_tech_stats', 'set_player_tech_id');
}

// Update Set Tactical Stats
export function useUpdateSetTacticalStats() {
    return useSaveSetPlayerStats('set_player_tactical_stats', 'set_player_tactical_id');
}

// Update Set Physical/Mental Stats
export function useUpdateSetPhysicalMentalStats() {
    return useSaveSetPlayerStats('set_player_physical_mental_stats', 'set_player_pm_id');
}

// Create a new set with a given number (match detail page)
export function useCreateSet() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ matchId, setNumber }: { matchId: number; setNumber: number }) => {
            const newSet: TablesInsert<'sets'> = {
                match_id: matchId,
                set_number: setNumber,
                games_side_a: 0,
                games_side_b: 0,
                tiebreak_played: false,
            };
            return unwrap(await db.from<SetRow>('sets').insert(newSet).select().single());
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['matches'] });
        },
    });
}

/**
 * Create the next set of a live match: numbers it after the highest existing
 * set and stamps started_at.
 */
export function useCreateNextSet() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ matchId, gamesA = 0, gamesB = 0 }: { matchId: number; gamesA?: number; gamesB?: number }) => {
            const existingSets = unwrap(
                await db
                    .from<Pick<SetRow, 'set_number'>[]>('sets')
                    .select('set_number')
                    .eq('match_id', matchId)
                    .order('set_number', { ascending: false })
                    .limit(1)
            );
            const nextSetNumber = existingSets && existingSets.length > 0 ? existingSets[0].set_number + 1 : 1;

            const newSet: TablesInsert<'sets'> = {
                match_id: matchId,
                set_number: nextSetNumber,
                games_side_a: gamesA,
                games_side_b: gamesB,
                started_at: new Date().toISOString(),
                tiebreak_played: false,
            };
            return unwrap(await db.from<SetRow>('sets').insert(newSet).select().single());
        },
        onSuccess: (_data, variables) => {
            // Refresh the live match's set list
            queryClient.invalidateQueries({ queryKey: ['liveMatch', variables.matchId] });
            queryClient.invalidateQueries({ queryKey: ['matches'] });
        },
    });
}

// Delete a set (the database cascades to its stats)
export function useDeleteSet() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (setId: number) => {
            unwrap(await db.from('sets').delete().eq('set_id', setId));
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['matches'] });
        },
    });
}
