import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// Absolute site address for the link-preview tags in index.html (og:url, og:image).
// Crawlers need full URLs; override with VITE_SITE_URL when building for another domain.
function siteUrl(mode: string): Plugin {
    const url = (loadEnv(mode, process.cwd(), '').VITE_SITE_URL || 'https://tennistrack.namtran.ca').replace(/\/+$/, '')
    return {
        name: 'site-url',
        transformIndexHtml: html => html.split('%SITE_URL%').join(url),
    }
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
    plugins: [react(), siteUrl(mode)],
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
