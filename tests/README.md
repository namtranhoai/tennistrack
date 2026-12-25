# End-to-end tests (Playwright)

These tests drive the real app in a browser: the React frontend (Vite) talking to the
Fastify API in `server/`, backed by PostgreSQL.

## How it works

By default `npm test`:

1. Starts the API (`tests/setup/start-api.mjs`) against a **throwaway** PostgreSQL database
   given in `E2E_DATABASE_URL`. That database is **wiped and re-created** from
   `server/db/schema.sql` on every run, so its name must contain `test` or `e2e`.
2. Starts the Vite dev server on http://localhost:5173 (it proxies `/api` to the API on port 3001),
   and a production build on http://localhost:4173 for the offline tests (the service worker only exists there).
3. Runs `tests/setup/global-setup.ts`, which signs up a test admin, creates the team
   "E2E Team" with a second member and a pending join request, two players
   (Alex Nguyen, Binh Tran), a completed match and an in-progress match, and saves the
   signed-in session to `tests/.auth/user.json` (git-ignored).
4. Runs the specs. Most tests reuse that session, so they don't log in one by one
   (the API allows 10 logins a minute).

The test account only exists in the throwaway database. No real account or password is
needed, and none is stored in the repository.

## Running locally

One-time setup:

```bash
npm install
npm --prefix server install
npx playwright install chromium
```

Create an empty database for the tests (any PostgreSQL 14+), for example:

```bash
createdb tennistrack_e2e
# or with Docker:
docker run -d --name tt-e2e-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16
docker exec tt-e2e-db createdb -U postgres tennistrack_e2e
```

Then copy `.env.e2e.example` to `.env.e2e` (git-ignored) and set `E2E_DATABASE_URL`:

```bash
E2E_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/tennistrack_e2e
```

(Setting the variables in your shell works too; they win over `.env.e2e`.)

Run the tests:

```bash
npm test                 # all tests, headless, Chromium
npm run test:headed      # watch the browser
npm run test:ui          # Playwright UI mode
npm run test:report      # open the HTML report of the last run
npx playwright test tests/live-match.spec.ts   # one file
npx playwright test -g "logout"                # tests whose name matches
```

If the API or Vite is already running on ports 3001/5173, Playwright reuses it instead of
starting its own (except on CI). Stop your own `npm run dev` / API first if you want a fresh
database for the run.

## Settings (environment variables)

| Variable | Default | Meaning |
| --- | --- | --- |
| `E2E_DATABASE_URL` | (required in local mode) | Throwaway database, wiped on every run |
| `E2E_USER_EMAIL` | `e2e-admin@tennistrack.test` | Test admin account |
| `E2E_USER_PASSWORD` | a local-only default | Password for the seeded test accounts |
| `E2E_BASE_URL` | (unset) | Run against an app that is already running there; nothing is started or seeded, and `E2E_USER_EMAIL` / `E2E_USER_PASSWORD` must be a real account on it |
| `E2E_ALL_BROWSERS` | (unset) | Set to `1` to also run Firefox and WebKit (`npx playwright install firefox webkit`) |
| `E2E_CHROMIUM_PATH` | (unset) | Use an already-installed Chromium instead of Playwright's download |

Never point `E2E_DATABASE_URL` at the production database: it is dropped on every run.
The start script refuses any database whose name does not contain `test` or `e2e`.

`E2E_BASE_URL` mode does not reset anything, so tests that change data (live tracking
counters) change it on that app. Use a staging copy, not production.

## Test files

```
tests/
├── setup/
│   ├── env.ts             # reads the E2E_* variables (and .env.e2e)
│   ├── start-api.mjs      # resets the E2E database and starts the API
│   └── global-setup.ts    # seeds test data, saves the signed-in session
├── fixtures/auth.ts       # `authenticatedPage` fixture, login/logout helpers
├── helpers/selectors.ts   # shared selectors
├── auth.spec.ts           # login, bad login, logout, protected routes, signup page
├── team-management.spec.ts
├── player-management.spec.ts
├── match-management.spec.ts
├── tournament-logic.spec.ts  # draws, schedules and tables (no browser)
├── tournament-flow.spec.ts   # a whole tournament: sign up, draw, schedule, play, publish
└── live-match.spec.ts     # live tracking: open a match, select set and player, record events, save
```

## Writing new tests

```ts
import { test, expect } from './fixtures/auth';

test('my test', async ({ authenticatedPage: page }) => {
    await page.goto('/dashboard/players');
    await expect(page.getByText('Alex Nguyen')).toBeVisible();
});
```

- Use the seeded data from `tests/setup/global-setup.ts`; add to it there if a test needs more.
- For a signed-out browser, add `test.use({ storageState: { cookies: [], origins: [] } })`.
- Tests run in parallel against one database. Tests that change the same records should be in a
  `test.describe` with `test.describe.configure({ mode: 'serial' })`.

## Troubleshooting

- **`E2E_DATABASE_URL is not set`**: create `.env.e2e` as above.
- **`Refusing to wipe database ...`**: the database name must contain `test` or `e2e`.
- **`Executable doesn't exist`**: run `npx playwright install chromium`.
- **"Rate limit exceeded" on the login tests**: you ran the suite several times within a minute
  against an API you started yourself. Wait a minute, or let Playwright start the API.

Every pull request runs these tests on GitHub (`.github/workflows/ci.yml`), together with the type check,
lint, the API tests and a start of the Docker images. After a failed run its page has the report
(`playwright-report`) with screenshots and videos.

On Node 26, `npx playwright install chromium` does not finish with this Playwright version. Use Node 22 for that step:
`npx --package=node@22 -- node node_modules/@playwright/test/cli.js install chromium`.
