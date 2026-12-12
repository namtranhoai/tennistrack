import { Suspense } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { ArrowLeft, LogOut, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useSystemAccess } from '@/hooks/useSystemAccess';
import PageLoader from './PageLoader';

/**
 * Shell of the system admin console. Works without a team, so a system admin
 * who is not in any team can still use it.
 */
export default function SystemLayout() {
    const { user, teamMembership, signOut } = useAuth();
    const { isSystemAdmin, loading } = useSystemAccess();
    const navigate = useNavigate();
    const inTeam = teamMembership?.status === 'approved';

    const tab = ({ isActive }: { isActive: boolean }) =>
        cn('px-3 py-2 rounded-md text-sm font-medium', isActive ? 'bg-white/15 text-white' : 'text-white/75 hover:text-white hover:bg-white/10');

    return (
        <div className="min-h-screen bg-gray-50">
            <header className="sticky top-0 z-30 bg-[#132d24] text-white pt-[env(safe-area-inset-top)]">
                <div className="max-w-7xl mx-auto flex flex-wrap items-center gap-2 px-3 sm:px-6 py-2">
                    <Link to="/system" className="flex items-center gap-2 font-semibold mr-2">
                        <ShieldCheck className="h-5 w-5 text-[#a3cf08]" /> System Admin
                    </Link>
                    <nav className="flex items-center gap-1">
                        <NavLink to="/system" end className={tab}>Teams</NavLink>
                        <NavLink to="/system/accounts" className={tab}>Accounts</NavLink>
                        {inTeam && <NavLink to="/dashboard/activity" className={tab}>Activity</NavLink>}
                    </nav>
                    <div className="ml-auto flex items-center gap-1">
                        <span className="hidden md:inline text-xs text-white/60 mr-2">{user?.email}</span>
                        {inTeam && (
                            <Link to="/dashboard" className="inline-flex items-center gap-1 px-3 py-2 rounded-md text-sm text-white/80 hover:bg-white/10">
                                <ArrowLeft className="h-4 w-4" /> <span className="hidden sm:inline">Back to app</span>
                            </Link>
                        )}
                        <button
                            onClick={async () => {
                                await signOut();
                                navigate('/login');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-md text-sm text-white/80 hover:bg-white/10"
                        >
                            <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Sign out</span>
                        </button>
                    </div>
                </div>
            </header>
            <main className="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-8">
                {loading ? (
                    <PageLoader />
                ) : !isSystemAdmin ? (
                    <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 px-4 py-3 rounded-lg">
                        Only system admins can open this page. System admins are set with SYSTEM_ADMIN_EMAILS on the server.
                    </div>
                ) : (
                    <Suspense fallback={<PageLoader />}>
                        <Outlet />
                    </Suspense>
                )}
            </main>
        </div>
    );
}
