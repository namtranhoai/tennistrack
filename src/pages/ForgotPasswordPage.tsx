import { tr } from '@/lib/i18n';
import { useState, FormEvent } from 'react';
import { Link } from 'react-router-dom';
import AuthCard, { authButton, authInput } from '../components/auth/AuthCard';
import * as authService from '../services/authService';

export default function ForgotPasswordPage() {
    const [email, setEmail] = useState('');
    const [sent, setSent] = useState(false);
    const [error, setError] = useState('');
    const [sending, setSending] = useState(false);

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setError('');
        setSending(true);
        try {
            await authService.requestPasswordReset(email.trim());
            setSent(true);
        } catch (err) {
            setError(err instanceof Error ? err.message : tr('Could not send the email'));
        } finally {
            setSending(false);
        }
    };

    return (
        <AuthCard>
            <h1 className="text-2xl font-bold text-gray-900 mb-2">{tr('Forgot your password?')}</h1>
            {sent ? (
                <div role="status" className="space-y-4">
                    <p className="text-gray-700">
                        {tr('If')} <strong>{email.trim()}</strong> {tr('has a TennisTrack account, we\'ve emailed it a link to choose a new password. The link expires in an hour.')}
                    </p>
                    <p className="text-sm text-gray-500">{tr('No email after a few minutes? Check your spam folder, or ask your team admin to reset your password.')}</p>
                </div>
            ) : (
                <form onSubmit={handleSubmit} className="space-y-5">
                    <p className="text-gray-600">{tr('Enter your account\'s email and we\'ll send you a link to reset your password.')}</p>
                    {error && (
                        <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg">{error}</div>
                    )}
                    <div>
                        <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-2">{tr('Email')}</label>
                        <input id="email" type="email" required autoComplete="email" value={email}
                            onChange={e => setEmail(e.target.value)} className={authInput} placeholder={tr('you@example.com')} />
                    </div>
                    <button type="submit" disabled={sending} className={authButton}>
                        {sending ? tr('Sending…') : tr('Send reset link')}
                    </button>
                </form>
            )}
            <div className="mt-6 text-center text-sm">
                <Link to="/login" className="text-gray-600 hover:text-gray-900">{tr('Back to sign in')}</Link>
            </div>
        </AuthCard>
    );
}
