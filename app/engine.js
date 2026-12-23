/**
 * 纯前端摄影气象景观预测引擎（零后端依赖，直接运行在手机浏览器 / PWA / Capacitor 中）
 * 包含：
 * 1. 本地天文算法：太阳高度角/方位角、日出/日落/蓝调/黄金时刻、月相盈亏、年度流星雨历表
 * 2. 气象评分模型：朝霞/晚霞（含 80/180/280km 光路剖面）、云海（含逐小时数据）、雾凇（含凌晨温湿曲线）、彩虹、流星
 * 3. 本地缓存（localStorage 1 小时 5km 网格缓存）+ 地理编码搜索
 */

export const PRESET_LOCATIONS = [
  { key: "黄山", name: "安徽·黄山光明顶", lat: 30.1333, lon: 118.1667 },
  { key: "雾凇岛", name: "吉林·雾凇岛", lat: 44.0419, lon: 126.4472 },
  { key: "牛背山", name: "四川·牛背山", lat: 29.7564, lon: 102.3536 },
  { key: "北京", name: "北京", lat: 39.9042, lon: 116.4074 },
  { key: "杭州", name: "浙江·杭州", lat: 30.2741, lon: 120.1551 },
  { key: "成都", name: "四川·成都", lat: 30.5728, lon: 104.0668 },
  { key: "拉萨", name: "西藏·拉萨", lat: 29.6525, lon: 91.1721 },
  { key: "三亚", name: "海南·三亚", lat: 18.2528, lon: 109.5119 },
  { key: "赛里木湖", name: "新疆·赛里木湖", lat: 44.6, lon: 81.1667 },
  { key: "泰山", name: "山东·泰山玉皇顶", lat: 36.2561, lon: 117.1008 },
  { key: "峨眉山", name: "四川·峨眉山金顶", lat: 29.517, lon: 103.332 },
  { key: "长白山", name: "吉林·长白山天池", lat: 42.0056, lon: 128.0556 },
  { key: "上海", name: "上海", lat: 31.2304, lon: 121.4737 },
  { key: "广州", name: "广东·广州", lat: 23.1291, lon: 113.2644 },
];

export const METEOR_SHOWERS = [
  { name: "象限仪座流星雨", start: [1, 1], peak: [1, 4], end: [1, 12], zhr: 110 },
  { name: "天琴座流星雨", start: [4, 14], peak: [4, 22], end: [4, 30], zhr: 18 },
  { name: "宝瓶座η流星雨", start: [4, 19], peak: [5, 6], end: [5, 28], zhr: 50 },
  { name: "宝瓶座δ南流星雨", start: [7, 12], peak: [7, 30], end: [8, 23], zhr: 25 },
  { name: "英仙座流星雨", start: [7, 17], peak: [8, 13], end: [8, 24], zhr: 100 },
  { name: "天龙座流星雨", start: [10, 6], peak: [10, 8], end: [10, 10], zhr: 10 },
  { name: "猎户座流星雨", start: [10, 2], peak: [10, 21], end: [11, 7], zhr: 20 },
  { name: "狮子座流星雨", start: [11, 6], peak: [11, 17], end: [11, 30], zhr: 15 },
  { name: "双子座流星雨", start: [12, 4], peak: [12, 14], end: [12, 20], zhr: 150 },
  { name: "小熊座流星雨", start: [12, 17], peak: [12, 22], end: [12, 26], zhr: 10 },
];

const HOURLY_VARS = [
  "temperature_2m",
  "relative_humidity_2m",
  "dew_point_2m",
  "precipitation",
  "rain",
  "snowfall",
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
];

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const CACHE_TTL_MS = 3600 * 1000;

export function clamp(v, lo = 0, hi = 100) {
  return Math.max(lo, Math.min(hi, v));
}

export function ratingLabel(score) {
  if (score >= 80) return "极佳";
  if (score >= 60) return "良好";
  if (score >= 40) return "一般";
  return "较差";
}

// ============================================================================
// 北京时间日期辅助（统一按 UTC+8 处理，不依赖手机系统时区）
// ============================================================================
function getChinaTodayParts() {
  const cnMs = Date.now() + 8 * 3600 * 1000;
  const d = new Date(cnMs);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

function addDays({ y, m, d }, offset) {
  const dt = new Date(Date.UTC(y, m - 1, d + offset));
  return {
    y: dt.getUTCFullYear(),
    m: dt.getUTCMonth() + 1,
    d: dt.getUTCDate(),
    iso: `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`,
    weekday: "日一二三四五六"[dt.getUTCDay()],
  };
}

function cnToUtcMs(y, m, d, hourFloat) {
  return Date.UTC(y, m - 1, d, 0, 0, 0) + (hourFloat - 8) * 3600 * 1000;
}

function formatCnHour(utcMs) {
  if (utcMs == null) return "--:--";
  const cn = new Date(utcMs + 8 * 3600 * 1000);
  const hh = String(cn.getUTCHours()).padStart(2, "0");
  const mm = String(cn.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function utcMsToCnHourFloat(utcMs) {
  if (utcMs == null) return null;
  const cn = new Date(utcMs + 8 * 3600 * 1000);
  return cn.getUTCHours() + cn.getUTCMinutes() / 60;
}

function shiftMinutes(hhmm, deltaMin) {
  if (!hhmm || hhmm === "--:--") return "--:--";
  const [h, m] = hhmm.split(":").map(Number);
  const total = ((h * 60 + m + deltaMin) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

// ============================================================================
// 一、纯本地天文计算
// ============================================================================
function julianDayFromUtcMs(utcMs) {
  return utcMs / 86400000 + 2440587.5;
}

export function solarPosition(lat, lon, utcMs) {
  const jd = julianDayFromUtcMs(utcMs);
  const jc = (jd - 2451545.0) / 36525.0;

  const geomMeanLong = ((280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360 + 360) % 360;
  const geomMeanAnom = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const eccent = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);

  const radAnom = geomMeanAnom * RAD;
  const eqOfCtr =
    Math.sin(radAnom) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin(2 * radAnom) * (0.019993 - 0.000101 * jc) +
    Math.sin(3 * radAnom) * 0.000289;

  const trueLong = geomMeanLong + eqOfCtr;
  const omega = 125.04 - 1934.136 * jc;
  const appLong = trueLong - 0.00569 - 0.00478 * Math.sin(omega * RAD);

  const meanObliq = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliqCorr = meanObliq + 0.00256 * Math.cos(omega * RAD);

  const decl = Math.asin(Math.sin(obliqCorr * RAD) * Math.sin(appLong * RAD));
  const varY = Math.tan((obliqCorr / 2) * RAD) ** 2;
  const radGml = geomMeanLong * RAD;
  const eqTime =
    4 *
    DEG *
    (varY * Math.sin(2 * radGml) -
      2 * eccent * Math.sin(radAnom) +
      4 * eccent * varY * Math.sin(radAnom) * Math.cos(2 * radGml) -
      0.5 * varY * varY * Math.sin(4 * radGml) -
      1.25 * eccent * eccent * Math.sin(2 * radAnom));

  const d = new Date(utcMs);
  const utcMinutes = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
  const trueSolarTime = ((utcMinutes + eqTime + 4 * lon) % 1440 + 1440) % 1440;
  let hourAngle = trueSolarTime / 4 - 180;
  if (hourAngle < -180) hourAngle += 360;

  const latR = lat * RAD;
  const haR = hourAngle * RAD;
  const cosZenith = clamp(
    Math.sin(latR) * Math.sin(decl) + Math.cos(latR) * Math.cos(decl) * Math.cos(haR),
    -1,
    1
  );
  const zenith = Math.acos(cosZenith);
  const elevation = 90 - zenith * DEG;

  const denom = Math.cos(latR) * Math.sin(zenith);
  let azimuth = 180;
  if (Math.abs(denom) > 1e-9) {
    const cosAz = clamp((Math.sin(latR) * Math.cos(zenith) - Math.sin(decl)) / denom, -1, 1);
    const az = Math.acos(cosAz) * DEG;
    azimuth = hourAngle > 0 ? (az + 180) % 360 : (540 - az) % 360;
  }

  return { elevation, azimuth };
}

function findSunCrossing(lat, lon, dateObj, targetElev, rising) {
  const startUtc = cnToUtcMs(dateObj.y, dateObj.m, dateObj.d, 0);
  const stepMs = 10 * 60 * 1000;
  let prevT = startUtc;
  let prevE = solarPosition(lat, lon, prevT).elevation;

  for (let m = 10; m <= 1440; m += 10) {
    const curT = startUtc + m * 60 * 1000;
    const curE = solarPosition(lat, lon, curT).elevation;
    const crossed = rising ? prevE <= targetElev && curE > targetElev : prevE >= targetElev && curE < targetElev;
    if (crossed) {
      let lo = prevT;
      let hi = curT;
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) / 2;
        const me = solarPosition(lat, lon, mid).elevation;
        if ((me < targetElev) === rising) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    }
    prevT = curT;
    prevE = curE;
  }
  return null;
}

export function calcSunEvents(lat, lon, dateObj) {
  const sunrise = findSunCrossing(lat, lon, dateObj, -0.833, true);
  const sunset = findSunCrossing(lat, lon, dateObj, -0.833, false);
  const blueAm = findSunCrossing(lat, lon, dateObj, -6.0, true);
  const goldAmEnd = findSunCrossing(lat, lon, dateObj, 6.0, true);
  const goldPmStart = findSunCrossing(lat, lon, dateObj, 6.0, false);
  const bluePmEnd = findSunCrossing(lat, lon, dateObj, -6.0, false);

  const sunriseAz = sunrise ? solarPosition(lat, lon, sunrise).azimuth : 90;
  const sunsetAz = sunset ? solarPosition(lat, lon, sunset).azimuth : 270;

  return {
    sunrise,
    sunset,
    blueAm,
    goldAmEnd,
    goldPmStart,
    bluePmEnd,
    sunriseStr: formatCnHour(sunrise),
    sunsetStr: formatCnHour(sunset),
    blueAmStr: formatCnHour(blueAm),
    goldAmEndStr: formatCnHour(goldAmEnd),
    goldPmStartStr: formatCnHour(goldPmStart),
    bluePmEndStr: formatCnHour(bluePmEnd),
    sunriseAz: Math.round(sunriseAz * 10) / 10,
    sunsetAz: Math.round(sunsetAz * 10) / 10,
  };
}

export function calcMoonPhase(dateObj) {
  const utcMs = cnToUtcMs(dateObj.y, dateObj.m, dateObj.d, 12);
  const synodic = 29.530588853;
  const refJd = 2451550.1;
  const jd = julianDayFromUtcMs(utcMs);
  const age = (((jd - refJd) % synodic) + synodic) % synodic;
  const phase = age / synodic; // 0=新月, 0.5=满月
  const illumination = Math.round(((1 - Math.cos(2 * Math.PI * phase)) / 2) * 1000) / 10;

  let name = "残月";
  if (phase < 0.03 || phase >= 0.97) name = "新月（朔）";
  else if (phase < 0.22) name = "峨眉月";
  else if (phase < 0.28) name = "上弦月";
  else if (phase < 0.47) name = "盈凸月";
  else if (phase < 0.53) name = "满月（望）";
  else if (phase < 0.72) name = "亏凸月";
  else if (phase < 0.78) name = "下弦月";

  let stargazeTip = "月光微弱，非常适合银河与深空星空拍摄";
  if (illumination >= 75) stargazeTip = "月光极强，会严重冲淡银河与暗流星，建议改拍月景";
  else if (illumination >= 40) stargazeTip = "有一定月光干扰，建议在月落之后或月出之前拍星";

  return {
    name,
    shortName: name.split("（")[0],
    illumination,
    ageDays: Math.round(age * 10) / 10,
    phase,
    stargazeTip,
  };
}

function destinationPoint(lat, lon, bearingDeg, distanceKm) {
  const R = 6371.0;
  const ang = distanceKm / R;
  const b = bearingDeg * RAD;
  const lat1 = lat * RAD;
  const lon1 = lon * RAD;

  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(ang) + Math.cos(lat1) * Math.sin(ang) * Math.cos(b));
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(b) * Math.sin(ang) * Math.cos(lat1),
      Math.cos(ang) - Math.sin(lat1) * Math.sin(lat2)
    );
  return [Math.round(lat2 * DEG * 10000) / 10000, Math.round(lon2 * DEG * 10000) / 10000];
}

// ============================================================================
// 二、Open-Meteo 地理编码与气象批量拉取
// ============================================================================
export async function resolveLocation(query) {
  const q = (query || "").trim();
  const preset = PRESET_LOCATIONS.find((p) => p.key === q || p.name === q);
  if (preset) return { ...preset };

  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=zh&format=json`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`地理搜索失败 (${resp.status})`);
  const data = await resp.json();
  const list = data.results || [];
  if (!list.length) throw new Error(`未找到地点「${q}」，请尝试更常见的城市名`);
  const pick = list.find((r) => r.country_code === "CN") || list[0];
  const admin = pick.admin1 || "";
  const label = admin && admin !== pick.name ? `${admin}·${pick.name}` : pick.name;
  return {
    key: pick.name,
    name: label,
    lat: Math.round(pick.latitude * 10000) / 10000,
    lon: Math.round(pick.longitude * 10000) / 10000,
  };
}

async function fetchOpenMeteoBatch(coords, days) {
  const lats = coords.map((c) => c[0].toFixed(4)).join(",");
  const lons = coords.map((c) => c[1].toFixed(4)).join(",");
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}` +
    `&hourly=${HOURLY_VARS.join(",")}&timezone=Asia%2FShanghai&forecast_days=${days}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`气象数据拉取失败 (${resp.status})`);
  const data = await resp.json();
  return Array.isArray(data) ? data : [data];
}

function getHourRecord(pointData, targetTimeStr) {
  const hourly = pointData?.hourly;
  if (!hourly || !hourly.time) return null;
  const idx = hourly.time.indexOf(targetTimeStr);
  if (idx < 0) return null;
  const rec = {};
  for (const k of HOURLY_VARS) {
    if (k in hourly) rec[k] = hourly[k][idx];
  }
  return rec;
}

// ============================================================================
// 三、六大气象景观评分模型（带可视化原始指标）
// ============================================================================
function scoreGlow(localRec, pathRecs, azimuth, targetTimeStr) {
  const cLow = localRec?.cloud_cover_low ?? 0;
  const cMid = localRec?.cloud_cover_mid ?? 0;
  const cHigh = localRec?.cloud_cover_high ?? 0;
  const visKm = Math.round(((localRec?.visibility ?? 15000) / 1000) * 10) / 10;
  const rh = localRec?.relative_humidity_2m ?? 50;
  const precip = localRec?.precipitation ?? 0;

  const canvasCloud = Math.min(100, cHigh * 0.7 + cMid * 0.6);
  let sCanvas;
  if (canvasCloud < 10) sCanvas = canvasCloud * 3.0;
  else if (canvasCloud <= 75) sCanvas = 65 + (1 - Math.abs(canvasCloud - 50) / 40) * 35;
  else sCanvas = Math.max(20, 90 - (canvasCloud - 75) * 2.5);
  sCanvas = clamp(sCanvas - Math.max(0, cLow - 25) * 0.9);

  const weights = [0.25, 0.45, 0.3];
  const dists = [80, 180, 280];
  let blockSum = 0;
  const pathProfile = pathRecs.map((rec, i) => {
    const pl = rec?.cloud_cover_low ?? 0;
    const pm = rec?.cloud_cover_mid ?? 0;
    const block = Math.min(100, Math.round(pl * 0.85 + pm * 0.45));
    blockSum += weights[i] * block;
    return { distKm: dists[i], low: Math.round(pl), mid: Math.round(pm), block };
  });
  const sPath = clamp(100 - blockSum * 1.15);

  const sVis = clamp((visKm / 20) * 100);
  const sRh = clamp(100 - Math.abs(rh - 58) * 1.2);
  const sAir = clamp(sVis * 0.65 + sRh * 0.35);

  const rainFactor = precip < 0.2 ? 1.0 : precip < 1.5 ? 0.55 : 0.15;
  let raw = (0.45 * sCanvas + 0.4 * sPath + 0.15 * sAir) * rainFactor;
  if (canvasCloud < 5) raw = Math.min(raw, 28);
  if (blockSum > 85) raw = Math.min(raw, 25);
  const score = Math.round(clamp(raw));

  let detail = `本地高/中/低云 ${Math.round(cHigh)}%/${Math.round(cMid)}%/${Math.round(cLow)}%，上游光路阻挡 ${Math.round(blockSum)}%，能见度 ${visKm}km`;
  if (precip >= 0.2) detail += `，降水 ${precip.toFixed(1)}mm`;

  return {
    score,
    rating: ratingLabel(score),
    detail,
    metrics: {
      highCloud: Math.round(cHigh),
      midCloud: Math.round(cMid),
      lowCloud: Math.round(cLow),
      blockSum: Math.round(blockSum),
      visKm,
      azimuth,
      time: targetTimeStr,
      arriveBy: shiftMinutes(targetTimeStr, -30),
      pathProfile,
    },
  };
}

function scoreCloudSea(pointData, dateObj, elevationM) {
  let bestScore = -1;
  let bestDetail = "";
  let bestHour = "06:00";
  const series = [];

  for (let h = 4; h <= 9; h++) {
    const rec = getHourRecord(pointData, `${dateObj.iso}T${String(h).padStart(2, "0")}:00`);
    if (!rec) continue;

    const t2m = rec.temperature_2m ?? 10;
    const td2m = rec.dew_point_2m ?? 5;
    const rh2m = rec.relative_humidity_2m ?? 60;
    const cLow = rec.cloud_cover_low ?? 0;
    const cHigh = rec.cloud_cover_high ?? 0;
    const windMs = (rec.wind_speed_10m ?? 5) / 3.6;

    const t925 = rec.temperature_925hPa;
    const t850 = rec.temperature_850hPa;
    const t700 = rec.temperature_700hPa;
    const rh925 = rec.relative_humidity_925hPa ?? rh2m;
    const rh850 = rec.relative_humidity_850hPa ?? rh2m;

    const lclAgl = Math.max(0, Math.round(125 * (t2m - td2m)));
    const lowRh = elevationM >= 600 ? Math.max(rh925, rh850) : rh2m;
    const sMoist = clamp((lowRh - 55) * 2.2) * 0.6 + clamp(cLow * 1.1) * 0.4;

    let invBonus = 35;
    let invTag = "无明显逆温";
    if (t925 != null && t850 != null && t700 != null) {
      const dLow = t850 - t925;
      const dMid = t700 - t850;
      if (dLow > 0 || dMid > 0) {
        invBonus = 100;
        invTag = "存在逆温层";
      } else if (dLow > -2.5 || dMid > -5.5) {
        invBonus = 70;
        invTag = "层结较稳定";
      }
    }

    const sClear = clamp(100 - cHigh * 0.8);
    const sWind = clamp(100 - Math.max(0, windMs - 3) * 15);

    let raw = 0.35 * sMoist + 0.25 * invBonus + 0.25 * sClear + 0.15 * sWind;
    let altNote = `海拔 ${Math.round(elevationM)}m`;
    if (elevationM < 400) {
      raw *= 0.45;
      altNote = `海拔仅 ${Math.round(elevationM)}m（平原偏晨雾）`;
    }

    const sc = Math.round(clamp(raw));
    series.push({ hour: `${String(h).padStart(2, "0")}:00`, score: sc, rh: Math.round(lowRh), lowCloud: Math.round(cLow) });
    if (sc > bestScore) {
      bestScore = sc;
      bestHour = `${String(h).padStart(2, "0")}:00`;
      bestDetail = `${bestHour}最佳 | ${altNote}，低层湿度 ${Math.round(lowRh)}%，低云 ${Math.round(cLow)}%，${invTag}，风速 ${windMs.toFixed(1)}m/s，凝结高≈${lclAgl}m`;
    }
  }

  return {
    score: Math.max(0, bestScore),
    rating: ratingLabel(Math.max(0, bestScore)),
    detail: bestDetail,
    metrics: { bestHour, elevationM: Math.round(elevationM), series },
  };
}

function scoreRime(pointData, dateObj) {
  let bestScore = -1;
  let bestDetail = "";
  let bestHour = "06:00";
  const series = [];

  for (let h = 3; h <= 8; h++) {
    const rec = getHourRecord(pointData, `${dateObj.iso}T${String(h).padStart(2, "0")}:00`);
    if (!rec || rec.temperature_2m == null) continue;

    const t = rec.temperature_2m;
    const rh = rec.relative_humidity_2m ?? 0;
    const windMs = (rec.wind_speed_10m ?? 0) / 3.6;
    const precip = rec.precipitation ?? 0;

    let sc = 0;
    let detail = `凌晨气温 ${t.toFixed(1)}°C，湿度 ${Math.round(rh)}%`;
    if (t >= 0) {
      detail = `凌晨气温 ${t.toFixed(1)}°C（需低于 0°C 才可能结雾凇）`;
    } else if (rh < 72) {
      sc = 0;
      detail = `${String(h).padStart(2, "0")}:00 干冷（${t.toFixed(1)}°C，湿度仅 ${Math.round(rh)}%），水汽不足无法结雾凇`;
    } else {
      let sTemp;
      if (t >= -18 && t <= -5) sTemp = 100;
      else if (t > -5) sTemp = clamp((-t / 5) * 85);
      else sTemp = clamp(100 - (-18 - t) * 4, 40, 100);

      let sWind;
      if (windMs >= 1 && windMs <= 4) sWind = 100;
      else if (windMs < 1) sWind = 70 + windMs * 30;
      else sWind = clamp(100 - (windMs - 4) * 18);

      const sPrecip = precip < 0.2 ? 100 : 40;
      // 湿度是结雾凇的必要前提（乘法门控）：<72% 为0，80% 约0.35，85% 约0.65，90% 约0.88，>=95% 满分
      let moistGate;
      if (rh < 80) moistGate = ((rh - 72) / 8) * 0.35;
      else if (rh < 85) moistGate = 0.35 + ((rh - 80) / 5) * 0.3;
      else if (rh < 90) moistGate = 0.65 + ((rh - 85) / 5) * 0.23;
      else moistGate = Math.min(1.0, 0.88 + ((rh - 90) / 5) * 0.12);

      const baseScore = 0.5 * sTemp + 0.35 * sWind + 0.15 * sPrecip;
      sc = Math.round(clamp(baseScore * moistGate));
      detail = `${String(h).padStart(2, "0")}:00 最佳 | 气温 ${t.toFixed(1)}°C，湿度 ${Math.round(rh)}%，风速 ${windMs.toFixed(1)}m/s`;
    }

    series.push({ hour: `${String(h).padStart(2, "0")}:00`, temp: Math.round(t * 10) / 10, rh: Math.round(rh), score: sc });
    if (sc > bestScore) {
      bestScore = sc;
      bestHour = `${String(h).padStart(2, "0")}:00`;
      bestDetail = detail;
    }
  }

  return {
    score: Math.max(0, bestScore),
    rating: ratingLabel(Math.max(0, bestScore)),
    detail: bestDetail,
    metrics: { bestHour, series },
  };
}

function scoreRainbow(pointData, lat, lon, dateObj) {
  let bestScore = 0;
  let bestDetail = "全天低太阳高度角时段无明显阵雨与阳光共存条件";
  let bestWindow = null;

  for (let h = 5; h <= 20; h++) {
    const utcMs = cnToUtcMs(dateObj.y, dateObj.m, dateObj.d, h);
    const { elevation } = solarPosition(lat, lon, utcMs);
    if (elevation < 1 || elevation > 42) continue;

    const rec = getHourRecord(pointData, `${dateObj.iso}T${String(h).padStart(2, "0")}:00`);
    if (!rec) continue;

    const pProb = rec.precipitation_probability ?? 0;
    const precip = rec.precipitation ?? 0;
    const cTotal = rec.cloud_cover ?? 0;
    if (pProb < 20 && precip < 0.1) continue;

    const sRain = clamp(pProb * 0.9 + (precip >= 0.1 && precip <= 4 ? 25 : 0));
    let sSun;
    if (cTotal >= 95) sSun = 0;
    else if (cTotal >= 30 && cTotal <= 80) sSun = 100 - Math.abs(cTotal - 55) * 1.2;
    else if (cTotal < 30) sSun = 75;
    else sSun = clamp(((95 - cTotal) / 15) * 70);

    const sc = Math.round(clamp(Math.sqrt(sRain * sSun)));
    if (sc > bestScore) {
      bestScore = sc;
      bestWindow = `${String(h).padStart(2, "0")}:00`;
      bestDetail = `${bestWindow} 窗口（太阳高度 ${elevation.toFixed(1)}°）| 降水概率 ${Math.round(pProb)}%，降水 ${precip.toFixed(1)}mm，总云量 ${Math.round(cTotal)}%（短临更准）`;
    }
  }

  return {
    score: bestScore,
    rating: ratingLabel(bestScore),
    detail: bestDetail,
    metrics: { bestWindow },
  };
}

function scoreMeteor(pointData, dateObj, moonIllum) {
  const curDayNum = Date.UTC(dateObj.y, dateObj.m - 1, dateObj.d) / 86400000;
  let active = null;
  let nearest = null;
  let minDays = 999;

  for (const s of METEOR_SHOWERS) {
    const startNum = Date.UTC(dateObj.y, s.start[0] - 1, s.start[1]) / 86400000;
    const peakNum = Date.UTC(dateObj.y, s.peak[0] - 1, s.peak[1]) / 86400000;
    const endNum = Date.UTC(dateObj.y, s.end[0] - 1, s.end[1]) / 86400000;

    if (curDayNum >= startNum && curDayNum <= endNum) {
      const daysOff = Math.abs(curDayNum - peakNum);
      const effZhr = s.zhr * Math.max(0.15, Math.exp(-0.35 * daysOff));
      if (!active || effZhr > active.effZhr) {
        active = { ...s, effZhr, peakStr: `${String(s.peak[0]).padStart(2, "0")}-${String(s.peak[1]).padStart(2, "0")}` };
      }
    }

    const nextPeakNum =
      peakNum >= curDayNum ? peakNum : Date.UTC(dateObj.y + 1, s.peak[0] - 1, s.peak[1]) / 86400000;
    const delta = Math.round(nextPeakNum - curDayNum);
    if (delta < minDays) {
      minDays = delta;
      nearest = {
        ...s,
        daysAway: delta,
        peakStr: `${String(s.peak[0]).padStart(2, "0")}-${String(s.peak[1]).padStart(2, "0")}`,
      };
    }
  }

  const nightClouds = [];
  for (const h of [21, 22, 23]) {
    const rec = getHourRecord(pointData, `${dateObj.iso}T${String(h).padStart(2, "0")}:00`);
    if (rec && rec.cloud_cover != null) nightClouds.push(rec.cloud_cover);
  }
  const avgCloud = nightClouds.length ? nightClouds.reduce((a, b) => a + b, 0) / nightClouds.length : 50;

  const skyFactor = clamp(100 - avgCloud * 1.1) / 100;
  const moonFactor = clamp(100 - moonIllum * 0.75, 25, 100) / 100;

  let score;
  let detail;
  if (active) {
    const actScore = clamp(25 + Math.log1p(active.effZhr) * 18);
    score = Math.round(clamp(actScore * skyFactor * moonFactor));
    detail = `活跃：${active.name}（理论ZHR ${active.zhr}，极大 ${active.peakStr}）| 夜间云量 ${Math.round(avgCloud)}%，月光照明 ${moonIllum}%`;
  } else {
    score = Math.round(clamp(30 * skyFactor * moonFactor));
    detail = `当日无大型流星雨（下场：${nearest.name} ${nearest.peakStr}，还有 ${nearest.daysAway} 天）| 夜间云量 ${Math.round(avgCloud)}%，月光 ${moonIllum}%`;
  }

  return {
    score,
    rating: ratingLabel(score),
    detail,
    metrics: { avgCloud: Math.round(avgCloud), moonIllum, active, nearest },
  };
}

function scoreSnow(pointData, dateObj) {
  let totalCm = 0;
  let peakCm = 0;
  let peakHour = null;
  let minTemp = 99;
  const blocks = [
    { label: "00-04", hours: [0, 1, 2, 3], cm: 0 },
    { label: "04-08", hours: [4, 5, 6, 7], cm: 0 },
    { label: "08-12", hours: [8, 9, 10, 11], cm: 0 },
    { label: "12-16", hours: [12, 13, 14, 15], cm: 0 },
    { label: "16-20", hours: [16, 17, 18, 19], cm: 0 },
    { label: "20-24", hours: [20, 21, 22, 23], cm: 0 },
  ];

  for (let h = 0; h < 24; h++) {
    const rec = getHourRecord(pointData, `${dateObj.iso}T${String(h).padStart(2, "0")}:00`);
    if (!rec) continue;
    const cm = rec.snowfall ?? 0;
    const t = rec.temperature_2m;
    if (t != null && t < minTemp) minTemp = t;
    totalCm += cm;
    if (cm > peakCm) {
      peakCm = cm;
      peakHour = `${String(h).padStart(2, "0")}:00`;
    }
    blocks[Math.floor(h / 4)].cm += cm;
  }

  totalCm = Math.round(totalCm * 10) / 10;
  blocks.forEach((b) => (b.cm = Math.round(b.cm * 10) / 10));

  let level = "无雪";
  let score = 0;
  if (totalCm >= 10.0) {
    level = "暴雪";
    score = Math.round(clamp(92 + (totalCm - 10) * 0.8, 92, 100));
  } else if (totalCm >= 5.0) {
    level = "大雪";
    score = Math.round(80 + ((totalCm - 5.0) / 5.0) * 12);
  } else if (totalCm >= 2.5) {
    level = "中雪";
    score = Math.round(65 + ((totalCm - 2.5) / 2.5) * 15);
  } else if (totalCm >= 0.5) {
    level = "小雪";
    score = Math.round(45 + ((totalCm - 0.5) / 2.0) * 20);
  } else if (totalCm >= 0.1) {
    level = "零星小雪";
    score = Math.round(25 + (totalCm / 0.5) * 20);
  }

  const tempNote = minTemp < 90 ? `全天最低温 ${minTemp.toFixed(1)}°C` : "";
  const detail =
    totalCm >= 0.1
      ? `${level}（24h 累计降雪 ${totalCm.toFixed(1)}cm）| 降雪峰值 ${peakHour}（${peakCm.toFixed(1)}cm/h），${tempNote}`
      : `当日无降雪（${tempNote}）`;

  return {
    score,
    rating: level,
    summary: totalCm >= 0.1 ? `${level} ${totalCm}cm` : "无雪",
    detail,
    metrics: { level, totalCm, peakHour, peakCm: Math.round(peakCm * 10) / 10, blocks },
  };
}

function scoreSunny(pointData, dateObj) {
  let cloudSum = 0;
  let visSum = 0;
  let precipSum = 0;
  let count = 0;
  let minT = 99;
  let maxT = -99;
  const series = [];

  for (let h = 7; h <= 18; h++) {
    const rec = getHourRecord(pointData, `${dateObj.iso}T${String(h).padStart(2, "0")}:00`);
    if (!rec) continue;
    const c = rec.cloud_cover ?? 50;
    const visKm = (rec.visibility ?? 15000) / 1000;
    const p = rec.precipitation ?? 0;
    const t = rec.temperature_2m;
    if (t != null) {
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
    }
    cloudSum += c;
    visSum += visKm;
    precipSum += p;
    count++;
    if (h % 2 === 0) {
      series.push({ hour: `${String(h).padStart(2, "0")}时`, clearPct: Math.round(100 - c), temp: t != null ? Math.round(t) : null });
    }
  }

  const avgCloud = count ? cloudSum / count : 50;
  const avgVis = count ? Math.round((visSum / count) * 10) / 10 : 15;
  const rainPenalty = precipSum >= 2 ? 0.45 : precipSum >= 0.3 ? 0.75 : 1.0;
  const sClear = clamp(100 - avgCloud * 1.05);
  const sVis = clamp((avgVis / 20) * 100);
  const score = Math.round(clamp((0.75 * sClear + 0.25 * sVis) * rainPenalty));

  let level = "阴天";
  if (avgCloud < 15 && precipSum < 0.2) level = "晴空万里";
  else if (avgCloud < 32 && precipSum < 0.3) level = "晴朗";
  else if (avgCloud < 58) level = "晴间多云";
  else if (avgCloud < 82) level = "多云";

  const tRange = minT < 90 ? `${minT.toFixed(0)}~${maxT.toFixed(0)}°C` : "--";
  const detail = `${level} | 白天平均云量 ${Math.round(avgCloud)}%，平均能见度 ${avgVis}km，白天气温 ${tRange}`;

  return {
    score,
    rating: level,
    summary: `${level} · ${score}分`,
    detail,
    metrics: { level, avgCloud: Math.round(avgCloud), avgVis, tRange, series },
  };
}

function scoreRain(pointData, dateObj) {
  let totalMm = 0;
  let maxRainProb = 0;
  let peakMm = 0;
  let peakHour = null;
  const blocks = [
    { label: "00-04", hours: [0, 1, 2, 3], mm: 0 },
    { label: "04-08", hours: [4, 5, 6, 7], mm: 0 },
    { label: "08-12", hours: [8, 9, 10, 11], mm: 0 },
    { label: "12-16", hours: [12, 13, 14, 15], mm: 0 },
    { label: "16-20", hours: [16, 17, 18, 19], mm: 0 },
    { label: "20-24", hours: [20, 21, 22, 23], mm: 0 },
  ];

  for (let h = 0; h < 24; h++) {
    const rec = getHourRecord(pointData, `${dateObj.iso}T${String(h).padStart(2, "0")}:00`);
    if (!rec) continue;
    const mm = rec.rain ?? 0;
    const snow = rec.snowfall ?? 0;
    const temp = rec.temperature_2m ?? 5;
    const prob = rec.precipitation_probability ?? 0;
    totalMm += mm;
    // 只有气温 > 0°C 且非纯降雪时段，才将降水概率算作降雨概率
    if (temp > 0 && snow < 0.05 && prob > maxRainProb) maxRainProb = prob;
    if (mm > peakMm) {
      peakMm = mm;
      peakHour = `${String(h).padStart(2, "0")}:00`;
    }
    blocks[Math.floor(h / 4)].mm += mm;
  }

  totalMm = Math.round(totalMm * 10) / 10;
  blocks.forEach((b) => (b.mm = Math.round(b.mm * 10) / 10));

  let level = "无雨";
  let score = 0;
  if (totalMm >= 50.0) {
    level = "暴雨";
    score = Math.round(clamp(92 + (totalMm - 50) * 0.2, 92, 100));
  } else if (totalMm >= 25.0) {
    level = "大雨";
    score = Math.round(80 + ((totalMm - 25) / 25) * 12);
  } else if (totalMm >= 10.0) {
    level = "中雨";
    score = Math.round(65 + ((totalMm - 10) / 15) * 15);
  } else if (totalMm >= 0.5) {
    level = "小雨";
    score = Math.round(42 + ((totalMm - 0.5) / 9.5) * 23);
  } else if (totalMm >= 0.1 || maxRainProb >= 40) {
    level = "零星阵雨";
    score = Math.round(clamp(20 + maxRainProb * 0.25, 20, 40));
  }

  const detail =
    totalMm >= 0.1
      ? `${level}（24h 累计降雨 ${totalMm.toFixed(1)}mm）| 峰值 ${peakHour}（${peakMm.toFixed(1)}mm/h），最高降雨概率 ${Math.round(maxRainProb)}%`
      : maxRainProb >= 40
        ? `局地可能有零星阵雨（最高降雨概率 ${Math.round(maxRainProb)}%，累计降雨 < 0.1mm）`
        : `当日无明显降雨（最高降雨概率 ${Math.round(maxRainProb)}%）`;

  return {
    score,
    rating: level,
    summary: totalMm >= 0.1 ? `${level} ${totalMm}mm` : level,
    detail,
    metrics: { level, totalMm, maxProb: Math.round(maxRainProb), peakHour, blocks },
  };
}

// ============================================================================
// 四、总控入口（含 localStorage 缓存 + 7 天预报 + 今日最佳推荐）
// ============================================================================
export async function getForecast({ city, lat, lon, days = 7, forceRefresh = false } = {}) {
  let loc;
  if (lat != null && lon != null) {
    loc = {
      key: city || "当前位置",
      name: city || `定位 (${lat.toFixed(2)}, ${lon.toFixed(2)})`,
      lat: Math.round(lat * 10000) / 10000,
      lon: Math.round(lon * 10000) / 10000,
    };
  } else {
    loc = await resolveLocation(city || "黄山");
  }

  const today = getChinaTodayParts();
  const dates = Array.from({ length: days }, (_, i) => addDays(today, i));
  const cacheKey = `scenic_v4|${loc.lat.toFixed(2)},${loc.lon.toFixed(2)}|${days}|${dates[0].iso}`;

  if (!forceRefresh) {
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Date.now() - parsed.savedAt < CACHE_TTL_MS) {
          parsed.data.location.name = loc.name;
          parsed.data.cached = true;
          return parsed.data;
        }
      }
    } catch (_) {}
  }

  const day0Sun = calcSunEvents(loc.lat, loc.lon, dates[0]);
  const dists = [80, 180, 280];
  const coords = [
    [loc.lat, loc.lon],
    ...dists.map((d) => destinationPoint(loc.lat, loc.lon, day0Sun.sunriseAz, d)),
    ...dists.map((d) => destinationPoint(loc.lat, loc.lon, day0Sun.sunsetAz, d)),
  ];

  const batch = await fetchOpenMeteoBatch(coords, days);
  const localData = batch[0];
  const srPathData = batch.slice(1, 4);
  const ssPathData = batch.slice(4, 7);
  const elevationM = Number(localData?.elevation || 0);

  const dayList = dates.map((dObj) => {
    const sun = calcSunEvents(loc.lat, loc.lon, dObj);
    const moon = calcMoonPhase(dObj);

    const srH = Math.round(utcMsToCnHourFloat(sun.sunrise) ?? 6);
    const ssH = Math.round(utcMsToCnHourFloat(sun.sunset) ?? 18);
    const srKey = `${dObj.iso}T${String(clamp(srH, 0, 23)).padStart(2, "0")}:00`;
    const ssKey = `${dObj.iso}T${String(clamp(ssH, 0, 23)).padStart(2, "0")}:00`;

    const srLocal = getHourRecord(localData, srKey);
    const srPaths = srPathData.map((p) => getHourRecord(p, srKey));
    const ssLocal = getHourRecord(localData, ssKey);
    const ssPaths = ssPathData.map((p) => getHourRecord(p, ssKey));

    const mg = scoreGlow(srLocal, srPaths, sun.sunriseAz, sun.sunriseStr);
    const eg = scoreGlow(ssLocal, ssPaths, sun.sunsetAz, sun.sunsetStr);
    const cs = scoreCloudSea(localData, dObj, elevationM);
    const rm = scoreRime(localData, dObj);
    const rb = scoreRainbow(localData, loc.lat, loc.lon, dObj);
    const mt = scoreMeteor(localData, dObj, moon.illumination);
    const sn = scoreSnow(localData, dObj);
    const su = scoreSunny(localData, dObj);
    const rn = scoreRain(localData, dObj);

    const items = {
      morning_glow: { key: "morning_glow", name: "朝霞", ...mg, summary: `${mg.score}分 · ${mg.rating}` },
      evening_glow: { key: "evening_glow", name: "晚霞", ...eg, summary: `${eg.score}分 · ${eg.rating}` },
      cloud_sea: { key: "cloud_sea", name: "云海", ...cs, summary: `${cs.score}分 · ${cs.rating}` },
      rime: { key: "rime", name: "雾凇", ...rm, summary: `${rm.score}分 · ${rm.rating}` },
      rainbow: { key: "rainbow", name: "彩虹", ...rb, summary: `${rb.score}分 · ${rb.rating}` },
      meteor: { key: "meteor", name: "流星", ...mt, summary: `${mt.score}分 · ${mt.rating}` },
      snow: { key: "snow", name: "下雪", ...sn },
      sunny: { key: "sunny", name: "晴天", ...su },
      rain: { key: "rain", name: "下雨", ...rn },
      sunrise: {
        key: "sunrise",
        name: "日出",
        score: null,
        rating: "天文",
        summary: sun.sunriseStr,
        detail: `日出 ${sun.sunriseStr}（方位 ${sun.sunriseAz}°）| 蓝调 ${sun.blueAmStr}~${sun.sunriseStr} | 黄金至 ${sun.goldAmEndStr}`,
        metrics: {
          time: sun.sunriseStr,
          azimuth: sun.sunriseAz,
          blueStart: sun.blueAmStr,
          goldEnd: sun.goldAmEndStr,
        },
      },
      sunset: {
        key: "sunset",
        name: "日落",
        score: null,
        rating: "天文",
        summary: sun.sunsetStr,
        detail: `日落 ${sun.sunsetStr}（方位 ${sun.sunsetAz}°）| 黄金自 ${sun.goldPmStartStr} | 蓝调 ${sun.sunsetStr}~${sun.bluePmEndStr}`,
        metrics: {
          time: sun.sunsetStr,
          azimuth: sun.sunsetAz,
          goldStart: sun.goldPmStartStr,
          blueEnd: sun.bluePmEndStr,
        },
      },
      moon: {
        key: "moon",
        name: "月相",
        score: null,
        rating: "天文",
        summary: `${moon.shortName} ${moon.illumination}%`,
        detail: `${moon.name} | 照明率 ${moon.illumination}% | 月龄 ${moon.ageDays} 天 · ${moon.stargazeTip}`,
        metrics: moon,
      },
    };

    // 自动选出当日最佳拍摄机会（摄影决策横幅：包含中/大/暴雪与高通透晴天）
    const scoredKeys = ["morning_glow", "evening_glow", "cloud_sea", "rime", "rainbow", "meteor", "snow", "sunny"];
    const ranked = scoredKeys.map((k) => items[k]).sort((a, b) => b.score - a.score);
    const best = ranked[0];
    let advice = "今日气象景观概率偏低，适合休整或查看未来 7 天趋势";
    if (best.score >= 60) {
      let timeTip = "";
      if (best.key === "morning_glow") timeTip = `建议 ${best.metrics.arriveBy} 前抵达机位（日出 ${best.metrics.time}）`;
      else if (best.key === "evening_glow") timeTip = `建议 ${best.metrics.arriveBy} 前抵达机位（日落 ${best.metrics.time}）`;
      else if (best.key === "cloud_sea") timeTip = `最佳窗口 ${best.metrics.bestHour} 左右`;
      else if (best.key === "rime") timeTip = `最佳观赏窗口 ${best.metrics.bestHour} 左右`;
      else if (best.key === "rainbow" && best.metrics.bestWindow) timeTip = `留意 ${best.metrics.bestWindow} 前后阵雨间隙`;
      else if (best.key === "meteor") timeTip = `建议入夜 21:00 后前往低光污染处观测`;
      else if (best.key === "snow") timeTip = `${best.metrics.level}（累计 ${best.metrics.totalCm}cm），峰值 ${best.metrics.peakHour || "全天"}`;
      else if (best.key === "sunny") timeTip = `${best.metrics.level}，平均能见度 ${best.metrics.avgVis}km，适合风光通透拍摄`;
      advice = `${best.name} ${best.score} 分（${best.rating}）· ${timeTip}`;
    }

    return {
      date: dObj.iso,
      weekday: dObj.weekday,
      bestKey: best.key,
      bestScore: best.score,
      advice,
      items,
    };
  });

  const nowCn = new Date(Date.now() + 8 * 3600 * 1000);
  const generatedAt = `${nowCn.getUTCFullYear()}-${String(nowCn.getUTCMonth() + 1).padStart(2, "0")}-${String(nowCn.getUTCDate()).padStart(2, "0")} ${String(nowCn.getUTCHours()).padStart(2, "0")}:${String(nowCn.getUTCMinutes()).padStart(2, "0")}`;

  const result = {
    location: {
      key: loc.key,
      name: loc.name,
      lat: loc.lat,
      lon: loc.lon,
      elevationM: Math.round(elevationM),
    },
    generatedAt,
    cached: false,
    days: dayList,
  };

  try {
    localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), data: result }));
  } catch (_) {}

  return result;
}
