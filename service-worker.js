const CACHE = "radar-pwa-v24";
const ASSETS = [
    "/style.css?v=202612291-source-chips2",
    "/auth.css",
    "/auth.js",
    "/login.html",
    "/manifest.json",
    "/icons/app_icon.svg",
    "/icons/app_icon_192.png",
    "/icons/app_icon_512.png",
    "/icons/app_icon_maskable_512.png",
    "/icons/apple-touch-icon.png",
];
const NETWORK_ONLY_PATHS = new Set([
    "/", "/index.html", "/app.js", "/data.json", "/auth", "/auth/status",
]);

self.addEventListener("install", e => {
    e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
    self.skipWaiting();
});

self.addEventListener("activate", e => {
    e.waitUntil(
        caches.keys().then(keys =>
            Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
        )
    );
    self.clients.claim();
});

self.addEventListener("fetch", e => {
    const url = new URL(e.request.url);

    // 跨域雷達圖、地圖瓦片及 CDN 資源不經 SW 緩存
    if (url.origin !== self.location.origin) return;
    if (NETWORK_ONLY_PATHS.has(url.pathname)) {
        e.respondWith(fetch(e.request));
        return;
    }

    // 同源資源：network-first，離線才回退緩存
    e.respondWith(
        fetch(e.request)
            .then(res => {
                if (!res.ok) return res;
                const clone = res.clone();
                caches.open(CACHE).then(c => c.put(e.request, clone));
                return res;
            })
            .catch(() => caches.match(e.request))
    );
});