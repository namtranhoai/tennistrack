import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthProvider';
import ProtectedRoute from './components/auth/ProtectedRoute';
import EditorRoute from './components/auth/EditorRoute';
import PageLoader from './components/layout/PageLoader';
import MainLayout from './components/layout/MainLayout';
import SystemLayout from './components/layout/SystemLayout';
import HomePage from './pages/HomePage';
import SignUpPage from './pages/SignUpPage';
import LoginPage from './pages/LoginPage';
import ActivityTracker from './components/activity/ActivityTracker';

// Pages behind sign-in are split into their own chunks and loaded on first visit.
const ChooseTeamPage = lazy(() => import('./pages/ChooseTeamPage'));
const WaitingForApprovalPage = lazy(() => import('./pages/WaitingForApprovalPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const ChangePasswordPage = lazy(() => import('./pages/ChangePasswordPage'));
const TeamAdminPage = lazy(() => import('./pages/TeamAdminPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const PlayersListPage = lazy(() => import('./pages/PlayersListPage'));
const PlayerDetailPage = lazy(() => import('./pages/PlayerDetailPage'));
const MatchesListPage = lazy(() => import('./pages/MatchesListPage'));
const MatchNewPage = lazy(() => import('./pages/MatchNewPage'));
const MatchEditPage = lazy(() => import('./pages/MatchEditPage'));
const MatchDetailPage = lazy(() => import('./pages/MatchDetailPage'));
const MatchComparisonPage = lazy(() => import('./pages/MatchComparisonPage'));
const PlayerComparisonPage = lazy(() => import('./pages/PlayerComparisonPage'));
const LiveMatchesPage = lazy(() => import('./pages/LiveMatchesPage'));
const LiveMatchControlPage = lazy(() => import('./pages/LiveMatchControlPage'));
const RankingsPage = lazy(() => import('./pages/RankingsPage'));
const QuickResultPage = lazy(() => import('./pages/QuickResultPage'));
const TournamentsListPage = lazy(() => import('./pages/TournamentsListPage'));
const SessionsPage = lazy(() => import('./pages/SessionsPage'));
const FundPage = lazy(() => import('./pages/FundPage'));
const TournamentNewPage = lazy(() => import('./pages/TournamentNewPage'));
const TournamentQuickPage = lazy(() => import('./pages/TournamentQuickPage'));
const TournamentDetailPage = lazy(() => import('./pages/TournamentDetailPage'));
const ActivityPage = lazy(() => import('./pages/ActivityPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const NotificationSettingsPage = lazy(() => import('./pages/NotificationSettingsPage'));
const SystemTeamsPage = lazy(() => import('./pages/SystemTeamsPage'));
const SystemAccountsPage = lazy(() => import('./pages/SystemAccountsPage'));
const PublicTournamentPage = lazy(() => import('./pages/PublicTournamentPage'));
const EntryPage = lazy(() => import('./pages/EntryPage'));
const PublicPlayerPage = lazy(() => import('./pages/PublicPlayerPage'));
const MyProfilePage = lazy(() => import('./pages/MyProfilePage'));

function App() {
    return (
        <AuthProvider>
            <Router>
                <ActivityTracker />
                <Suspense fallback={<PageLoader fullScreen />}>
                    <Routes>
                        {/* Public routes */}
                        <Route path="/" element={<HomePage />} />
                        <Route path="/signup" element={<SignUpPage />} />
                        <Route path="/login" element={<LoginPage />} />
                        <Route path="/choose-team" element={<ChooseTeamPage />} />
                        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                        <Route path="/reset-password" element={<ResetPasswordPage />} />
                        <Route path="/change-password" element={<ChangePasswordPage />} />
                        <Route path="/waiting-for-approval" element={<WaitingForApprovalPage />} />
                        <Route path="/t/:token" element={<PublicTournamentPage />} />
                        <Route path="/entry/:token" element={<EntryPage />} />
                        <Route path="/p/:token" element={<PublicPlayerPage />} />

                        {/* Protected routes */}
                        <Route path="/dashboard" element={<ProtectedRoute><MainLayout /></ProtectedRoute>}>
                            <Route index element={<DashboardPage />} />
                            <Route path="players" element={<PlayersListPage />} />
                            <Route path="players/:id" element={<PlayerDetailPage />} />
                            <Route path="me" element={<MyProfilePage />} />
                            <Route path="compare" element={<PlayerComparisonPage />} />
                            <Route path="matches" element={<MatchesListPage />} />
                            <Route path="matches/new" element={<EditorRoute><MatchNewPage /></EditorRoute>} />
                            <Route path="matches/quick" element={<EditorRoute><QuickResultPage /></EditorRoute>} />
                            <Route path="rankings" element={<RankingsPage />} />
                            <Route path="sessions" element={<SessionsPage />} />
                            <Route path="fund" element={<FundPage />} />
                            <Route path="tournaments" element={<TournamentsListPage />} />
                            <Route path="tournaments/new" element={<EditorRoute><TournamentNewPage /></EditorRoute>} />
                            <Route path="tournaments/new/quick" element={<EditorRoute><TournamentQuickPage /></EditorRoute>} />
                            <Route path="tournaments/:id" element={<TournamentDetailPage />} />
                            <Route path="matches/:id/edit" element={<EditorRoute><MatchEditPage /></EditorRoute>} />
                            <Route path="matches/:id" element={<MatchDetailPage />} />
                            <Route path="matches/:id/compare" element={<MatchComparisonPage />} />
                            <Route path="live" element={<LiveMatchesPage />} />
                            <Route path="live/:matchId" element={<EditorRoute><LiveMatchControlPage /></EditorRoute>} />
                            <Route path="team/admin" element={<TeamAdminPage />} />
                            <Route path="activity" element={<ActivityPage />} />
                            <Route path="notifications" element={<NotificationsPage />} />
                            <Route path="settings/notifications" element={<NotificationSettingsPage />} />
                        </Route>

                        {/* System admin console (SYSTEM_ADMIN_EMAILS): works without a team */}
                        <Route path="/system" element={<ProtectedRoute allowNoTeam><SystemLayout /></ProtectedRoute>}>
                            <Route index element={<SystemTeamsPage />} />
                            <Route path="accounts" element={<SystemAccountsPage />} />
                            <Route path="teams/:teamId" element={<TeamAdminPage />} />
                        </Route>

                        {/* Redirect unknown routes to home */}
                        <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                </Suspense>
            </Router>
        </AuthProvider>
    );
}

export default App;
