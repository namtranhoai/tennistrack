import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'
import { createHash } from 'crypto'

// Absolute site address for the link-preview tags in index.html (og:url, og:image).
// Crawlers need full URLs; override with VITE_SITE_URL when building for another domain.
function siteUrl(mode: string): Plugin {
    const url = (loadEnv(mode, process.cwd(), '').VITE_SITE_URL || 'https://tennistrack.namtran.ca').replace(/\/+$/, '')
    return {
        name: 'site-url',
        transformIndexHtml: html => html.split('%SITE_URL%').join(url),
    }
}

// Writes /sw.js (src/sw.js) with the list of files this build needs to open offline.
const PUBLIC_FILES = ['/logo.png', '/favicon.ico', '/icon-192.png', '/site.webmanifest']

function serviceWorker(): Plugin {
    return {
        name: 'service-worker',
        apply: 'build',
        enforce: 'post',
        generateBundle: {
            order: 'post',
            handler(_options, bundle) {
                const files = ['/index.html', ...Object.keys(bundle).filter(f => f.startsWith('assets/')).map(f => `/${f}`).sort(), ...PUBLIC_FILES]
                const hash = createHash('sha256').update(JSON.stringify(files))
                const html = bundle['index.html']
                if (html?.type === 'asset') hash.update(html.source)
                PUBLIC_FILES.forEach(f => hash.update(fs.readFileSync(path.resolve(__dirname, `public${f}`))))
                const source = fs.readFileSync(path.resolve(__dirname, 'src/sw.js'), 'utf8')
                hash.update(source)
                this.emitFile({
                    type: 'asset',
                    fileName: 'sw.js',
                    source: source.replace('%VERSION%', hash.digest('hex').slice(0, 12)).replace("['%FILES%']", JSON.stringify(files)),
                })
            },
        },
    }
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
    plugins: [react(), siteUrl(mode), serviceWorker()],
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "./src"),
        },
    },
    server: {
        // Local development: the API (server/) runs on port 3001
        proxy: {
            '/api': 'http://127.0.0.1:3001',
            '/uploads': 'http://127.0.0.1:3001',
        },
    },
}))
