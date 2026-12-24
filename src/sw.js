/**
 * Service worker: opens the app without a connection.
 * vite.config.ts fills in VERSION and FILES for each build and writes it to /sw.js.
 *
 * Pages always come from the server first, so a new deploy shows up at once; the
 * saved copy is used when there is no answer. API calls and uploads are not touched.
 */
const VERSION = '%VERSION%';
const FILES = ['%FILES%'];

const PREFIX = 'tt-app-';
const CACHE = PREFIX + VERSION;
const PAGE_TIMEOUT_MS = 4000;

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        await cache.addAll(FILES.map(url => new Request(url, { cache: url.startsWith('/assets/') ? 'default' : 'reload' })));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        // Keep the previous version: a tab that is still open may need its files
        const old = (await caches.keys()).filter(key => key.startsWith(PREFIX) && key !== CACHE);
        await Promise.all(old.slice(0, -1).map(key => caches.delete(key)));
        await self.clients.claim();
    })());
});

async function page(request) {
    const saved = async () => (await caches.open(CACHE)).match('/index.html');
    let timer;
    const answer = fetch(request).then(res => (res.status >= 500 ? Promise.reject(new Error(String(res.status))) : res));
    try {
        return await Promise.race([
            answer,
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), PAGE_TIMEOUT_MS); }),
        ]);
    } catch {
        return (await saved()) || answer;
    } finally {
        clearTimeout(timer);
    }
}

self.addEventListener('fetch', event => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin || /^\/(api|uploads)\//.test(url.pathname)) return;
    if (request.mode === 'navigate') event.respondWith(page(request));
    // File names in /assets change with their content, so a saved one is always right
    else if (FILES.includes(url.pathname) || url.pathname.startsWith('/assets/')) {
        event.respondWith(caches.match(request, { ignoreVary: true }).then(hit => hit || fetch(request)));
    }
});
