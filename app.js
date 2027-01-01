let radarData = null;
let forecastData = null;
let realtimeData = null;
let currentRange = "64";
let frameIndex = 0;
let timer = null;
let forecastOutlookText = "";
let seriesChart = null;
let weatherMap = null;
let stationCluster = null;
let stationMarkers = [];
let currentMetric = "temperature";
let currentCategory = "weather";
let loadInProgress = false;
let mapNeedsRefit = false;
let initialMapFitPending = true;

// 預設視窗：澳門半島 + 氹仔 + 路環（不含橫琴）。東邊界刻意留白，讓最右測站的氣泡不會被切掉。
const MACAU_INITIAL_VIEW_BOUNDS = [[22.1, 113.529], [22.222, 113.603]];
// 勾選「顯示合作區」後：澳門半島 + 氹仔 + 路環 + 橫琴
const MACAU_HENGQIN_BOUNDS = [[22.070, 113.418], [22.228, 113.612]];
// 可拖移／縮放範圍：比分區視窗再放寬一圈，避免 fitBounds 在窄螢幕被 clamp 推歪
const MAP_PAN_LIMIT_BOUNDS = [[22.020, 113.360], [22.280, 113.680]];

const OVERVIEW_ICONS = {
    temperature: '<path d="M14 14.76V5a2 2 0 0 0-4 0v9.76a4 4 0 1 0 4 0Z"/><path d="M12 11v6"/>',
    feelsLike: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5s1.2 2 3.5 2 3.5-2 3.5-2"/><path d="M9 9.5h.01M15 9.5h.01"/>',
    humidity: '<path d="M12 3.5s-6 6.7-6 11a6 6 0 0 0 12 0c0-4.3-6-11-6-11Z"/><path d="M9.5 15.5a2.5 2.5 0 0 0 2.5 2"/>',
    windDirection: '<circle cx="12" cy="12" r="9"/><path d="m15.6 8.4-2.2 5-5 2.2 2.2-5 5-2.2Z"/>',
    windSpeed: '<path d="M3 8h11a3 3 0 1 0-2.8-4"/><path d="M2 12h16a3 3 0 1 1-3 3"/><path d="M4 16h5"/>',
    dailyTemperature: '<path d="M7 5v10"/><circle cx="7" cy="18" r="3"/><path d="M7 8h4l2 2"/><path d="M17 19V6"/><path d="m14 9 3-3 3 3"/><path d="m14 16 3 3 3-3"/>',
    uvIndex: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
};

const SOURCE_LABEL = {
    "64": "HKO 64 km 雷達",
    "128": "HKO 128 km 雷達",
    "256": "HKO 256 km 雷達",
    "gd": "NMC 廣州單站雷達 · 每 6 分鐘一幅",
};

const METRICS = {
    temperature: { label: "溫度", unit: "°C", value: s => s.temperatureDetailValue ?? s.temperature },
    temperatureDailyMax: { label: "日高溫", unit: "°C" },
    temperatureDailyMin: { label: "日低溫", unit: "°C" },
    humidity: { label: "濕度", unit: "%" },
    windSpeed: { label: "風速", unit: "km/h" },
    windGust: { label: "陣風", unit: "km/h" },
    windDirection: { label: "風向", unit: "" },
    rainfallHour: { label: "時雨量", unit: "mm" },
    rainfallDay: { label: "日總雨量", unit: "mm" },
    waterLevel: { label: "水位監測", unit: "m" },
    airQualityIndex: { label: "空氣質量指數", unit: "" },
};

const SERIES_LABELS = {
    precipitationHourly: "小時雨量",
    tempearture: "溫度",
    windDirection10Min: "十分鐘平均風向",
    windSpeed10Min: "十分鐘平均風速",
    humidity: "相對濕度",
    seaPressureHourly: "海平面氣壓",
};

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]);
}

let refreshDoneTimer = null;

function setRefreshState(state) {
    const button = document.getElementById("refresh-btn");
    if (!button) return;
    button.classList.toggle("is-loading", state === "loading");
    button.disabled = state === "loading";
    const text = button.querySelector(".refresh-text");
    if (text) text.textContent = state === "loading" ? "更新中" : state === "done" ? "已更新" : "更新資料";
    button.setAttribute("aria-busy", state === "loading" ? "true" : "false");
}

function initRefreshButton() {
    const button = document.getElementById("refresh-btn");
    if (!button || button.dataset.bound) return;
    button.dataset.bound = "1";
    button.addEventListener("click", () => {
        if (loadInProgress) return;
        loadData({ force: true });
    });
}

async function loadData(options) {
    const force = Boolean(options && options.force);
    if (loadInProgress) return;
    loadInProgress = true;
    let succeeded = false;
    if (refreshDoneTimer) {
        clearTimeout(refreshDoneTimer);
        refreshDoneTimer = null;
    }
    setRefreshState("loading");
    const error = document.getElementById("load-error");
    try {
        // force 時多帶一個標頭，live.js 見到就繞過 localStorage 快取、直接重抓並覆寫快取
        const response = await fetch("data.json", force
            ? { cache: "no-store", headers: { "X-Moweather-Refresh": "1" } }
            : { cache: "no-store" });
        if (!response.ok) throw new Error(`data.json HTTP ${response.status}`);
        const data = await response.json();
        if (!data.realtime || !data.forecast || !data.radar) {
            throw new Error("data.json 缺少即時天氣或預報資料");
        }
        const weatherChartLink = document.getElementById("weather-chart-link");
        const weatherChartImage = document.getElementById("weather-chart-img");
        const weatherChartUnavailable = document.getElementById("weather-chart-unavailable");
        weatherChartImage.onerror = () => {
            weatherChartLink.hidden = true;
            weatherChartUnavailable.textContent = "天氣圖暫時無法載入，請前往香港天文台原頁查看。";
            weatherChartUnavailable.hidden = false;
        };
        if (data.weatherChart) {
            weatherChartUnavailable.hidden = true;
            weatherChartLink.hidden = false;
            weatherChartImage.hidden = false;
            weatherChartImage.src = data.weatherChart;
        } else {
            weatherChartImage.removeAttribute("src");
            weatherChartLink.hidden = true;
            weatherChartImage.hidden = true;
            weatherChartUnavailable.textContent = "資料檔尚未包含天氣圖；請執行 fetch_data.py 更新。";
            weatherChartUnavailable.hidden = false;
        }
        radarData = data.radar;
        forecastData = data.forecast;
        forecastOutlookText = data.forecastOutlook || "";
        realtimeData = data.realtime;
        document.getElementById("updated").textContent =
            `資料擷取於 ${data.updated.replace("T", " ")}`;
        error.hidden = true;
        renderRealtime();
        renderForecast();
        renderSeriesControls();
        startRadar(currentRange);
        succeeded = true;
    } catch (err) {
        console.error("載入天氣資料失敗:", err);
        error.textContent = `天氣資料載入失敗：${err.message}`;
        error.hidden = false;
        document.getElementById("updated").textContent = "資料載入失敗";
    } finally {
        loadInProgress = false;
        setRefreshState(succeeded && force ? "done" : "idle");
        if (succeeded && force) {
            refreshDoneTimer = setTimeout(() => {
                setRefreshState("idle");
                refreshDoneTimer = null;
            }, 2200);
        }
    }
}

function initializeMap() {
    const container = document.getElementById("weather-map");
    if (!window.L) {
        container.textContent = "地圖程式庫載入失敗，請檢查網絡連線；仍可切換至資料表查看資料。";
        container.classList.add("map-error");
        return;
    }
    weatherMap = L.map(container, {
        minZoom: 5,
        maxZoom: 17,
        zoomSnap: 1,
        maxBounds: L.latLngBounds(MAP_PAN_LIMIT_BOUNDS),
        maxBoundsViscosity: 1,
        attributionControl: false,
        zoomControl: true,
    }).setView([22.1968, 113.545], 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        minZoom: 5,
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    }).addTo(weatherMap);
    weatherMap.on("resize", updateMapMinimumZoom);
    if (L.markerClusterGroup) {
        stationCluster = L.markerClusterGroup({
            maxClusterRadius: 50,
            disableClusteringAtZoom: 0,
            spiderfyOnMaxZoom: true,
            showCoverageOnHover: false,
            iconCreateFunction: cluster => L.divIcon({
                className: "station-cluster",
                html: `<span>${cluster.getChildCount()}</span>`,
                iconSize: [36, 36],
            }),
        }).addTo(weatherMap);
    }
    updateMapAndGrid();
}

function updateMapMinimumZoom() {
    if (!weatherMap) return;
    const bounds = L.latLngBounds(MACAU_HENGQIN_BOUNDS);
    weatherMap.setMinZoom(weatherMap.getBoundsZoom(bounds, false, L.point(16, 16)));
}

function fitMapToRegion() {
    if (!weatherMap) return;
    updateMapMinimumZoom();
    if (document.getElementById("weather-map").hidden) {
        mapNeedsRefit = true;
        return;
    }
    const viewBounds = document.getElementById("show-hengqin").checked
        ? MACAU_HENGQIN_BOUNDS
        : MACAU_INITIAL_VIEW_BOUNDS;
    weatherMap.fitBounds(viewBounds, {
        paddingTopLeft: [16, 16],
        paddingBottomRight: [46, 16],
        animate: false,
    });
    mapNeedsRefit = false;
}

function stationRecords() {
    if (currentCategory === "waterLevel") {
        return realtimeData.waterLevel.stations.map(station => ({
            ...station, region: "澳門",
        }));
    }
    if (currentCategory === "airQuality") {
        return realtimeData.airQuality.stations.map(station => ({
            ...station, region: "澳門",
        }));
    }
    const stations = realtimeData.weather.stations.map(station => ({
        ...station, region: "澳門",
    }));
    if (document.getElementById("show-hengqin").checked) {
        stations.push(...realtimeData.hengqin.stations.map(station => ({
            ...station, region: "合作區",
        })));
    }
    return stations;
}

function metricValue(station, metric) {
    const value = METRICS[metric].value
        ? METRICS[metric].value(station)
        : station[metric];
    if (value === undefined || value === null || value === "") return "—";
    return `${value}${station[`${metric}Unit`] || METRICS[metric].unit}`;
}

function stationUpdatedAt(station) {
    if (station.recordDateTime || station.updatedAt) {
        return station.recordDateTime || station.updatedAt;
    }
    if (station.region === "合作區") return realtimeData.hengqin.updatedAt;
    if (currentCategory === "waterLevel") return realtimeData.waterLevel.updatedAt;
    if (currentCategory === "airQuality") return realtimeData.airQuality.updatedAt;
    return realtimeData.weather.updatedAt;
}

function renderRealtime() {
    const hourly = realtimeData.hourly;
    const overview = [
        ["氣溫", hourly.temperature, hourly.temperatureUnit, "temperature"],
        ["體感", hourly.feelsLike, "", "feelsLike"],
        ["濕度", hourly.humidity, hourly.humidityUnit, "humidity"],
        ["風向", hourly.windDirection, "", "windDirection"],
        ["風速", hourly.windSpeed, hourly.windSpeedUnit, "windSpeed"],
        ["日高／低", `${hourly.temperatureDailyMax} / ${hourly.temperatureDailyMin}`, hourly.temperatureUnit, "dailyTemperature"],
        ["紫外線指數", hourly.uvIndex, "", "uvIndex"],
    ];
    document.getElementById("realtime-overview").innerHTML = overview.map(([label, value, unit, icon]) => `
        <div class="overview-item">
            <svg class="overview-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                ${OVERVIEW_ICONS[icon]}
            </svg>
            <span>${escapeHtml(label)}</span>
            <strong>${escapeHtml(value ?? "—")}${escapeHtml(unit || "")}</strong></div>
    `).join("");
    const warnings = realtimeData.warnings.items || [];
    const warningStatus = document.getElementById("warning-status");
    warningStatus.classList.toggle("warning-active", warnings.length > 0);
    warningStatus.textContent = warnings.length
        ? `天氣提示：${warnings.map(item => item.title || item.name || item.description || "有生效提示").join("、")}`
        : "目前沒有生效中的天氣警告";
    document.getElementById("station-updated").textContent =
        `澳門 ${realtimeData.weather.updatedAt} 更新`;
    if (weatherMap) {
        updateMapAndGrid();
        if (initialMapFitPending) {
            fitMapToRegion();
            initialMapFitPending = false;
        }
    }
}

function updateMapAndGrid() {
    if (!realtimeData) return;
    const stations = stationRecords();
    const metric = METRICS[currentMetric];
    document.getElementById("station-updated").textContent =
        `${currentCategory === "waterLevel" ? realtimeData.waterLevel.updatedAt
            : currentCategory === "airQuality" ? realtimeData.airQuality.updatedAt
                : realtimeData.weather.updatedAt} 更新 · ${stations.length} 個測站`;
    renderStationGrid(stations, metric);
    if (!weatherMap) return;
    if (stationCluster) stationCluster.clearLayers();
    else stationMarkers.forEach(marker => weatherMap.removeLayer(marker));
    stationMarkers = [];
    stations.forEach(station => {
        const coordinates = station.coordinates;
        const reading = METRICS[currentMetric].value
            ? METRICS[currentMetric].value(station)
            : station[currentMetric];
        if (reading === undefined || reading === null || reading === "") return;
        if (!Array.isArray(coordinates) || coordinates.length !== 2) return;
        const [longitude, latitude] = coordinates.map(Number);
        if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return;
        const value = metricValue(station, currentMetric);
        const icon = L.divIcon({
            className: "station-marker",
            html: `<span class="marker-value ${currentCategory}">${escapeHtml(value)}</span>`,
            iconSize: [110, 30],
            iconAnchor: [49, 15],
        });
        const marker = L.marker([latitude, longitude], { icon });
        if (!stationCluster) marker.addTo(weatherMap);
        marker.bindPopup(popupContent(station, metric, value));
        stationMarkers.push(marker);
    });
    if (stationCluster) stationCluster.addLayers(stationMarkers);
}

function popupContent(station, metric, value) {
    const pollutants = currentCategory === "airQuality"
        ? [["PM2.5", station.pm25], ["PM10", station.pm10], ["NO₂", station.no2],
            ["CO", station.co], ["O₃", station.o3], ["SO₂", station.so2]]
            .filter(([, reading]) => reading !== undefined && reading !== null && reading !== "")
            .map(([label, reading]) => `<li>${escapeHtml(label)}：${escapeHtml(reading)}</li>`).join("")
        : "";
    const timestamp = stationUpdatedAt(station);
    return `<div class="station-popup"><strong>${escapeHtml(station.name)}</strong>
        <div>${escapeHtml(station.region || "")} · ${escapeHtml(metric.label)}：${escapeHtml(value)}</div>
        ${timestamp ? `<small>更新：${escapeHtml(timestamp)}</small>` : ""}
        ${pollutants ? `<ul>${pollutants}</ul>` : ""}</div>`;
}

function renderStationGrid(stations, metric) {
    const target = document.getElementById("station-grid");
    const rows = stations.map(station => {
        const extra = currentCategory === "airQuality"
            ? `<td>${escapeHtml(station.pm25 ?? "—")}</td><td>${escapeHtml(station.pm10 ?? "—")}</td>
                <td>${escapeHtml(station.no2 ?? "—")}</td><td>${escapeHtml(station.co ?? "—")}</td>
                <td>${escapeHtml(station.o3 ?? "—")}</td><td>${escapeHtml(station.so2 ?? "—")}</td>`
            : "";
        const timestamp = stationUpdatedAt(station);
        return `<tr><td>${escapeHtml(station.name)}</td><td>${escapeHtml(station.region)}</td>
            <td>${escapeHtml(metricValue(station, currentMetric))}</td>${extra}
            <td>${escapeHtml(timestamp)}</td></tr>`;
    }).join("");
    const extraHeaders = currentCategory === "airQuality"
        ? "<th>PM2.5</th><th>PM10</th><th>NO₂</th><th>CO</th><th>O₃</th><th>SO₂</th>" : "";
    target.innerHTML = `<div class="table-scroll"><table><thead><tr>
        <th>測站</th><th>區域</th><th>${escapeHtml(metric.label)}</th>${extraHeaders}<th>更新時間</th>
        </tr></thead><tbody>${rows || `<tr><td colspan="8">暫無測站資料</td></tr>`}</tbody></table></div>`;
}

function renderSeriesControls() {
    const typeSelect = document.getElementById("series-type");
    const previousType = typeSelect.value;
    typeSelect.innerHTML = realtimeData.timeSeries.map((series, index) =>
        `<option value="${index}">${escapeHtml(SERIES_LABELS[series.awsTimeSeriesType] || series.awsTimeSeriesType)}</option>`
    ).join("");
    if (previousType && Number(previousType) < realtimeData.timeSeries.length) {
        typeSelect.value = previousType;
    }
    renderSeries();
}

function renderSeries() {
    const seriesGroup = realtimeData.timeSeries[Number(document.getElementById("series-type").value) || 0];
    const stationSelect = document.getElementById("series-station");
    const previousStation = stationSelect.value;
    stationSelect.innerHTML = seriesGroup.stations.map((station, index) =>
        `<option value="${index}">${escapeHtml(station.name)}</option>`
    ).join("");
    const matchingStation = seriesGroup.stations.findIndex(station => station.stationCode === previousStation);
    if (matchingStation >= 0) stationSelect.value = String(matchingStation);
    const station = seriesGroup.stations[Number(stationSelect.value) || 0];
    if (!station) return;
    const hourlyGroups = new Map();
    station.timeSeries.forEach(point => {
        const hour = point.timestamp.slice(0, 13);
        if (!hourlyGroups.has(hour)) hourlyGroups.set(hour, []);
        const value = Number(point.value);
        if (point.value !== "" && point.value !== null && Number.isFinite(value)) {
            hourlyGroups.get(hour).push(value);
        }
    });
    const hourlyBuckets = [...hourlyGroups.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .slice(-24);
    const isWindDirection = seriesGroup.awsTimeSeriesType === "windDirection10Min";
    const labels = hourlyBuckets.map(([hour]) => `${hour.slice(5, 13)}:00`);
    const values = hourlyBuckets.map(([, readings]) => {
        if (!readings.length) return null;
        if (!isWindDirection) {
            return readings.reduce((sum, value) => sum + value, 0) / readings.length;
        }
        const radians = readings.map(value => value * Math.PI / 180);
        const sine = radians.reduce((sum, value) => sum + Math.sin(value), 0);
        const cosine = radians.reduce((sum, value) => sum + Math.cos(value), 0);
        return (Math.atan2(sine, cosine) * 180 / Math.PI + 360) % 360;
    });
    const context = document.getElementById("seriesChart").getContext("2d");
    if (seriesChart) seriesChart.destroy();
    seriesChart = new Chart(context, {
        type: "line",
        data: {
            labels,
            datasets: [{
                label: `${SERIES_LABELS[seriesGroup.awsTimeSeriesType] || seriesGroup.title} (${station.unit})`,
                data: values,
                borderColor: "#168779",
                backgroundColor: "rgba(22,135,121,.12)",
                tension: 0.25,
                pointRadius: 0,
                borderWidth: 2,
                fill: true,
                spanGaps: false,
            }],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { intersect: false, mode: "index" },
            plugins: { legend: { display: true, position: "bottom" } },
            scales: {
                y: { title: { display: true, text: station.unit }, grid: { color: "#eef2f5" } },
                x: { ticks: { maxTicksLimit: 8 }, grid: { display: false } },
            },
        },
    });
    document.getElementById("series-updated").textContent =
        `${station.name} · ${station.publishedAt} 更新`;
}

function startRadar(range) {
    if (!radarData) return;
    currentRange = range;
    frameIndex = 0;
    if (timer) clearInterval(timer);
    const urls = radarData[range];
    const image = document.getElementById("radar-img");
    document.getElementById("radar-hint").textContent = SOURCE_LABEL[range] || "";
    if (!urls || !urls.length) {
        image.removeAttribute("src");
        image.alt = "暫無雷達圖像";
        return;
    }
    const showFrame = index => {
        image.src = urls[index];
        image.onerror = () => {
            frameIndex = (index + 1) % urls.length;
            if (frameIndex !== index) showFrame(frameIndex);
        };
    };
    showFrame(0);
    timer = setInterval(() => {
        frameIndex = (frameIndex + 1) % urls.length;
        showFrame(frameIndex);
    }, 600);
}

function forecastDayLabel(day, index) {
    if (day.dayLabel) return day.dayLabel;
    if (index === 0) return "今日";
    if (index === 1) return "明日";
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day.date || ""));
    if (!match) return "";
    const weekday = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
    return ["週日", "週一", "週二", "週三", "週四", "週五", "週六"][weekday];
}

function forecastShortDate(day) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day.date || ""));
    if (!match) return String(day.date || "").slice(5);
    return `${Number(match[2])}-${Number(match[3])}`;
}

// 七日預報互動：點某一日 → 該日整條垂直高亮框 + 彈出當日天氣描述
let lastForecastRows = [];
let activeForecastDay = -1;

function resetForecastOutlook() {
    const outlook = document.getElementById("forecast-outlook");
    if (!outlook) return;
    outlook.classList.remove("is-covered");
    outlook.style.paddingBottom = "";
}

function clearForecastDay() {
    activeForecastDay = -1;
    resetForecastOutlook();
    const container = document.getElementById("forecast-week");
    const band = container && container.querySelector(".fc-band");
    if (band) band.hidden = true;
    if (container) {
        container.querySelectorAll(".fc-cell.fc-day-active").forEach(cell => cell.classList.remove("fc-day-active"));
        container.querySelectorAll(".fc-hit-cell").forEach(button => button.setAttribute("aria-pressed", "false"));
    }
    const tip = document.getElementById("forecast-tip");
    if (tip) tip.hidden = true;
}

function showForecastTip(index) {
    const card = document.getElementById("forecast-card");
    const container = document.getElementById("forecast-week");
    const tip = document.getElementById("forecast-tip");
    const row = lastForecastRows[index];
    if (!card || !container || !tip || !row) return;

    const temps = Number.isFinite(row.high) && Number.isFinite(row.low)
        ? `${row.low}–${row.high}°C`
        : "";
    const humidity = row.humidityMax !== null && row.humidityMin !== null
        ? `濕度 ${row.humidityMin}–${row.humidityMax}%`
        : "";
    tip.innerHTML = `
        <div class="fc-tip-head">
            <span class="fc-tip-day">${escapeHtml(row.label)} ${escapeHtml(row.date)}</span>
            ${temps ? `<span class="fc-tip-temp">${escapeHtml(temps)}</span>` : ""}
        </div>
        <p class="fc-tip-desc">${escapeHtml(row.desc || "當日暫無天氣描述")}</p>
        ${humidity ? `<p class="fc-tip-hum">${escapeHtml(humidity)}</p>` : ""}`;
    tip.hidden = false;

    // 一律橫向鋪滿卡片：這樣才能完整顯示描述，也不會壓住下面「每日天氣描述」按鈕
    tip.classList.add("fc-tip-full");
    tip.style.left = "";
    tip.style.width = "";

    const cardRect = card.getBoundingClientRect();
    const innerRect = container.getBoundingClientRect();
    const outlookEl = document.getElementById("forecast-outlook");
    const outlookRect = outlookEl && !outlookEl.hidden && outlookEl.getBoundingClientRect().height > 0
        ? outlookEl.getBoundingClientRect()
        : null;

    if (outlookRect) {
        // 直接蓋在淺藍色的「天氣展望」框上：展望暫時隱形但保留高度，版面不跳；
        // 貼士比展望高時補足 padding，避免往下壓到「每日天氣描述」。
        tip.style.top = `${outlookRect.top - cardRect.top}px`;
        outlookEl.classList.add("is-covered");
        const overflow = Math.max(0, tip.offsetHeight - outlookRect.height + 8);
        outlookEl.style.paddingBottom = overflow ? `${10 + overflow}px` : "";
    } else {
        resetForecastOutlook();
        tip.style.top = `${innerRect.bottom - cardRect.top + 10}px`;
    }
}

function bindForecastDays(rows) {
    lastForecastRows = rows;
    activeForecastDay = -1;
    const container = document.getElementById("forecast-week");
    const tip = document.getElementById("forecast-tip");
    if (tip) tip.hidden = true;
    resetForecastOutlook();
    if (!container) return;
    container.querySelectorAll(".fc-hit-cell").forEach(button => {
        button.addEventListener("click", () => {
            const index = Number(button.dataset.index);
            if (!Number.isFinite(index)) return;
            if (index === activeForecastDay) {
                clearForecastDay();
                return;
            }
            activeForecastDay = index;
            const band = container.querySelector(".fc-band");
            if (band && rows.length) {
                // 七欄等寬，用百分比定位就能橫跨圖示列、折線與濕度三行
                band.hidden = false;
                band.style.left = `${(index / rows.length) * 100}%`;
                band.style.width = `${100 / rows.length}%`;
            }
            container.querySelectorAll(".fc-cell.fc-day-active").forEach(cell => cell.classList.remove("fc-day-active"));
            const headCell = container.querySelectorAll(".fc-head .fc-cell")[index];
            if (headCell) headCell.classList.add("fc-day-active");
            container.querySelectorAll(".fc-hit-cell").forEach(item => {
                item.setAttribute("aria-pressed", Number(item.dataset.index) === index ? "true" : "false");
            });
            showForecastTip(index);
        });
    });
}

window.addEventListener("resize", () => {
    if (activeForecastDay >= 0) showForecastTip(activeForecastDay);
});

// 七日預報：上方天氣圖示列 + 中間高／低溫折線（點上標數值）+ 下方濕度區間
function renderForecast() {
    const container = document.getElementById("forecast-week");
    const outlook = document.getElementById("forecast-outlook");
    if (!container) return;

    const days = Array.isArray(forecastData) ? forecastData : [];
    if (!days.length) {
        container.innerHTML = "";
        if (outlook) outlook.hidden = true;
        return;
    }

    const rows = days.map((day, index) => ({
        label: forecastDayLabel(day, index),
        date: forecastShortDate(day),
        high: day.high === null || day.high === undefined ? NaN : Number(day.high),
        low: day.low === null || day.low === undefined ? NaN : Number(day.low),
        desc: day.desc || "",
        iconUrl: day.iconUrl || "",
        humidityMax: day.humidityMax === null || day.humidityMax === undefined ? null : Number(day.humidityMax),
        humidityMin: day.humidityMin === null || day.humidityMin === undefined ? null : Number(day.humidityMin),
    }));

    const highs = rows.map(row => row.high).filter(Number.isFinite);
    const lows = rows.map(row => row.low).filter(Number.isFinite);
    const hasTemps = highs.length > 0 && lows.length > 0;
    const count = rows.length;
    const xUnit = 700 / count;
    const xOf = index => (index + 0.5) * xUnit;
    const xPercent = index => ((index + 0.5) / count) * 100;

    let chart = "";
    if (hasTemps) {
        const maxT = Math.max(...highs);
        const minT = Math.min(...lows);
        const gap = Math.max(maxT - minT, 4);
        const top = maxT + gap * 0.32;
        const bottom = minT - gap * 0.36;
        const yOf = value => ((top - value) / (top - bottom)) * 100;
        const line = key => rows
            .map((row, index) => (Number.isFinite(row[key]) ? `${xOf(index).toFixed(1)},${yOf(row[key]).toFixed(2)}` : ""))
            .filter(Boolean)
            .join(" ");
        const markers = rows.map((row, index) => {
            const parts = [];
            if (Number.isFinite(row.high)) {
                parts.push(`<span class="fc-dot fc-dot-high" style="left:${xPercent(index).toFixed(3)}%;top:${yOf(row.high).toFixed(2)}%"></span>`);
                parts.push(`<span class="fc-val fc-val-high" style="left:${xPercent(index).toFixed(3)}%;top:${yOf(row.high).toFixed(2)}%">${escapeHtml(row.high)}°C</span>`);
            }
            if (Number.isFinite(row.low)) {
                parts.push(`<span class="fc-dot fc-dot-low" style="left:${xPercent(index).toFixed(3)}%;top:${yOf(row.low).toFixed(2)}%"></span>`);
                parts.push(`<span class="fc-val fc-val-low" style="left:${xPercent(index).toFixed(3)}%;top:${yOf(row.low).toFixed(2)}%">${escapeHtml(row.low)}°C</span>`);
            }
            return parts.join("");
        }).join("");
        chart = `
            <div class="fc-sublabel">溫度</div>
            <div class="fc-chart">
                <svg class="fc-svg" viewBox="0 0 700 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
                    <polyline class="fc-line fc-line-high" points="${line("high")}" vector-effect="non-scaling-stroke"></polyline>
                    <polyline class="fc-line fc-line-low" points="${line("low")}" vector-effect="non-scaling-stroke"></polyline>
                </svg>
                ${markers}
            </div>`;
    }

    const humidityCells = rows.map(row => `
        <div class="fc-cell fc-hum-cell">
            <span class="fc-hum-max">${row.humidityMax === null ? "—" : `${escapeHtml(row.humidityMax)}%`}</span>
            <span class="fc-hum-min">${row.humidityMin === null ? "—" : `${escapeHtml(row.humidityMin)}%`}</span>
        </div>`).join("");
    const hasHumidity = rows.some(row => row.humidityMax !== null || row.humidityMin !== null);

    const hitCells = rows.map((row, index) => `
            <button type="button" class="fc-hit-cell" data-index="${index}" aria-pressed="false"
                aria-label="查看 ${escapeHtml(row.label)} ${escapeHtml(row.date)} 的天氣描述"></button>`).join("");

    container.innerHTML = `
      <div class="fc-inner">
        <div class="fc-band" hidden aria-hidden="true"></div>
        <div class="fc-row fc-head">
            ${rows.map(row => `
                <div class="fc-cell">
                    <span class="fc-dayname">${escapeHtml(row.label)}</span>
                    <span class="fc-date">${escapeHtml(row.date)}</span>
                    ${row.iconUrl
                        ? `<img class="fc-icon" src="${escapeHtml(row.iconUrl)}" alt="${escapeHtml(row.desc ? row.desc.slice(0, 20) : "天氣圖示")}" loading="lazy">`
                        : '<span class="fc-icon fc-icon-empty" aria-hidden="true"></span>'}
                </div>`).join("")}
        </div>
        ${chart}
        ${hasHumidity ? `<div class="fc-sublabel">濕度</div><div class="fc-row fc-hum-row">${humidityCells}</div>` : ""}
        <div class="fc-hit" role="group" aria-label="選擇預報日" style="grid-template-columns: repeat(${rows.length}, minmax(0, 1fr))">${hitCells}</div>
      </div>
    `;

    bindForecastDays(rows);

    if (outlook) {
        const text = String(forecastOutlookText || "").trim();
        outlook.textContent = text;
        outlook.hidden = !text;
    }

    const list = document.getElementById("forecast-list");
    if (list) {
        list.innerHTML = rows.map(row => {
            const temps = Number.isFinite(row.high) && Number.isFinite(row.low)
                ? `${escapeHtml(row.low)}–${escapeHtml(row.high)}°C`
                : "—";
            return `
            <li class="forecast-item">
                <div class="date">${escapeHtml(row.label)} ${escapeHtml(row.date)}</div>
                <div class="temps">${temps}</div>
                <div class="forecast-description">${escapeHtml(row.desc)}</div>
            </li>`;
        }).join("");
    }
}

document.querySelectorAll(".radar-controls button").forEach(button => {
    button.addEventListener("click", () => {
        document.querySelectorAll(".radar-controls button").forEach(item => item.classList.remove("active"));
        button.classList.add("active");
        startRadar(button.dataset.range);
    });
});

document.querySelectorAll(".metric-controls button").forEach(button => {
    button.addEventListener("click", () => {
        document.querySelectorAll(".metric-controls button").forEach(item => item.classList.remove("active"));
        button.classList.add("active");
        currentMetric = button.dataset.metric;
        currentCategory = button.dataset.category;
        updateMapAndGrid();
    });
});

document.getElementById("show-hengqin").addEventListener("change", () => {
    updateMapAndGrid();
    mapNeedsRefit = true;
    fitMapToRegion();
});
document.getElementById("series-type").addEventListener("change", renderSeries);
document.getElementById("series-station").addEventListener("change", renderSeries);
document.querySelectorAll(".view-controls button").forEach(button => {
    button.addEventListener("click", () => {
        document.querySelectorAll(".view-controls button").forEach(item => item.classList.remove("active"));
        button.classList.add("active");
        const showMap = button.dataset.view === "map";
        document.getElementById("weather-map").hidden = !showMap;
        document.getElementById("station-grid").hidden = showMap;
        if (showMap && weatherMap) {
            setTimeout(() => {
                weatherMap.invalidateSize();
                if (mapNeedsRefit) fitMapToRegion();
            }, 0);
        }
    });
});

const fabMenu = document.getElementById("fab-menu");
const fabToggle = document.getElementById("fab-toggle");

function setFabMenuOpen(isOpen) {
    fabMenu.hidden = !isOpen;
    fabToggle.setAttribute("aria-expanded", String(isOpen));
    fabToggle.setAttribute("aria-label", isOpen ? "關閉快速跳轉" : "開啟快速跳轉");
    fabToggle.textContent = isOpen ? "×" : "+";
}

fabToggle.addEventListener("click", () => {
    setFabMenuOpen(fabToggle.getAttribute("aria-expanded") !== "true");
});

document.querySelectorAll(".fab-action").forEach(button => {
    button.addEventListener("click", () => {
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const behavior = reduceMotion ? "auto" : "smooth";
        if (button.dataset.target === "page-top") {
            window.scrollTo({ top: 0, behavior });
        } else {
            document.getElementById(button.dataset.target).scrollIntoView({
                behavior,
                block: "start",
            });
        }
        setFabMenuOpen(false);
    });
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape" && fabToggle.getAttribute("aria-expanded") === "true") {
        setFabMenuOpen(false);
        fabToggle.focus();
    }
});

// 天氣圖分頁：香港天氣圖（HKO）／華南氣壓圖（Windy）
const WINDY_EMBED_URL =
    "https://embed.windy.com/embed2.html?lat=21.9&lon=113.55&detailLat=22.19&detailLon=113.54" +
    "&width=650&height=450&zoom=7&level=surface&overlay=pressure&product=ecmwf&menu=&message=" +
    "&marker=&calendar=now&pressure=&type=map&location=coordinates&detail=" +
    "&metricWind=km%2Fh&metricTemp=%C2%B0C&radarRange=-1";

function initWeatherChartTabs() {
    const tabs = Array.from(document.querySelectorAll(".wx-tab"));
    if (!tabs.length) return;
    const panes = { hko: document.getElementById("wx-pane-hko"), windy: document.getElementById("wx-pane-windy") };
    const frame = document.getElementById("windy-frame");
    tabs.forEach(tab => {
        tab.addEventListener("click", () => {
            const key = tab.dataset.wxTab;
            tabs.forEach(item => {
                const active = item === tab;
                item.classList.toggle("active", active);
                item.setAttribute("aria-selected", active ? "true" : "false");
            });
            Object.entries(panes).forEach(([name, pane]) => {
                if (pane) pane.hidden = name !== key;
            });
            if (key === "windy" && frame && !frame.getAttribute("src")) {
                frame.src = WINDY_EMBED_URL;
                frame.addEventListener("load", () => frame.classList.add("loaded"), { once: true });
            }
        });
    });
}

// 註冊 Service Worker：使用相對於頁面的路徑，故 /moweather/ 子目錄與本機根目錄都適用
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
        navigator.serviceWorker
            .register("service-worker.js", { scope: "./" })
            .catch(err => console.warn("Service Worker 註冊失敗：", err));
    });
}

// 通過前端密碼門後才啟動（避免未驗證時就去抓 data.json、畫地圖）
let appStarted = false;

function startApp() {
    if (appStarted) return;
    appStarted = true;
    initRefreshButton();
    initWeatherChartTabs();
    initializeMap();
    loadData();
    setInterval(loadData, 5 * 60 * 1000);
}

if (document.documentElement.classList.contains("gate-ok")) {
    startApp();
} else {
    document.addEventListener("moweather:gate-ok", startApp, { once: true });
}
