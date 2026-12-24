import { tr } from '@/lib/i18n';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, ExternalLink, Mail, Send, UserCheck, UserX } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import {
    digestPreviewUrl,
    getPrefs,
    sendTestDigest,
    setPref,
    type DigestPeriod,
    type NotificationPref,
    type NotificationPrefs,
} from '@/services/notificationService';

function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            disabled={disabled}
            onClick={() => onChange(!checked)}
            className={cn(
                'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#a3cf08] focus:ring-offset-2 disabled:opacity-40',
                checked ? 'bg-[#132d24]' : 'bg-gray-300'
            )}
        >
            <span className={cn('inline-block h-5 w-5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-5' : 'translate-x-0.5')} />
        </button>
    );
}

const DIGEST_PERIOD: Record<string, DigestPeriod> = { digest_weekly: 'week', digest_monthly: 'month', digest_yearly: 'year' };

export default function NotificationSettingsPage() {
    const { user } = useAuth();
    const qc = useQueryClient();
    const key = ['notifications', 'prefs', user?.id];
    const prefs = useQuery({ queryKey: key, queryFn: getPrefs, enabled: !!user });
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

    const save = useMutation({
        mutationFn: ({ type, change }: { type: NotificationPref['type']; change: { in_app?: boolean; email?: boolean } }) => setPref(type, change),
        onMutate: async ({ type, change }) => {
            await qc.cancelQueries({ queryKey: key });
            const prev = qc.getQueryData<NotificationPrefs>(key);
            if (prev) qc.setQueryData<NotificationPrefs>(key, { ...prev, types: prev.types.map(t => (t.type === type ? { ...t, ...change } : t)) });
            return { prev };
        },
        onError: (err, _v, ctx) => {
            if (ctx?.prev) qc.setQueryData(key, ctx.prev);
            setMessage({ ok: false, text: err instanceof Error ? err.message : tr('Could not save') });
        },
        onSettled: () => qc.invalidateQueries({ queryKey: key }),
    });

    const test = useMutation({
        mutationFn: sendTestDigest,
        onSuccess: to => setMessage({ ok: true, text: tr('Preview sent to {to}. It can take a minute to arrive.', { to }) }),
        onError: err => setMessage({ ok: false, text: err instanceof Error ? err.message : tr('Could not send') }),
    });

    if (prefs.isLoading) return <p className="py-12 text-center text-sm text-gray-500">{tr('Loading…')}</p>;
    if (prefs.error || !prefs.data) return <p className="py-12 text-center text-sm text-red-600">{tr('Could not load your settings.')}</p>;
    const { types, email_enabled, email, players } = prefs.data;
    const events = types.filter(t => !t.type.startsWith('digest_'));
    const digests = types.filter(t => t.type.startsWith('digest_'));

    return (
        <div className="mx-auto max-w-2xl space-y-6">
            <div>
                <h1 className="text-2xl font-bold text-gray-900">{tr('Notification settings')}</h1>
                <p className="text-sm text-gray-500">{tr('Choose what you hear about, in the app and by email{x}.', { x: email ? ` (${email})` : '' })}</p>
            </div>

            {message && (
                <div role="status" className={cn('rounded-lg px-4 py-3 text-sm', message.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700')}>
                    {message.text}
                </div>
            )}

            <section className={cn('flex items-start gap-3 rounded-xl border p-4', players.length ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50')}>
                {players.length ? <UserCheck className="mt-0.5 h-5 w-5 text-green-700" /> : <UserX className="mt-0.5 h-5 w-5 text-amber-700" />}
                <div className="text-sm">
                    {players.length ? (
                        <>
                            <p className="font-semibold text-green-900">
                                {tr('You are')}{' '}
                                {players.map((p, i) => (
                                    <span key={p.player_id}>
                                        {i > 0 && ', '}
                                        <Link className="underline" to={`/dashboard/players/${p.player_id}`}>{p.full_name}</Link>
                                    </span>
                                ))}
                            </p>
                            <p className="text-green-800">{tr('Results and ranking changes for this player are sent to you.')}</p>
                        </>
                    ) : (
                        <>
                            <p className="font-semibold text-amber-900">{tr('Your account isn\'t linked to a player')}</p>
                            <p className="text-amber-800">
                                {tr('To hear about your own results, open')} <Link className="underline" to="/dashboard/me">{tr('My Profile')}</Link>{tr(', find your name and tap “This is me”, or ask a team admin to link you.')}
                            </p>
                        </>
                    )}
                </div>
            </section>

            {!email_enabled && (
                <p className="rounded-lg bg-gray-100 px-4 py-3 text-sm text-gray-600">
                    {tr('Email is not set up on this server yet, so only in-app notifications are delivered. Your email choices are kept for later.')}
                </p>
            )}

            <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
                <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 border-b border-gray-100 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <span>{tr('Notify me about')}</span>
                    <span className="flex w-11 justify-center" title={tr('In the app')}><Bell className="h-4 w-4" /></span>
                    <span className="flex w-11 justify-center" title={tr('By email')}><Mail className="h-4 w-4" /></span>
                </div>
                <ul className="divide-y divide-gray-100">
                    {events.map(t => (
                        <li key={t.type} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 px-4 py-3">
                            <div className="min-w-0">
                                <p className="text-sm font-medium text-gray-900">{tr(t.label)}</p>
                                <p className="text-xs text-gray-500">{tr(t.description)}</p>
                            </div>
                            <Toggle label={tr('{label} in the app', { label: tr(t.label) })} checked={!!t.in_app} onChange={v => save.mutate({ type: t.type, change: { in_app: v } })} />
                            <Toggle label={tr('{label} by email', { label: tr(t.label) })} checked={!!t.email} onChange={v => save.mutate({ type: t.type, change: { email: v } })} />
                        </li>
                    ))}
                </ul>
            </section>

            <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
                <div className="border-b border-gray-100 px-4 py-3">
                    <h2 className="font-semibold text-gray-900">{tr('Summaries by email')}</h2>
                    <p className="text-xs text-gray-500">{tr('Your matches, ranking movement, what\'s coming up and team highlights. Nothing is sent when there\'s nothing to tell.')}</p>
                </div>
                <ul className="divide-y divide-gray-100">
                    {digests.map(t => {
                        const period = DIGEST_PERIOD[t.type];
                        return (
                            <li key={t.type} className="px-4 py-3">
                                <div className="flex items-center gap-4">
                                    <div className="min-w-0 flex-1">
                                        <p className="text-sm font-medium text-gray-900">{tr(t.label)}</p>
                                        <p className="text-xs text-gray-500">{tr(t.description)}</p>
                                    </div>
                                    <Toggle label={tr('{label} by email', { label: tr(t.label) })} checked={!!t.email} onChange={v => save.mutate({ type: t.type, change: { email: v } })} />
                                </div>
                                <div className="mt-2 flex flex-wrap gap-2">
                                    <a
                                        href={digestPreviewUrl(period)}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                    >
                                        <ExternalLink className="h-3.5 w-3.5" /> {tr('Preview')}
                                    </a>
                                    {email_enabled && (
                                        <button
                                            type="button"
                                            disabled={test.isPending}
                                            onClick={() => test.mutate(period)}
                                            className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                                        >
                                            <Send className="h-3.5 w-3.5" /> {tr('Email me a preview')}
                                        </button>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </section>
            <p className="text-xs text-gray-500">{tr('Every email also has an unsubscribe link, which works without signing in.')}</p>
        </div>
    );
}
