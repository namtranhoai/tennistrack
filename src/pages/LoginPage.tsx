import { LanguageSelect } from '@/components/layout/LanguageSelect';
import { tr } from '@/lib/i18n';
import { useState, FormEvent, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import * as authService from '../services/authService';

export default function LoginPage() {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const { signIn, user, teamMembership, loading: authLoading } = useAuth();
    const navigate = useNavigate();
    const [resetByEmail, setResetByEmail] = useState(false);

    useEffect(() => {
        authService.getAuthConfig().then(c => setResetByEmail(c.password_reset_email));
    }, []);

    // Redirect if already logged in
    useEffect(() => {
        if (!authLoading && user) {
            // A temporary password from a team admin must be replaced first
            if (user.must_change_password) {
                navigate('/change-password', { replace: true });
                return;
            }
            // If user has approved team membership, go to dashboard
            if (teamMembership?.status === 'approved') {
                navigate('/dashboard', { replace: true });
            } else {
                // Otherwise go to choose team page
                navigate('/choose-team', { replace: true });
            }
        }
    }, [user, teamMembership, authLoading, navigate]);

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setError('');
        setLoading(true);

        try {
            await signIn(email, password);
            // Don't navigate here - let the useEffect handle it based on auth state
            // This prevents race conditions with ProtectedRoute
        } catch (err: unknown) {
            console.error('[LoginPage] Login error:', err);
            if (err instanceof Error) {
                if (err.message.includes('Email not confirmed')) {
                    setError(tr('Please verify your email address before logging in.'));
                } else {
                    setError(err.message);
                }
            } else {
                setError(tr('An error occurred during login'));
            }
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#132d24] to-[#1a3d32] px-4">
            <div className="max-w-md w-full">
                {/* Logo outside the box */}
                <div className="text-center mb-6">
                    <img src="/logo.png" alt={tr('TenniTrack')} className="h-24 mx-auto" />
                </div>

                {/* White box */}
                <div className="bg-white rounded-lg shadow-xl p-8">
                    <div className="text-center mb-8">
                        <h1 className="text-3xl font-bold text-gray-900 mb-2">{tr('Welcome Back')}</h1>
                        <p className="text-gray-600">{tr('Sign in to your TenniTrack account')}</p>
                    </div>

                    <form onSubmit={handleSubmit} className="space-y-6">
                        {error && (
                            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg">
                                {error}
                            </div>
                        )}

                        <div>
                            <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-2">
                                {tr('Email')}
                            </label>
                            <input
                                id="email"
                                type="email"
                                required
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#a3cf08] focus:border-transparent"
                                placeholder={tr('you@example.com')}
                            />
                        </div>

                        <div>
                            <label htmlFor="password" className="block text-sm font-medium text-gray-700 mb-2">
                                {tr('Password')}
                            </label>
                            <input
                                id="password"
                                type="password"
                                required
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#a3cf08] focus:border-transparent"
                                placeholder="••••••••"
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={loading}
                            className="w-full py-3 px-4 bg-[#a3cf08] text-[#132d24] font-semibold rounded-lg hover:bg-[#8fb507] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {loading ? tr('Signing In...') : tr('Sign In')}
                        </button>
                    </form>

                    <p className="mt-4 text-center text-sm text-gray-500">
                        {resetByEmail ? (
                            <Link to="/forgot-password" className="font-semibold text-[#6d8a05] hover:text-[#4f6404]">
                                {tr('Forgot your password?')}
                            </Link>
                        ) : (
                            tr('Forgot your password? Ask your team admin to reset it.')
                        )}
                    </p>

                    <div className="mt-6 text-center">
                        <p className="text-gray-600">
                            {tr('Don\'t have an account?')}{' '}
                            <Link to="/signup" className="text-[#a3cf08] hover:text-[#8fb507] font-semibold">
                                {tr('Sign up')}
                            </Link>
                        </p>
                    </div>
                </div>
                <LanguageSelect className="mt-4 flex justify-center text-white/80" />
            </div>
        </div>
    );
}
