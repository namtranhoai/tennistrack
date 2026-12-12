import { useState, FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import PageLoader from '../components/layout/PageLoader';

const MIN_LENGTH = 6;

/**
 * Change your own password. Also the forced stop after an admin created the
 * account or reset its password (the user then holds a temporary password).
 */
export default function ChangePasswordPage() {
    const { user, loading, changePassword, signOut } = useAuth();
    const navigate = useNavigate();
    const [current, setCurrent] = useState('');
    const [next, setNext] = useState('');
    const [confirm, setConfirm] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);

    if (loading) return <PageLoader fullScreen />;
    if (!user) return <Navigate to="/login" replace />;
    const forced = !!user.must_change_password;

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setError('');
        if (next.length < MIN_LENGTH) return setError(`New password must be at least ${MIN_LENGTH} characters.`);
        if (next !== confirm) return setError('The new passwords do not match.');
        if (next === current) return setError('Choose a password different from the current one.');
        setSaving(true);
        try {
            await changePassword(current, next);
            navigate('/dashboard', { replace: true, state: { passwordChanged: true } });
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not change the password');
        } finally {
            setSaving(false);
        }
    };

    const input =
        'w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#a3cf08] focus:border-transparent';

    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#132d24] to-[#1a3d32] px-4">
            <div className="max-w-md w-full">
                <div className="text-center mb-6">
                    <img src="/logo.png" alt="TenniTrack" className="h-24 mx-auto" />
                </div>
                <div className="bg-white rounded-lg shadow-xl p-8">
                    <h1 className="text-2xl font-bold text-gray-900 mb-2">
                        {forced ? 'Choose a new password' : 'Change password'}
                    </h1>
                    <p className="text-gray-600 mb-6">
                        {forced
                            ? 'You signed in with a temporary password from your team admin. Pick your own password to continue.'
                            : `Signed in as ${user.email}. Other devices will be signed out.`}
                    </p>
                    <form onSubmit={handleSubmit} className="space-y-5">
                        {error && (
                            <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg">
                                {error}
                            </div>
                        )}
                        <div>
                            <label htmlFor="current-password" className="block text-sm font-medium text-gray-700 mb-2">
                                {forced ? 'Temporary password' : 'Current password'}
                            </label>
                            <input id="current-password" type="password" autoComplete="current-password" required
                                value={current} onChange={e => setCurrent(e.target.value)} className={input} />
                        </div>
                        <div>
                            <label htmlFor="new-password" className="block text-sm font-medium text-gray-700 mb-2">
                                New password
                            </label>
                            <input id="new-password" type="password" autoComplete="new-password" required minLength={MIN_LENGTH}
                                value={next} onChange={e => setNext(e.target.value)} className={input} />
                            <p className="mt-1 text-xs text-gray-500">At least {MIN_LENGTH} characters.</p>
                        </div>
                        <div>
                            <label htmlFor="confirm-password" className="block text-sm font-medium text-gray-700 mb-2">
                                Confirm new password
                            </label>
                            <input id="confirm-password" type="password" autoComplete="new-password" required
                                value={confirm} onChange={e => setConfirm(e.target.value)} className={input} />
                        </div>
                        <button type="submit" disabled={saving}
                            className="w-full py-3 px-4 bg-[#a3cf08] text-[#132d24] font-semibold rounded-lg hover:bg-[#8fb507] transition-colors disabled:opacity-50">
                            {saving ? 'Saving…' : 'Save new password'}
                        </button>
                    </form>
                    <div className="mt-6 text-center text-sm">
                        {forced ? (
                            <button type="button" onClick={() => signOut().then(() => navigate('/login'))}
                                className="text-gray-600 hover:text-gray-900">
                                Sign out
                            </button>
                        ) : (
                            <Link to="/dashboard" className="text-gray-600 hover:text-gray-900">Back to dashboard</Link>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
