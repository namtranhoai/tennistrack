import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTeamId } from './useTeamId';
import {
    addEntry,
    callMatch,
    clearResult,
    createEvent,
    createQuickTournament,
    createTournament,
    deleteEvent,
    deleteTournament,
    EntryPatch,
    EventInput,
    fetchContacts,
    fetchMyEntries,
    mergeEntries,
    patchEntry,
    publishResults,
    refreshQualifiers,
    RegisterInput,
    registerSelf,
    removeDraw,
    ResultType,
    saveDraw,
    saveSchedule,
    TournamentPatch,
    updateEvent,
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
import { Draw, ScheduledGame, ScoreSet } from '../lib/tournament';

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
        // Several people keep score at once: pick up each other's changes
        refetchInterval: q => (q.state.data?.tournament.status === 'in_progress' ? 15_000 : false),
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
        mutationFn: (args: { input: Parameters<typeof createTournament>[1]; events: EventInput[] }) => createTournament(teamId!, args.input, args.events),
        onSuccess: invalidate,
    });
}

/** Round robin with pairs and schedule in one go. */
export function useCreateQuickTournament() {
    const teamId = useTeamId();
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (args: { input: NewTournamentInput; pairs: PairInput[]; games: ScheduledGame[] }) =>
            createQuickTournament(teamId!, args.input, args.pairs, args.games),
        onSuccess: invalidate,
    });
}

export function useUpdateTournament() {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (args: { id: number; patch: TournamentPatch }) => updateTournament(args.id, args.patch),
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
        mutationFn: (args: { tournamentId: number; matchId: number; sets: ScoreSet[]; winner: 'A' | 'B'; resultType?: ResultType }) =>
            recordResult(teamId!, args.tournamentId, args.matchId, args.sets, args.winner, args.resultType),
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

/** Everything else an organiser does to one tournament. Every action refreshes the tournament. */
export function useTournamentActions(tournamentId: number) {
    const teamId = useTeamId();
    const invalidate = useInvalidate();
    const queryClient = useQueryClient();
    const onSettled = () => {
        invalidate();
        queryClient.invalidateQueries({ queryKey: ['tournamentContacts', tournamentId] });
        queryClient.invalidateQueries({ queryKey: ['myEntries', tournamentId] });
    };
    return {
        createEvent: useMutation({ mutationFn: (input: EventInput) => createEvent(tournamentId, input), onSettled }),
        updateEvent: useMutation({ mutationFn: (a: { id: number; patch: Partial<EventInput> }) => updateEvent(a.id, a.patch), onSettled }),
        deleteEvent: useMutation({ mutationFn: (a: { id: number; hadResults: boolean }) => deleteEvent(teamId!, a.id, a.hadResults), onSettled }),
        register: useMutation({ mutationFn: (input: RegisterInput) => registerSelf(tournamentId, input), onSettled }),
        addEntry: useMutation({ mutationFn: (input: RegisterInput) => addEntry(tournamentId, input), onSettled }),
        patchEntry: useMutation({ mutationFn: (a: { pairId: number; patch: EntryPatch }) => patchEntry(teamId!, tournamentId, a.pairId, a.patch), onSettled }),
        mergeEntries: useMutation({ mutationFn: (a: { pairId: number; otherId: number }) => mergeEntries(tournamentId, a.pairId, a.otherId), onSettled }),
        saveDraw: useMutation({ mutationFn: (a: { eventId: number; draw: Draw }) => saveDraw(tournamentId, a.eventId, a.draw), onSettled }),
        removeDraw: useMutation({ mutationFn: (eventId: number) => removeDraw(tournamentId, eventId), onSettled }),
        saveSchedule: useMutation({ mutationFn: (items: Parameters<typeof saveSchedule>[1]) => saveSchedule(tournamentId, items), onSettled }),
        refreshQualifiers: useMutation({ mutationFn: () => refreshQualifiers(teamId!, tournamentId), onSettled }),
        callMatch: useMutation({ mutationFn: (a: { matchId: number; court: string | null }) => callMatch(tournamentId, a.matchId, a.court), onSettled }),
        publish: useMutation({ mutationFn: (results: Parameters<typeof publishResults>[1]) => publishResults(tournamentId, results), onSettled }),
    };
}

export type TournamentActions = ReturnType<typeof useTournamentActions>;

/** Phones, emails and notes of the entries (editors only). */
export function useEntryContacts(tournamentId: number, enabled: boolean) {
    return useQuery({ queryKey: ['tournamentContacts', tournamentId], queryFn: () => fetchContacts(tournamentId), enabled });
}

export function useMyEntries(tournamentId: number) {
    return useQuery({ queryKey: ['myEntries', tournamentId], queryFn: () => fetchMyEntries(tournamentId), enabled: !!tournamentId });
}
