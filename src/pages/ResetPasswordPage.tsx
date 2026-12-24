import { tr } from '@/lib/i18n';
import { useState, FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AuthCard, { authButton, authInput } from '../components/auth/AuthCard';
import { db } from '../lib/db';

const MIN_LENGTH = 6;

/** Opened from the "forgot password" email: /reset-password?token=... */
export default function ResetPasswordPage() {
    const [params] = useSearchParams();
    const token = params.get('token') ?? '';
    const navigate = useNavigate();
    const [next, setNext] = useState('');
    const [confirm, setConfirm] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setError('');
        if (next.length < MIN_LENGTH) return setError(tr('New password must be at least {MIN_LENGTH} characters.', { MIN_LENGTH }));
        if (next !== confirm) return setError(tr('The new passwords do not match.'));
        setSaving(true);
        const { error: err } = await db.auth.resetPassword(token, next);
        setSaving(false);
        if (err) return setError(err.message);
        // Signed in now; the login page sends them on to their team or the team chooser.
        navigate('/login', { replace: true });
    };

    return (
        <AuthCard>
            <h1 className="text-2xl font-bold text-gray-900 mb-2">{tr('Choose a new password')}</h1>
            {!token ? (
                <p className="text-gray-700">
                    {tr('This link is incomplete.')} <Link to="/forgot-password" className="font-semibold underline">{tr('Ask for a new one')}</Link>.
                </p>
            ) : (
                <form onSubmit={handleSubmit} className="space-y-5">
                    {error && (
                        <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg">
                            {error}{' '}
                            {/invalid|expired/i.test(error) && <Link to="/forgot-password" className="font-semibold underline">{tr('Get a new link')}</Link>}
                        </div>
                    )}
                    <div>
                        <label htmlFor="new-password" className="block text-sm font-medium text-gray-700 mb-2">{tr('New password')}</label>
                        <input id="new-password" type="password" autoComplete="new-password" required minLength={MIN_LENGTH}
                            value={next} onChange={e => setNext(e.target.value)} className={authInput} />
                        <p className="mt-1 text-xs text-gray-500">{tr('At least {MIN_LENGTH} characters. Other devices will be signed out.', { MIN_LENGTH })}</p>
                    </div>
                    <div>
                        <label htmlFor="confirm-password" className="block text-sm font-medium text-gray-700 mb-2">{tr('Confirm new password')}</label>
                        <input id="confirm-password" type="password" autoComplete="new-password" required
                            value={confirm} onChange={e => setConfirm(e.target.value)} className={authInput} />
                    </div>
                    <button type="submit" disabled={saving} className={authButton}>
                        {saving ? tr('Saving…') : tr('Save new password')}
                    </button>
                </form>
            )}
            <div className="mt-6 text-center text-sm">
                <Link to="/login" className="text-gray-600 hover:text-gray-900">{tr('Back to sign in')}</Link>
            </div>
        </AuthCard>
    );
}
