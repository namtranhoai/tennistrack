import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Copy, KeyRound, Lock, Search, Unlock, UserPlus } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, addMember, type TeamRole } from '../services/teamService';
import {
    listAccounts,
    listTeams,
    resetAccountPassword,
    setAccountLocked,
    type AccountFilter,
    type SystemAccount,
} from '../services/systemService';

type Confirm = { action: 'reset' | 'lock' | 'unlock'; account: SystemAccount } | null;

const CONFIRM_TEXT = {
    reset: {
        title: 'Reset password',
        body: 'They get a new temporary password, are signed out on every device, and must pick their own password at next sign-in.',
        button: 'Reset password',
    },
    lock: {
        title: 'Lock account',
        body: 'They are signed out on every device and cannot sign in until the account is unlocked. Their data and team membership stay.',
        button: 'Lock account',
    },
    unlock: { title: 'Unlock account', body: 'They can sign in again with their current password.', button: 'Unlock' },
} as const;

const FILTERS: { value: AccountFilter; label: string }[] = [
    { value: '', label: 'All accounts' },
    { value: 'no_team', label: 'Without a team' },
    { value: 'pending', label: 'Waiting for approval' },
    { value: 'locked', label: 'Locked' },
    { value: 'temp_password', label: 'Temporary password' },
];

function fmtDate(v: string | null) {
    return v ? new Date(v).toLocaleDateString() : 'Never';
}

function name(a: SystemAccount) {
    return a.full_name || a.email;
}

function Badge({ children, tone }: { children: React.ReactNode; tone: string }) {
    return <span className={`px-2 py-0.5 text-xs rounded ${tone}`}>{children}</span>;
}

/** System admin: every account, with support actions (reset password, lock / unlock). */
export default function SystemAccountsPage() {
    const { user } = useAuth();
    const queryClient = useQueryClient();
    const [params, setParams] = useSearchParams();
    const q = params.get('q') ?? '';
    const filter = (params.get('filter') ?? '') as AccountFilter;
    const team = params.get('team') ?? '';
    const [search, setSearch] = useState(q);

    const [confirm, setConfirm] = useState<Confirm>(null);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [handover, setHandover] = useState<{ email: string; password: string } | null>(null);
    const [copied, setCopied] = useState(false);
    const [adding, setAdding] = useState<SystemAccount | null>(null);
    const [addTeam, setAddTeam] = useState('');
    const [addRole, setAddRole] = useState<TeamRole>('member');
    const { data: teams = [] } = useQuery({ queryKey: ['system-teams'], queryFn: listTeams, enabled: !!adding });

    const { data, isLoading, error: loadError } = useQuery({
        queryKey: ['system-accounts', q, filter, team],
        queryFn: () => listAccounts({ q, filter, team, limit: 200 }),
    });
    const accounts = data?.users ?? [];

    const setParam = (key: string, value: string) => {
        const next = new URLSearchParams(params);
        if (value) next.set(key, value);
        else next.delete(key);
        setParams(next, { replace: true });
    };

    const onSearch = (e: FormEvent) => {
        e.preventDefault();
        setParam('q', search.trim());
    };

    const handleConfirm = async () => {
        if (!confirm) return;
        const { action, account } = confirm;
        setConfirm(null);
        setError('');
        setNotice('');
        setBusy(account.id);
        try {
            if (action === 'reset') {
                const password = await resetAccountPassword(account.id);
                setHandover({ email: account.email, password });
            } else {
                await setAccountLocked(account.id, action === 'lock', action === 'lock' ? reason.trim() || undefined : undefined);
                setNotice(`${name(account)} is ${action === 'lock' ? 'locked' : 'unlocked'}.`);
            }
            await queryClient.invalidateQueries({ queryKey: ['system-accounts'] });
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Something went wrong');
        } finally {
            setBusy(null);
            setReason('');
        }
    };

    const openAdd = (a: SystemAccount) => {
        setAdding(a);
        setAddTeam(a.status === 'pending' && a.team_id ? a.team_id : '');
        setAddRole(a.status === 'approved' && a.role ? a.role : 'member');
    };

    const handleAdd = async (e: FormEvent) => {
        e.preventDefault();
        if (!adding || !addTeam) return;
        const account = adding;
        setAdding(null);
        setError('');
        setNotice('');
        setBusy(account.id);
        try {
            const moving = account.status === 'approved';
            await addMember(addTeam, { email: account.email, role: addRole, move: moving });
            const teamName = teams.find(t => t.id === addTeam)?.name ?? 'the team';
            setNotice(`${name(account)} was ${moving ? `moved from ${account.team_name} to` : 'added to'} ${teamName} as ${ROLE_LABELS[addRole]}.`);
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['system-accounts'] }),
                queryClient.invalidateQueries({ queryKey: ['system-teams'] }),
            ]);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Something went wrong');
        } finally {
            setBusy(null);
        }
    };

    const copyPassword = async () => {
        if (!handover) return;
        try {
            await navigator.clipboard.writeText(handover.password);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            /* clipboard blocked: the password is still on screen */
        }
    };

    const membership = (a: SystemAccount) => {
        if (!a.team_id) return <span className="text-gray-400">No team</span>;
        return (
            <div>
                <Link to={`/system/teams/${a.team_id}`} className="text-gray-900 hover:underline">
                    {a.team_name}
                </Link>
                <div className="text-xs text-gray-500">
                    {a.status === 'pending'
                        ? 'Waiting for approval'
                        : `${a.role ? ROLE_LABELS[a.role] : ''}${a.is_active === false ? ' (inactive)' : ''}`}
                </div>
            </div>
        );
    };

    const confirmText = confirm ? CONFIRM_TEXT[confirm.action] : null;

    return (
        <div>
            <div className="mb-6">
                <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Accounts</h1>
                <p className="text-gray-600">
                    Every account in the system. Add people to a team, move them between teams, reset a password or lock an account.
                </p>
            </div>

            <div className="mb-4 flex flex-wrap items-center gap-2">
                <form onSubmit={onSearch} className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <input
                        type="search"
                        aria-label="Search accounts"
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                        onBlur={() => search.trim() !== q && setParam('q', search.trim())}
                        placeholder="Email or name"
                        className="pl-9 pr-3 py-2 w-64 max-w-full border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#a3cf08] focus:border-transparent"
                    />
                </form>
                <select
                    aria-label="Show"
                    value={filter}
                    onChange={e => setParam('filter', e.target.value)}
                    className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:ring-2 focus:ring-[#a3cf08]"
                >
                    {FILTERS.map(f => (
                        <option key={f.value} value={f.value}>{f.label}</option>
                    ))}
                </select>
                {team && (
                    <button onClick={() => setParam('team', '')} className="px-3 py-2 text-sm rounded-lg bg-gray-100 hover:bg-gray-200">
                        One team only ✕
                    </button>
                )}
                <span className="text-sm text-gray-500 ml-auto">
                    {data ? `${accounts.length}${data.total > accounts.length ? ` of ${data.total}` : ''} accounts` : ''}
                </span>
            </div>

            {(error || loadError) && (
                <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-4">
                    {error || (loadError as Error).message}
                </div>
            )}
            {notice && (
                <div role="status" className="bg-green-50 border border-green-200 text-green-800 px-4 py-3 rounded-lg mb-4">
                    {notice}
                </div>
            )}

            {isLoading ? (
                <div className="text-center py-12 text-gray-600">Loading accounts…</div>
            ) : accounts.length === 0 ? (
                <div className="bg-white rounded-lg shadow p-8 text-center text-gray-600">No accounts found.</div>
            ) : (
                <div className="bg-white rounded-lg shadow overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200">
                        <thead className="bg-gray-50">
                            <tr className="text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                                <th className="px-4 sm:px-6 py-3">Account</th>
                                <th className="hidden sm:table-cell px-4 py-3">Team</th>
                                <th className="hidden md:table-cell px-4 py-3">Created</th>
                                <th className="hidden md:table-cell px-4 py-3">Last sign-in</th>
                                <th className="px-4 sm:px-6 py-3 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                            {accounts.map(a => {
                                const protectedAccount = a.is_system_admin || a.id === user?.id;
                                const moving = a.status === 'approved';
                                return (
                                    <tr key={a.id} data-testid="system-account" className={a.locked_at ? 'bg-red-50/40' : 'hover:bg-gray-50'}>
                                        <td className="px-4 sm:px-6 py-4">
                                            <div className="text-sm font-medium text-gray-900 flex flex-wrap items-center gap-2">
                                                {name(a)}
                                                {a.id === user?.id && <Badge tone="bg-[#132d24] text-white">You</Badge>}
                                                {a.is_system_admin && <Badge tone="bg-purple-100 text-purple-800">System admin</Badge>}
                                                {a.locked_at && <Badge tone="bg-red-100 text-red-800">Locked</Badge>}
                                                {a.must_change_password && <Badge tone="bg-amber-100 text-amber-800">Temporary password</Badge>}
                                            </div>
                                            <div className="text-xs text-gray-500 break-all">{a.email}</div>
                                            <div className="sm:hidden mt-1 text-sm">{membership(a)}</div>
                                        </td>
                                        <td className="hidden sm:table-cell px-4 py-4 text-sm">{membership(a)}</td>
                                        <td className="hidden md:table-cell px-4 py-4 text-sm text-gray-500">{fmtDate(a.created_at)}</td>
                                        <td className="hidden md:table-cell px-4 py-4 text-sm text-gray-500">{fmtDate(a.last_sign_in_at)}</td>
                                        <td className="px-4 sm:px-6 py-4 text-right text-sm font-medium">
                                            <div className="flex flex-col sm:flex-row items-end sm:justify-end gap-x-4 gap-y-2 whitespace-nowrap">
                                                <button
                                                    onClick={() => openAdd(a)}
                                                    disabled={busy === a.id}
                                                    className="inline-flex items-center gap-1 text-[#132d24] hover:underline font-semibold"
                                                >
                                                    {moving ? <ArrowRightLeft className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
                                                    {moving ? 'Move to team' : 'Add to team'}
                                                </button>
                                            {!protectedAccount && (
                                                <>
                                                    {!a.locked_at && (
                                                        <button
                                                            onClick={() => setConfirm({ action: 'reset', account: a })}
                                                            disabled={busy === a.id}
                                                            className="inline-flex items-center gap-1 text-[#132d24] hover:underline font-semibold"
                                                        >
                                                            <KeyRound className="h-4 w-4" /> Reset password
                                                        </button>
                                                    )}
                                                    {a.locked_at ? (
                                                        <button
                                                            onClick={() => setConfirm({ action: 'unlock', account: a })}
                                                            disabled={busy === a.id}
                                                            className="inline-flex items-center gap-1 text-[#6d8a05] hover:text-[#4f6404] font-semibold"
                                                        >
                                                            <Unlock className="h-4 w-4" /> Unlock
                                                        </button>
                                                    ) : (
                                                        <button
                                                            onClick={() => setConfirm({ action: 'lock', account: a })}
                                                            disabled={busy === a.id}
                                                            className="inline-flex items-center gap-1 text-red-600 hover:text-red-900 font-semibold"
                                                        >
                                                            <Lock className="h-4 w-4" /> Lock
                                                        </button>
                                                    )}
                                                </>
                                            )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {confirm && confirmText && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50" role="dialog" aria-modal="true">
                    <div className="bg-white rounded-lg p-6 max-w-md w-full mx-4">
                        <h3 className="text-lg font-semibold text-gray-900 mb-2">{confirmText.title}</h3>
                        <p className="text-gray-600 mb-2">
                            <strong>{name(confirm.account)}</strong> ({confirm.account.email})
                        </p>
                        <p className="text-gray-600 mb-4">{confirmText.body}</p>
                        {confirm.action === 'lock' && (
                            <label className="block text-sm font-medium text-gray-700 mb-4">
                                Reason (optional, kept in the activity log)
                                <input
                                    type="text"
                                    value={reason}
                                    maxLength={300}
                                    onChange={e => setReason(e.target.value)}
                                    className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#a3cf08]"
                                />
                            </label>
                        )}
                        <div className="flex gap-3 justify-end">
                            <button onClick={() => { setConfirm(null); setReason(''); }} className="px-4 py-2 bg-gray-100 text-gray-700 font-semibold rounded-lg hover:bg-gray-200">
                                Cancel
                            </button>
                            <button
                                onClick={handleConfirm}
                                className={`px-4 py-2 font-semibold rounded-lg ${confirm.action === 'unlock' ? 'bg-[#a3cf08] text-[#132d24] hover:bg-[#8fb507]' : 'bg-red-600 text-white hover:bg-red-700'}`}
                            >
                                {confirmText.button}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {adding && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50" role="dialog" aria-modal="true" aria-label={adding.status === 'approved' ? 'Move to team' : 'Add to team'}>
                    <form onSubmit={handleAdd} className="bg-white rounded-lg p-6 max-w-md w-full mx-4 space-y-4">
                        <div>
                            <h3 className="text-lg font-semibold text-gray-900 mb-1">{adding.status === 'approved' ? 'Move to team' : 'Add to team'}</h3>
                            <p className="text-gray-600">
                                <strong>{name(adding)}</strong> ({adding.email})
                            </p>
                            {adding.status === 'approved' && (
                                <p className="mt-2 text-sm text-amber-700">
                                    They leave {adding.team_name}
                                    {adding.role === 'admin' ? ', where they are an admin: make sure that team keeps another admin' : ''}.
                                    Data they entered stays with {adding.team_name}.
                                </p>
                            )}
                            {adding.status === 'pending' && adding.team_id !== addTeam && (
                                <p className="mt-2 text-sm text-amber-700">Their request to join {adding.team_name} will be withdrawn.</p>
                            )}
                        </div>
                        <label className="block text-sm font-medium text-gray-700">
                            Team
                            <select
                                required
                                value={addTeam}
                                onChange={e => setAddTeam(e.target.value)}
                                className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg bg-white focus:ring-2 focus:ring-[#a3cf08]"
                            >
                                <option value="">Choose a team…</option>
                                {teams.filter(t => !(adding.status === 'approved' && t.id === adding.team_id)).map(t => (
                                    <option key={t.id} value={t.id}>{t.name}</option>
                                ))}
                            </select>
                        </label>
                        <label className="block text-sm font-medium text-gray-700">
                            Role
                            <select
                                value={addRole}
                                onChange={e => setAddRole(e.target.value as TeamRole)}
                                className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg bg-white focus:ring-2 focus:ring-[#a3cf08]"
                            >
                                {(['admin', 'member', 'viewer'] as TeamRole[]).map(r => (
                                    <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                                ))}
                            </select>
                        </label>
                        <p className="text-xs text-gray-500">{ROLE_LABELS[addRole]}: {ROLE_DESCRIPTIONS[addRole]}. They keep their own password.</p>
                        <div className="flex gap-3 justify-end">
                            <button type="button" onClick={() => setAdding(null)} className="px-4 py-2 bg-gray-100 text-gray-700 font-semibold rounded-lg hover:bg-gray-200">
                                Cancel
                            </button>
                            <button type="submit" disabled={!addTeam} className="px-4 py-2 bg-[#132d24] text-white font-semibold rounded-lg hover:bg-[#1a3d32] disabled:opacity-50">
                                {adding.status === 'approved' ? 'Move' : 'Add to team'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {handover && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50" role="dialog" aria-modal="true" aria-label="Password reset">
                    <div className="bg-white rounded-lg p-6 max-w-md w-full mx-4">
                        <h3 className="text-lg font-semibold text-gray-900 mb-2">Password reset</h3>
                        <p className="text-gray-600 mb-4">
                            Give this temporary password to <strong>{handover.email}</strong> privately. It is shown only now. They must
                            choose their own password when they sign in.
                        </p>
                        <div className="flex items-center gap-2 mb-6">
                            <code data-testid="temp-password" className="flex-1 rounded-lg bg-gray-100 px-4 py-3 text-lg font-mono tracking-wider text-gray-900 select-all">
                                {handover.password}
                            </code>
                            <button onClick={copyPassword} className="inline-flex items-center gap-1 px-3 py-3 rounded-lg border border-gray-300 hover:bg-gray-50 text-sm font-medium">
                                <Copy className="h-4 w-4" /> {copied ? 'Copied' : 'Copy'}
                            </button>
                        </div>
                        <div className="flex justify-end">
                            <button onClick={() => setHandover(null)} className="px-4 py-2 bg-[#132d24] text-white font-semibold rounded-lg hover:bg-[#1a3d32]">
                                Done
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
