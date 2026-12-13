import { api } from '../lib/db';
import { unwrap } from '../lib/query';

/** Shapes returned by server/src/playerStats.ts and server/src/players.ts. */
export interface MatchPerson {
    player_id: number | null;
    name: string;
    avatar_url: string | null;
}

export interface PlayerMatch {
    match_id: number;
    date: string;
    completed_at: string | null;
    format: 'singles' | 'doubles';
    surface: string | null;
    result: 'win' | 'loss';
    score: string | null;
    sets_won: number | null;
    sets_lost: number | null;
    games_won: number | null;
    games_lost: number | null;
    opponents: MatchPerson[];
    partners: MatchPerson[];
    tournament: { id: number; name: string } | null;
}

export interface Record3 {
    played: number;
    wins: number;
    losses: number;
    winRate: number;
}

export interface PersonRecord extends Record3 {
    key: string;
    player_id: number | null;
    name: string;
    avatar_url: string | null;
    lastPlayed: string;
}

export interface PlayerSummary extends Record3 {
    singles: Record3;
    doubles: Record3;
    form: ('W' | 'L')[];
    currentStreak: { result: 'win' | 'loss'; count: number } | null;
    longestWinStreak: number;
    setsWon: number;
    setsLost: number;
    gamesWon: number;
    gamesLost: number;
    firstMatch: string | null;
    lastMatch: string | null;
    opponents: PersonRecord[];
    partners: PersonRecord[];
}

export interface PlayerRating {
    current: number;
    peak: number;
    change30d: number;
    rank: number;
    rankedPlayers: number;
    history: { date: string; rating: number; match_id: number | null }[];
}

export interface PlayerTournament extends Record3 {
    id: number;
    name: string;
    date: string;
}

export interface PublicPlayerProfile {
    player: {
        player_id: number;
        full_name: string;
        avatar_url: string | null;
        level: string | null;
        dominant_hand: string | null;
        backhand_type: string | null;
        team_name: string | null;
    };
    summary: PlayerSummary;
    rating: PlayerRating | null;
    tournaments: PlayerTournament[];
    matches: PlayerMatch[];
}

export interface PlayerProfile extends PublicPlayerProfile {
    player: PublicPlayerProfile['player'] & { gender: string | null; team_id: string };
    link: { user_id: string; name: string | null } | null;
    isMe: boolean;
    canManageLink: boolean;
    canShare: boolean;
    publicToken: string | null;
}

export async function getPlayerProfile(playerId: number): Promise<PlayerProfile> {
    return unwrap(await api.get<PlayerProfile>(`/api/players/${playerId}/profile`));
}

export async function getPublicPlayerProfile(token: string): Promise<PublicPlayerProfile | null> {
    return unwrap(await api.get<PublicPlayerProfile | null>(`/api/public/players/${encodeURIComponent(token)}`));
}

export async function getMyPlayer(teamId: string): Promise<{ player_id: number; full_name: string } | null> {
    return unwrap(await api.get<{ player_id: number; full_name: string } | null>(`/api/teams/${encodeURIComponent(teamId)}/my-player`));
}

export async function linkPlayer(playerId: number, userId: string | null): Promise<void> {
    unwrap(await api.post(`/api/players/${playerId}/link`, { user_id: userId }));
}

export async function claimPlayer(playerId: number): Promise<void> {
    unwrap(await api.post(`/api/players/${playerId}/claim`));
}

export async function setPlayerSharing(playerId: number, enabled: boolean): Promise<string | null> {
    const data = unwrap(await api.post<{ public_token: string | null }>(`/api/players/${playerId}/share`, { enabled }));
    return data?.public_token ?? null;
}
