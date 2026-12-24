import { useCallback, useState, useEffect, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AppUser as User } from '../lib/db';
import { db } from '../lib/db';
import { isReachable, subscribeConnection } from '../lib/connection';
import { clearOfflineCache, readSession, saveSession, startOfflineCache } from '../lib/offlineCache';
import { setOutboxUser } from '../lib/outbox';
import { AuthContext, AuthContextType } from './AuthContext';
import type { Tables } from '../types/db';
import * as authService from '../services/authService';
import * as teamService from '../services/teamService';
import type { TeamMemberWithTeam } from '../services/teamService';

type Profile = Tables<'profiles'>;

interface AuthProviderProps {
    children: ReactNode;
}

const LOAD_TIMEOUT_MS = 5_000;
/** How long a slow connection may keep the app closed when it was used on this device before */
const SAVED_SESSION_AFTER_MS = 4_000;

// Helper to timeout a promise
const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
    return Promise.race([
        promise,
        new Promise<T>((_, reject) =>
            setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
        )
    ]);
};

export function AuthProvider({ children }: AuthProviderProps) {
    const queryClient = useQueryClient();
    const [user, setUser] = useState<User | null>(null);
    const [profile, setProfile] = useState<Profile | null>(null);
    const [teamMembership, setTeamMembership] = useState<TeamMemberWithTeam | null>(null);
    const [loading, setLoading] = useState(true);

    // Load user profile and team membership
    const loadUserData = useCallback(async (currentUser: User) => {
        try {
            // Load profile with timeout
            let userProfile = await withTimeout(
                authService.getProfile(currentUser.id),
                LOAD_TIMEOUT_MS,
                'Profile fetch'
            );

            // If no profile exists, create one from auth metadata
            if (!userProfile) {
                const fullName = currentUser.user_metadata?.full_name || currentUser.email || 'User';
                userProfile = await withTimeout(
                    authService.createProfile(currentUser.id, fullName),
                    LOAD_TIMEOUT_MS,
                    'Profile creation'
                );
            }
            setProfile(userProfile);

            // Load team membership
            const membership = await withTimeout(
                teamService.getUserTeamMembership(currentUser.id),
                LOAD_TIMEOUT_MS,
                'Team membership fetch'
            );
            setTeamMembership(membership);
            saveSession({ user: currentUser, profile: userProfile, teamMembership: membership });
        } catch (error) {
            console.error('[AuthProvider] Error loading user data:', error);
            // Still signed in: on a bad connection go on with what was saved on this device
            const saved = readSession();
            if (saved?.user.id === currentUser.id) {
                setProfile(current => current ?? saved.profile);
                setTeamMembership(current => current ?? saved.teamMembership);
            }
        }
    }, []);

    const forget = useCallback(() => {
        setUser(null);
        setProfile(null);
        setTeamMembership(null);
        saveSession(null);
        clearOfflineCache(queryClient).catch(err => console.warn('Offline copy not deleted', err));
    }, [queryClient]);

    // Initialize auth state
    useEffect(() => {
        // Without an answer from the server, open the app as the person who used it last.
        // Anything sent to the server is still checked against the real session.
        const openSaved = () => {
            const saved = readSession();
            if (!saved) return;
            setUser(current => current ?? saved.user);
            setProfile(current => current ?? saved.profile);
            setTeamMembership(current => current ?? saved.teamMembership);
            setLoading(false);
        };
        const savedTimeoutId = setTimeout(openSaved, SAVED_SESSION_AFTER_MS);
        // Set a timeout to ensure loading state doesn't hang forever
        const timeoutId = setTimeout(() => {
            console.warn('[AuthProvider] Auth initialization timeout - forcing loading to false');
            setLoading(false);
        }, 10000); // 10 second timeout

        let confirmed = false;
        const askServer = async () => {
            const { data: { session }, error } = await db.auth.getSession();
            if (error) {
                console.error('[AuthProvider] Error getting session:', error);
                openSaved();
                return;
            }
            confirmed = true;
            if (session?.user) {
                setUser(session.user);
                await loadUserData(session.user);
            } else if (readSession()) {
                forget();
            }
        };
        askServer().finally(() => {
            clearTimeout(savedTimeoutId);
            clearTimeout(timeoutId);
            setLoading(false);
        });
        const unsubscribeConnection = subscribeConnection(() => {
            if (isReachable() && !confirmed) void askServer();
        });

        // Listen for auth changes
        const { data: { subscription } } = db.auth.onAuthStateChange(async (_event, session) => {
            confirmed = true;
            if (session?.user) {
                setUser(session.user);
                await loadUserData(session.user);
            } else {
                forget();
            }
        });

        return () => {
            clearTimeout(savedTimeoutId);
            clearTimeout(timeoutId);
            unsubscribeConnection();
            subscription.unsubscribe();
        };
    }, [loadUserData, forget]);

    const userId = user?.id ?? null;
    useEffect(() => {
        setOutboxUser(userId);
        return userId ? startOfflineCache(queryClient, userId) : undefined;
    }, [userId, queryClient]);

    // Auth methods
    const signUp = async (email: string, password: string, fullName: string) => {
        await authService.signUp(email, password, fullName);
        // Note: User will need to confirm email before they can sign in
    };

    const signIn = async (email: string, password: string) => {
        const { user: signedInUser } = await authService.signIn(email, password);
        if (signedInUser) {
            setUser(signedInUser);
            await loadUserData(signedInUser);
        }
    };

    const signOut = async () => {
        await authService.signOut();
    };

    const changePassword = async (currentPassword: string, newPassword: string) => {
        const { user: updated } = await authService.changePassword(currentPassword, newPassword);
        if (updated) setUser(updated);
    };

    const refreshMembership = async () => {
        if (user) {
            const membership = await teamService.getUserTeamMembership(user.id);
            setTeamMembership(membership);
        }
    };

    const value: AuthContextType = {
        user,
        profile,
        teamMembership,
        loading,
        signUp,
        signIn,
        signOut,
        changePassword,
        refreshMembership,
    };

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
