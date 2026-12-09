/**
 * CramCalm — Service Worker
 * Makes the app installable and keeps the main pages usable offline.
 * Pages: network first, cached copy when offline.
 * CSS / JS / fonts / icons: served from cache, refreshed in the background.
 * API calls (/api/) are never cached — sync already queues in localStorage.
 */
const VERSION = 'v2';
const PAGE_CACHE = 'cramcalm-pages-' + VERSION;
const ASSET_CACHE = 'cramcalm-assets-' + VERSION;
const BASE = new URL('./', self.location).pathname;   // e.g. /CALMCRAM/

const PRECACHE_PAGES = [
    './',
    './?page=dashboard',
    './?page=tasks',
    './?page=focus',
    './?page=calendar',
    './?page=analytics',
    './?page=wisdom-tree',
    './?page=profile',
    './?page=settings',
];
const OFFLINE_PAGE = './offline.html';

const CDN_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(PAGE_CACHE);
        // One unreachable page shouldn't block installing the worker
        await Promise.all([OFFLINE_PAGE, ...PRECACHE_PAGES].map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => {})
        ));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keep = [PAGE_CACHE, ASSET_CACHE];
        const names = await caches.keys();
        await Promise.all(names
            .filter((n) => n.startsWith('cramcalm-') && !keep.includes(n))
            .map((n) => caches.delete(n)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    const sameOrigin = url.origin === self.location.origin;

    if (sameOrigin && url.pathname.startsWith(BASE + 'api/')) return;

    if (req.mode === 'navigate') {
        event.respondWith(networkFirstPage(req));
        return;
    }

    if ((sameOrigin && url.pathname.startsWith(BASE)) || CDN_HOSTS.includes(url.hostname)) {
        event.respondWith(staleWhileRevalidate(req));
    }
});

async function networkFirstPage(req) {
    const cache = await caches.open(PAGE_CACHE);
    try {
        const res = await fetch(req);
        if (res.ok) cache.put(stripSource(req.url), res.clone());
        return res;
    } catch (err) {
        return (await cache.match(stripSource(req.url)))
            || (await cache.match('./?page=dashboard'))
            || (await cache.match('./'))
            || (await cache.match(OFFLINE_PAGE))
            || Response.error();
    }
}

async function staleWhileRevalidate(req) {
    const cache = await caches.open(ASSET_CACHE);
    const cached = await cache.match(req);
    const network = fetch(req).then((res) => {
        if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
        return res;
    }).catch(() => cached);
    return cached || network;
}

// The installed app launches with &source=pwa; store it under the plain page URL
function stripSource(href) {
    const url = new URL(href);
    url.searchParams.delete('source');
    return url.href;
}
