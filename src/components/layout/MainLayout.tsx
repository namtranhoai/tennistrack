import { tr } from '@/lib/i18n';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Users, Trophy, Menu, X, GitCompare, LogOut, Settings, KeyRound, Radio, Medal, Swords, Plus, Activity, ShieldCheck, Bell, UserCircle, CalendarDays, Wallet } from 'lucide-react';
import { Suspense, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import PageLoader from './PageLoader';
import ConnectionStatus from './ConnectionStatus';
import { LanguageSelect } from './LanguageSelect';
import { useTeamRole } from '@/hooks/useTeamRole';
import { useActivityAccess } from '@/hooks/useActivityAccess';
import { useSystemAccess } from '@/hooks/useSystemAccess';
import { NotificationBell } from '@/components/notifications/NotificationBell';

const navigation = [
    { name: tr('Dashboard'), href: '/dashboard', icon: LayoutDashboard },
    { name: tr('My Profile'), href: '/dashboard/me', icon: UserCircle },
    { name: tr('Rankings'), href: '/dashboard/rankings', icon: Medal },
    { name: tr('Sessions'), href: '/dashboard/sessions', icon: CalendarDays },
    { name: tr('Club fund'), href: '/dashboard/fund', icon: Wallet },
    { name: tr('Tournaments'), href: '/dashboard/tournaments', icon: Swords },
    { name: tr('Matches'), href: '/dashboard/matches', icon: Trophy },
    { name: tr('Players'), href: '/dashboard/players', icon: Users },
    { name: tr('Live Tracking'), href: '/dashboard/live', icon: Radio },
    { name: tr('Compare Players'), href: '/dashboard/compare', icon: GitCompare },
];

/** The phone bottom bar: the four places used courtside, plus the main action. */
const bottomTabs = [
    { name: tr('Home'), href: '/dashboard', icon: LayoutDashboard },
    { name: tr('Rankings'), href: '/dashboard/rankings', icon: Medal },
    { name: tr('Result'), href: '/dashboard/matches/quick', icon: Plus, primary: true },
    { name: tr('Events##tournaments'), href: '/dashboard/tournaments', icon: Swords },
];

function isActivePath(pathname: string, href: string) {
    if (href === '/dashboard') return pathname === href;
    if (href === '/dashboard/matches') return pathname.startsWith(href) && !pathname.startsWith('/dashboard/matches/quick');
    return pathname === href || pathname.startsWith(href + '/');
}

export default function MainLayout() {
    // Closed by default: on phones the drawer must not cover the page on load.
    // On large screens the sidebar is always visible regardless of this flag.
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const location = useLocation();
    const navigate = useNavigate();
    const { user, profile, teamMembership, signOut } = useAuth();
    const { isAdmin, canEdit, role } = useTeamRole();
    // Viewers only read: no "enter a result" shortcuts for them.
    const tabs = canEdit ? bottomTabs : bottomTabs.filter(t => !t.primary);
    const activityAccess = useActivityAccess();
    const { isSystemAdmin } = useSystemAccess();

    // Close the drawer after navigating and scroll the new page to the top
    useEffect(() => {
        setIsSidebarOpen(false);
        window.scrollTo({ top: 0 });
    }, [location.pathname]);

    // Escape closes the drawer
    useEffect(() => {
        if (!isSidebarOpen) return;
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setIsSidebarOpen(false);
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isSidebarOpen]);

    const handleSignOut = async () => {
        try {
            await signOut();
        } catch (err) {
            alert((err as Error).message);
            return;
        }
        navigate('/login');
    };

    const navItems = [
        ...navigation,
        ...(isAdmin ? [{ name: tr('Team Admin'), href: '/dashboard/team/admin', icon: Settings }] : []),
        ...(activityAccess.data?.allowed ? [{ name: tr('Activity'), href: '/dashboard/activity', icon: Activity }] : []),
        ...(isSystemAdmin ? [{ name: tr('System Admin'), href: '/system', icon: ShieldCheck }] : []),
    ];

    return (
        <div className="min-h-screen bg-gray-50 flex">
            {/* Backdrop (phones only) */}
            <div
                aria-hidden
                onClick={() => setIsSidebarOpen(false)}
                className={cn(
                    'print:hidden fixed inset-0 z-40 bg-black/40 transition-opacity lg:hidden',
                    isSidebarOpen ? 'opacity-100' : 'pointer-events-none opacity-0'
                )}
            />

            {/* Sidebar */}
            <aside
                className={cn(
                    'print:hidden fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] bg-white border-r border-gray-200 transform transition-transform duration-200 ease-in-out lg:w-64 lg:translate-x-0 lg:sticky lg:top-0 lg:h-screen flex flex-col shadow-xl lg:shadow-none',
                    isSidebarOpen ? 'translate-x-0' : '-translate-x-full'
                )}
            >
                <div className="flex items-center justify-center h-16 px-6 border-b border-gray-200 relative">
                    <Link to="/dashboard"><img src="/logo.png" alt={tr('TennisCoach')} className="h-12" /></Link>
                    <div className="hidden lg:block absolute right-3">
                        <NotificationBell align="left" />
                    </div>
                    <button
                        onClick={() => setIsSidebarOpen(false)}
                        aria-label={tr('Close menu')}
                        className="lg:hidden p-2 rounded-md hover:bg-gray-100 absolute right-3"
                    >
                        <X className="w-6 h-6 text-gray-500" />
                    </button>
                </div>
                <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
                    {canEdit && <Link
                        to="/dashboard/matches/quick"
                        className="mb-3 flex items-center justify-center gap-2 rounded-lg bg-[#a3cf08] px-4 py-3 text-sm font-semibold text-[#132d24] hover:bg-[#b5e01a] transition-colors"
                    >
                        <Plus className="h-5 w-5" /> {tr('Enter a result')}
                    </Link>}
                    {navItems.map(item => {
                        const isActive = isActivePath(location.pathname, item.href);
                        return (
                            <Link
                                key={item.name}
                                to={item.href}
                                aria-current={isActive ? 'page' : undefined}
                                className={cn(
                                    'flex items-center px-4 py-3 text-sm font-medium rounded-lg transition-colors',
                                    isActive
                                        ? 'bg-[#132d24] text-white'
                                        : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
                                )}
                            >
                                <item.icon className={cn('w-5 h-5 mr-3', isActive ? 'text-[#a3cf08]' : 'text-gray-400')} />
                                {item.name}
                            </Link>
                        );
                    })}
                </nav>

                {/* User Profile Section */}
                <div className="border-t border-gray-200 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                    <div className="mb-3 flex items-center gap-3">
                        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#132d24] text-sm font-bold text-[#a3cf08]">
                            {(profile?.full_name || user?.email || 'U').trim().charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                            <p className="text-sm font-semibold text-gray-900 truncate">
                                {profile?.full_name || user?.email || tr('User')}
                                {isAdmin && (
                                    <span className="ml-2 align-middle px-1.5 py-0.5 text-[10px] font-semibold bg-[#a3cf08] text-[#132d24] rounded">
                                        {tr('Admin')}
                                    </span>
                                )}
                                {role === 'viewer' && (
                                    <span className="ml-2 align-middle px-1.5 py-0.5 text-[10px] font-semibold bg-gray-200 text-gray-700 rounded">
                                        {tr('Viewer')}
                                    </span>
                                )}
                            </p>
                            <p className="text-xs text-gray-500 truncate">{teamMembership?.teams?.name || tr('No Team')}</p>
                        </div>
                    </div>
                    <LanguageSelect className="mb-1 w-full justify-center text-gray-700" />
                    <Link
                        to="/dashboard/settings/notifications"
                        className="mb-1 w-full flex items-center justify-center px-4 py-2 text-sm font-medium text-gray-700 rounded-lg hover:bg-gray-100 transition-colors"
                    >
                        <Bell className="w-4 h-4 mr-2" />
                        {tr('Notifications')}
                    </Link>
                    <Link
                        to="/change-password"
                        className="mb-2 w-full flex items-center justify-center px-4 py-2 text-sm font-medium text-gray-700 rounded-lg hover:bg-gray-100 transition-colors"
                    >
                        <KeyRound className="w-4 h-4 mr-2" />
                        {tr('Change password')}
                    </Link>
                    <button
                        onClick={handleSignOut}
                        className="w-full flex items-center justify-center px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors"
                    >
                        <LogOut className="w-4 h-4 mr-2" />
                        {tr('Sign Out')}
                    </button>
                </div>
            </aside>

            {/* Main Content */}
            <div className="flex-1 flex flex-col min-w-0">
                <header className="sticky top-0 z-30 bg-[#132d24] text-white lg:hidden print:hidden pt-[env(safe-area-inset-top)]">
                    <div className="flex items-center justify-between h-14 px-2">
                        <button
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label={tr('Open menu')}
                            className="p-2 rounded-md hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-[#a3cf08]"
                        >
                            <Menu className="w-6 h-6" />
                        </button>
                        <Link to="/dashboard" className="min-w-0 px-2 text-center">
                            <p className="truncate text-sm font-semibold">{teamMembership?.teams?.name || tr('TennisTrack')}</p>
                        </Link>
                        <NotificationBell variant="dark" />
                    </div>
                </header>

                <ConnectionStatus />

                <main
                    id="main-scroll"
                    className="flex-1 p-4 pb-28 sm:p-6 sm:pb-28 lg:p-8 print:overflow-visible print:p-0"
                >
                    <Suspense fallback={<PageLoader />}>
                        <Outlet />
                    </Suspense>
                </main>
            </div>

            {/* Bottom tab bar (phones / tablets) */}
            <nav
                aria-label={tr('Main')}
                className="print:hidden fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white/95 backdrop-blur lg:hidden pb-[env(safe-area-inset-bottom)]"
            >
                <div className={cn('mx-auto grid max-w-lg', tabs.length === 4 ? 'grid-cols-5' : 'grid-cols-4')}>
                    {tabs.map(tab => {
                        const active = isActivePath(location.pathname, tab.href);
                        if (tab.primary) {
                            return (
                                <Link key={tab.name} to={tab.href} className="flex flex-col items-center justify-center py-1.5" aria-label={tr('Enter a result')}>
                                    <span className={cn(
                                        'grid h-11 w-11 place-items-center rounded-full shadow-md transition-transform active:scale-95',
                                        active ? 'bg-[#132d24] text-[#a3cf08]' : 'bg-[#a3cf08] text-[#132d24]'
                                    )}>
                                        <tab.icon className="h-6 w-6" strokeWidth={2.5} />
                                    </span>
                                </Link>
                            );
                        }
                        return (
                            <Link
                                key={tab.name}
                                to={tab.href}
                                aria-current={active ? 'page' : undefined}
                                className={cn(
                                    'flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium',
                                    active ? 'text-[#132d24]' : 'text-gray-500'
                                )}
                            >
                                <tab.icon className={cn('h-6 w-6', active && 'text-[#132d24]')} strokeWidth={active ? 2.4 : 1.8} />
                                {tab.name}
                            </Link>
                        );
                    })}
                    <button
                        onClick={() => setIsSidebarOpen(true)}
                        className="flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium text-gray-500"
                    >
                        <Menu className="h-6 w-6" strokeWidth={1.8} />
                        {tr('More')}
                    </button>
                </div>
            </nav>
        </div>
    );
}
