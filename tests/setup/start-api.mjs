// Starts the API (server/) for the E2E tests against a throwaway database.
// The database is wiped and re-created from server/db/schema.sql on every start.
//   E2E_DATABASE_URL=postgresql://postgres@localhost:5432/tennistrack_e2e
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVER = path.join(ROOT, 'server');
const url = process.env.E2E_DATABASE_URL;

if (!url) {
    console.error('E2E_DATABASE_URL is not set. Point it at an empty, throwaway PostgreSQL database (see tests/README.md).');
    process.exit(1);
}
const dbName = decodeURIComponent(new URL(url).pathname.slice(1));
if (!/test|e2e/i.test(dbName)) {
    console.error(`Refusing to wipe database "${dbName}": its name must contain "test" or "e2e".`);
    process.exit(1);
}
if (!fs.existsSync(path.join(SERVER, 'node_modules'))) {
    console.error('Run "npm install" in server/ first.');
    process.exit(1);
}

const require = createRequire(path.join(SERVER, 'package.json'));
const { Client } = require('pg');
const client = new Client({ connectionString: url });
await client.connect();
await client.query('drop schema public cascade; create schema public;');
await client.query(fs.readFileSync(path.join(SERVER, 'db', 'schema.sql'), 'utf8'));
await client.end();

const port = process.env.E2E_API_PORT || '3001';
// Not inside test-results: Playwright may empty that folder after the API has started.
const uploads = fs.mkdtempSync(path.join(os.tmpdir(), 'tennistrack-e2e-uploads-'));
const child = spawn(process.execPath, [path.join(SERVER, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(SERVER, 'src', 'index.ts')], {
    env: {
        ...process.env,
        DATABASE_URL: url,
        JWT_SECRET: randomBytes(32).toString('hex'),
        PORT: port,
        COOKIE_SECURE: 'false',
        UPLOAD_DIR: uploads,
        LOG_LEVEL: process.env.E2E_API_LOG_LEVEL || 'warn',
        // The system admin used by tests/system-admin.spec.ts
        SYSTEM_ADMIN_EMAILS: 'e2e-system@tennistrack.test',
        // Notifications: check for work every second instead of every 30 s
        NOTIFY_TICK_MS: '1000',
        NOTIFY_MATCH_DELAY_SECONDS: '1',
    },
    stdio: 'inherit',
});
const stop = () => child.kill('SIGTERM');
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', code => process.exit(code ?? 0));
