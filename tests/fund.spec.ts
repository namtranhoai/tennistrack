import { test, expect } from '@playwright/test';
import { EXTERNAL_BASE_URL } from './setup/env';

test.describe('Club fund', () => {
    test.skip(!!EXTERNAL_BASE_URL, 'creates accounts; local test database only');

    test('an admin splits a cost, marks who paid and records an expense; a member sees what they owe', async ({ page: admin, browser }) => {
        const api = admin.request;
        const ok = async (res: { ok(): boolean; json(): Promise<any> }) => {
            const json = await res.json();
            expect(res.ok(), JSON.stringify(json)).toBe(true);
            return json.data;
        };
        const { user } = await (await api.get('/api/auth/me')).json();
        const [{ team_id: teamId }] = await ok(await api.post('/api/query', { data: { table: 'team_members', action: 'select', select: 'team_id', filters: [{ column: 'user_id', op: 'eq', value: user.id }] } }));
        const stamp = Date.now() % 100000;
        const names = ['Mai', 'Nam', 'Oanh'].map(n => `${n} ${stamp}`);
        const players = await ok(await api.post('/api/query', { data: { table: 'players', action: 'insert', returning: true, values: names.map(full_name => ({ full_name, team_id: teamId })) } }));

        const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
        const member = await context.newPage();
        const account = await (await member.request.post('/api/auth/signup', { data: { email: `fund-${stamp}@tennistrack.test`, password: 'secret123', full_name: 'Fund Member' } })).json();
        const request = await ok(await member.request.post('/api/query', {
            data: { table: 'team_members', action: 'insert', values: { team_id: teamId, user_id: account.user.id, role: 'member', status: 'pending' }, returning: true, single: 'one' },
        }));
        await ok(await api.patch(`/api/teams/${teamId}/members/${request.id}`, { data: { status: 'approved' } }));
        await ok(await member.request.post(`/api/players/${players[0].player_id}/claim`));

        // A total split over three people, rounded up to the cent
        const title = `Courts ${stamp}`;
        await admin.goto('/dashboard/fund');
        await admin.getByRole('button', { name: 'New dues' }).click();
        await admin.getByLabel('What for').fill(title);
        for (const name of names) await admin.getByLabel(name).check();
        await admin.getByLabel('Amount is').selectOption('total');
        await admin.getByLabel('Amount ($)').fill('abc');
        await admin.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(admin.getByRole('alert')).toHaveText('Enter an amount like 12.50');
        await admin.getByLabel('Amount ($)').fill('50');
        await expect(admin.getByText('Each pays $16.67; 3 people, $50.01 in total.')).toBeVisible();
        await admin.getByRole('button', { name: 'Save', exact: true }).click();
        const card = admin.getByRole('article', { name: title });
        await expect(card.getByText('0 of 3 people paid')).toBeVisible();

        // The member sees their own part, not who else has to pay
        await member.goto('/dashboard');
        await member.getByRole('link', { name: 'To pay to the club: $16.67' }).click();
        const own = member.getByRole('article', { name: title });
        await expect(own.getByText('You still have to pay $16.67.')).toBeVisible();
        await expect(own.getByRole('button', { name: 'Who has paid' })).toHaveCount(0);
        await expect(member.getByRole('button', { name: 'New dues' })).toHaveCount(0);

        // One pays another amount, two pay, one is taken off
        await card.getByRole('button', { name: 'Who has paid' }).click();
        await card.getByRole('button', { name: `Change the amount for ${names[0]}` }).click();
        await card.getByLabel(`Amount for ${names[0]}`).fill('10');
        await card.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(card.getByText('$0.00 of $43.34')).toBeVisible();
        for (const name of names.slice(0, 2)) {
            await card.getByRole('button', { name: `${name} has paid` }).click();
            await expect(card.getByRole('button', { name: `${name} has paid` })).toHaveAttribute('aria-pressed', 'true');
        }
        await expect(card.getByText('2 of 3 people paid')).toBeVisible();
        admin.once('dialog', d => void d.accept());
        await card.getByRole('button', { name: `Remove ${names[2]}` }).click();
        await expect(card).toHaveCount(0);
        await admin.getByRole('button', { name: /^Paid by everyone/ }).click();
        await expect(card.getByText('2 of 2 people paid')).toBeVisible();

        // An expense, corrected, then deleted
        await admin.getByRole('button', { name: 'New transaction' }).click();
        await admin.getByLabel('What for').fill(`Balls ${stamp}`);
        await admin.getByLabel('Amount ($)').fill('12,5');
        await admin.getByRole('button', { name: 'Save', exact: true }).click();
        const line = admin.getByRole('listitem').filter({ hasText: `Balls ${stamp}` });
        await expect(line.getByText('−$12.50')).toBeVisible();
        await line.getByRole('button', { name: `Change Balls ${stamp}` }).click();
        await admin.getByLabel('Amount ($)').fill('20');
        await admin.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(line.getByText('−$20.00')).toBeVisible();

        await member.reload();
        await member.getByRole('button', { name: /^Paid by everyone/ }).click();
        await expect(own.getByText('You paid $10.00.')).toBeVisible();
        await expect(member.getByRole('listitem').filter({ hasText: `Balls ${stamp}` }).getByRole('button')).toHaveCount(0);
        await expect(member.getByRole('listitem').filter({ hasText: title }).getByText('+$26.67')).toBeVisible();

        admin.once('dialog', d => void d.accept());
        await line.getByRole('button', { name: `Delete Balls ${stamp}` }).click();
        await expect(line).toHaveCount(0);
        await context.close();
    });
});
