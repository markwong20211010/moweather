/* 子路徑安全版 Service Worker
 * 放在 /moweather/ 子目錄（GitHub Pages 專案站）或本機根目錄（run.bat）都能正確運作。
 * 原則：一律使用「相對於本檔案」的路徑，不再寫死開頭的 /。
 */
const CACHE = "radar-pwa-v33"; // 版本號 +1，讓舊的壞快取自動被清掉

// 相對 SW 自身位置解析：Pages 為 /moweather/xxx，本機為 /xxx
const ASSETS = [
    "style.css?v=20270101-tipoutlook",
    "live.js?v=20270101-tipoutlook",
    "gate.css?v=20261230",
    "gate.js?v=20261230",
    "gate.json",
    "auth.css",
    "auth.js",
    "login.html",
    "manifest.json",
    "icons/app_icon.svg",
    "icons/app_icon_192.png",
    "icons/app_icon_512.png",
    "icons/app_icon_maskable_512.png",
    "icons/apple-touch-icon.png",
];

// 需要直連網絡、不走快取的路徑（相對於部署根路徑）
const NETWORK_ONLY = new Set([
    "", "index.html", "app.js", "data.json", "auth", "auth/status",
]);

const BASE = new URL("./", self.location.href).pathname; // "/moweather/" 或 "/"

function relativePath(pathname) {
    if (pathname.startsWith(BASE)) return pathname.slice(BASE.length);
    return pathname.replace(/^\//, "");
}

self.addEventListener("install", e => {
    e.waitUntil(
        caches.open(CACHE)
            .then(c => c.addAll(ASSETS))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener("activate", e => {
    e.waitUntil(
        caches.keys().then(keys =>
            Promise.all(keys.filter(k => k !== CACHE).then(k => caches.delete(k)))
        ).then(() => self.clients.claim())
    );
});

self.addEventListener("fetch", e => {
    if (e.request.method !== "GET") return;
    const url = new URL(e.request.url);

    // 跨域雷達圖、地圖瓦片及 CDN 資源不經 SW 緩存
    if (url.origin !== self.location.origin) return;

    if (NETWORK_ONLY.has(relativePath(url.pathname))) {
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
