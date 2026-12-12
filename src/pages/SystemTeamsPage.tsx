import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Search, Users } from 'lucide-react';
import { listTeams, type SystemTeam } from '../services/systemService';

function fmtDate(v: string | null) {
    return v ? new Date(v).toLocaleDateString() : '–';
}

/** System admin: every team in the system, with people and data counts. */
export default function SystemTeamsPage() {
    const { data: teams = [], isLoading, error } = useQuery({ queryKey: ['system-teams'], queryFn: listTeams });
    const [q, setQ] = useState('');

    const shown = useMemo(() => {
        const needle = q.trim().toLowerCase();
        return needle
            ? teams.filter(t => t.name.toLowerCase().includes(needle) || (t.created_by_email ?? '').toLowerCase().includes(needle))
            : teams;
    }, [teams, q]);

    const totals = useMemo(
        () => teams.reduce((acc, t) => ({ members: acc.members + t.members, pending: acc.pending + t.pending }), { members: 0, pending: 0 }),
        [teams]
    );

    const warnings = (t: SystemTeam) => [
        ...(t.admins === 0 ? ['No active admin'] : []),
        ...(t.pending > 0 ? [`${t.pending} waiting for approval`] : []),
    ];

    return (
        <div>
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Teams</h1>
                    <p className="text-gray-600">
                        {teams.length} teams, {totals.members} active members
                        {totals.pending ? `, ${totals.pending} join requests waiting` : ''}
                    </p>
                </div>
                <label className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <input
                        type="search"
                        aria-label="Search teams"
                        value={q}
                        onChange={e => setQ(e.target.value)}
                        placeholder="Search teams"
                        className="pl-9 pr-3 py-2 w-64 max-w-full border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#a3cf08] focus:border-transparent"
                    />
                </label>
            </div>

            {error && (
                <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-6">
                    {(error as Error).message}
                </div>
            )}

            {isLoading ? (
                <div className="text-center py-12 text-gray-600">Loading teams…</div>
            ) : shown.length === 0 ? (
                <div className="bg-white rounded-lg shadow p-8 text-center text-gray-600">No teams found.</div>
            ) : (
                <div className="bg-white rounded-lg shadow overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200">
                        <thead className="bg-gray-50">
                            <tr className="text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                                <th className="px-4 sm:px-6 py-3">Team</th>
                                <th className="px-4 py-3 text-right">Members</th>
                                <th className="hidden md:table-cell px-4 py-3 text-right">Players</th>
                                <th className="hidden md:table-cell px-4 py-3 text-right">Matches</th>
                                <th className="hidden lg:table-cell px-4 py-3 text-right">Events</th>
                                <th className="hidden lg:table-cell px-4 py-3">Last activity</th>
                                <th className="px-4 sm:px-6 py-3 text-right">Manage</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                            {shown.map(t => (
                                <tr key={t.id} data-testid="system-team" className="hover:bg-gray-50">
                                    <td className="px-4 sm:px-6 py-4">
                                        <Link to={`/system/teams/${t.id}`} className="font-semibold text-gray-900 hover:underline">
                                            {t.name}
                                        </Link>
                                        <div className="text-xs text-gray-500">
                                            Created {fmtDate(t.created_at)}
                                            {t.created_by_email ? ` by ${t.created_by_email}` : ''}
                                        </div>
                                        {warnings(t).length > 0 && (
                                            <div className="mt-1 flex flex-wrap gap-1">
                                                {warnings(t).map(w => (
                                                    <span key={w} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded bg-amber-100 text-amber-800">
                                                        <AlertTriangle className="h-3 w-3" /> {w}
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </td>
                                    <td className="px-4 py-4 text-right text-sm text-gray-900 whitespace-nowrap">
                                        {t.members}
                                        <div className="text-xs text-gray-500">
                                            {t.admins} admin{t.admins === 1 ? '' : 's'}
                                            {t.inactive ? `, ${t.inactive} inactive` : ''}
                                        </div>
                                    </td>
                                    <td className="hidden md:table-cell px-4 py-4 text-right text-sm text-gray-700">{t.players}</td>
                                    <td className="hidden md:table-cell px-4 py-4 text-right text-sm text-gray-700">{t.matches}</td>
                                    <td className="hidden lg:table-cell px-4 py-4 text-right text-sm text-gray-700">{t.tournaments}</td>
                                    <td className="hidden lg:table-cell px-4 py-4 text-sm text-gray-500">{fmtDate(t.last_activity_at)}</td>
                                    <td className="px-4 sm:px-6 py-4 text-right text-sm whitespace-nowrap">
                                        <Link to={`/system/teams/${t.id}`} className="inline-flex items-center gap-1 font-semibold text-[#132d24] hover:underline">
                                            <Users className="h-4 w-4" /> Members
                                        </Link>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
