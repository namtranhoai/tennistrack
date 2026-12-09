import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTeamId } from './useTeamId';
import {
    clearResult,
    createTournament,
    deleteTournament,
    fetchPublicTournament,
    fetchTournament,
    listTournaments,
    NewTournamentInput,
    PairInput,
    recordResult,
    setPublicLink,
    TournamentMatch,
    TournamentPair,
    updateMatchSlot,
    updatePair,
    updateTournament,
} from '../services/tournamentService';
import { ScheduledGame, ScoreSet } from '../lib/tournament';

export function useTournaments() {
    const teamId = useTeamId();
    return useQuery({
        queryKey: ['tournaments', teamId],
        queryFn: () => listTournaments(teamId!),
        enabled: !!teamId,
        retry: false,
    });
}

export function useTournament(id: number) {
    const teamId = useTeamId();
    return useQuery({
        queryKey: ['tournaments', teamId, id],
        queryFn: () => fetchTournament(teamId!, id),
        enabled: !!teamId && !!id,
    });
}

export function usePublicTournament(token: string | undefined) {
    return useQuery({
        queryKey: ['publicTournament', token],
        queryFn: () => fetchPublicTournament(token!),
        enabled: !!token,
        refetchInterval: 30_000,
        retry: false,
    });
}

/** Invalidate everything a tournament change can affect. */
function useInvalidate() {
    const queryClient = useQueryClient();
    return () => {
        queryClient.invalidateQueries({ queryKey: ['tournaments'] });
        queryClient.invalidateQueries({ queryKey: ['matches'] });
        queryClient.invalidateQueries({ queryKey: ['ratings'] });
    };
}

export function useCreateTournament() {
    const teamId = useTeamId();
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (args: { input: NewTournamentInput; pairs: PairInput[]; games: ScheduledGame[] }) =>
            createTournament(teamId!, args.input, args.pairs, args.games),
        onSuccess: invalidate,
    });
}

export function useUpdateTournament() {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (args: { id: number; patch: Partial<NewTournamentInput> }) => updateTournament(args.id, args.patch),
        onSuccess: invalidate,
    });
}

export function useSetPublicLink() {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (args: { id: number; enabled: boolean }) => setPublicLink(args.id, args.enabled),
        onSuccess: invalidate,
    });
}

export function useDeleteTournament() {
    const teamId = useTeamId();
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (id: number) => deleteTournament(teamId!, id),
        onSuccess: invalidate,
    });
}

export function useUpdateMatchSlot() {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (args: { matchId: number; patch: Parameters<typeof updateMatchSlot>[1] }) =>
            updateMatchSlot(args.matchId, args.patch),
        onSuccess: invalidate,
    });
}

export function useUpdatePair() {
    const teamId = useTeamId();
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (args: { pair: TournamentPair; matches: TournamentMatch[] }) => updatePair(teamId!, args.pair, args.matches),
        onSuccess: invalidate,
    });
}

export function useRecordResult() {
    const teamId = useTeamId();
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (args: { tournamentId: number; matchId: number; sets: ScoreSet[]; winner: 'A' | 'B' }) =>
            recordResult(teamId!, args.tournamentId, args.matchId, args.sets, args.winner),
        onSuccess: invalidate,
    });
}

export function useClearResult() {
    const teamId = useTeamId();
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (args: { tournamentId: number; matchId: number }) => clearResult(teamId!, args.tournamentId, args.matchId),
        onSuccess: invalidate,
    });
}
