import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Copy, KeyRound, UserPlus, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { listTeams } from '../services/systemService';
import { useSystemAccess } from '../hooks/useSystemAccess';
import { RecentlyDeleted } from '@/components/team/RecentlyDeleted';
import * as teamService from '../services/teamService';
import type { ManagedMember, TeamRole } from '../services/teamService';
import { ROLE_DESCRIPTIONS, ROLE_LABELS } from '../services/teamService';

const ROLES: TeamRole[] = ['admin', 'member', 'viewer'];

type Confirm =
    | { action: 'deactivate' | 'activate' | 'remove' | 'reset'; member: ManagedMember }
    | null;

/** A password shown once to the admin, to hand over privately. */
interface Handover {
    title: string;
    email: string;
    password: string;
}

const CONFIRM_TEXT: Record<NonNullable<Confirm>['action'], { title: string; body: string; button: string; danger: boolean }> = {
    deactivate: {
        title: 'Confirm Deactivation',
        body: 'They keep their account but lose access to the team until you activate them again.',
        button: 'Deactivate',
        danger: true,
    },
    activate: { title: 'Confirm Activation', body: 'They get access to the team again.', button: 'Activate', danger: false },
    remove: {
        title: 'Remove from team',
        body: 'Their membership is deleted. Their account stays, and they can ask to join again.',
        button: 'Remove',
        danger: true,
    },
    reset: {
        title: 'Reset password',
        body: 'They get a new temporary password, are signed out on every device, and must pick their own password at next sign-in.',
        button: 'Reset password',
        danger: true,
    },
};

function errorText(err: unknown, fallback: string) {
    return err instanceof Error && err.message ? err.message : fallback;
}

function displayName(m: ManagedMember) {
    return m.full_name || m.email;
}

function RoleBadge({ role, muted }: { role: TeamRole; muted?: boolean }) {
    const tone = muted
        ? 'bg-gray-100 text-gray-600'
        : role === 'admin'
          ? 'bg-purple-100 text-purple-800'
          : role === 'viewer'
            ? 'bg-gray-100 text-gray-700'
            : 'bg-blue-100 text-blue-800';
    return <span className={`px-2 py-1 inline-flex text-xs leading-5 font-semibold rounded-full ${tone}`}>{ROLE_LABELS[role]}</span>;
}

function RoleSelect({ value, onChange, disabled, label }: { value: TeamRole; onChange: (r: TeamRole) => void; disabled?: boolean; label: string }) {
    return (
        <select
            aria-label={label}
            value={value}
            disabled={disabled}
            onChange={e => onChange(e.target.value as TeamRole)}
            className="rounded-md border border-gray-300 bg-white px-2 py-1 text-sm focus:ring-2 focus:ring-[#a3cf08] disabled:opacity-60"
        >
            {ROLES.map(r => (
                <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                </option>
            ))}
        </select>
    );
}

export default function TeamAdminPage() {
    const { teamMembership, user } = useAuth();
    // /system/teams/:teamId: a system admin managing any team (the server checks it).
    const { teamId: systemTeamId } = useParams<{ teamId?: string }>();
    const systemMode = !!systemTeamId;
    const teamId = systemTeamId ?? teamMembership?.team_id;
    const isAdmin = systemMode || teamMembership?.role === 'admin';
    const { isSystemAdmin } = useSystemAccess();
    const { data: systemTeams } = useQuery({ queryKey: ['system-teams'], queryFn: listTeams, enabled: systemMode });
    const teamName = systemMode ? systemTeams?.find(t => t.id === systemTeamId)?.name : null;

    const [members, setMembers] = useState<ManagedMember[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [confirm, setConfirm] = useState<Confirm>(null);
    const [handover, setHandover] = useState<Handover | null>(null);
    const [copied, setCopied] = useState(false);
    const [requestRoles, setRequestRoles] = useState<Record<string, TeamRole>>({});

    const [showAdd, setShowAdd] = useState(false);
    const [addEmail, setAddEmail] = useState('');
    const [addName, setAddName] = useState('');
    const [addRole, setAddRole] = useState<TeamRole>('member');

    const loadData = useCallback(async () => {
        if (!teamId || !isAdmin) {
            setLoading(false);
            return;
        }
        try {
            setMembers(await teamService.listMembers(teamId));
        } catch (err) {
            setError(errorText(err, 'Failed to load team data'));
        } finally {
            setLoading(false);
        }
    }, [teamId, isAdmin]);

    useEffect(() => {
        loadData();
    }, [loadData]);

    /** Runs one change, shows its error, and reloads the list. */
    const run = async (key: string, fn: () => Promise<unknown>, done?: string) => {
        setError('');
        setNotice('');
        setBusy(key);
        try {
            await fn();
            if (done) setNotice(done);
            await loadData();
            return true;
        } catch (err) {
            setError(errorText(err, 'Something went wrong'));
            return false;
        } finally {
            setBusy(null);
        }
    };

    const handleAdd = async (e: FormEvent) => {
        e.preventDefault();
        if (!teamId) return;
        let result: teamService.AddMemberResult | null = null;
        const ok = await run('add', async () => {
            result = await teamService.addMember(teamId, { email: addEmail.trim(), full_name: addName.trim() || undefined, role: addRole });
        });
        if (!ok || !result) return;
        const r = result as teamService.AddMemberResult;
        setShowAdd(false);
        setAddEmail('');
        setAddName('');
        setAddRole('member');
        if (r.temp_password) {
            setHandover({ title: 'Account created', email: r.member.email, password: r.temp_password });
        } else {
            setNotice(`${displayName(r.member)} was added to the team as ${ROLE_LABELS[r.member.role]}.`);
        }
    };

    const handleConfirm = async () => {
        if (!confirm || !teamId) return;
        const { action, member } = confirm;
        setConfirm(null);
        if (action === 'reset') {
            let password = '';
            const ok = await run(member.id, async () => {
                password = await teamService.resetMemberPassword(teamId, member.id);
            });
            if (ok) setHandover({ title: 'Password reset', email: member.email, password });
            return;
        }
        if (action === 'remove') {
            await run(member.id, () => teamService.removeMember(teamId, member.id), `${displayName(member)} was removed from the team.`);
            return;
        }
        await run(member.id, () => teamService.setMemberActive(teamId, member.id, action === 'activate'));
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

    if (!isAdmin || (!systemMode && !teamMembership)) {
        return (
            <div className="max-w-4xl mx-auto px-4 py-8">
                <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 px-4 py-3 rounded-lg">
                    You must be a team admin to access this page.
                </div>
            </div>
        );
    }

    if (loading) {
        return (
            <div className="max-w-4xl mx-auto px-4 py-8">
                <div className="text-center py-12">
                    <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-[#a3cf08]"></div>
                    <p className="mt-4 text-gray-600">Loading team data...</p>
                </div>
            </div>
        );
    }

    const pendingRequests = members.filter(m => m.status === 'pending');
    const approved = members.filter(m => m.status === 'approved');
    const activeMembers = approved.filter(m => m.is_active !== false);
    const inactiveMembers = approved.filter(m => m.is_active === false);
    const confirmText = confirm ? CONFIRM_TEXT[confirm.action] : null;

    const memberRow = (member: ManagedMember, inactive: boolean) => {
        const isSelf = member.user_id === user?.id;
        const rowBusy = busy === member.id;
        return (
            <tr key={member.id} data-testid="team-member" className={`hover:bg-gray-50 ${inactive ? 'opacity-60' : ''}`}>
                <td className="px-4 sm:px-6 py-4">
                    <div className="flex items-center">
                        <div className={`flex-shrink-0 h-10 w-10 rounded-full flex items-center justify-center ${inactive ? 'bg-gray-300' : 'bg-[#a3cf08]'}`}>
                            <span className={inactive ? 'text-gray-600 font-semibold' : 'text-[#132d24] font-semibold'}>
                                {displayName(member)[0].toUpperCase()}
                            </span>
                        </div>
                        <div className="ml-4 min-w-0">
                            <div className="text-sm font-medium text-gray-900 flex flex-wrap items-center gap-2">
                                {displayName(member)}
                                {isSelf && <span className="px-2 py-0.5 text-xs bg-[#132d24] text-white rounded">You</span>}
                                {inactive && <span className="px-2 py-0.5 text-xs bg-gray-200 text-gray-600 rounded">Inactive</span>}
                                {member.awaiting_sign_in && (
                                    <span className="px-2 py-0.5 text-xs bg-sky-100 text-sky-800 rounded" title="Added with their existing account and has not signed in since">
                                        Not signed in yet
                                    </span>
                                )}
                                {member.locked && (
                                    <span className="px-2 py-0.5 text-xs bg-red-100 text-red-800 rounded" title="Locked by a system admin: cannot sign in">
                                        Locked
                                    </span>
                                )}
                                {member.must_change_password && (
                                    <span className="px-2 py-0.5 text-xs bg-amber-100 text-amber-800 rounded" title="Has a temporary password and must choose a new one at next sign-in">
                                        Temporary password
                                    </span>
                                )}
                            </div>
                            <div className="text-xs text-gray-500 truncate">{member.email}</div>
                        </div>
                    </div>
                </td>
                <td className="px-4 sm:px-6 py-4 whitespace-nowrap">
                    {isSelf || inactive ? (
                        <RoleBadge role={member.role} muted={inactive} />
                    ) : (
                        <RoleSelect
                            label={`Role of ${displayName(member)}`}
                            value={member.role}
                            disabled={rowBusy}
                            onChange={role =>
                                teamId &&
                                run(member.id, () => teamService.setMemberRole(teamId, member.id, role), `${displayName(member)} is now ${ROLE_LABELS[role]}.`)
                            }
                        />
                    )}
                </td>
                <td className="hidden md:table-cell px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                    {new Date(member.created_at).toLocaleDateString()}
                </td>
                <td className="hidden lg:table-cell px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                    {member.last_sign_in_at ? new Date(member.last_sign_in_at).toLocaleDateString() : 'Never'}
                </td>
                <td className="px-4 sm:px-6 py-4 text-right text-sm font-medium">
                    {!isSelf && (
                        <div className="flex flex-wrap justify-end gap-x-4 gap-y-1">
                            {!inactive && (
                                <button
                                    onClick={() => setConfirm({ action: 'reset', member })}
                                    disabled={rowBusy || (member.awaiting_sign_in && !isSystemAdmin)}
                                    title={member.awaiting_sign_in && !isSystemAdmin ? 'Available after they sign in' : undefined}
                                    className="text-[#132d24] hover:underline font-semibold inline-flex items-center gap-1 disabled:opacity-40 disabled:no-underline disabled:cursor-not-allowed"
                                >
                                    <KeyRound className="h-4 w-4" /> Reset password
                                </button>
                            )}
                            {inactive ? (
                                <button
                                    onClick={() => setConfirm({ action: 'activate', member })}
                                    disabled={rowBusy}
                                    className="text-[#6d8a05] hover:text-[#4f6404] font-semibold"
                                >
                                    Activate
                                </button>
                            ) : (
                                <button
                                    onClick={() => setConfirm({ action: 'deactivate', member })}
                                    disabled={rowBusy}
                                    className="text-red-600 hover:text-red-900 font-semibold"
                                >
                                    Deactivate
                                </button>
                            )}
                            <button
                                onClick={() => setConfirm({ action: 'remove', member })}
                                disabled={rowBusy}
                                className="text-gray-500 hover:text-red-700 font-semibold"
                            >
                                Remove
                            </button>
                        </div>
                    )}
                </td>
            </tr>
        );
    };

    const memberTable = (rows: ManagedMember[], inactive: boolean) => (
        <div className="bg-white rounded-lg shadow overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                    <tr>
                        <th className="px-4 sm:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Member</th>
                        <th className="px-4 sm:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Role</th>
                        <th className="hidden md:table-cell px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Joined</th>
                        <th className="hidden lg:table-cell px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Last sign-in</th>
                        <th className="px-4 sm:px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
                    </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">{rows.map(m => memberRow(m, inactive))}</tbody>
            </table>
        </div>
    );

    return (
        <div className="max-w-6xl mx-auto px-0 sm:px-4 py-4 sm:py-8">
            <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
                <div>
                    {systemMode && (
                        <Link to="/system" className="mb-2 inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900">
                            <ArrowLeft className="h-4 w-4" /> All teams
                        </Link>
                    )}
                    <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-2">
                        {systemMode ? teamName ?? 'Team' : 'Team Management'}
                    </h1>
                    <p className="text-gray-600">
                        {systemMode
                            ? 'You are managing this team as system admin. Changes are recorded in the activity log.'
                            : 'Manage members, roles, passwords and membership requests'}
                    </p>
                </div>
                <button
                    onClick={() => setShowAdd(s => !s)}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#a3cf08] text-[#132d24] font-semibold rounded-lg hover:bg-[#8fb507] transition-colors"
                >
                    <UserPlus className="h-5 w-5" /> Add member
                </button>
            </div>

            {error && (
                <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-6 whitespace-pre-wrap">
                    {error}
                </div>
            )}
            {notice && (
                <div role="status" className="bg-green-50 border border-green-200 text-green-800 px-4 py-3 rounded-lg mb-6">
                    {notice}
                </div>
            )}

            {showAdd && (
                <form onSubmit={handleAdd} className="bg-white rounded-lg shadow p-4 sm:p-6 mb-8 space-y-4" aria-label="Add member">
                    <div className="flex items-start justify-between gap-4">
                        <div>
                            <h2 className="text-lg font-semibold text-gray-900">Add a member</h2>
                            <p className="text-sm text-gray-600">
                                {systemMode || isSystemAdmin
                                    ? 'A new email gets an account with a temporary password that you hand over. An existing account is added directly (their requests to other teams are withdrawn). To move someone out of another team, use Move to team on the System Admin Accounts page.'
                                    : 'A new email gets an account with a temporary password that you hand over. An existing account that is not in any team is added directly with its own password; you can reset that password only after they have signed in. Someone in, or waiting on, another team must request to join yours.'}
                            </p>
                        </div>
                        <button type="button" onClick={() => setShowAdd(false)} aria-label="Close" className="p-1 text-gray-400 hover:text-gray-700">
                            <X className="h-5 w-5" />
                        </button>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3">
                        <label className="block text-sm font-medium text-gray-700">
                            Email
                            <input type="email" required value={addEmail} onChange={e => setAddEmail(e.target.value)}
                                className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#a3cf08] focus:border-transparent"
                                placeholder="player@example.com" />
                        </label>
                        <label className="block text-sm font-medium text-gray-700">
                            Name
                            <input type="text" value={addName} onChange={e => setAddName(e.target.value)}
                                className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#a3cf08] focus:border-transparent"
                                placeholder="Full name (optional)" />
                        </label>
                        <label className="block text-sm font-medium text-gray-700">
                            Role
                            <select value={addRole} onChange={e => setAddRole(e.target.value as TeamRole)}
                                className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg bg-white focus:ring-2 focus:ring-[#a3cf08]">
                                {ROLES.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                            </select>
                        </label>
                    </div>
                    <p className="text-xs text-gray-500">{ROLE_LABELS[addRole]}: {ROLE_DESCRIPTIONS[addRole]}.</p>
                    <div className="flex justify-end">
                        <button type="submit" disabled={busy === 'add'}
                            className="px-4 py-2 bg-[#132d24] text-white font-semibold rounded-lg hover:bg-[#1a3d32] disabled:opacity-50">
                            {busy === 'add' ? 'Adding…' : 'Add to team'}
                        </button>
                    </div>
                </form>
            )}

            {/* Confirmation dialog */}
            {confirm && confirmText && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50" role="dialog" aria-modal="true">
                    <div className="bg-white rounded-lg p-6 max-w-md w-full mx-4">
                        <h3 className="text-lg font-semibold text-gray-900 mb-2">{confirmText.title}</h3>
                        <p className="text-gray-600 mb-2">
                            <strong>{displayName(confirm.member)}</strong> ({confirm.member.email})
                        </p>
                        <p className="text-gray-600 mb-6">{confirmText.body}</p>
                        <div className="flex gap-3 justify-end">
                            <button onClick={() => setConfirm(null)}
                                className="px-4 py-2 bg-gray-100 text-gray-700 font-semibold rounded-lg hover:bg-gray-200 transition-colors">
                                Cancel
                            </button>
                            <button onClick={handleConfirm}
                                className={`px-4 py-2 font-semibold rounded-lg transition-colors ${confirmText.danger ? 'bg-red-600 text-white hover:bg-red-700' : 'bg-[#a3cf08] text-[#132d24] hover:bg-[#8fb507]'}`}>
                                {confirmText.button}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Temporary password, shown once */}
            {handover && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50" role="dialog" aria-modal="true" aria-label={handover.title}>
                    <div className="bg-white rounded-lg p-6 max-w-md w-full mx-4">
                        <h3 className="text-lg font-semibold text-gray-900 mb-2">{handover.title}</h3>
                        <p className="text-gray-600 mb-4">
                            Give this temporary password to <strong>{handover.email}</strong> privately. It is shown only now. They
                            must choose their own password when they sign in.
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
                            <button onClick={() => setHandover(null)}
                                className="px-4 py-2 bg-[#132d24] text-white font-semibold rounded-lg hover:bg-[#1a3d32]">
                                Done
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <div className="space-y-8">
                {/* Pending Requests Section */}
                <div>
                    <h2 className="text-xl font-semibold text-gray-900 mb-4">Pending Requests</h2>
                    {pendingRequests.length === 0 ? (
                        <div className="bg-white rounded-lg shadow p-6 text-center">
                            <h3 className="text-base font-medium text-gray-900 mb-1">No Pending Requests</h3>
                            <p className="text-gray-600">There are no membership requests waiting for approval.</p>
                        </div>
                    ) : (
                        <div className="bg-white rounded-lg shadow overflow-hidden divide-y divide-gray-200">
                            {pendingRequests.map(request => {
                                const role = requestRoles[request.id] ?? 'member';
                                return (
                                    <div key={request.id} className="p-4 sm:p-6 hover:bg-gray-50 transition-colors flex flex-wrap items-center justify-between gap-4">
                                        <div className="min-w-0">
                                            <h3 className="text-lg font-semibold text-gray-900">{displayName(request)}</h3>
                                            <p className="text-sm text-gray-500">{request.email}</p>
                                            <p className="text-xs text-gray-500 mt-1">
                                                Requested {new Date(request.created_at).toLocaleDateString()} at{' '}
                                                {new Date(request.created_at).toLocaleTimeString()}
                                            </p>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-3">
                                            <RoleSelect
                                                label={`Role for ${displayName(request)}`}
                                                value={role}
                                                onChange={r => setRequestRoles(prev => ({ ...prev, [request.id]: r }))}
                                            />
                                            <button
                                                onClick={() => teamId && run(request.id, () => teamService.approveMember(teamId, request.id, role), `${displayName(request)} joined the team as ${ROLE_LABELS[role]}.`)}
                                                disabled={busy === request.id}
                                                className="px-4 py-2 bg-[#a3cf08] text-[#132d24] font-semibold rounded-lg hover:bg-[#8fb507] transition-colors disabled:opacity-50"
                                            >
                                                Approve
                                            </button>
                                            <button
                                                onClick={() => teamId && run(request.id, () => teamService.rejectMember(teamId, request.id))}
                                                disabled={busy === request.id}
                                                className="px-4 py-2 bg-red-100 text-red-700 font-semibold rounded-lg hover:bg-red-200 transition-colors disabled:opacity-50"
                                            >
                                                Reject
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Active Team Members Section */}
                <div>
                    <h2 className="text-xl font-semibold text-gray-900 mb-4">Active Members ({activeMembers.length})</h2>
                    {activeMembers.length === 0 ? (
                        <div className="bg-white rounded-lg shadow p-8 text-center">
                            <p className="text-gray-600">No active team members.</p>
                        </div>
                    ) : (
                        memberTable(activeMembers, false)
                    )}
                </div>

                {/* Inactive Team Members Section */}
                {inactiveMembers.length > 0 && (
                    <div>
                        <h2 className="text-xl font-semibold text-gray-900 mb-4">Inactive Members ({inactiveMembers.length})</h2>
                        {memberTable(inactiveMembers, true)}
                    </div>
                )}

                {teamId && <RecentlyDeleted teamId={teamId} />}

                {/* What each role can do */}
                <div className="rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
                    <h2 className="text-base font-semibold text-gray-900 mb-3">Roles</h2>
                    <ul className="space-y-2 text-sm text-gray-600">
                        {ROLES.map(r => (
                            <li key={r} className="flex items-start gap-3">
                                <RoleBadge role={r} />
                                <span>{ROLE_DESCRIPTIONS[r]}.</span>
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
        </div>
    );
}
