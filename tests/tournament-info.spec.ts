import { test, expect, type APIRequestContext, type Browser } from '@playwright/test';
import { EXTERNAL_BASE_URL } from './setup/env';

async function q(api: APIRequestContext, body: Record<string, unknown>): Promise<any> {
    const res = await api.post('/api/query', { data: body });
    const json = await res.json();
    if (!res.ok()) throw new Error(`query -> ${res.status()}: ${JSON.stringify(json)}`);
    return json.data;
}

/** Draws a portrait poster in a blank page and returns it as a PNG. */
async function makePoster(browser: Browser): Promise<Buffer> {
    const page = await browser.newPage({ viewport: { width: 600, height: 840 } });
    await page.setContent(`
        <body style="margin:0;height:840px;display:flex;flex-direction:column;justify-content:space-between;
            background:linear-gradient(160deg,#132d24 0%,#1f5a43 60%,#a3cf08 140%);color:white;font-family:sans-serif">
            <div style="padding:48px 40px">
                <div style="font-size:22px;letter-spacing:6px;color:#a3cf08">TENNISTRACK OPEN</div>
                <div style="font-size:64px;font-weight:800;line-height:1.05;margin-top:16px">Winter<br>Doubles Cup</div>
                <div style="font-size:24px;margin-top:20px;opacity:.85">Round robin · 8 pairs</div>
            </div>
            <div style="margin:0 40px;width:180px;height:180px;border-radius:50%;background:#d7f03c;box-shadow:inset -18px -18px 0 #b9d41f"></div>
            <div style="padding:40px;font-size:24px;background:rgba(0,0,0,.25)">20.12 · 7:00 · Sân Lan Anh</div>
        </body>`);
    const png = await page.screenshot();
    await page.close();
    return png;
}

test.describe('Tournament poster and info', () => {
    test.skip(!!EXTERNAL_BASE_URL, 'creates data; local test database only');

    test('editor adds a poster and rules; the public page shows them', async ({ page, browser }) => {
        const api = page.request;
        const me = (await (await api.get('/api/auth/me')).json()).user ?? null;
        const membership = (await q(api, { table: 'team_members', action: 'select', select: 'team_id', filters: [{ column: 'user_id', op: 'eq', value: me?.id }] }))[0];
        const t = await q(api, {
            table: 'tournaments', action: 'insert', returning: true, single: 'one',
            values: { team_id: membership.team_id, name: `Winter Cup ${Date.now()}`, event_date: '2026-12-20', location: 'Lan Anh Club', scoring: {} },
        });

        await page.goto(`/dashboard/tournaments/${t.id}`);
        await page.getByRole('button', { name: 'info', exact: true }).click();
        await page.getByRole('button', { name: 'Edit info' }).click();

        const poster = await makePoster(browser);
        await page.getByTestId('poster-input').setInputFiles({ name: 'poster.png', mimeType: 'image/png', buffer: poster });
        await expect(page.getByAltText('Poster preview')).toBeVisible();

        await page.getByLabel('Rules / format').fill('# Format\n- Round robin\n- 1 set to 6, no-ad\n\n# Rules\n1. Check in 15 minutes early\n2. Sign up at https://example.com/signup');
        await page.getByLabel('Prizes').fill('- Champion: **cup** + 2,000,000đ');
        await page.getByLabel('Organiser').fill('Lan Anh Tennis Club');
        await page.getByLabel('Contact / registration').fill('Zalo 0909 123 456');
        await page.getByRole('button', { name: 'Save info' }).click();

        const info = page.getByTestId('tournament-info');
        await expect(info.getByRole('heading', { name: 'Format', exact: true })).toBeVisible();
        await expect(info.getByRole('listitem').filter({ hasText: 'Round robin' })).toBeVisible();
        await expect(info.getByRole('link', { name: 'https://example.com/signup' })).toHaveAttribute('href', 'https://example.com/signup');
        await expect(info.locator('strong', { hasText: 'cup' })).toBeVisible();
        await expect(info.getByTestId('tournament-poster')).toBeVisible();
        await expect(info).toContainText('Zalo 0909 123 456');

        // Saved poster path is our own upload
        const saved = await q(api, { table: 'tournaments', action: 'select', select: 'poster_url, rules', filters: [{ column: 'id', op: 'eq', value: t.id }], single: 'one' });
        expect(saved.poster_url).toMatch(/^\/uploads\/posters\/[0-9a-f-]{36}\.png$/);

        // Public page, signed out
        const token = crypto.randomUUID();
        await q(api, { table: 'tournaments', action: 'update', values: { public_token: token }, filters: [{ column: 'id', op: 'eq', value: t.id }] });
        const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        const pub = await ctx.newPage();
        await pub.goto(`/t/${token}`);
        await expect(pub.getByTestId('tournament-poster')).toBeVisible();
        await pub.getByRole('button', { name: 'info', exact: true }).click();
        await expect(pub.getByTestId('tournament-info')).toContainText('Check in 15 minutes early');
        await expect(pub.getByTestId('tournament-info')).toContainText('Lan Anh Tennis Club');

        // Tap the poster to see it full size
        await pub.getByTestId('tournament-poster').click();
        await expect(pub.getByRole('dialog', { name: 'Poster' })).toBeVisible();
        await ctx.close();
    });
});
