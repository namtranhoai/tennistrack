import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { test, expect } from './fixtures/auth';
import { vi } from '../src/locales/vi';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

/** Every text given to tr() as a plain string, with the file it is in. */
function textsInCode(): Map<string, string> {
    const texts = new Map<string, string>();
    for (const file of fs.readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(f => /\.tsx?$/.test(f) && f !== 'lib/i18n.ts')) {
        const source = ts.createSourceFile(file, fs.readFileSync(path.join(SRC, file), 'utf8'), ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
        const visit = (node: ts.Node) => {
            if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'tr' && ts.isStringLiteralLike(node.arguments[0])) {
                texts.set(node.arguments[0].text, file);
            }
            ts.forEachChild(node, visit);
        };
        visit(source);
    }
    return texts;
}

test.describe('Languages', () => {
    test('every text has a Vietnamese translation that uses known values', () => {
        const texts = textsInCode();
        expect(texts.size).toBeGreaterThan(1000);
        expect([...texts].filter(([text]) => !(text in vi)).map(([text, file]) => `${file}: ${text}`)).toEqual([]);
        const names = (s: string) => s.match(/\{\w+\}/g) ?? [];
        expect(Object.entries(vi).filter(([en, text]) => names(text).some(n => !names(en).includes(n)))).toEqual([]);
    });

    test('English by default; Vietnamese is chosen from the menu and remembered', async ({ authenticatedPage: page }) => {
        const choice = page.getByLabel('Language / Ngôn ngữ');
        await expect(choice).toHaveValue('en');
        await expect(page.getByRole('link', { name: 'Rankings', exact: true }).first()).toBeVisible();

        await choice.selectOption('vi');
        await expect(page.getByRole('link', { name: 'Xếp hạng', exact: true }).first()).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
        await page.goto('/dashboard/matches/quick');
        await expect(page.getByRole('button', { name: 'Lưu kết quả' })).toBeVisible();

        await page.getByLabel('Language / Ngôn ngữ').selectOption('en');
        await expect(page.getByRole('button', { name: 'Save result' })).toBeVisible();
    });
});
