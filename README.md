# Tennis Tracking App

A comprehensive React application for tracking tennis match statistics, player performance, and team management. Built with Vite, TypeScript, Tailwind CSS, a Node (Fastify) API and PostgreSQL.

## 🎾 Features

### Team Management
- **Multi-Team Support**: Create or join teams with approval-based membership
- **Team Admin Dashboard**: Manage team members and approve/reject join requests
- **Data Isolation**: Each team's data is completely isolated and secure
- **Single Team Per User**: Users can only belong to one team at a time

### Player Management
- **Player Profiles**: Comprehensive player information including gender, birth date, dominant hand, backhand type, and skill level
- **Custom Avatars**: Upload and manage player profile pictures
- **Player Statistics**: Track detailed performance metrics across all matches
- **Player Comparison**: Compare two players head-to-head with visual charts

### Match Management
- **Singles & Doubles Support**: Full support for both match formats
- **Match Status Tracking**: Track matches through `scheduled`, `in_progress`, and `completed` states
- **Timestamp Tracking**: Record `started_at` and `completed_at` times for matches
- **Enhanced Opponent Selection**: Select opponents from your player database or enter manual names
- **Individual Player Tracking**: Track each participant individually in doubles matches
- **Set-by-Set Scoring**: Record detailed scores for each set including tiebreaks

### Live Match Tracking
- **Real-Time Event Recording**: Track match events as they happen during live matches
- **Event Tap Bar**: Quick-tap interface for recording:
  - Forehand/Backhand Winners
  - Forehand/Backhand Unforced Errors
  - Aces & Double Faults
  - Net Errors
  - Long Rallies Won/Lost
  - Volley Winners/Errors
- **Player Context Display**: Shows player avatar, name, and current set number
- **Auto-Save**: Automatically saves stats when switching between players
- **Live Indicator**: Visual "LIVE" badge with animation
- **Summary Totals**: Real-time display of total winners and errors

### Detailed Statistics
- **Technical Stats**: Serve percentages, aces, double faults, winners, errors, net play
- **Tactical Stats**: Break points, deuce games, shot placement, court positioning
- **Physical & Mental Stats**: Speed, recovery, fatigue, confidence, focus, tactical adjustment
- **Set-Level Granularity**: All statistics tracked per set for detailed analysis

### Dashboard & Analytics
- **Activity Feed**: Recent matches and player activities
- **Performance Charts**: Visual representation of player statistics using Recharts
- **Head-to-Head Records**: Compare player matchups and historical performance
- **Match History**: Complete match records with filtering and search

### Authentication & Security
- **Auth**: Email/password sign-in with an http-only session cookie (bcrypt hashes)
- **Protected Routes**: Role-based access control
- **Team-Based Data Access**: Users can only access their team's data
- **Approval Workflow**: Team admins control who can join their team

## 🎨 Design & Branding

- **Custom Color Scheme**: Green-based palette (`#132d24`, `#a3cf08`, `#fbfbfb`)
- **Modern UI**: Clean, responsive design with Tailwind CSS
- **Mobile-Friendly**: Touch-optimized controls for live tracking
- **Custom Logo**: Branded logo and favicon
- **Lucide Icons**: Modern icon set throughout the application

## 📋 Prerequisites

- Node.js (v20 or later)
- PostgreSQL 13+ with `server/db/schema.sql` applied
- Modern web browser

## 🚀 Setup

1. **Install Dependencies**

   ```bash
   npm install
   ```

2. **Database and API**

   ```bash
   psql "$DATABASE_URL" -f server/db/schema.sql
   cd server && npm install
   DATABASE_URL=postgresql://... JWT_SECRET=<random 32+ chars> COOKIE_SECURE=false npm run dev
   ```

3. **Run the frontend** (in another terminal, from the repo root)

   ```bash
   npm run dev
   ```

   The app will be available at `http://localhost:5173`. Vite forwards `/api` and `/uploads` to the API on port 3001.

## 🧪 End-to-end tests

Playwright tests live in `tests/`. They start the API against a throwaway PostgreSQL
database and seed their own test data, so no real account is needed:

```bash
npx playwright install chromium
cp .env.e2e.example .env.e2e   # set E2E_DATABASE_URL to an empty test database
npm test
```

See [tests/README.md](tests/README.md) for details.

## 📦 Deployment (own server)

See [DEPLOY.md](DEPLOY.md): Docker Compose (web + API) behind nginx-proxy-manager and Cloudflare Tunnel for `tennistrack.namtran.ca`,
and `server/scripts/import-from-supabase.sh` to copy existing data (users keep their passwords).

## 📁 Project Structure

```
src/
├── components/          # Reusable UI components
│   ├── live/           # Live match tracking components
│   │   ├── EventTapBar.tsx
│   │   ├── PlayerTrackingTab.tsx
│   │   ├── SPInputPanel.tsx
│   │   ├── SetManagementTab.tsx
│   │   └── ...
│   ├── layout/         # Layout components (Header, Footer)
│   └── ui/             # Shared UI components
├── hooks/              # Custom React hooks
│   ├── usePlayers.ts
│   ├── useMatches.ts
│   ├── useLiveMatch.ts
│   ├── useTeamId.ts
│   └── ...
├── pages/              # Application pages
│   ├── DashboardPage.tsx
│   ├── PlayersListPage.tsx
│   ├── MatchesListPage.tsx
│   ├── LiveMatchControlPage.tsx
│   ├── TeamAdminPage.tsx
│   └── ...
├── services/           # API services
│   └── teamService.ts
├── lib/                # Utilities and configuration
│   └── db.ts            # API data client
├── types/              # TypeScript type definitions
│   ├── db.ts           # Database types
│   ├── app.ts          # Application types
│   └── live.ts         # Live tracking types
└── contexts/           # React contexts
    └── AuthContext.tsx
```

## 🛠️ Tech Stack

- **Frontend**: React 18, TypeScript, Vite
- **Styling**: Tailwind CSS, Lucide React (Icons)
- **State Management**: React Query (@tanstack/react-query)
- **Forms**: React Hook Form
- **Charts**: Recharts
- **Routing**: React Router v6
- **Backend**: Node.js API (`server/`, Fastify) + PostgreSQL; access rules per team in `server/src/policies.ts`
- **Date Handling**: date-fns

## 🔑 Key Database Tables

- `teams`: Team information and ownership
- `team_members`: Team membership with approval status
- `profiles`: User profiles
- `players`: Player information and profiles
- `matches`: Match records with status and timestamps
- `match_players`: Player participation in matches (supports singles/doubles)
- `sets`: Set-level scores and information
- `set_player_tech_stats`: Technical statistics per set per player
- `set_player_tactical_stats`: Tactical statistics per set per player
- `set_player_physical_mental_stats`: Physical and mental ratings per set per player

## 📝 Recent Updates

### Version 0.0.1 (Current)

- ✅ **Team Management System**: Multi-team support with approval workflow
- ✅ **Live Match Tracking**: Real-time event recording with touch-optimized UI
- ✅ **Match Status Tracking**: Track match lifecycle (scheduled → in_progress → completed)
- ✅ **Enhanced Opponent Selection**: Select from player database or manual entry
- ✅ **Doubles Match Support**: Individual tracking for all players in doubles
- ✅ **Player Context in Live Tracking**: Display player info and set number during live tracking
- ✅ **Data Isolation**: Team-based data filtering across all hooks and services
- ✅ **UI/UX Improvements**: New branding, responsive design, mobile optimization
- ✅ **Bug Fixes**: Resolved TypeScript errors, fixed routing issues, improved error handling

## 📄 License

This project is private and proprietary.

## 🤝 Contributing

This is a private project. For questions or issues, please contact the development team.

## Elo rankings & quick results

- **Setup:** the tables (`rating_history`, `team_elo_settings`) and `replace_team_rating_history` are in `server/db/schema.sql`. Open **Rankings → Recalculate** once to rate existing completed matches.
- **How it works:** the app rebuilds the team's whole rating history (in date order) after any completed, edited or deleted match, so old edits stay consistent. Engine: `src/lib/elo.ts`.
- **Default rules (editable per team by admins, Rankings → Elo rules):** start 1000; K 32/20/12 (<10 / <30 / 30+ matches); gains ×0.75 from 1300 Elo; loser loses 40%; doubles use pair average and ×0.65; first match of a pair ×1.15; after 21 inactive days −0.5%/week; floor 900. Guests typed by name count as 1000 and are not rated.
- **Tiers:** Gold = top 20%, Silver = 21–60%, Bronze = rest of ranked players. `±7d` = rating change over the last 7 days, decay included.
- **Quick Result** (`/dashboard/matches/quick`): singles/doubles, sides, winner, score, date, venue, with an Elo preview before saving.

## Tournaments (round robin)

- **Setup:** `tournaments`, `tournament_pairs`, the tournament columns on `matches` and `get_public_tournament(token)` (used by the public page) are in `server/db/schema.sql`.
- **Create** (`/dashboard/tournaments/new`): name, date, venue, courts, first match time, minutes per match, scoring (1 set / best of 3, 6 or 4 games, no-ad, match tiebreak), fixed pairs (team players or guests). Then either **Generate round robin** (circle method, one pair rests per round when the count is odd, ordered so pairs rarely play twice in a row) or **Paste schedule** to read a hand-written schedule (rounds, match numbers, times, "A & B — C & D" lines; names matching team players are linked). Everything stays editable, with warnings for missing/duplicate pairings and back-to-back games.
- **Run it** (`/dashboard/tournaments/:id`): tap a match to enter the score (winner is read from the score; choose it by hand for retirements), change time or court, or remove a result. Each match is a normal row in `matches`, so Elo, stats and match pages update automatically.
- **Standings:** points (wins × points per win), then head-to-head among the tied pairs, set difference, game difference, games won, pair number. A match tiebreak counts as one set and 1-0 in games. Logic: `src/lib/tournament.ts`.
- **Share:** "Create public link" gives `/t/<token>`, a read-only page (no login) with schedule and standings that refreshes every 30 s; turning the link off invalidates it. "Copy as text" makes a chat-ready schedule with scores; "Print / PDF" prints standings and schedule.
