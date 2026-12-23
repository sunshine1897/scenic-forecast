import { PRESET_LOCATIONS, getForecast } from "./engine.js?v=4";

const GRID_ORDER = [
  "morning_glow", "evening_glow", "cloud_sea",
  "rime", "rainbow", "meteor",
  "snow", "sunny", "rain",
  "sunrise", "sunset", "moon",
];

const FAV_STORAGE_KEY = "scenic_favorite_spots_v1";
const DEFAULT_FAVS = PRESET_LOCATIONS.slice(0, 7);

let favorites = loadFavorites();
let state = {
  currentSpot: favorites[0],
  data: null,
  dayIndex: 0,
  selectedKey: "evening_glow",
};

function loadFavorites() {
  try {
    const raw = localStorage.getItem(FAV_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length) return arr;
    }
  } catch (_) {}
  return [...DEFAULT_FAVS];
}

function saveFavorites() {
  try {
    localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(favorites));
  } catch (_) {}
}

function isFavorite(spot) {
  return favorites.some((f) => f.key === spot.key || (Math.abs(f.lat - spot.lat) < 0.02 && Math.abs(f.lon - spot.lon) < 0.02));
}

function levelClass(item) {
  if (item.score === null || item.score === undefined) return "lvl-astro";
  if (item.score >= 80) return "lvl-excellent";
  if (item.score >= 60) return "lvl-good";
  if (item.score >= 40) return "lvl-fair";
  return "lvl-poor";
}

function tileGlowClass(item) {
  if (item.score === null || item.score === undefined) return "";
  if (item.score >= 80) return "glow-excellent";
  if (item.score >= 60) return "glow-good";
  if (item.score < 40) return "glow-poor";
  return "";
}

function scoreColor(score) {
  if (score >= 80) return "#ffb84d";
  if (score >= 60) return "#5eead4";
  if (score >= 40) return "#93c5fd";
  return "rgba(203, 213, 225, 0.35)";
}

// 1. 星空背景动画
(function initStarfield() {
  const canvas = document.getElementById("starfield");
  const ctx = canvas.getContext("2d");
  let stars = [];
  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const count = Math.min(240, Math.floor((canvas.width * canvas.height) / 3800));
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: Math.random() * 1.4 + 0.25,
      a: Math.random() * 0.7 + 0.2,
      da: (Math.random() - 0.5) * 0.011,
    }));
  }
  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const s of stars) {
      s.a += s.da;
      if (s.a > 0.95 || s.a < 0.15) s.da = -s.da;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(235, 245, 255, ${s.a.toFixed(2)})`;
      ctx.fill();
    }
    requestAnimationFrame(draw);
  }
  window.addEventListener("resize", resize);
  resize();
  draw();
})();

// 2. 真实月相 SVG 生成器
function renderMoonSvg(phase) {
  // phase: 0=新月, 0.25=上弦(右亮), 0.5=满月, 0.75=下弦(左亮)
  const r = 28;
  const cx = 32;
  const cy = 32;
  const waxing = phase <= 0.5;
  const k = Math.cos(2 * Math.PI * phase); // 1 -> -1 -> 1
  const rx = Math.abs(k) * r;
  const sweepOuter = waxing ? 1 : 0;
  const sweepInner = waxing ? (k > 0 ? 0 : 1) : (k > 0 ? 1 : 0);

  let litPath = "";
  if (phase < 0.02 || phase > 0.98) {
    litPath = ""; // 新月
  } else if (Math.abs(phase - 0.5) < 0.02) {
    litPath = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fef3c7" />`;
  } else {
    litPath = `<path d="M ${cx} ${cy - r} A ${r} ${r} 0 0 ${sweepOuter} ${cx} ${cy + r} A ${rx.toFixed(2)} ${r} 0 0 ${sweepInner} ${cx} ${cy - r} Z" fill="#fef3c7" />`;
  }

  return `
    <svg width="64" height="64" viewBox="0 0 64 64" style="flex-shrink:0">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="#172554" stroke="rgba(196,181,253,0.45)" stroke-width="1.2" />
      ${litPath}
    </svg>
  `;
}

// 3. 太阳方位角迷你罗盘 SVG
function renderCompassSvg(azimuth, label) {
  const rad = ((azimuth - 90) * Math.PI) / 180;
  const x2 = 32 + Math.cos(rad) * 21;
  const y2 = 32 + Math.sin(rad) * 21;
  return `
    <svg width="64" height="64" viewBox="0 0 64 64" style="flex-shrink:0">
      <circle cx="32" cy="32" r="27" fill="rgba(15,23,42,0.5)" stroke="rgba(147,197,253,0.4)" stroke-width="1" />
      <text x="32" y="13" text-anchor="middle" fill="#93c5fd" font-size="8">N</text>
      <text x="53" y="35" text-anchor="middle" fill="#93c5fd" font-size="8">E</text>
      <text x="32" y="57" text-anchor="middle" fill="#93c5fd" font-size="8">S</text>
      <text x="11" y="35" text-anchor="middle" fill="#93c5fd" font-size="8">W</text>
      <line x1="32" y1="32" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#fbbf24" stroke-width="2.2" stroke-linecap="round" />
      <circle cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="3.5" fill="#f97316" />
      <circle cx="32" cy="32" r="2.2" fill="#e2e8f0" />
      <title>${label} ${azimuth}°</title>
    </svg>
  `;
}

// 4. 专项可视化模块
function renderVizForItem(sel) {
  const m = sel.metrics;
  if (!m) return "";

  if (sel.key === "morning_glow" || sel.key === "evening_glow") {
    const dirLabel = sel.key === "morning_glow" ? "日出方向" : "日落方向";
    return `
      <div class="viz-box">
        <div class="viz-label">
          <span>本地云层幕布（中高云接光，低云挡光）</span>
          <span>建议 ${m.arriveBy} 到位</span>
        </div>
        <div class="cloud-bars">
          <div class="cbar-item">
            <div class="cbar-top"><span>高云</span><span>${m.highCloud}%</span></div>
            <div class="cbar-track"><div class="cbar-fill" style="width:${m.highCloud}%"></div></div>
          </div>
          <div class="cbar-item">
            <div class="cbar-top"><span>中云</span><span>${m.midCloud}%</span></div>
            <div class="cbar-track"><div class="cbar-fill" style="width:${m.midCloud}%"></div></div>
          </div>
          <div class="cbar-item">
            <div class="cbar-top"><span>低云</span><span>${m.lowCloud}%</span></div>
            <div class="cbar-track"><div class="cbar-fill" style="width:${m.lowCloud}%"></div></div>
          </div>
        </div>
        <div class="viz-label">
          <span>${dirLabel}光路云层阻挡剖面（方位 ${m.azimuth}°）</span>
          <span>综合阻挡 ${m.blockSum}%</span>
        </div>
        <div class="ray-grid">
          <div class="ray-node">
            <span>本地机位</span>
            <strong>低${m.lowCloud}%</strong>
            <span>能见${m.visKm}km</span>
          </div>
          ${m.pathProfile
            .map(
              (p) => `
            <div class="ray-node">
              <span>${p.distKm}km</span>
              <strong style="color:${p.block > 70 ? "#f87171" : p.block < 35 ? "#5eead4" : "#fbbf24"}">挡${p.block}%</strong>
              <span>低${p.low}/中${p.mid}</span>
            </div>`
            )
            .join("")}
        </div>
      </div>
    `;
  }

  if (sel.key === "sunrise") {
    return `
      <div class="viz-box astro-flex">
        ${renderCompassSvg(m.azimuth, "日出方位")}
        <div style="flex:1">
          <div class="viz-label"><span>清晨光影时间轴</span><span>方位 ${m.azimuth}°</span></div>
          <div class="light-bar am"></div>
          <div class="light-marks">
            <div><span>蓝调开始</span><strong>${m.blueStart}</strong></div>
            <div style="text-align:center"><span>日出时刻</span><strong>${m.time}</strong></div>
            <div style="text-align:right"><span>黄金结束</span><strong>${m.goldEnd}</strong></div>
          </div>
        </div>
      </div>
    `;
  }

  if (sel.key === "sunset") {
    return `
      <div class="viz-box astro-flex">
        ${renderCompassSvg(m.azimuth, "日落方位")}
        <div style="flex:1">
          <div class="viz-label"><span>傍晚光影时间轴</span><span>方位 ${m.azimuth}°</span></div>
          <div class="light-bar pm"></div>
          <div class="light-marks">
            <div><span>黄金开始</span><strong>${m.goldStart}</strong></div>
            <div style="text-align:center"><span>日落时刻</span><strong>${m.time}</strong></div>
            <div style="text-align:right"><span>蓝调结束</span><strong>${m.blueEnd}</strong></div>
          </div>
        </div>
      </div>
    `;
  }

  if (sel.key === "moon") {
    return `
      <div class="viz-box astro-flex">
        ${renderMoonSvg(m.phase)}
        <div style="flex:1; font-size:calc(14.5px * var(--scale)); line-height:1.65; color:var(--text-sub)">
          <div style="color:var(--text-main); font-weight:600; margin-bottom:3px">${m.name} · 月龄 ${m.ageDays} 天</div>
          <div>${m.stargazeTip}</div>
        </div>
      </div>
    `;
  }

  if (sel.key === "cloud_sea" && m.series?.length) {
    return `
      <div class="viz-box">
        <div class="viz-label"><span>清晨逐小时云海指数</span><span>海拔 ${m.elevationM}m</span></div>
        <div class="mini-bars">
          ${m.series
            .map(
              (pt) => `
            <div class="mbar-col">
              <div class="mbar-val">${pt.score}</div>
              <div class="mbar-stick" style="height:${Math.max(8, pt.score * 0.48)}px; background:${scoreColor(pt.score)}"></div>
              <div class="mbar-lbl">${pt.hour.slice(0, 2)}时</div>
            </div>`
            )
            .join("")}
        </div>
      </div>
    `;
  }

  if (sel.key === "rime" && m.series?.length) {
    return `
      <div class="viz-box">
        <div class="viz-label"><span>凌晨 03–08 时气温与雾凇指数</span><span>最佳 -5℃ ~ -18℃</span></div>
        <div class="mini-bars">
          ${m.series
            .map(
              (pt) => `
            <div class="mbar-col">
              <div class="mbar-val">${pt.temp}°</div>
              <div class="mbar-stick" style="height:${Math.max(6, pt.score * 0.45)}px; background:${pt.temp < 0 ? "#67e8f9" : "rgba(203,213,225,0.28)"}"></div>
              <div class="mbar-lbl">${pt.hour.slice(0, 2)}时</div>
            </div>`
            )
            .join("")}
        </div>
      </div>
    `;
  }

  if (sel.key === "snow" && m.blocks?.length) {
    const maxCm = Math.max(1, ...m.blocks.map((b) => b.cm));
    return `
      <div class="viz-box">
        <div class="viz-label"><span>全天分段降雪量（cm）</span><span>${m.level} · 累计 ${m.totalCm}cm</span></div>
        <div class="mini-bars">
          ${m.blocks
            .map(
              (b) => `
            <div class="mbar-col">
              <div class="mbar-val">${b.cm > 0 ? b.cm : "0"}</div>
              <div class="mbar-stick" style="height:${b.cm > 0 ? Math.max(8, (b.cm / maxCm) * 46) : 4}px; background:${b.cm > 0 ? "#e0f2fe" : "rgba(203,213,225,0.22)"}"></div>
              <div class="mbar-lbl">${b.label.slice(0, 2)}时</div>
            </div>`
            )
            .join("")}
        </div>
      </div>
    `;
  }

  if (sel.key === "sunny" && m.series?.length) {
    return `
      <div class="viz-box">
        <div class="viz-label"><span>白天晴朗度与气温（%）</span><span>气温 ${m.tRange}</span></div>
        <div class="mini-bars">
          ${m.series
            .map(
              (pt) => `
            <div class="mbar-col">
              <div class="mbar-val">${pt.temp != null ? pt.temp + "°" : pt.clearPct + "%"}</div>
              <div class="mbar-stick" style="height:${Math.max(6, pt.clearPct * 0.46)}px; background:${pt.clearPct >= 70 ? "#fbbf24" : "#93c5fd"}"></div>
              <div class="mbar-lbl">${pt.hour}</div>
            </div>`
            )
            .join("")}
        </div>
      </div>
    `;
  }

  if (sel.key === "rain" && m.blocks?.length) {
    const maxMm = Math.max(1, ...m.blocks.map((b) => b.mm));
    return `
      <div class="viz-box">
        <div class="viz-label"><span>全天分段降雨量（mm）</span><span>${m.level} · 累计 ${m.totalMm}mm</span></div>
        <div class="mini-bars">
          ${m.blocks
            .map(
              (b) => `
            <div class="mbar-col">
              <div class="mbar-val">${b.mm > 0 ? b.mm : "0"}</div>
              <div class="mbar-stick" style="height:${b.mm > 0 ? Math.max(8, (b.mm / maxMm) * 46) : 4}px; background:${b.mm > 0 ? "#38bdf8" : "rgba(203,213,225,0.22)"}"></div>
              <div class="mbar-lbl">${b.label.slice(0, 2)}时</div>
            </div>`
            )
            .join("")}
        </div>
      </div>
    `;
  }

  return "";
}

// 5. 未来 7 天热力趋势条
function render7DayTrend(selectedKey) {
  if (!state.data) return "";
  const firstItem = state.data.days[0].items[selectedKey];
  if (firstItem.score === null || firstItem.score === undefined) return "";

  return `
    <div class="viz-box">
      <div class="viz-label">
        <span>未来 7 天「${firstItem.name}」趋势（点击切换日期）</span>
        <span>越高越稳</span>
      </div>
      <div class="trend-7">
        ${state.data.days
          .map((d, idx) => {
            const sc = d.items[selectedKey].score;
            const h = Math.max(6, Math.round(sc * 0.42));
            return `
              <div class="t7-col ${idx === state.dayIndex ? "active" : ""}" data-t7-idx="${idx}">
                <div class="t7-num">${sc}</div>
                <div class="t7-bar" style="height:${h}px; background:${scoreColor(sc)}"></div>
                <div class="t7-day">${idx === 0 ? "今" : "周" + d.weekday}</div>
              </div>
            `;
          })
          .join("")}
      </div>
    </div>
  `;
}

// 6. 主渲染
function renderPresets() {
  const bar = document.getElementById("presetsBar");
  bar.innerHTML = favorites
    .map(
      (f) => `
    <button class="chip ${state.currentSpot.key === f.key ? "active" : ""}" data-key="${f.key}">
      ${f.key}
    </button>`
    )
    .join("");
  bar.querySelectorAll(".chip").forEach((btn) => {
    btn.onclick = () => {
      const spot = favorites.find((x) => x.key === btn.dataset.key);
      if (spot) loadSpot(spot);
    };
  });

  const favBtn = document.getElementById("favBtn");
  const pinned = isFavorite(state.currentSpot);
  favBtn.textContent = pinned ? "★ 已收藏" : "☆ 收藏";
}

function renderDayTabs() {
  const tabs = document.getElementById("dayTabs");
  if (!state.data) {
    tabs.innerHTML = "";
    return;
  }
  const labels = ["今天", "明天", "后天"];
  tabs.innerHTML = state.data.days
    .map((d, idx) => {
      const tag = labels[idx] || `周${d.weekday}`;
      return `
        <button class="day-tab ${idx === state.dayIndex ? "active" : ""}" data-idx="${idx}">
          ${tag} ${d.date.slice(5)}
        </button>`;
    })
    .join("");
  tabs.querySelectorAll(".day-tab").forEach((btn) => {
    btn.onclick = () => {
      state.dayIndex = Number(btn.dataset.idx);
      renderAll();
    };
  });
}

function renderAll() {
  renderPresets();
  renderDayTabs();
  const area = document.getElementById("contentArea");
  const banner = document.getElementById("decisionBanner");
  if (!state.data) return;

  const loc = state.data.location;
  document.getElementById("locMeta").innerHTML = `
    <strong>${loc.name}</strong>
    <span>海拔 ${loc.elevationM}m · ${loc.lat.toFixed(2)}°N, ${loc.lon.toFixed(2)}°E</span>
  `;

  const day = state.data.days[state.dayIndex];
  const items = day.items;
  const sel = items[state.selectedKey] || items.evening_glow;
  const selCls = levelClass(sel);

  // 决策横幅
  const bannerCls = day.bestScore >= 80 ? "hot" : day.bestScore >= 60 ? "good" : "calm";
  const kicker = day.bestScore >= 60 ? "✨ 今日最佳出片推荐" : "📌 今日综合建议";
  banner.innerHTML = `
    <div class="decision-banner ${bannerCls}" id="bannerClick">
      <div>
        <div class="decision-kicker">${kicker}</div>
        <div class="decision-text">${day.advice}</div>
      </div>
      <div class="decision-arrow">›</div>
    </div>
  `;
  document.getElementById("bannerClick").onclick = () => {
    state.selectedKey = day.bestKey;
    renderAll();
  };

  // 4x3 网格（12 项预测）
  const gridHtml = `
    <section class="grid-9">
      ${GRID_ORDER.map((k) => {
        const it = items[k];
        const cls = levelClass(it);
        const glow = tileGlowClass(it);
        const val = it.summary;
        return `
          <div class="tile ${glow} ${state.selectedKey === k ? "selected" : ""}" data-key="${k}">
            <div class="tile-name">${it.name}</div>
            <div class="tile-val ${cls}"><span class="dot"></span>${val}</div>
          </div>`;
      }).join("")}
    </section>
  `;

  // 详情卡 + 专项可视化 + 7天热力条
  const detailHtml = `
    <section class="detail-card">
      <div class="detail-head">
        <div class="detail-title">
          ${sel.name}
          <span class="badge ${selCls}">${sel.rating}</span>
        </div>
        <div class="detail-score ${selCls}">
          ${sel.score !== null && sel.score !== undefined ? sel.score + "分" : sel.summary}
        </div>
      </div>
      <div class="detail-text">${sel.detail}</div>
      ${renderVizForItem(sel)}
      ${render7DayTrend(sel.key)}
    </section>
  `;

  // 全部指标速览
  const overviewHtml = `
    <section class="overview">
      <div class="overview-title">
        <span>当日全部指标速览</span>
        <span>${day.date} 周${day.weekday}</span>
      </div>
      ${GRID_ORDER.map((k) => {
        const it = items[k];
        const cls = levelClass(it);
        const rightText = (k === "snow" || k === "rain" || it.score === null || it.score === undefined) ? it.summary : `${it.score}分`;
        return `
          <div class="ov-row" data-ov-key="${k}">
            <span class="ov-label">${it.name}</span>
            <span class="ov-desc">${it.detail}</span>
            <span class="ov-val ${cls}">${rightText}</span>
          </div>`;
      }).join("")}
    </section>
  `;

  area.innerHTML = gridHtml + detailHtml + overviewHtml;

  area.querySelectorAll(".tile").forEach((el) => {
    el.onclick = () => {
      state.selectedKey = el.dataset.key;
      renderAll();
    };
  });
  area.querySelectorAll(".ov-row").forEach((el) => {
    el.onclick = () => {
      state.selectedKey = el.dataset.ovKey;
      renderAll();
    };
  });
  area.querySelectorAll("[data-t7-idx]").forEach((el) => {
    el.onclick = () => {
      state.dayIndex = Number(el.dataset.t7Idx);
      renderAll();
    };
  });

  const cacheTag = state.data.cached ? "本地缓存" : "实时计算";
  document.getElementById("footerInfo").textContent =
    `v1.4 · 更新于 ${state.data.generatedAt}（${cacheTag}）· Open-Meteo`;
}

async function loadSpot(spot, forceRefresh = false) {
  state.currentSpot = spot;
  renderPresets();
  document.getElementById("decisionBanner").innerHTML = "";
  document.getElementById("contentArea").innerHTML =
    `<div class="status-msg">正在拉取「${spot.name || spot.key}」7天预报与光路云量...</div>`;

  try {
    const data = await getForecast({
      city: spot.name || spot.key,
      lat: spot.lat,
      lon: spot.lon,
      days: 7,
      forceRefresh,
    });
    state.currentSpot = {
      key: data.location.key,
      name: data.location.name,
      lat: data.location.lat,
      lon: data.location.lon,
    };
    state.data = data;
    state.dayIndex = 0;
    state.selectedKey = data.days[0].bestScore >= 60 ? data.days[0].bestKey : "evening_glow";
    renderAll();
  } catch (err) {
    document.getElementById("contentArea").innerHTML = `<div class="status-msg">加载失败：${err.message}</div>`;
  }
}

// 搜索、收藏、GPS、左右滑动切换机位
document.getElementById("searchBtn").onclick = () => {
  const q = document.getElementById("cityInput").value.trim();
  if (q) loadSpot({ key: q, name: q });
};

document.getElementById("cityInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    const q = e.target.value.trim();
    if (q) loadSpot({ key: q, name: q });
  }
});

document.getElementById("favBtn").onclick = () => {
  const cur = state.currentSpot;
  if (cur.lat == null || cur.lon == null) return;
  if (isFavorite(cur)) {
    if (favorites.length <= 1) return;
    favorites = favorites.filter((f) => !(f.key === cur.key || (Math.abs(f.lat - cur.lat) < 0.02 && Math.abs(f.lon - cur.lon) < 0.02)));
  } else {
    favorites.unshift({ key: cur.key || cur.name, name: cur.name, lat: cur.lat, lon: cur.lon });
  }
  saveFavorites();
  renderPresets();
};

document.getElementById("gpsBtn").onclick = () => {
  if (!navigator.geolocation) {
    alert("当前浏览器不支持定位，请直接输入城市名。");
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) =>
      loadSpot({
        key: "当前位置",
        name: "当前位置",
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
      }),
    (err) => alert("定位失败（HTTPS 环境下即可正常使用 GPS）：" + err.message),
    { enableHighAccuracy: false, timeout: 8000 }
  );
};

// 左右滑动切换收藏机位
let touchStartX = 0;
let touchStartY = 0;
document.getElementById("appRoot").addEventListener("touchstart", (e) => {
  touchStartX = e.changedTouches[0].screenX;
  touchStartY = e.changedTouches[0].screenY;
}, { passive: true });

document.getElementById("appRoot").addEventListener("touchend", (e) => {
  const dx = e.changedTouches[0].screenX - touchStartX;
  const dy = e.changedTouches[0].screenY - touchStartY;
  if (Math.abs(dx) < 75 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  const idx = favorites.findIndex((f) => f.key === state.currentSpot.key);
  if (idx < 0 || favorites.length < 2) return;
  const nextIdx = dx < 0 ? (idx + 1) % favorites.length : (idx - 1 + favorites.length) % favorites.length;
  loadSpot(favorites[nextIdx]);
}, { passive: true });

// 字号切换（默认已是大字护眼版，点击可一键切换「特大」）
const FONT_KEY = "scenic_font_xl_v1";
const fontBtn = document.getElementById("fontBtn");
function applyFontMode(isXl) {
  document.body.classList.toggle("font-xl", isXl);
  fontBtn.textContent = isXl ? "标准" : "特大";
  try {
    localStorage.setItem(FONT_KEY, isXl ? "1" : "0");
  } catch (_) {}
}
applyFontMode(localStorage.getItem(FONT_KEY) === "1");
fontBtn.onclick = () => applyFontMode(!document.body.classList.contains("font-xl"));

// 注册 PWA Service Worker
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

// 首次加载
loadSpot(state.currentSpot);
