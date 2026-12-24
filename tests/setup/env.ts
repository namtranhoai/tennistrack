/**
 * Settings for the E2E tests, read from environment variables (or a .env.e2e file,
 * see .env.e2e.example). Nothing secret is stored in the repository.
 *
 * By default the tests start their own API (server/) against a throwaway PostgreSQL
 * database (E2E_DATABASE_URL) and seed a test account there, so the defaults below
 * only ever exist in that local test database.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Load .env.e2e if present (simple KEY=VALUE lines); real env vars win.
const envFile = path.resolve(HERE, '..', '..', '.env.e2e');
if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
}

/** When set, tests run against an app that is already running there (no servers are started, no data is seeded). */
export const EXTERNAL_BASE_URL = process.env.E2E_BASE_URL || '';
export const BASE_URL = EXTERNAL_BASE_URL || 'http://localhost:5173';
/** The built app (vite preview), for what only exists there: the service worker. */
export const BUILT_BASE_URL = 'http://localhost:4173';

export const TEST_USER = {
    email: process.env.E2E_USER_EMAIL || 'e2e-admin@tennistrack.test',
    password: process.env.E2E_USER_PASSWORD || 'e2e-local-only',
    fullName: 'E2E Admin',
};

/** Signed-in browser state written by global-setup.ts and reused by most tests. */
export const STORAGE_STATE = path.resolve(HERE, '..', '.auth', 'user.json');

/** The same for the seeded non-admin member. */
export const MEMBER_STORAGE_STATE = path.resolve(HERE, '..', '.auth', 'member.json');
