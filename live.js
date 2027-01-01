/* 澳門天氣 · 直連即時資料層 (live.js)
 * -----------------------------------------------------------------------------
 * 目標：打開頁面時直接向資料來源取最新資訊，不再依賴 GitHub Actions 定時跑
 *       fetch_data.py 去更新 data.json。
 *
 * 原理：app.js 仍然 fetch("data.json")，本檔在載入時攔截這個請求，回傳「即時資料
 *       + 快照」合併後、結構完全相同的 JSON，因此 app.js 一行都不用改。
 *
 * 已實測的直連能力（2027-01-01，用瀏覽器 Origin 檢查回應標頭）：
 *   ✅ https://www.dsmg.gov.mo/api/common/get-weather-data
 *        Access-Control-Allow-Origin: * → 實時監測、逐時天氣、7 天預報、空氣質量、警告提示
 *   ✅ https://www.dsmg.gov.mo/api/images/get-images/radar
 *        Access-Control-Allow-Origin: * → 氣象局雷達圖清單（圖檔用 <img> 載入，不受 CORS 限制）
 *   ✅ HKO 雷達 JPG、天氣圖 GIF → 圖片用 <img> 載入不受 CORS 限制，靠時間戳探測最新幀
 *   ⚠️ cdn.dsmg.gov.mo/*.json（潮位、橫琴、24 小時序列、逐站空氣質量）與
 *      xml.dsmg.gov.mo 7 天 XML 都沒有 CORS 標頭 → 瀏覽器無法直連，
 *      這些區塊沿用 repo 內 data.json 的快照，並在頁面上標示快照時間。
 */
(function () {
    "use strict";

    const AGG_API = "https://www.dsmg.gov.mo/api/common/get-weather-data";
    const IMG_API = "https://www.dsmg.gov.mo/api/images/get-images/radar";
    const SNAPSHOT_URL = "data.json";
    const RADAR_BASE = "https://www.hko.gov.hk/wxinfo/radars/";
    const CHART_BASE = "https://www.hko.gov.hk/wxinfo/currwx/wxchart/";
    const RADAR_DIRS = { 64: "rad_064_png", 128: "rad_128_png", 256: "rad_256_png" };
    const FRAME_COUNT = 20;      // 與原本 data.json 一致的幅數
    const SLOT_MS = 6 * 60000;   // HKO 雷達 6 分鐘一幅

    const nativeFetch = window.fetch ? window.fetch.bind(window) : null;

    /* ---------- 時間工具（一律以澳門＝UTC+8 的牆上時間計算） ---------- */

    function macauWallClock() {
        try {
            const parts = new Intl.DateTimeFormat("en-GB", {
                timeZone: "Asia/Macau",
                year: "numeric", month: "2-digit", day: "2-digit",
                hour: "2-digit", minute: "2-digit", second: "2-digit",
                hour12: false,
            }).formatToParts(new Date());
            const pick = type => Number((parts.find(part => part.type === type) || {}).value);
            return Date.UTC(pick("year"), pick("month") - 1, pick("day"), pick("hour") % 24, pick("minute"), pick("second"));
        } catch (error) {
            // 沒有時區資料時退回本機時間（澳門同為 UTC+8）
            return Date.now() + (8 * 60 + new Date().getTimezoneOffset()) * 60000;
        }
    }

    function stamp(ms, length) {
        const date = new Date(ms);
        const pad = value => String(value).padStart(2, "0");
        const text = `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`
            + `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}`;
        return length ? text.slice(0, length) : text;
    }

    function displayStamp(ms) {
        const date = new Date(ms);
        const pad = value => String(value).padStart(2, "0");
        return `${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} `
            + `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
    }

    function macauIso(ms) {
        return `${new Date(ms).toISOString().slice(0, 16)}+08:00`;
    }

    const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

    /* ---------- 網絡工具 ---------- */

    async function fetchJSON(url, options) {
        const { timeout = 12000, retries = 3, label = url } = options || {};
        let lastError = null;
        for (let attempt = 0; attempt <= retries; attempt += 1) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeout);
            try {
                const response = await nativeFetch(url, {
                    cache: "no-store",
                    signal: controller.signal,
                    headers: { "Api-Language": "zh-MO" },
                });
                if (!response.ok) throw new Error(`${label} HTTP ${response.status}`);
                return await response.json();
            } catch (error) {
                lastError = error;
                if (attempt < retries) await delay(attempt === 0 ? 500 : 1500);
            } finally {
                clearTimeout(timer);
            }
        }
        throw lastError || new Error(`${label} 載入失敗`);
    }

    // 圖片不受 CORS 限制，用 <img> 探測某個時間戳的圖檔是否存在
    function probeImage(url, timeout) {
        return new Promise(resolve => {
            const image = new Image();
            let done = false;
            const finish = ok => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                image.onload = null;
                image.onerror = null;
                resolve(ok);
            };
            const timer = setTimeout(() => finish(false), timeout || 6500);
            image.onload = () => finish(true);
            image.onerror = () => finish(false);
            image.src = url;
        });
    }

    /* ---------- 各資料源 ---------- */

    function frameUrl(range, ms) {
        const code = String(range).padStart(3, "0");
        return `${RADAR_BASE}${RADAR_DIRS[range]}/2d${code}nradar_${stamp(ms)}.jpg`;
    }

    // HKO 雷達：由「上一個 6 分鐘時段」往前找最新已發佈的一幀，再往前推 20 幅
    async function probeHkoFrames() {
        let anchorMs = (Math.floor(Math.floor(macauWallClock() / 60000) / 6) * 6 - 6) * 60000;
        let newest = null;
        for (let step = 0; step < 10; step += 1) {
            if (await probeImage(frameUrl(128, anchorMs))) {
                newest = anchorMs;
                break;
            }
            anchorMs -= SLOT_MS;
        }
        if (newest === null) return null;
        const frames = { 64: [], 128: [], 256: [] };
        for (let index = 0; index < FRAME_COUNT; index += 1) {
            const ms = newest - index * SLOT_MS;
            Object.keys(frames).forEach(range => frames[range].push(frameUrl(range, ms)));
        }
        return { frames, newest: displayStamp(newest) };
    }

    // HKO 天氣圖 GIF（每 6 小時一報，實際發佈時間不定）→ 逐小時往前探測
    async function probeHkoChart() {
        const hour = 3600000;
        let hourMs = Math.floor(macauWallClock() / hour) * hour - hour;
        for (let step = 0; step < 26; step += 1) {
            const url = `${CHART_BASE}${stamp(hourMs, 10)}r.gif`;
            if (await probeImage(url, 5000)) return { url, at: displayStamp(hourMs) };
            hourMs -= hour;
        }
        return null;
    }

    /* ---------- 合併即時資料與快照 ---------- */

    let pendingPayload = null;

    async function buildPayload() {
        const snapshot = await fetchJSON(SNAPSHOT_URL, { retries: 1, timeout: 15000, label: "data.json（快照）" });
        const data = JSON.parse(JSON.stringify(snapshot));
        const meta = { snapshotUpdated: snapshot.updated || "—", agg: null, hko: null, dsmg: null, chart: null, gdDead: false };

        const results = await Promise.all([
            fetchJSON(AGG_API, { label: "DSMG 即時天氣" }).catch(() => null),
            fetchJSON(IMG_API, { label: "DSMG 雷達清單" }).catch(() => null),
            probeHkoFrames().catch(() => null),
            probeHkoChart().catch(() => null),
        ]);
        const [aggregate, radarIndex, hko, chart] = results;

        // 1) DSMG 官方整合介面：實時監測 / 逐時天氣 / 7 天預報 / 警告
        if (aggregate && aggregate.data) {
            const live = aggregate.data;
            try {
                if (live.hourlyWeather) {
                    data.realtime.hourly = { ...data.realtime.hourly, ...live.hourlyWeather };
                }
                if (live.realTimeWeather && Array.isArray(live.realTimeWeather.stations)) {
                    const coordinatesBySlug = new Map(
                        ((data.realtime.weather && data.realtime.weather.stations) || [])
                            .map(station => [station.slug, station.coordinates])
                    );
                    data.realtime.weather = {
                        updatedAt: live.realTimeWeather.updatedAt || (data.realtime.weather || {}).updatedAt,
                        stations: live.realTimeWeather.stations.map(station => {
                            const longitude = Number(station.longitude);
                            const latitude = Number(station.latitude);
                            const hasCoordinates = station.longitude !== "" && station.latitude !== ""
                                && Number.isFinite(longitude) && Number.isFinite(latitude);
                            return {
                                ...station,
                                coordinates: hasCoordinates
                                    ? [longitude, latitude]
                                    : coordinatesBySlug.get(station.slug) || null,
                            };
                        }),
                    };
                }
                if (Array.isArray(live.activeWarning) || Array.isArray(live.specialAlert)) {
                    const merged = new Map();
                    [...(live.activeWarning || []), ...(live.specialAlert || [])]
                        .filter(item => item && (item.title || item.name || item.description))
                        .forEach(item => {
                            const key = item.title || item.name || item.slug || item.description;
                            const existing = merged.get(key);
                            if (!existing) {
                                merged.set(key, { ...item });
                                return;
                            }
                            // 同名提示（例如兩則「特別天氣信息」）合併描述，避免頁面出現重複標題
                            const descriptions = [existing.description, item.description].filter(Boolean);
                            existing.description = [...new Set(descriptions)].join("；");
                            if (item.updatedAt && (!existing.updatedAt || item.updatedAt > existing.updatedAt)) {
                                existing.updatedAt = item.updatedAt;
                            }
                        });
                    const items = [...merged.values()];
                    data.realtime.warnings = {
                        updatedAt: items.map(item => item.updatedAt).filter(Boolean).sort().pop() || "",
                        items,
                    };
                }
                if (live.sevenDaysForcast && Array.isArray(live.sevenDaysForcast.days)) {
                    data.forecast = live.sevenDaysForcast.days.map(day => ({
                        date: day.day,
                        high: day.temperatureDailyMax,
                        low: day.temperatureDailyMin,
                        desc: day.weatherDescription || "",
                    }));
                }
                meta.agg = (live.hourlyWeather && live.hourlyWeather.updatedAt)
                    || (live.realTimeWeather && live.realTimeWeather.updatedAt) || "即時";
            } catch (error) {
                console.warn("合併 DSMG 即時資料時出錯，該部分沿用快照：", error);
            }
        }

        // 2) DSMG 自己的珠澳天氣雷達（240 km，10 幅，真即時）
        if (radarIndex && radarIndex.data) {
            const radar240 = radarIndex.data["radarMap/240km"];
            const images = (radar240 && radar240.images || []).filter(url => typeof url === "string");
            if (images.length) {
                data.radar.dsmg = images;
                meta.dsmg = radar240.updatedAt || "即時";
            }
        }

        // 3) HKO 64 / 128 / 256 km 雷達（時間戳探測，6 分鐘一幅）
        if (hko) {
            data.radar[64] = hko.frames[64];
            data.radar[128] = hko.frames[128];
            data.radar[256] = hko.frames[256];
            meta.hko = hko.newest;
        }

        if (chart) {
            data.weatherChart = chart.url;
            meta.chart = chart.at;
        }

        // 4) 華南雷達（NMC）：無 CORS、圖檔名含不可推導的 token，只能驗證快照那幅是否仍在線
        const nmcFrame = (data.radar.gd || [])[0];
        if (nmcFrame) {
            let alive = await probeImage(nmcFrame, 6000);
            if (!alive) alive = await probeImage(nmcFrame, 6000);   // 圖檔偶爾抽風，再試一次才判定失效
            if (alive) {
                const match = /_(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})\d*\./i.exec(nmcFrame);
                meta.gdAt = match ? `${match[2]}-${match[3]} ${match[4]}:${match[5]}` : "快照";
            } else {
                data.radar.gd = [];
                meta.gdDead = true;
            }
        }

        const nowMs = macauWallClock();
        data.updated = macauIso(nowMs);
        data.liveMeta = meta;

        applyDomTweaks(meta);
        return data;
    }

    /* ---------- 頁面提示：資料時間、按鈕調整 ---------- */

    function applyDomTweaks(meta) {
        renderStatus(meta);

        // NMC 華南雷達連不上時，直接把該按鈕收起，避免用戶點了看到空白
        if (meta.gdDead) {
            document.querySelectorAll('.radar-controls button[data-range="gd"]').forEach(button => button.remove());
        }

        // 有 DSMG 珠澳雷達時，補一個「澳門雷達」按鈕
        const controls = document.querySelector(".radar-controls");
        if (controls && meta.dsmg && !controls.querySelector('[data-range="dsmg"]')) {
            const template = controls.querySelector("button");
            if (template) {
                const button = template.cloneNode(true);
                button.dataset.range = "dsmg";
                button.classList.remove("active");
                button.textContent = "澳門雷達";
                button.addEventListener("click", () => {
                    controls.querySelectorAll("button").forEach(item => item.classList.remove("active"));
                    button.classList.add("active");
                    if (typeof window.startRadar === "function") window.startRadar("dsmg");
                    setTimeout(() => {
                        const hint = document.getElementById("radar-hint");
                        if (hint) hint.textContent = "SMG 珠澳天氣雷達 240 km · 每 6 分鐘更新";
                    }, 0);
                });
                controls.appendChild(button);
            }
        }
    }

    function renderStatus(meta) {
        const header = document.getElementById("page-top");
        if (!header) return;
        let chip = document.getElementById("live-status");
        if (!chip) {
            chip = document.createElement("div");
            chip.id = "live-status";
            chip.style.cssText = "padding:0 8px;font-size:12px;line-height:1.6;color:#5b6b73;";
            header.insertAdjacentElement("afterend", chip);
        }
        const live = [];
        if (meta.agg) live.push(`氣象局 ${meta.agg}`);
        if (meta.hko) live.push(`HKO 雷達 ${meta.hko}`);
        if (meta.dsmg) live.push(`珠澳雷達 ${meta.dsmg}`);
        if (meta.chart) live.push(`天氣圖 ${meta.chart}`);
        const stale = [];
        if (meta.snapshotUpdated) stale.push(`潮位／橫琴／序列／空氣質量 ${meta.snapshotUpdated}`);
        if (meta.gdAt) stale.push(`華南雷達 ${meta.gdAt}`);
        chip.textContent = live.length
            ? `直連：${live.join(" · ")}${stale.length ? `｜快照：${stale.join("、")}` : ""}`
            : `直連失敗，暫時顯示快照 ${meta.snapshotUpdated}`;
    }

    /* ---------- 攔截 data.json ---------- */

    function currentPayload() {
        if (!pendingPayload) {
            pendingPayload = buildPayload()
                .then(data => JSON.stringify(data))
                .catch(error => {
                    pendingPayload = null;
                    throw error;
                });
        }
        return pendingPayload.then(text => {
            pendingPayload = null; // 下次（app.js 每 5 分鐘一次）重新抓，確保是最新
            return new Response(text, {
                status: 200,
                headers: { "Content-Type": "application/json; charset=utf-8" },
            });
        });
    }

    if (nativeFetch) {
        window.fetch = function (input, init) {
            const url = typeof input === "string" ? input : (input && input.url) || "";
            if (/data\.json(?:\?|$)/.test(url)) return currentPayload();
            return nativeFetch(input, init);
        };
    }
})();
