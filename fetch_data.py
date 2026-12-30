# -*- coding: utf-8 -*-
import json
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin

import requests

HKO_RADAR_JSON = "https://www.hko.gov.hk/wxinfo/radars/temp_json/nradar_img.json"
HKO_BASE = "https://www.hko.gov.hk/wxinfo/radars/"
NMC_GUANGZHOU_RADAR_URL = "https://www.nmc.cn/publish/radar/guang-dong/guang-zhou.htm"
HKO_WEATHER_CHART_INDEX = "https://www.hko.gov.hk/wxinfo/currwx/wxchart/newdwxmap.xml"
HKO_WEATHER_CHART_BASE = "https://www.hko.gov.hk/wxinfo/currwx/wxchart/"
SMG_7DAY_XML = "https://xml.dsmg.gov.mo/c_7daysforecast.xml"
DSMG_CDN = "https://cdn.dsmg.gov.mo/uploads/weather/zh-MO/"
DSMG_API = "https://www.dsmg.gov.mo/api/"

SESSION = requests.Session()
SESSION.headers.update({"User-Agent": "MacauWeatherPWA/1.0"})


class NmcRadarFrameParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []

    def handle_starttag(self, tag, attrs):
        if tag != "div":
            return
        attributes = dict(attrs)
        if "time" not in (attributes.get("class") or "").split():
            return
        image_url = attributes.get("data-img")
        if image_url:
            self.urls.append(urljoin(NMC_GUANGZHOU_RADAR_URL, image_url))


RETRIES = 3
RETRY_BACKOFF = 2.0


def request_with_retry(url, headers=None, **kwargs):
    """DSMG / NMC 偶發 502・503・超時，重試幾次通常就恢復。"""
    last_error = None
    for attempt in range(RETRIES):
        try:
            response = SESSION.get(url, headers=headers, timeout=30, **kwargs)
            response.raise_for_status()
            return response
        except requests.RequestException as exc:
            last_error = exc
            if attempt + 1 < RETRIES:
                time.sleep(RETRY_BACKOFF * (attempt + 1))
    raise last_error


def fetch_json(url, headers=None):
    return request_with_retry(url, headers=headers).json()


def extract_urls(raw_list):
    urls = []
    for item in raw_list:
        match = re.search(r'"(.*?\.jpg)"', item)
        if match:
            urls.append(HKO_BASE + match.group(1))
    return urls


def fetch_radar():
    data = fetch_json(HKO_RADAR_JSON)["radar"]
    return {
        "256": extract_urls(data["range0"]["image"]),
        "128": extract_urls(data["range1"]["image"]),
        "64": extract_urls(data["range2"]["image"]),
    }


def fetch_nmc_radar():
    response = request_with_retry(NMC_GUANGZHOU_RADAR_URL)
    parser = NmcRadarFrameParser()
    parser.feed(response.text)
    if not parser.urls:
        raise ValueError(f"No Guangzhou radar frames found at {NMC_GUANGZHOU_RADAR_URL}")
    return parser.urls


def fetch_weather_chart():
    try:
        charts = fetch_json(HKO_WEATHER_CHART_INDEX).get("isobar") or []
    except requests.RequestException as exc:
        print(f"Warning: HKO weather-chart index unavailable: {exc}")
        return None

    for chart in charts:
        if not isinstance(chart, dict):
            continue
        timestamp = chart.get("Date")
        if not isinstance(timestamp, str) or not re.fullmatch(r"\d{12}", timestamp):
            continue
        image_url = HKO_WEATHER_CHART_BASE + timestamp[:10] + "r.gif"
        try:
            response = SESSION.get(image_url, timeout=30, stream=True)
        except requests.RequestException as exc:
            print(f"Warning: HKO weather-chart image unavailable: {exc}")
            continue
        try:
            if response.status_code == 200 and response.headers.get(
                "Content-Type", ""
            ).lower().startswith("image/"):
                return image_url
        finally:
            response.close()

    print("Warning: HKO did not provide an available weather chart.")
    return None


def fetch_forecast():
    response = SESSION.get(SMG_7DAY_XML, timeout=30)
    response.raise_for_status()
    root = ET.fromstring(response.content)
    days = []
    for forecast in root.findall(".//WeatherForecast"):
        high = low = None
        for temperature in forecast.findall("Temperature"):
            value = temperature.findtext("Value")
            if value is not None:
                if temperature.findtext("Type") == "1":
                    high = int(value)
                elif temperature.findtext("Type") == "2":
                    low = int(value)
        days.append({
            "date": forecast.findtext("ValidFor"),
            "high": high,
            "low": low,
            "desc": forecast.findtext("WeatherDescription", "").strip(),
        })
    return days


def with_coordinates(station, locations):
    item = dict(station)
    location = locations.get(item.get("slug"))
    longitude = str(item.get("longitude") or "").strip()
    latitude = str(item.get("latitude") or "").strip()
    if location:
        item["coordinates"] = location
    elif longitude and latitude:
        item["coordinates"] = [float(longitude), float(latitude)]
    else:
        item["coordinates"] = None
    return item


def fetch_realtime():
    headers = {"Api-Language": "zh-MO"}
    station_info = {
        station_type: fetch_json(
            DSMG_API + "station-info/" + station_type, headers=headers
        )["data"]
        for station_type in ("Weather", "WaterLevel", "AirQuality")
    }

    def station_coordinates(station):
        longitude = str(station.get("longitude") or "").strip()
        latitude = str(station.get("latitude") or "").strip()
        if not longitude or not latitude:
            return None
        return [float(longitude), float(latitude)]

    def station_location_map(stations):
        result = {}
        for station in stations:
            coordinates = station_coordinates(station)
            if coordinates is not None:
                result[station["slug"]] = coordinates
        return result

    locations = {
        station_type: station_location_map(stations)
        for station_type, stations in station_info.items()
    }

    weather = fetch_json(DSMG_CDN + "realTimeWeather.json")
    hengqin = fetch_json(DSMG_CDN + "hengqinActualWeather.json")
    hourly = fetch_json(DSMG_CDN + "hourlyWeather.json")
    water = fetch_json(DSMG_CDN + "ftgms.json")
    air = fetch_json(DSMG_CDN + "hourlyIndex.json")
    warnings = fetch_json(DSMG_CDN + "activeWarning.json")
    series = fetch_json(DSMG_CDN + "awsTimeSeries.json")

    weather_stations = [
        with_coordinates(station, locations["Weather"])
        for station in weather["realTimeWeather"]["stations"]
    ]
    hengqin_stations = [
        with_coordinates(station, {})
        for station in hengqin["hengqinActualWeather"]["stations"]
    ]
    water_stations = [
        with_coordinates(station, locations["WaterLevel"])
        for station in water["ftgms"]["stations"]
    ]
    air_stations = [
        with_coordinates(
            {
                **station,
                "slug": station["code"],
                "name": station["stationName"],
                "airQualityIndex": station["realTimeIndex"],
            },
            locations["AirQuality"],
        )
        for station in air["hourlyIndex"]["hos"]
    ]

    return {
        "hourly": hourly["hourlyWeather"],
        "weather": {
            "updatedAt": weather["realTimeWeather"]["updatedAt"],
            "stations": weather_stations,
        },
        "hengqin": {
            "updatedAt": hengqin["hengqinActualWeather"]["updatedAt"],
            "stations": hengqin_stations,
        },
        "waterLevel": {
            "updatedAt": water["ftgms"]["updatedAt"],
            "stations": water_stations,
        },
        "airQuality": {
            "updatedAt": air["hourlyIndex"]["updatedAt"],
            "stations": air_stations,
        },
        "warnings": {
            "updatedAt": warnings["updateTime"],
            "items": warnings["activeWarning"],
        },
        "timeSeries": series["awsTimeSeries"],
    }


def load_previous():
    try:
        return json.loads(Path("data.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def guard(label, factory, fallback):
    """單一來源失敗不再拖垮整輪：印出警告並沿用上一次的值。"""
    try:
        return factory(), True
    except Exception as exc:  # 網絡錯誤、解析錯誤、格式錯誤都在此收斂
        print(f"Warning: {label} 抓取失敗，沿用上一次的資料：{exc}")
        return fallback, False


def describe(data):
    if not isinstance(data, dict):
        return "（沿用上一次的資料）"
    counts = [
        (data.get("weather", {}).get("stations"), "Macau weather stations"),
        (data.get("hengqin", {}).get("stations"), "Hengqin stations"),
        (data.get("waterLevel", {}).get("stations"), "water-level stations"),
        (data.get("airQuality", {}).get("stations"), "air-quality stations"),
    ]
    parts = []
    for stations, label in counts:
        if isinstance(stations, list):
            parts.append(f"{len(stations)} {label}")
    return ", ".join(parts) if parts else "（無實時資料）"


def main():
    previous = load_previous()
    prev_radar = previous.get("radar") or {}

    radar, radar_ok = guard(
        "HKO 雷達",
        fetch_radar,
        {key: prev_radar.get(key) or [] for key in ("256", "128", "64")},
    )
    radar["gd"], gd_ok = guard("NMC 廣州雷達", fetch_nmc_radar, prev_radar.get("gd") or [])
    chart, chart_ok = guard("HKO 天氣圖", fetch_weather_chart, previous.get("weatherChart"))
    forecast, forecast_ok = guard("DSMG 7 天預報", fetch_forecast, previous.get("forecast"))
    realtime, realtime_ok = guard("DSMG 實時資料", fetch_realtime, previous.get("realtime"))

    if not any((radar_ok, gd_ok, chart_ok, forecast_ok, realtime_ok)):
        raise SystemExit("所有資料來源都失敗，data.json 保持不變。")

    payload = {
        "radar": radar,
        "weatherChart": chart,
        "forecast": forecast,
        "realtime": realtime,
        "updated": datetime.now().astimezone().isoformat(timespec="minutes"),
    }

    target = Path("data.json")
    temporary = target.with_suffix(".json.tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    temporary.replace(target)
    print("data.json updated: " + describe(realtime))
    stale = [
        label
        for label, ok in (
            ("HKO 雷達", radar_ok),
            ("NMC 廣州雷達", gd_ok),
            ("HKO 天氣圖", chart_ok),
            ("DSMG 7 天預報", forecast_ok),
            ("DSMG 實時資料", realtime_ok),
        )
        if not ok
    ]
    if stale:
        print("沿用上一次資料的來源：" + "、".join(stale))


if __name__ == "__main__":
    main()
