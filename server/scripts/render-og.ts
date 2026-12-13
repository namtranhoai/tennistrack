// Renders the share pictures to files so they can be looked at (and the default committed).
//   npx tsx scripts/render-og.ts [outDir]
// Writes ../public/og-image.png (site-wide default) and samples into outDir.
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { renderDefaultImage, renderTournamentImage } from '../src/ogImage.js';

const host = process.env.OG_HOST || 'tennistrack.namtran.ca';
writeFileSync(path.resolve('../public/og-image.png'), await renderDefaultImage(host));
console.log('wrote ../public/og-image.png');

const out = process.argv[2];
if (out) {
    mkdirSync(out, { recursive: true });
    const samples = {
        live: { name: 'Giải Tennis Mùa Đông 2026 - Đôi Nam', eventDate: '2026-12-20', location: 'Sân Phú Thọ, TP.HCM', format: 'doubles', status: 'in_progress', pairs: 8, played: 12, total: 28 },
        upcoming: { name: 'Sunday Social Round Robin', eventDate: '2027-01-10', location: 'Riverside Courts', format: 'doubles', status: 'scheduled', pairs: 6, played: 0, total: 15 },
        final: { name: 'Club Championship Singles — Autumn Open with a Very Long Name That Needs Wrapping', eventDate: '2026-11-02', location: null, format: 'singles', status: 'completed', pairs: 10, played: 45, total: 45 },
    };
    for (const [k, t] of Object.entries(samples)) {
        writeFileSync(path.join(out, `og-${k}.png`), await renderTournamentImage(t, host));
        console.log('wrote', k);
    }
}
