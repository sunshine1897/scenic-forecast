#!/usr/bin/env python3
"""
全国摄影气象景观预测 MVP（纯 Python 标准库，零外部依赖）
支持预测：日出、日落、月相、流星、朝霞、晚霞、云海、雾凇、彩虹
数据源：Open-Meteo（免费开源，无需 API Key）
"""

import argparse
import datetime as dt
import json
import math
import sys
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

# 内置常见城市与热门摄影机位（WGS-84 经纬度）
PRESET_LOCATIONS: Dict[str, Tuple[float, float, str]] = {
    "北京": (39.9042, 116.4074, "北京"),
    "上海": (31.2304, 121.4737, "上海"),
    "广州": (23.1291, 113.2644, "广州"),
    "深圳": (22.5431, 114.0579, "深圳"),
    "杭州": (30.2741, 120.1551, "杭州"),
    "成都": (30.5728, 104.0668, "成都"),
    "重庆": (29.5630, 106.5516, "重庆"),
    "西安": (34.3416, 108.9398, "西安"),
    "拉萨": (29.6525, 91.1721, "拉萨"),
    "三亚": (18.2528, 109.5119, "三亚"),
    "哈尔滨": (45.8038, 126.5349, "哈尔滨"),
    "黄山": (30.1333, 118.1667, "安徽·黄山光明顶"),
    "泰山": (36.2561, 117.1008, "山东·泰山玉皇顶"),
    "牛背山": (29.7564, 102.3536, "四川·牛背山"),
    "雾凇岛": (44.0419, 126.4472, "吉林·雾凇岛"),
    "长白山": (42.0056, 128.0556, "吉林·长白山天池"),
    "峨眉山": (29.5170, 103.3320, "四川·峨眉山金顶"),
    "玉龙雪山": (27.1000, 100.1833, "云南·玉龙雪山"),
    "赛里木湖": (44.6000, 81.1667, "新疆·赛里木湖"),
}

# 年度主要流星雨历表 (名称, 活跃开始(月,日), 极大(月,日), 活跃结束(月,日), 理论ZHR)
METEOR_SHOWERS = [
    ("象限仪座流星雨", (1, 1), (1, 4), (1, 12), 110),
    ("天琴座流星雨", (4, 14), (4, 22), (4, 30), 18),
    ("宝瓶座η流星雨", (4, 19), (5, 6), (5, 28), 50),
    ("宝瓶座δ南流星雨", (7, 12), (7, 30), (8, 23), 25),
    ("英仙座流星雨", (7, 17), (8, 13), (8, 24), 100),
    ("天龙座流星雨", (10, 6), (10, 8), (10, 10), 10),
    ("猎户座流星雨", (10, 2), (10, 21), (11, 7), 20),
    ("狮子座流星雨", (11, 6), (11, 17), (11, 30), 15),
    ("双子座流星雨", (12, 4), (12, 14), (12, 20), 150),
    ("小熊座流星雨", (12, 17), (12, 22), (12, 26), 10),
]

TZ_CN = dt.timezone(dt.timedelta(hours=8))


def clamp(val: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, val))


def rating_label(score: float) -> str:
    if score >= 80:
        return "极佳"
    if score >= 60:
        return "良好"
    if score >= 40:
        return "一般"
    return "较差"


def http_get_json(url: str, timeout: int = 15) -> Any:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "ScenicForecastMVP/0.1 (+https://open-meteo.com)"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def resolve_location(city: str) -> Tuple[float, float, str]:
    if city in PRESET_LOCATIONS:
        return PRESET_LOCATIONS[city]
    qs = urllib.parse.urlencode({"name": city, "count": 5, "language": "zh", "format": "json"})
    url = f"https://geocoding-api.open-meteo.com/v1/search?{qs}"
    data = http_get_json(url)
    results = data.get("results") or []
    if not results:
        raise ValueError(f"未找到地点：{city}，可尝试使用 --lat 和 --lon 直接指定经纬度。")
    # 优先选中国境内结果
    cn_results = [r for r in results if r.get("country_code") == "CN"]
    pick = cn_results[0] if cn_results else results[0]
    admin = pick.get("admin1") or ""
    name = pick.get("name") or city
    label = f"{admin}·{name}" if admin and admin != name else name
    return float(pick["latitude"]), float(pick["longitude"]), label


# =====================================================================
# 一、纯本地天文计算：太阳位置 / 日出日落 / 月相 / 流星雨
# =====================================================================

def julian_day(utc_dt: dt.datetime) -> float:
    y = utc_dt.year
    m = utc_dt.month
    d = utc_dt.day + (utc_dt.hour + (utc_dt.minute + utc_dt.second / 60.0) / 60.0) / 24.0
    if m <= 2:
        y -= 1
        m += 12
    a = y // 100
    b = 2 - a + a // 4
    return math.floor(365.25 * (y + 4716)) + math.floor(30.6001 * (m + 1)) + d + b - 1524.5


def solar_position(lat: float, lon: float, utc_dt: dt.datetime) -> Tuple[float, float]:
    """返回 (太阳高度角 deg, 太阳方位角 deg [0=北, 90=东, 180=南, 270=西])"""
    jd = julian_day(utc_dt)
    jc = (jd - 2451545.0) / 36525.0

    geom_mean_long = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360.0
    geom_mean_anom = 357.52911 + jc * (35999.05029 - 0.0001537 * jc)
    eccent = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc)

    rad_anom = math.radians(geom_mean_anom)
    eq_of_ctr = (
        math.sin(rad_anom) * (1.914602 - jc * (0.004817 + 0.000014 * jc))
        + math.sin(2 * rad_anom) * (0.019993 - 0.000101 * jc)
        + math.sin(3 * rad_anom) * 0.000289
    )
    true_long = geom_mean_long + eq_of_ctr
    omega = 125.04 - 1934.136 * jc
    app_long = true_long - 0.00569 - 0.00478 * math.sin(math.radians(omega))

    mean_obliq = 23.0 + (26.0 + ((21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813)))) / 60.0) / 60.0
    obliq_corr = mean_obliq + 0.00256 * math.cos(math.radians(omega))

    decl = math.asin(math.sin(math.radians(obliq_corr)) * math.sin(math.radians(app_long)))
    var_y = math.tan(math.radians(obliq_corr / 2.0)) ** 2
    rad_gml = math.radians(geom_mean_long)
    eq_time = 4.0 * math.degrees(
        var_y * math.sin(2 * rad_gml)
        - 2 * eccent * math.sin(rad_anom)
        + 4 * eccent * var_y * math.sin(rad_anom) * math.cos(2 * rad_gml)
        - 0.5 * var_y * var_y * math.sin(4 * rad_gml)
        - 1.25 * eccent * eccent * math.sin(2 * rad_anom)
    )

    utc_minutes = utc_dt.hour * 60.0 + utc_dt.minute + utc_dt.second / 60.0
    true_solar_time = (utc_minutes + eq_time + 4.0 * lon) % 1440.0
    hour_angle = true_solar_time / 4.0 - 180.0
    if hour_angle < -180.0:
        hour_angle += 360.0

    lat_r = math.radians(lat)
    ha_r = math.radians(hour_angle)
    cos_zenith = clamp(
        math.sin(lat_r) * math.sin(decl) + math.cos(lat_r) * math.cos(decl) * math.cos(ha_r),
        -1.0,
        1.0,
    )
    zenith = math.acos(cos_zenith)
    elevation = 90.0 - math.degrees(zenith)

    # 方位角
    denom = math.cos(lat_r) * math.sin(zenith)
    if abs(denom) < 1e-9:
        azimuth = 180.0
    else:
        cos_az = clamp((math.sin(lat_r) * math.cos(zenith) - math.sin(decl)) / denom, -1.0, 1.0)
        az = math.degrees(math.acos(cos_az))
        azimuth = (az + 180.0) % 360.0 if hour_angle > 0 else (540.0 - az) % 360.0

    return elevation, azimuth


def find_sun_crossing(
    lat: float,
    lon: float,
    date_cn: dt.date,
    target_elev: float,
    rising: bool,
) -> Optional[dt.datetime]:
    """用粗扫描 + 二分法精确查找某日太阳穿过目标高度角的北京时间（精确到秒）"""
    start_cn = dt.datetime(date_cn.year, date_cn.month, date_cn.day, 0, 0, tzinfo=TZ_CN)
    step_min = 10
    prev_t = start_cn
    prev_e, _ = solar_position(lat, lon, prev_t.astimezone(dt.timezone.utc))

    for m in range(step_min, 24 * 60 + 1, step_min):
        cur_t = start_cn + dt.timedelta(minutes=m)
        cur_e, _ = solar_position(lat, lon, cur_t.astimezone(dt.timezone.utc))
        crossed = (prev_e <= target_elev < cur_e) if rising else (prev_e >= target_elev > cur_e)
        if crossed:
            lo, hi = prev_t, cur_t
            for _ in range(16):
                mid = lo + (hi - lo) / 2
                me, _ = solar_position(lat, lon, mid.astimezone(dt.timezone.utc))
                if (me < target_elev) == rising:
                    lo = mid
                else:
                    hi = mid
            return lo + (hi - lo) / 2
        prev_t, prev_e = cur_t, cur_e
    return None


def calc_sun_events(lat: float, lon: float, date_cn: dt.date) -> Dict[str, Any]:
    sunrise = find_sun_crossing(lat, lon, date_cn, -0.833, rising=True)
    sunset = find_sun_crossing(lat, lon, date_cn, -0.833, rising=False)
    blue_am = find_sun_crossing(lat, lon, date_cn, -6.0, rising=True)
    gold_am_end = find_sun_crossing(lat, lon, date_cn, 6.0, rising=True)
    gold_pm_start = find_sun_crossing(lat, lon, date_cn, 6.0, rising=False)
    blue_pm_end = find_sun_crossing(lat, lon, date_cn, -6.0, rising=False)

    sr_az = solar_position(lat, lon, sunrise.astimezone(dt.timezone.utc))[1] if sunrise else 90.0
    ss_az = solar_position(lat, lon, sunset.astimezone(dt.timezone.utc))[1] if sunset else 270.0

    return {
        "sunrise": sunrise,
        "sunset": sunset,
        "sunrise_az": sr_az,
        "sunset_az": ss_az,
        "blue_am": blue_am,
        "gold_am_end": gold_am_end,
        "gold_pm_start": gold_pm_start,
        "blue_pm_end": blue_pm_end,
    }


def calc_moon_phase(date_cn: dt.date) -> Dict[str, Any]:
    """基于朔望月周期计算月相（参考新月：2000-01-06 18:14 UTC）"""
    target_utc = dt.datetime(date_cn.year, date_cn.month, date_cn.day, 12, 0, tzinfo=TZ_CN).astimezone(dt.timezone.utc)
    synodic = 29.530588853
    ref_jd = 2451550.1  # 2000-01-06 14:24 UTC 附近朔日基准
    jd = julian_day(target_utc)
    age = (jd - ref_jd) % synodic
    phase = age / synodic  # 0=新月, 0.5=满月
    illum = (1.0 - math.cos(2.0 * math.pi * phase)) / 2.0 * 100.0

    if phase < 0.03 or phase >= 0.97:
        name = "新月（朔）"
    elif phase < 0.22:
        name = "峨眉月"
    elif phase < 0.28:
        name = "上弦月"
    elif phase < 0.47:
        name = "盈凸月"
    elif phase < 0.53:
        name = "满月（望）"
    elif phase < 0.72:
        name = "亏凸月"
    elif phase < 0.78:
        name = "下弦月"
    else:
        name = "残月"

    return {"name": name, "illumination": round(illum, 1), "age_days": round(age, 1)}


def destination_point(lat: float, lon: float, bearing_deg: float, distance_km: float) -> Tuple[float, float]:
    """球面正算：从 (lat, lon) 沿方位角 bearing_deg 前进 distance_km 后的经纬度"""
    r = 6371.0
    ang = distance_km / r
    b = math.radians(bearing_deg)
    lat1 = math.radians(lat)
    lon1 = math.radians(lon)

    lat2 = math.asin(math.sin(lat1) * math.cos(ang) + math.cos(lat1) * math.sin(ang) * math.cos(b))
    lon2 = lon1 + math.atan2(
        math.sin(b) * math.sin(ang) * math.cos(lat1),
        math.cos(ang) - math.sin(lat1) * math.sin(lat2),
    )
    return round(math.degrees(lat2), 4), round(math.degrees(lon2), 4)


# =====================================================================
# 二、气象数据获取（Open-Meteo 单次批量请求）
# =====================================================================

HOURLY_VARS = [
    "temperature_2m",
    "relative_humidity_2m",
    "dew_point_2m",
    "precipitation",
    "precipitation_probability",
    "cloud_cover",
    "cloud_cover_low",
    "cloud_cover_mid",
    "cloud_cover_high",
    "visibility",
    "wind_speed_10m",
    "temperature_925hPa",
    "temperature_850hPa",
    "temperature_700hPa",
    "relative_humidity_925hPa",
    "relative_humidity_850hPa",
    "relative_humidity_700hPa",
]


def fetch_open_meteo_batch(coords: List[Tuple[float, float]], days: int) -> List[Dict[str, Any]]:
    lats = ",".join(f"{c[0]:.4f}" for c in coords)
    lons = ",".join(f"{c[1]:.4f}" for c in coords)
    qs = urllib.parse.urlencode({
        "latitude": lats,
        "longitude": lons,
        "hourly": ",".join(HOURLY_VARS),
        "timezone": "Asia/Shanghai",
        "forecast_days": days,
    })
    url = f"https://api.open-meteo.com/v1/forecast?{qs}"
    data = http_get_json(url, timeout=20)
    return data if isinstance(data, list) else [data]


def get_hour_record(point_data: Dict[str, Any], target_time_str: str) -> Optional[Dict[str, Any]]:
    hourly = point_data.get("hourly", {})
    times = hourly.get("time", [])
    try:
        idx = times.index(target_time_str)
    except ValueError:
        return None
    return {k: hourly[k][idx] for k in HOURLY_VARS if k in hourly}


# =====================================================================
# 三、景观气象评分模型
# =====================================================================

def score_glow(
    local_rec: Dict[str, Any],
    path_recs: List[Dict[str, Any]],
) -> Tuple[int, str]:
    """朝霞 / 晚霞（火烧云）评分模型"""
    c_low = local_rec.get("cloud_cover_low") or 0.0
    c_mid = local_rec.get("cloud_cover_mid") or 0.0
    c_high = local_rec.get("cloud_cover_high") or 0.0
    vis_km = (local_rec.get("visibility") or 15000.0) / 1000.0
    rh = local_rec.get("relative_humidity_2m") or 50.0
    precip = local_rec.get("precipitation") or 0.0

    # 1. 本地接光幕布分（中高云 30%~75% 最佳，低云越少越好）
    canvas_cloud = min(100.0, c_high * 0.7 + c_mid * 0.6)
    if canvas_cloud < 10:
        s_canvas = canvas_cloud * 3.0  # 无云可烧
    elif canvas_cloud <= 75:
        s_canvas = 65.0 + (1.0 - abs(canvas_cloud - 50.0) / 40.0) * 35.0
    else:
        s_canvas = max(20.0, 90.0 - (canvas_cloud - 75.0) * 2.5)
    # 本地低云遮挡扣分
    s_canvas = clamp(s_canvas - max(0.0, c_low - 25.0) * 0.9)

    # 2. 太阳光路透光率（80km / 180km / 280km 上游低中云加权）
    weights = [0.25, 0.45, 0.30]
    block_sum = 0.0
    for w, rec in zip(weights, path_recs):
        pl = rec.get("cloud_cover_low") or 0.0
        pm = rec.get("cloud_cover_mid") or 0.0
        block_sum += w * min(100.0, pl * 0.85 + pm * 0.45)
    s_path = clamp(100.0 - block_sum * 1.15)

    # 3. 大气通透度与湿度
    s_vis = clamp(vis_km / 20.0 * 100.0)
    s_rh = 100.0 - abs(rh - 58.0) * 1.2
    s_air = clamp(s_vis * 0.65 + clamp(s_rh) * 0.35)

    # 4. 降水惩罚 + 无云/全阻挡硬约束（既要“有云可烧”，也要“有光可照”）
    rain_factor = 1.0 if precip < 0.2 else (0.55 if precip < 1.5 else 0.15)
    raw = (0.45 * s_canvas + 0.40 * s_path + 0.15 * s_air) * rain_factor
    if canvas_cloud < 5:
        raw = min(raw, 28.0)  # 晴空无中高云，顶多有地平线余晖，难出火烧云
    if block_sum > 85:
        raw = min(raw, 25.0)  # 上游光路被厚云彻底封死
    total = int(round(clamp(raw)))

    detail = (
        f"本地高/中/低云 {int(c_high)}%/{int(c_mid)}%/{int(c_low)}%, "
        f"光路阻挡 {int(block_sum)}%, 能见度 {vis_km:.1f}km"
    )
    if precip >= 0.2:
        detail += f", 降水 {precip:.1f}mm"
    return total, detail


def score_cloud_sea(
    point_data: Dict[str, Any],
    date_cn: dt.date,
    elevation_m: float,
) -> Tuple[int, str]:
    """云海评分模型（重点评估清晨 05:00~08:00）"""
    best_score = -1
    best_detail = ""
    best_hour = "06:00"

    for h in (5, 6, 7, 8):
        t_str = f"{date_cn.isoformat()}T{h:02d}:00"
        rec = get_hour_record(point_data, t_str)
        if not rec:
            continue

        t2m = rec.get("temperature_2m") or 10.0
        td2m = rec.get("dew_point_2m") or 5.0
        rh2m = rec.get("relative_humidity_2m") or 60.0
        c_low = rec.get("cloud_cover_low") or 0.0
        c_high = rec.get("cloud_cover_high") or 0.0
        wind = rec.get("wind_speed_10m") or 5.0  # km/h from Open-Meteo
        wind_ms = wind / 3.6

        t925 = rec.get("temperature_925hPa")
        t850 = rec.get("temperature_850hPa")
        t700 = rec.get("temperature_700hPa")
        rh925 = rec.get("relative_humidity_925hPa") or rh2m
        rh850 = rec.get("relative_humidity_850hPa") or rh2m

        # 抬升凝结高度近似 (m AGL)
        lcl_agl = max(0.0, 125.0 * (t2m - td2m))

        # 1. 低层水汽/低云条件 (35%)
        low_rh = max(rh925, rh850) if elevation_m >= 600 else rh2m
        s_moist = clamp((low_rh - 55.0) * 2.2) * 0.6 + clamp(c_low * 1.1) * 0.4

        # 2. 逆温层/大气稳定度 (25%)
        inversion_bonus = 35.0
        inv_tag = "无明显逆温"
        if t925 is not None and t850 is not None and t700 is not None:
            # 正常递减率约 6.5°C/km；925->850 (~750m) 正常降 ~4.8°C，850->700 (~1500m) 正常降 ~9.5°C
            diff_low = t850 - t925
            diff_mid = t700 - t850
            if diff_low > 0 or diff_mid > 0:
                inversion_bonus = 100.0
                inv_tag = "存在逆温层"
            elif diff_low > -2.5 or diff_mid > -5.5:
                inversion_bonus = 70.0
                inv_tag = "层结较稳定"

        # 3. 山顶晴朗度 (25%)
        s_clear = clamp(100.0 - c_high * 0.8)

        # 4. 风速适宜度 (15%)
        s_wind = clamp(100.0 - max(0.0, wind_ms - 3.0) * 15.0)

        raw = 0.35 * s_moist + 0.25 * inversion_bonus + 0.25 * s_clear + 0.15 * s_wind

        # 低海拔修正：低于 400m 平原地区很难形成典型“云海”（多为平流雾/辐射雾）
        if elevation_m < 400:
            raw *= 0.45
            alt_note = f"海拔仅 {int(elevation_m)}m（平原难成云海，偏晨雾）"
        else:
            alt_note = f"海拔 {int(elevation_m)}m"

        sc = int(round(clamp(raw)))
        if sc > best_score:
            best_score = sc
            best_hour = f"{h:02d}:00"
            best_detail = (
                f"{best_hour}最佳 | {alt_note}, 低层湿度 {int(low_rh)}%, "
                f"低云 {int(c_low)}%, {inv_tag}, 风速 {wind_ms:.1f}m/s, 凝结高≈{int(lcl_agl)}m"
            )

    return max(0, best_score), best_detail


def score_rime(point_data: Dict[str, Any], date_cn: dt.date) -> Tuple[int, str]:
    """雾凇评分模型（评估凌晨 03:00~08:00 过冷水凝华条件）"""
    best_score = -1
    best_detail = ""

    for h in (3, 4, 5, 6, 7, 8):
        t_str = f"{date_cn.isoformat()}T{h:02d}:00"
        rec = get_hour_record(point_data, t_str)
        if not rec:
            continue

        t = rec.get("temperature_2m")
        rh = rec.get("relative_humidity_2m") or 0.0
        wind_ms = (rec.get("wind_speed_10m") or 0.0) / 3.6
        precip = rec.get("precipitation") or 0.0
        if t is None:
            continue

        if t >= 0.0:
            sc = 0
            detail = f"凌晨最低温 {t:.1f}°C（需低于 0°C 才可能结雾凇）"
        elif rh < 72.0:
            sc = 0
            detail = f"{h:02d}:00 干冷（{t:.1f}°C，湿度仅 {int(rh)}%），水汽不足无法结雾凇"
        else:
            # 气温分 (-5 ~ -18°C 最佳)
            if -18.0 <= t <= -5.0:
                s_temp = 100.0
            elif -5.0 < t < 0.0:
                s_temp = clamp((-t) / 5.0 * 85.0)
            else:
                s_temp = clamp(100.0 - (-18.0 - t) * 4.0, 40.0, 100.0)

            # 风速分 (1~4 m/s 最佳)
            if 1.0 <= wind_ms <= 4.0:
                s_wind = 100.0
            elif wind_ms < 1.0:
                s_wind = 70.0 + wind_ms * 30.0
            else:
                s_wind = clamp(100.0 - (wind_ms - 4.0) * 18.0)

            s_precip = 100.0 if precip < 0.2 else 40.0
            if rh < 80.0:
                moist_gate = ((rh - 72.0) / 8.0) * 0.35
            elif rh < 85.0:
                moist_gate = 0.35 + ((rh - 80.0) / 5.0) * 0.30
            elif rh < 90.0:
                moist_gate = 0.65 + ((rh - 85.0) / 5.0) * 0.23
            else:
                moist_gate = min(1.0, 0.88 + ((rh - 90.0) / 5.0) * 0.12)

            base_score = 0.50 * s_temp + 0.35 * s_wind + 0.15 * s_precip
            sc = int(round(clamp(base_score * moist_gate)))
            detail = f"{h:02d}:00 气温 {t:.1f}°C, 湿度 {int(rh)}%, 风速 {wind_ms:.1f}m/s"

        if sc > best_score:
            best_score = sc
            best_detail = detail

    return max(0, best_score), best_detail


def score_rainbow(
    point_data: Dict[str, Any],
    lat: float,
    lon: float,
    date_cn: dt.date,
) -> Tuple[int, str]:
    """彩虹评分模型（检查全天太阳高度角 0°~42° 时段的阵雨+透光条件）"""
    best_score = 0
    best_detail = "全天低仰角时段无明显阵雨与阳光共存条件"

    for h in range(5, 21):
        local_dt = dt.datetime(date_cn.year, date_cn.month, date_cn.day, h, 0, tzinfo=TZ_CN)
        elev, _ = solar_position(lat, lon, local_dt.astimezone(dt.timezone.utc))
        if not (1.0 <= elev <= 42.0):
            continue

        t_str = f"{date_cn.isoformat()}T{h:02d}:00"
        rec = get_hour_record(point_data, t_str)
        if not rec:
            continue

        p_prob = rec.get("precipitation_probability") or 0.0
        precip = rec.get("precipitation") or 0.0
        c_total = rec.get("cloud_cover") or 0.0

        # 既要有降水信号，又不能 100% 阴沉无阳光穿透
        if p_prob < 20 and precip < 0.1:
            continue

        s_rain = clamp(p_prob * 0.9 + (25.0 if 0.1 <= precip <= 4.0 else 0.0))
        # 彩虹必须“雨”和“阳光”同时具备，采用几何平均避免 100% 阴天虚高
        if c_total >= 95.0:
            s_sun = 0.0
        elif 30.0 <= c_total <= 80.0:
            s_sun = 100.0 - abs(c_total - 55.0) * 1.2
        elif c_total < 30.0:
            s_sun = 75.0
        else:
            s_sun = clamp((95.0 - c_total) / 15.0 * 70.0)

        sc = int(round(clamp(math.sqrt(s_rain * s_sun))))
        if sc > best_score:
            best_score = sc
            best_detail = (
                f"{h:02d}:00 窗口（太阳高度 {elev:.1f}°）| "
                f"降水概率 {int(p_prob)}%, 降水 {precip:.1f}mm, 总云量 {int(c_total)}%（短临更准）"
            )

    return best_score, best_detail


def score_meteor(
    point_data: Dict[str, Any],
    date_cn: dt.date,
    moon_illum: float,
) -> Tuple[int, str]:
    """流星雨观测指数（历表活跃度 + 夜间云量 + 月光干扰）"""
    # 检查当天是否处于某场流星雨活跃期
    active_info = None
    nearest_info = None
    min_days_to_peak = 999

    for name, (sm, sd), (pm, pd), (em, ed), zhr in METEOR_SHOWERS:
        start_d = dt.date(date_cn.year, sm, sd)
        peak_d = dt.date(date_cn.year, pm, pd)
        end_d = dt.date(date_cn.year, em, ed)
        if start_d <= date_cn <= end_d:
            days_off = abs((date_cn - peak_d).days)
            decay = max(0.15, math.exp(-0.35 * days_off))
            eff_zhr = zhr * decay
            if active_info is None or eff_zhr > active_info[1]:
                active_info = (name, eff_zhr, peak_d, zhr)

        # 寻找未来最近一场流星雨极大期
        next_peak = peak_d if peak_d >= date_cn else dt.date(date_cn.year + 1, pm, pd)
        delta = (next_peak - date_cn).days
        if delta < min_days_to_peak:
            min_days_to_peak = delta
            nearest_info = (name, next_peak, zhr)

    # 统计当晚 21:00~23:00 的平均总云量
    night_clouds = []
    for h in (21, 22, 23):
        rec = get_hour_record(point_data, f"{date_cn.isoformat()}T{h:02d}:00")
        if rec and rec.get("cloud_cover") is not None:
            night_clouds.append(rec["cloud_cover"])
    avg_cloud = sum(night_clouds) / len(night_clouds) if night_clouds else 50.0

    # 观星基础条件（云量 + 月光）
    sky_factor = clamp(100.0 - avg_cloud * 1.1) / 100.0
    moon_factor = clamp(100.0 - moon_illum * 0.75, 25.0, 100.0) / 100.0

    if active_info:
        name, eff_zhr, peak_d, zhr = active_info
        activity_score = clamp(25.0 + math.log1p(eff_zhr) * 18.0)
        total = int(round(clamp(activity_score * sky_factor * moon_factor)))
        detail = (
            f"活跃：{name}（理论ZHR {zhr}，极大 {peak_d.strftime('%m-%d')}）| "
            f"夜间云量 {int(avg_cloud)}%, 月光照明 {moon_illum}%"
        )
    else:
        # 无大型流星雨，仅给出偶发流星/观星条件参考
        total = int(round(clamp(30.0 * sky_factor * moon_factor)))
        n_name, n_peak, n_zhr = nearest_info
        detail = (
            f"当日无大型流星雨（下场：{n_name} {n_peak.strftime('%m-%d')}, ZHR≈{n_zhr}）| "
            f"夜间云量 {int(avg_cloud)}%, 月光 {moon_illum}%"
        )
    return total, detail


# =====================================================================
# 四、主流程与格式化输出
# =====================================================================

def fmt_time(t: Optional[dt.datetime]) -> str:
    return t.strftime("%H:%M") if t else "--:--"


def compute_forecast(
    city: Optional[str] = None,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    days: int = 3,
) -> Dict[str, Any]:
    """核心预测入口，返回结构化 JSON 数据，供 CLI 和 Web API 共用"""
    days = max(1, min(7, int(days)))
    if lat is not None and lon is not None:
        label = city or f"{lat:.4f}, {lon:.4f}"
    else:
        lat, lon, label = resolve_location(city or "北京")

    today = dt.datetime.now(TZ_CN).date()
    dates = [today + dt.timedelta(days=i) for i in range(days)]

    day0_sun = calc_sun_events(lat, lon, dates[0])
    sr_az, ss_az = day0_sun["sunrise_az"], day0_sun["sunset_az"]
    dists = (80.0, 180.0, 280.0)

    coords = [(lat, lon)]
    coords.extend(destination_point(lat, lon, sr_az, d) for d in dists)
    coords.extend(destination_point(lat, lon, ss_az, d) for d in dists)

    batch = fetch_open_meteo_batch(coords, days=days)
    local_data = batch[0]
    sr_path_data = batch[1:4]
    ss_path_data = batch[4:7]
    elevation = float(local_data.get("elevation") or 0.0)

    daily_list: List[Dict[str, Any]] = []
    for d in dates:
        sun = calc_sun_events(lat, lon, d)
        moon = calc_moon_phase(d)

        sr_hour = sun["sunrise"].replace(minute=0, second=0, microsecond=0) if sun["sunrise"] else None
        ss_hour = sun["sunset"].replace(minute=0, second=0, microsecond=0) if sun["sunset"] else None
        if sun["sunrise"] and sun["sunrise"].minute >= 30:
            sr_hour += dt.timedelta(hours=1)
        if sun["sunset"] and sun["sunset"].minute >= 30:
            ss_hour += dt.timedelta(hours=1)

        sr_key = sr_hour.strftime("%Y-%m-%dT%H:00") if sr_hour else f"{d.isoformat()}T06:00"
        ss_key = ss_hour.strftime("%Y-%m-%dT%H:00") if ss_hour else f"{d.isoformat()}T18:00"

        sr_local = get_hour_record(local_data, sr_key) or {}
        sr_paths = [get_hour_record(p, sr_key) or {} for p in sr_path_data]
        ss_local = get_hour_record(local_data, ss_key) or {}
        ss_paths = [get_hour_record(p, ss_key) or {} for p in ss_path_data]

        sc_sr, det_sr = score_glow(sr_local, sr_paths)
        sc_ss, det_ss = score_glow(ss_local, ss_paths)
        sc_cs, det_cs = score_cloud_sea(local_data, d, elevation)
        sc_rm, det_rm = score_rime(local_data, d)
        sc_rb, det_rb = score_rainbow(local_data, lat, lon, d)
        sc_mt, det_mt = score_meteor(local_data, d, moon["illumination"])

        daily_list.append({
            "date": d.isoformat(),
            "weekday": "一二三四五六日"[d.weekday()],
            "items": {
                "morning_glow": {
                    "key": "morning_glow",
                    "name": "朝霞",
                    "score": sc_sr,
                    "rating": rating_label(sc_sr),
                    "summary": f"{sc_sr}分 · {rating_label(sc_sr)}",
                    "detail": det_sr,
                    "metrics": {
                        "high_cloud": int(sr_local.get("cloud_cover_high") or 0),
                        "mid_cloud": int(sr_local.get("cloud_cover_mid") or 0),
                        "low_cloud": int(sr_local.get("cloud_cover_low") or 0),
                        "visibility_km": round((sr_local.get("visibility") or 15000.0) / 1000.0, 1),
                        "time": fmt_time(sun["sunrise"]),
                    },
                },
                "evening_glow": {
                    "key": "evening_glow",
                    "name": "晚霞",
                    "score": sc_ss,
                    "rating": rating_label(sc_ss),
                    "summary": f"{sc_ss}分 · {rating_label(sc_ss)}",
                    "detail": det_ss,
                    "metrics": {
                        "high_cloud": int(ss_local.get("cloud_cover_high") or 0),
                        "mid_cloud": int(ss_local.get("cloud_cover_mid") or 0),
                        "low_cloud": int(ss_local.get("cloud_cover_low") or 0),
                        "visibility_km": round((ss_local.get("visibility") or 15000.0) / 1000.0, 1),
                        "time": fmt_time(sun["sunset"]),
                    },
                },
                "cloud_sea": {
                    "key": "cloud_sea",
                    "name": "云海",
                    "score": sc_cs,
                    "rating": rating_label(sc_cs),
                    "summary": f"{sc_cs}分 · {rating_label(sc_cs)}",
                    "detail": det_cs,
                },
                "rime": {
                    "key": "rime",
                    "name": "雾凇",
                    "score": sc_rm,
                    "rating": rating_label(sc_rm),
                    "summary": f"{sc_rm}分 · {rating_label(sc_rm)}",
                    "detail": det_rm,
                },
                "rainbow": {
                    "key": "rainbow",
                    "name": "彩虹",
                    "score": sc_rb,
                    "rating": rating_label(sc_rb),
                    "summary": f"{sc_rb}分 · {rating_label(sc_rb)}",
                    "detail": det_rb,
                },
                "meteor": {
                    "key": "meteor",
                    "name": "流星",
                    "score": sc_mt,
                    "rating": rating_label(sc_mt),
                    "summary": f"{sc_mt}分 · {rating_label(sc_mt)}",
                    "detail": det_mt,
                },
                "sunrise": {
                    "key": "sunrise",
                    "name": "日出",
                    "score": None,
                    "rating": "天文",
                    "summary": fmt_time(sun["sunrise"]),
                    "detail": (
                        f"日出 {fmt_time(sun['sunrise'])}（方位 {sun['sunrise_az']:.0f}°）| "
                        f"蓝调时刻 {fmt_time(sun['blue_am'])}~{fmt_time(sun['sunrise'])} | "
                        f"黄金时刻至 {fmt_time(sun['gold_am_end'])}"
                    ),
                    "metrics": {
                        "time": fmt_time(sun["sunrise"]),
                        "azimuth": round(sun["sunrise_az"], 1),
                        "blue_start": fmt_time(sun["blue_am"]),
                        "gold_end": fmt_time(sun["gold_am_end"]),
                    },
                },
                "sunset": {
                    "key": "sunset",
                    "name": "日落",
                    "score": None,
                    "rating": "天文",
                    "summary": fmt_time(sun["sunset"]),
                    "detail": (
                        f"日落 {fmt_time(sun['sunset'])}（方位 {sun['sunset_az']:.0f}°）| "
                        f"黄金时刻自 {fmt_time(sun['gold_pm_start'])} | "
                        f"蓝调时刻 {fmt_time(sun['sunset'])}~{fmt_time(sun['blue_pm_end'])}"
                    ),
                    "metrics": {
                        "time": fmt_time(sun["sunset"]),
                        "azimuth": round(sun["sunset_az"], 1),
                        "gold_start": fmt_time(sun["gold_pm_start"]),
                        "blue_end": fmt_time(sun["blue_pm_end"]),
                    },
                },
                "moon": {
                    "key": "moon",
                    "name": "月相",
                    "score": None,
                    "rating": "天文",
                    "summary": f"{moon['name'].split('（')[0]} {moon['illumination']}%",
                    "detail": f"{moon['name']} | 月面照明率 {moon['illumination']}% | 月龄 {moon['age_days']} 天",
                    "metrics": moon,
                },
            },
        })

    return {
        "location": {
            "name": label,
            "lat": round(lat, 4),
            "lon": round(lon, 4),
            "elevation_m": int(round(elevation)),
        },
        "generated_at": dt.datetime.now(TZ_CN).strftime("%Y-%m-%d %H:%M:%S"),
        "source": "Open-Meteo",
        "days": daily_list,
    }


def run_forecast(city: Optional[str], lat: Optional[float], lon: Optional[float], days: int) -> None:
    res = compute_forecast(city=city, lat=lat, lon=lon, days=days)
    loc = res["location"]
    print("=" * 72)
    print(f"📍 地点：{loc['name']}  (纬度 {loc['lat']:.4f}, 经度 {loc['lon']:.4f}, 海拔 {loc['elevation_m']}m)")
    print("📡 数据源：Open-Meteo（本地 + 6个朝/晚霞光路采样点，共 1 次批量请求）")
    print("=" * 72)

    for day in res["days"]:
        it = day["items"]
        print(f"\n📅 {day['date']}（周{day['weekday']}，北京时间）")
        print("-" * 72)
        print(f"  🌅 日出：{it['sunrise']['detail']}")
        print(f"  🌇 日落：{it['sunset']['detail']}")
        print(f"  🌙 月相：{it['moon']['detail']}")
        for icon, k in [("🔥", "morning_glow"), ("🔥", "evening_glow"), ("☁️ ", "cloud_sea"), ("❄️ ", "rime"), ("🌈", "rainbow"), ("☄️ ", "meteor")]:
            item = it[k]
            print(f"  {icon} {item['name']}：{item['score']:3d} 分 [{item['rating']}]  {item['detail']}")
    print()


def main() -> None:
    parser = argparse.ArgumentParser(description="全国摄影气象景观预测 MVP")
    parser.add_argument("city", nargs="?", default="北京", help="城市或景点名（如：北京、黄山、雾凇岛、成都）")
    parser.add_argument("--lat", type=float, default=None, help="直接指定纬度 (WGS-84)")
    parser.add_argument("--lon", type=float, default=None, help="直接指定经度 (WGS-84)")
    parser.add_argument("--days", type=int, default=2, help="预报天数（1~7，默认 2）")
    args = parser.parse_args()

    try:
        run_forecast(args.city, args.lat, args.lon, max(1, min(7, args.days)))
    except Exception as exc:
        print(f"运行失败：{exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
