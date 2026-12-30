/* 前端密碼門（靜態託管用），與 mdaily2026 同一套做法：
 * PBKDF2-HMAC-SHA256 比對 gate.json 內的 salt/hash，通過後在 localStorage 記 7 天。
 * 本機（localhost / 127.0.0.1 / file://）不啟用，交給 weather_server.py 的服務端認證。
 */
(function () {
    "use strict";

    var STORAGE_KEY = "moweather_gate_until";
    var TTL_MS = 7 * 24 * 60 * 60 * 1000;
    var CONFIG_URL = "gate.json";

    var docEl = document.documentElement;
    var overlay = document.getElementById("gateOverlay");

    function isLocalHost() {
        var host = location.hostname;
        return location.protocol === "file:" || host === "localhost" || host === "127.0.0.1" ||
            host === "[::1]" || host === "";
    }

    function unlock() {
        docEl.classList.add("gate-ok");
        if (overlay) overlay.setAttribute("aria-hidden", "true");
        document.dispatchEvent(new CustomEvent("moweather:gate-ok"));
    }

    // 本機開發：由天氣服務自己把關，不再多問一次密碼
    if (isLocalHost()) {
        unlock();
        return;
    }

    // 7 天內已驗證過（由 <head> 內的小腳本先加好 class）
    if (docEl.classList.contains("gate-ok")) {
        unlock();
        return;
    }

    if (!overlay) return;

    var form = document.getElementById("gateForm");
    var input = document.getElementById("gateInput");
    var errorBox = document.getElementById("gateError");
    var submit = document.getElementById("gateSubmit");
    var configPromise = null;

    function loadConfig() {
        if (!configPromise) {
            configPromise = fetch(CONFIG_URL, { cache: "no-store" })
                .then(function (res) {
                    if (!res.ok) throw new Error("無法讀取驗證設定（HTTP " + res.status + "）");
                    return res.json();
                })
                .then(function (cfg) {
                    if (!cfg || cfg.algorithm !== "PBKDF2-HMAC-SHA256" || !cfg.salt_b64 || !cfg.hash_b64) {
                        throw new Error("驗證設定格式不正確（需重新產生 gate.json）");
                    }
                    cfg.iterations = Number(cfg.iterations) || 310000;
                    return cfg;
                });
            configPromise.catch(function () { configPromise = null; });
        }
        return configPromise;
    }

    function b64ToBytes(b64) {
        var raw = atob(b64);
        var bytes = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        return bytes;
    }

    function bytesToB64(bytes) {
        var binary = "";
        for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        return btoa(binary);
    }

    function remember() {
        try { localStorage.setItem(STORAGE_KEY, String(Date.now() + TTL_MS)); } catch (error) { /* 私密模式 */ }
    }

    form.addEventListener("submit", async function (event) {
        event.preventDefault();
        if (errorBox) errorBox.textContent = "";
        submit.disabled = true;
        try {
            if (!window.crypto || !window.crypto.subtle) {
                throw new Error("此頁面需透過 HTTPS 開啟才能驗證（GitHub Pages 預設即可）。");
            }
            var cfg = await loadConfig();
            var key = await crypto.subtle.importKey(
                "raw", new TextEncoder().encode(input.value), "PBKDF2", false, ["deriveBits"]
            );
            var bits = await crypto.subtle.deriveBits(
                { name: "PBKDF2", salt: b64ToBytes(cfg.salt_b64), iterations: cfg.iterations, hash: "SHA-256" },
                key,
                256
            );
            if (bytesToB64(new Uint8Array(bits)) !== cfg.hash_b64) {
                if (errorBox) errorBox.textContent = "密碼不正確，請重試。";
                input.select();
                return;
            }
            remember();
            input.value = "";
            unlock();
        } catch (error) {
            if (errorBox) errorBox.textContent = (error && error.message) || "驗證失敗，請重試。";
        } finally {
            submit.disabled = false;
        }
    });
})();
