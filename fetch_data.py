# -*- coding: utf-8 -*-
import json
import re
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


def fetch_json(url, headers=None):
    response = SESSION.get(url, headers=headers, timeout=30)
    response.raise_for_status()
    return response.json()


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
    response = SESSION.get(NMC_GUANGZHOU_RADAR_URL, timeout=30)
    response.raise_for_status()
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


def main():
    radar = fetch_radar()
    radar["gd"] = fetch_nmc_radar()
    payload = {
        "radar": radar,
        "weatherChart": fetch_weather_chart(),
        "forecast": fetch_forecast(),
        "realtime": fetch_realtime(),
        "updated": datetime.now().astimezone().isoformat(timespec="minutes"),
    }
    target = Path("data.json")
    temporary = target.with_suffix(".json.tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    temporary.replace(target)
    print(
        "data.json updated: "
        + str(len(payload["realtime"]["weather"]["stations"]))
        + " Macau weather stations, "
        + str(len(payload["realtime"]["hengqin"]["stations"]))
        + " Hengqin stations, "
        + str(len(payload["realtime"]["waterLevel"]["stations"]))
        + " water-level stations, "
        + str(len(payload["realtime"]["airQuality"]["stations"]))
        + " air-quality stations."
    )


if __name__ == "__main__":
    main()
