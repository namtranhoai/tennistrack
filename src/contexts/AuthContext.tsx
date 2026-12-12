import { createContext, useContext } from 'react';
import type { AppUser as User } from '../lib/db';
import type { Tables } from '../types/db';
import type { TeamMemberWithTeam } from '../services/teamService';

type Profile = Tables<'profiles'>;

export interface AuthContextType {
    user: User | null;
    profile: Profile | null;
    teamMembership: TeamMemberWithTeam | null;
    loading: boolean;
    signUp: (email: string, password: string, fullName: string) => Promise<void>;
    signIn: (email: string, password: string) => Promise<void>;
    signOut: () => Promise<void>;
    changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
    refreshMembership: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function useAuth() {
    const context = useContext(AuthContext);
    if (context === undefined) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
}
