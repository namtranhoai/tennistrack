import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthProvider';
import ProtectedRoute from './components/auth/ProtectedRoute';
import MainLayout from './components/layout/MainLayout';
import HomePage from './pages/HomePage';
import SignUpPage from './pages/SignUpPage';
import LoginPage from './pages/LoginPage';
import ChooseTeamPage from './pages/ChooseTeamPage';
import WaitingForApprovalPage from './pages/WaitingForApprovalPage';
import TeamAdminPage from './pages/TeamAdminPage';
import DashboardPage from './pages/DashboardPage';
import PlayersListPage from './pages/PlayersListPage';
import PlayerDetailPage from './pages/PlayerDetailPage';
import MatchesListPage from './pages/MatchesListPage';
import MatchNewPage from './pages/MatchNewPage';
import MatchEditPage from './pages/MatchEditPage';
import MatchDetailPage from './pages/MatchDetailPage';
import MatchComparisonPage from './pages/MatchComparisonPage';
import PlayerComparisonPage from './pages/PlayerComparisonPage';
import LiveMatchesPage from './pages/LiveMatchesPage';
import LiveMatchControlPage from './pages/LiveMatchControlPage';
import RankingsPage from './pages/RankingsPage';
import QuickResultPage from './pages/QuickResultPage';
import TournamentsListPage from './pages/TournamentsListPage';
import TournamentNewPage from './pages/TournamentNewPage';
import TournamentDetailPage from './pages/TournamentDetailPage';
import PublicTournamentPage from './pages/PublicTournamentPage';

function App() {
    return (
        <AuthProvider>
            <Router>
                <Routes>
                    {/* Public routes */}
                    <Route path="/" element={<HomePage />} />
                    <Route path="/signup" element={<SignUpPage />} />
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/choose-team" element={<ChooseTeamPage />} />
                    <Route path="/waiting-for-approval" element={<WaitingForApprovalPage />} />
                    <Route path="/t/:token" element={<PublicTournamentPage />} />

                    {/* Protected routes */}
                    <Route path="/dashboard" element={<ProtectedRoute><MainLayout /></ProtectedRoute>}>
                        <Route index element={<DashboardPage />} />
                        <Route path="players" element={<PlayersListPage />} />
                        <Route path="players/:id" element={<PlayerDetailPage />} />
                        <Route path="compare" element={<PlayerComparisonPage />} />
                        <Route path="matches" element={<MatchesListPage />} />
                        <Route path="matches/new" element={<MatchNewPage />} />
                        <Route path="matches/quick" element={<QuickResultPage />} />
                        <Route path="rankings" element={<RankingsPage />} />
                        <Route path="tournaments" element={<TournamentsListPage />} />
                        <Route path="tournaments/new" element={<TournamentNewPage />} />
                        <Route path="tournaments/:id" element={<TournamentDetailPage />} />
                        <Route path="matches/:id/edit" element={<MatchEditPage />} />
                        <Route path="matches/:id" element={<MatchDetailPage />} />
                        <Route path="matches/:id/compare" element={<MatchComparisonPage />} />
                        <Route path="live" element={<LiveMatchesPage />} />
                        <Route path="live/:matchId" element={<LiveMatchControlPage />} />
                        <Route path="team/admin" element={<TeamAdminPage />} />
                    </Route>

                    {/* Redirect unknown routes to home */}
                    <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
            </Router>
        </AuthProvider>
    );
}

export default App;
