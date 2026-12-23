import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/db';
import { unwrap } from '../lib/query';

export interface MatchConfirmation {
    /** Identifies the result being answered, so a changed one is not confirmed by accident */
    key: string;
    state: 'none' | 'pending' | 'confirmed' | 'disputed';
    can_answer: boolean;
    /** A team admin can close a report by keeping the result */
    can_settle: boolean;
    my_answer: 'confirmed' | 'disputed' | null;
    answers: { name: string; status: 'confirmed' | 'disputed'; note: string | null; created_at: string }[];
}

export interface OpenConfirmation {
    match_id: number;
    /** confirm: waiting for me. disputed: reported, and mine to sort out. */
    kind: 'confirm' | 'disputed';
    match_date: string;
    side_a: string;
    side_b: string;
    winner: 'A' | 'B';
    score: string | null;
}

export function useMatchConfirmation(matchId: number) {
    return useQuery({
        // Under 'matches', so it reloads whenever a match changes
        queryKey: ['matches', matchId, 'confirmation'],
        queryFn: async () => unwrap(await api.get<MatchConfirmation>(`/api/matches/${matchId}/confirmation`)),
    });
}

export function useOpenConfirmations() {
    return useQuery({
        queryKey: ['matches', 'confirmations'],
        queryFn: async () => unwrap(await api.get<OpenConfirmation[]>('/api/confirmations')),
    });
}

export function useAnswerResult(matchId: number) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async (answer: { status: 'confirmed' | 'disputed'; note?: string; key: string }) =>
            unwrap(await api.post<MatchConfirmation>(`/api/matches/${matchId}/confirmation`, answer)),
        // Also after an error: the result may have changed in the meantime
        onSettled: () => queryClient.invalidateQueries({ queryKey: ['matches'] }),
    });
}
