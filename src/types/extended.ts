import type { Tables } from './db';

export type MatchRow = Tables<'matches'>;
export type PlayerRow = Tables<'players'>;
export type MatchPlayerRow = Tables<'match_players'>;
export type SetRow = Tables<'sets'>;
export type SetTechStatsRow = Tables<'set_player_tech_stats'>;
export type SetTacticalStatsRow = Tables<'set_player_tactical_stats'>;
export type SetPhysicalMentalStatsRow = Tables<'set_player_physical_mental_stats'>;

export interface MatchWithPlayer extends MatchRow {
    match_players: (MatchPlayerRow & {
        players: {
            full_name: string;
            avatar_url: string | null;
        } | null;
    })[];
}

export interface MatchDetails extends MatchWithPlayer {
    sets: (SetRow & {
        set_player_tech_stats: SetTechStatsRow[];
        set_player_tactical_stats: SetTacticalStatsRow[];
        set_player_physical_mental_stats: SetPhysicalMentalStatsRow[];
    })[];
}
