import { useState, useEffect, ReactNode } from 'react';
import type { AppUser as User } from '../lib/db';
import { db } from '../lib/db';
import { AuthContext, AuthContextType } from './AuthContext';
import type { Tables } from '../types/db';
import * as authService from '../services/authService';
import * as teamService from '../services/teamService';
import type { TeamMemberWithTeam } from '../services/teamService';

type Profile = Tables<'profiles'>;

interface AuthProviderProps {
    children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
    const [user, setUser] = useState<User | null>(null);
    const [profile, setProfile] = useState<Profile | null>(null);
    const [teamMembership, setTeamMembership] = useState<TeamMemberWithTeam | null>(null);
    const [loading, setLoading] = useState(true);

    // Helper to timeout a promise
    const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
        return Promise.race([
            promise,
            new Promise<T>((_, reject) =>
                setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
            )
        ]);
    };

    // Load user profile and team membership
    const loadUserData = async (currentUser: User) => {
        try {
            // Load profile with timeout
            const userProfile = await withTimeout(
                authService.getProfile(currentUser.id),
                5000,
                'Profile fetch'
            );

            // If no profile exists, create one from auth metadata
            if (!userProfile) {
                const fullName = currentUser.user_metadata?.full_name || currentUser.email || 'User';
                const newProfile = await withTimeout(
                    authService.createProfile(currentUser.id, fullName),
                    5000,
                    'Profile creation'
                );
                setProfile(newProfile);
            } else {
                setProfile(userProfile);
            }

            // Load team membership
            const membership = await withTimeout(
                teamService.getUserTeamMembership(currentUser.id),
                5000,
                'Team membership fetch'
            );
            setTeamMembership(membership);
        } catch (error) {
            console.error('[AuthProvider] Error loading user data:', error);
            // Set profile and membership to null on error to allow app to continue
            // We don't reset user here, as they are still authenticated
        }
    };

    // Initialize auth state
    useEffect(() => {
        // Set a timeout to ensure loading state doesn't hang forever
        const timeoutId = setTimeout(() => {
            console.warn('[AuthProvider] Auth initialization timeout - forcing loading to false');
            setLoading(false);
        }, 10000); // 10 second timeout

        // Get initial session
        db.auth.getSession()
            .then(({ data: { session } }) => {
                if (session?.user) {
                    setUser(session.user);
                    return loadUserData(session.user);
                }
            })
            .catch((error) => {
                console.error('[AuthProvider] Error getting initial session:', error);
            })
            .finally(() => {
                clearTimeout(timeoutId);
                setLoading(false);
            });

        // Listen for auth changes
        const { data: { subscription } } = db.auth.onAuthStateChange(async (_event, session) => {
            setUser(session?.user ?? null);

            if (session?.user) {
                try {
                    await loadUserData(session.user);
                } catch (error) {
                    console.error('[AuthProvider] Error in auth state change handler:', error);
                }
            } else {
                setProfile(null);
                setTeamMembership(null);
            }
        });

        return () => {
            clearTimeout(timeoutId);
            subscription.unsubscribe();
        };
    }, []);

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
        setUser(null);
        setProfile(null);
        setTeamMembership(null);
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
