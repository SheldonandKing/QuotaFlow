"use strict";
const {
  Constants: C,
  Storage: S,
  TimeEngine: T,
  NlpParser: N,
  Notifications: R,
} = QuotaFlow;

const Desktop = window.QuotaFlowDesktop || {
  isDesktop: false,
  WP_STORAGE_KEY: "quotaflow_wallpapers_v1",
  init: async () => ({ isDesktop: false, dataDir: "", autostartEnabled: false }),
  getDataDir: () => "",
  isAutostartEnabled: () => false,
  getStorageAdapter: () => (typeof localStorage !== "undefined" ? localStorage : S.createMemoryAdapter()),
  getCustomWallpapers: () => [],
  saveLocalWallpaper: async () => ({ ok: false, error: "不支持" }),
  saveUrlWallpaper: async () => ({ ok: false, error: "不支持" }),
  deleteCustomWallpaper: async () => ({ ok: false }),
  notify: async () => false,
  updateTrayTooltip: () => {},
  setCloseBehavior: async () => {},
  setAutostart: async () => ({ ok: false, enabled: false }),
  setGlobalShortcut: async () => ({ ok: false, enabled: false }),
  openDataDir: async () => {},
  exportTextFile: async () => ({ handled: false, saved: false }),
  onTrayAction: () => () => {},
  onAutostartChanged: () => () => {},
};

let db = S.createStore(S.createMemoryAdapter());
const state = () => db.getState(),
  $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)];

const WP_STORAGE_KEY = Desktop.WP_STORAGE_KEY || "quotaflow_wallpapers_v1";

const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const btn = (a, t, id = "", cl = "") =>
  `<button type="button" data-a="${a}" data-id="${esc(id)}" class="${cl}">${t}</button>`;

const pad = (n) => String(n).padStart(2, "0"),
  day = 86400000,
  date = (t) => T.formatDateInputValue(t),
  hm = (t) => T.formatTimeInputValue(t),
  fmt = (t) =>
    date(t).slice(5) +
    " " +
    C.WEEKDAY_NAMES_ZH[new Date(t + 8 * 3600000).getUTCDay()] +
    " " +
    hm(t);

const cdText = (t) => {
  const n = Math.ceil((t - Date.now()) / 1000);
  if (n <= 0) return "已到期";
  const timeStr = [
    Math.floor(n / 3600) % 24,
    Math.floor(n / 60) % 60,
    n % 60,
  ]
    .map(pad)
    .join(":");
  return n >= 86400 ? `${Math.floor(n / 86400)}天 ${timeStr}` : timeStr;
};

const cdHtml = (t) => {
  const n = Math.ceil((t - Date.now()) / 1000);
  if (n <= 0) return "已到期";
  const timeStr = [
    Math.floor(n / 3600) % 24,
    Math.floor(n / 60) % 60,
    n % 60,
  ]
    .map(pad)
    .join(":");
  return n >= 86400
    ? `${Math.floor(n / 86400)}<span class="clock-unit">天</span>${timeStr}`
    : timeStr;
};

const pages = [
  "额度总览",
  "重置时间线",
  "重置日历",
  "历史记录",
  "已归档",
  "设置与备份",
];

const paths = [
  "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  "M5 3v18M10 5h11M10 12h8M10 19h11",
  "M3 5h18v16H3z M3 10h18M8 3v4M16 3v4",
  "M3 12a9 9 0 1 0 3-7L3 8m0-5v5h5m4 0v5l4 2",
  "M3 4h18v5H3zM5 9v11h14V9M10 13h4",
  "M3 6h18M3 18h18M8 3v6M16 15v6",
];

let page = 0,
  query = "",
  offset = 0,
  week = false,
  timer,
  editing,
  observed,
  activeWpLayer = 0,
  lastWpSrc = null;

function toast(s) {
  let o = $("output");
  o.textContent = s;
  o.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (o.hidden = true), 4200);
}

const opts = (map, v) =>
  Object.entries(map)
    .map(
      ([k, l]) =>
        `<option value="${esc(k)}" ${k == v ? "selected" : ""}>${esc(l)}</option>`,
    )
    .join("");

const color = (p) => (/^#[a-f0-9]{6}$/i.test(p.color) ? p.color : "#907afa");
const label = (p) => esc(p.platformName + " · " + p.name);
const icon = (p) =>
  `<span class="badge" style="--c:${color(p)}">${esc((p.platformName || "?")[0])}</span>`;
const active = () => state().pools.filter((p) => p.status !== "archived");

/* ===========================
   Wallpaper Store & Engine
   =========================== */
function loadCustomWallpapers() {
  return Desktop.getCustomWallpapers();
}

function getAllWallpapers() {
  return [...(C.WALLPAPER_PRESETS || []), ...loadCustomWallpapers()];
}

function getCurrentWallpaper() {
  const s = state().settings;
  const allWps = getAllWallpapers();
  const id = s.wallpaperId || "cyberpunk";
  return allWps.find((w) => w.id === id) || allWps[0] || {
    id: "none",
    name: "纯净极简",
    src: "",
    accent: "#8B7BFF",
    accentSecondary: "#34D399",
    defaultDim: 0,
  };
}

function applyWallpaperVars(dim, blur, glass, surfaceStyle) {
  const root = document.documentElement;
  const isFrosted = surfaceStyle === "frosted";
  const safeDim = Math.max(0, Math.min(85, Number(dim ?? 20)));
  const safeBlur = Math.max(0, Math.min(24, Number(blur ?? 0)));
  const defaultGlass = isFrosted ? 64 : 26;
  const safeGlass = Math.max(12, Math.min(92, Number(glass ?? defaultGlass)));
  const alpha = safeGlass / 100;

  root.style.setProperty("--wp-dim", String(safeDim));
  root.style.setProperty("--wp-blur", safeBlur + "px");
  root.style.setProperty("--glass-alpha", alpha.toFixed(2));
  root.style.setProperty(
    "--glass-alpha-strong",
    Math.min(0.94, alpha + (isFrosted ? 0.14 : 0.08)).toFixed(2),
  );
  root.style.setProperty(
    "--glass-alpha-dialog",
    Math.min(0.95, alpha + (isFrosted ? 0.22 : 0.36)).toFixed(2),
  );
  document.body.classList.toggle("wp-has-blur", safeBlur > 0);
  document.body.classList.toggle("glass-liquid", !isFrosted);
  document.body.classList.toggle("glass-frosted", isFrosted);
}

function applyWallpaper() {
  const s = state().settings;
  const wp = getCurrentWallpaper();
  const root = document.documentElement;
  const surface = s.surfaceStyle === "frosted" ? "frosted" : "liquid";

  root.style.setProperty("--wp-accent", wp.accent || "#A78BFA");
  root.style.setProperty("--wp-accent-2", wp.accentSecondary || "#22D3EE");
  applyWallpaperVars(
    s.wallpaperDim ?? wp.defaultDim ?? 20,
    s.wallpaperBlur ?? 0,
    s.glassOpacity ?? (surface === "frosted" ? 64 : 26),
    surface,
  );

  const src = wp.src || "";
  document.body.classList.toggle("no-wallpaper", !src);

  const layerA = $("#wp-layer-a");
  const layerB = $("#wp-layer-b");
  if (!layerA || !layerB) return;

  if (src === lastWpSrc) return;
  lastWpSrc = src;

  if (!src) {
    layerA.classList.remove("visible");
    layerB.classList.remove("visible");
    return;
  }

  const nextIdx = activeWpLayer === 0 ? 1 : 0;
  const nextLayer = nextIdx === 0 ? layerA : layerB;
  const prevLayer = activeWpLayer === 0 ? layerA : layerB;

  nextLayer.style.backgroundImage = `url("${src.replaceAll('"', '\\"')}")`;
  requestAnimationFrame(() => {
    nextLayer.classList.add("visible");
    prevLayer.classList.remove("visible");
    activeWpLayer = nextIdx;
  });
}

function selectWallpaper(id, silent) {
  const wp = getAllWallpapers().find((w) => w.id === id);
  if (!wp) return;
  const patch = { wallpaperId: wp.id };
  if (typeof wp.defaultDim === "number" && wp.id !== "none") {
    patch.wallpaperDim = wp.defaultDim;
  }
  db.updateSettings(patch);
  applyWallpaper();
  renderWpDock();
  if (wpDialog.open) renderWallpaperStudio();
  if (page === 5) render();
  if (!silent) toast(`已切换壁纸：${wp.name}`);
}

function compressImageFile(file, maxWidth, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxWidth / img.width, maxWidth / img.height);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);

        let dataUrl = canvas.toDataURL("image/webp", quality);
        if (!dataUrl.startsWith("data:image/webp")) {
          dataUrl = canvas.toDataURL("image/jpeg", quality);
        }

        const tScale = Math.min(1, 420 / img.width);
        const tc = document.createElement("canvas");
        tc.width = Math.max(1, Math.round(img.width * tScale));
        tc.height = Math.max(1, Math.round(img.height * tScale));
        tc.getContext("2d").drawImage(img, 0, 0, tc.width, tc.height);
        let thumbUrl = tc.toDataURL("image/webp", 0.78);
        if (!thumbUrl.startsWith("data:image/webp")) {
          thumbUrl = tc.toDataURL("image/jpeg", 0.78);
        }

        resolve({ src: dataUrl, thumb: thumbUrl });
      } catch (e) {
        reject(e);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("无法读取该图片文件，请换一张 PNG / JPG / WebP 图片"));
    };
    img.src = url;
  });
}

async function addLocalWallpaperFile(file, customName) {
  const statusEl = $("#wpStatus");
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    if (statusEl) statusEl.textContent = "请选择 PNG、JPG 或 WebP 格式图片";
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    if (statusEl) statusEl.textContent = "图片文件过大（上限 25 MB）";
    return;
  }
  if (statusEl) {
    statusEl.textContent = Desktop.isDesktop
      ? "正在保存高清壁纸到本地应用目录…"
      : "正在优化图片分辨率以便流畅离线加载…";
  }

  try {
    const res = await Desktop.saveLocalWallpaper(file, customName, compressImageFile);
    if (!res.ok) {
      if (statusEl) statusEl.textContent = res.error || "保存壁纸失败";
      return;
    }

    selectWallpaper(res.entry.id, true);
    toast(`已添加并应用壁纸：${res.entry.name}`);
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message || "处理图片失败";
  }
}

function addUrlWallpaper(rawUrl, customName) {
  const statusEl = $("#wpStatus");
  const url = String(rawUrl || "").trim();
  if (!/^https?:\/\/\S+/i.test(url)) {
    if (statusEl) statusEl.textContent = "请输入有效的 http:// 或 https:// 图片地址";
    return;
  }
  if (statusEl) statusEl.textContent = "正在验证图片链接…";

  const probe = new Image();
  let settled = false;
  const finishErr = (msg) => {
    if (settled) return;
    settled = true;
    if (statusEl) statusEl.textContent = msg;
  };
  const timeoutId = setTimeout(() => finishErr("图片加载超时，请确认链接可公开访问"), 12000);

  probe.onload = async () => {
    if (settled) return;
    settled = true;
    clearTimeout(timeoutId);
    let hostLabel = "网络壁纸";
    try {
      hostLabel = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      // ignore
    }
    const name = (customName || "").trim() || hostLabel;
    const entry = {
      id: "url_wp_" + Date.now().toString(36),
      name,
      subtitle: hostLabel,
      src: url,
      thumb: url,
      source: "url",
      accent: "#60A5FA",
      accentSecondary: "#A78BFA",
      defaultDim: 42,
      builtin: false,
    };
    const res = await Desktop.saveUrlWallpaper(entry);
    if (!res.ok) {
      if (statusEl) statusEl.textContent = res.error;
      return;
    }
    selectWallpaper(entry.id, true);
    toast(`已添加网络壁纸：${entry.name}`);
  };
  probe.onerror = () => {
    clearTimeout(timeoutId);
    finishErr("无法加载该图片链接，请检查地址是否为直链图片");
  };
  probe.src = url;
}

async function deleteCustomWallpaper(id) {
  const list = loadCustomWallpapers();
  const target = list.find((w) => w.id === id);
  if (!target) return;
  await Desktop.deleteCustomWallpaper(id);
  if (state().settings.wallpaperId === id) {
    db.updateSettings({ wallpaperId: "cyberpunk", wallpaperDim: 20 });
    applyWallpaper();
  }
  renderWpDock();
  if (wpDialog.open) renderWallpaperStudio();
  if (page === 5) render();
  toast(`已删除壁纸：${target.name}`);
}

function setSurfaceStyle(style) {
  const next = style === "frosted" ? "frosted" : "liquid";
  const nextGlass = next === "frosted" ? 64 : 26;
  db.updateSettings({ surfaceStyle: next, glassOpacity: nextGlass });
  applyWallpaper();
  renderWpDock();
  if (wpDialog.open) renderWallpaperStudio();
  if (page === 5) render();
  toast(next === "liquid" ? "已切换：液态玻璃质感" : "已切换：经典毛玻璃质感");
}

function renderWpDock() {
  const dock = $("#wp-dock");
  if (!dock) return;
  const s = state().settings;
  const cur = getCurrentWallpaper();
  const presets = C.WALLPAPER_PRESETS || [];
  const isLight = document.body.classList.contains("light");
  const isLiquid = s.surfaceStyle !== "frosted";

  dock.innerHTML = `
    <div class="wp-dock-head">
      <span class="wp-dock-label" title="${esc(cur.name)}">${esc(cur.name)}</span>
      <div class="wp-dock-actions">
        <button type="button" class="mini-icon-btn" data-a="toggleTheme" title="切换深色/浅色模式">${isLight ? "☀ 浅色" : "☾ 深色"}</button>
        <button type="button" class="mini-icon-btn" data-a="wallpaper" title="打开壁纸库与添加自定义壁纸">＋壁纸</button>
      </div>
    </div>
    <div class="wp-thumbs">
      ${presets
        .map((w) =>
          w.src
            ? `<button type="button" class="wp-chip ${cur.id === w.id ? "active" : ""}" data-a="setWp" data-id="${esc(w.id)}" title="${esc(w.name + " · " + w.subtitle)}"><img src="${esc(w.src)}" alt="${esc(w.name)}" loading="lazy"></button>`
            : `<button type="button" class="wp-chip wp-chip-none ${cur.id === w.id ? "active" : ""}" data-a="setWp" data-id="${esc(w.id)}" title="${esc(w.name)}">纯色</button>`,
        )
        .join("")}
    </div>
    <div class="dock-row">
      <div class="material-switch" role="group" aria-label="玻璃材质">
        <button type="button" data-a="setSurface" data-id="liquid" class="${isLiquid ? "active" : ""}" title="通透折射液态玻璃">液态玻璃</button>
        <button type="button" data-a="setSurface" data-id="frosted" class="${!isLiquid ? "active" : ""}" title="柔和雾面毛玻璃">毛玻璃</button>
      </div>
    </div>
  `;
}

const wpDialog = $("#wallpaperDialog");

function renderWallpaperStudio() {
  const body = $("#wpDialogBody");
  if (!body) return;
  const s = state().settings;
  const cur = getCurrentWallpaper();
  const presets = C.WALLPAPER_PRESETS || [];
  const customs = loadCustomWallpapers();
  const dim = s.wallpaperDim ?? cur.defaultDim ?? 20;
  const blur = s.wallpaperBlur ?? 0;
  const isLiquid = s.surfaceStyle !== "frosted";
  const glass = s.glassOpacity ?? (isLiquid ? 26 : 64);

  const wpCardHtml = (w) => `
    <div class="wp-card ${cur.id === w.id ? "active" : ""}" role="button" tabindex="0" data-a="setWp" data-id="${esc(w.id)}">
      ${
        w.src
          ? `<img src="${esc(w.thumb || w.src)}" alt="${esc(w.name)}" loading="lazy">`
          : `<div class="wp-card-none-bg"></div>`
      }
      ${cur.id === w.id ? `<span class="wp-active-badge">✓ 当前使用</span>` : ""}
      ${
        !w.builtin
          ? `<button type="button" class="wp-del-btn" data-a="delWp" data-id="${esc(w.id)}" title="删除此自定义壁纸">✕</button>`
          : ""
      }
      <div class="wp-card-overlay">
        <b>${esc(w.name)}</b>
        <span>${esc(w.subtitle || (w.source === "url" ? "网络链接" : "本地图片"))}</span>
      </div>
    </div>
  `;

  body.innerHTML = `
    <div class="wp-section-title">
      <span>精选内置壁纸 · 默认自带 3 种高阶风格</span>
      <small>点击即刻切换，支持离线加载</small>
    </div>
    <div class="wp-gallery">
      ${presets.map(wpCardHtml).join("")}
    </div>

    <div class="wp-section-title">
      <span>添加自定义壁纸</span>
      <small>本地图片自动压缩存储 · 支持拖拽上传或粘贴图片直链</small>
    </div>
    <div class="wp-add-panel">
      <div class="wp-dropzone" id="wpDropzone">
        <input type="file" id="wpUpload" hidden accept="image/png,image/jpeg,image/webp,image/avif" />
        <strong>上传本地壁纸</strong>
        <small>点击选择或拖拽图片到此处（PNG / JPG / WebP）</small>
        <button type="button" class="primary" data-a="pickWpFile">选择图片</button>
      </div>
      <div class="wp-url-box">
        <label>网络壁纸图片链接
          <input type="url" id="wpUrlInput" placeholder="https://images.unsplash.com/..." />
        </label>
        <div class="row">
          <input type="text" id="wpUrlName" class="grow" placeholder="壁纸名称（可选）" maxlength="28" />
          <button type="button" class="primary" data-a="addWpUrl">添加并应用</button>
        </div>
        <div class="wp-status" id="wpStatus"></div>
      </div>
    </div>

    ${
      customs.length
        ? `<div class="wp-section-title"><span>我的自定义壁纸（${customs.length}）</span></div>
           <div class="wp-gallery">${customs.map(wpCardHtml).join("")}</div>`
        : ""
    }

    <div class="wp-section-title">
      <span>玻璃材质与实时调优</span>
      <div class="row" style="gap:8px">
        <div class="material-switch" role="group" aria-label="玻璃材质">
          <button type="button" data-a="setSurface" data-id="liquid" class="${isLiquid ? "active" : ""}">液态玻璃</button>
          <button type="button" data-a="setSurface" data-id="frosted" class="${!isLiquid ? "active" : ""}">经典毛玻璃</button>
        </div>
        ${btn("resetWpTune", "恢复推荐预设", "", "mini-icon-btn")}
      </div>
    </div>
    <div class="sliders-grid">
      <div class="slider-card">
        <div class="slider-head"><span>背景暗化遮罩</span><b id="val-wallpaperDim">${dim}%</b></div>
        <input type="range" min="0" max="85" value="${dim}" data-wp-slider="wallpaperDim" />
      </div>
      <div class="slider-card">
        <div class="slider-head"><span>背景柔化模糊</span><b id="val-wallpaperBlur">${blur}px</b></div>
        <input type="range" min="0" max="24" value="${blur}" data-wp-slider="wallpaperBlur" />
      </div>
      <div class="slider-card">
        <div class="slider-head"><span>面板底色浓度</span><b id="val-glassOpacity">${glass}%</b></div>
        <input type="range" min="12" max="92" value="${glass}" data-wp-slider="glassOpacity" />
      </div>
    </div>
  `;

  const dz = $("#wpDropzone");
  if (dz) {
    dz.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.add("dragover");
    });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.remove("dragover");
      const f = e.dataTransfer?.files?.[0];
      if (f) addLocalWallpaperFile(f);
    });
  }
}

function openWallpaperStudio() {
  renderWallpaperStudio();
  if (!wpDialog.open) wpDialog.showModal();
}

/* ===========================
   Cards & Dashboard Views
   =========================== */
function card(p) {
  const b = (a, t, extra = "") => btn(a, t, p.id, "link" + (extra ? " " + extra : "")),
    v = T.getCycleProgress(p, Date.now()),
    pct = p.remainingPercent,
    meta = C.STATUS_META[p.status] || { label: "正常", tone: "muted" },
    remCls = pct === 0 ? "rem-zero" : pct !== null && pct <= 20 ? "rem-low" : "",
    subParts = [p.accountAlias, p.subscriptionType].filter(Boolean);

  return `<article style="--c:${color(p)}">
    <div class="card-head">
      ${icon(p)}
      <div class="grow">
        <span class="card-title">${label(p)}</span>
        <span class="card-meta">${esc(subParts.join(" · ") || "默认账号")}</span>
      </div>
      <button type="button" data-a="pin" data-id="${esc(p.id)}" class="pin-btn ${p.pinned ? "pinned" : ""}" title="${p.pinned ? "取消置顶" : "置顶此额度"}">${p.pinned ? "★" : "☆"}</button>
    </div>
    ${
      p.models && p.models.length
        ? `<div class="model-chips">${p.models.map((m) => `<span class="model-chip">${esc(m)}</span>`).join("")}</div>`
        : ""
    }
    <div class="clock-block">
      <div class="clock" data-clock="${p.nextResetAt}">${cdHtml(p.nextResetAt)}</div>
      <div class="reset-sub">
        <span class="est-tag">${p.isEstimated ? "预计" : "计划"}</span>
        <span>${fmt(p.nextResetAt)}</span>
        <span class="status-pill tone-${esc(meta.tone)}">${esc(meta.label)}</span>
      </div>
    </div>
    <div class="detail">
      <div class="bar"><i style="width:${Math.max(0, Math.min(100, v.elapsedPercent || 0))}%"></i></div>
      <div class="metric-row">
        <small>周期已过 ${v.known ? Math.round(v.elapsedPercent) + "%" : "—"}</small>
        <span class="rem-val ${remCls}">余量 ${pct == null ? "未记录" : pct + "%"}${p.remainingCount == null ? "" : " · " + Number(p.remainingCount) + "次"}</span>
      </div>
      <div class="rule-line">${esc(T.describeResetRule(p.resetType, p.resetConfig))}</div>
    </div>
    <div class="card-actions">
      ${b("cal", "校准")}
      ${b("edit", "编辑")}
      ${b("copy", "复制时间")}
    </div>
    <details>
      <summary>更多操作</summary>
      <div class="details-body">
        ${p.notes ? `<p>${esc(p.notes)}</p>` : ""}
        <small>上次校准 ${p.lastCalibratedAt ? fmt(p.lastCalibratedAt) : "—"}</small>
        <div class="row">
          ${b("confirm", "确认已重置")}
          ${b("dup", "复制额度")}
          ${b("archive", page === 4 ? "恢复" : "归档")}
          ${b("up", "前移")}
          ${b("del", "删除", "btn-danger")}
        </div>
      </div>
    </details>
  </article>`;
}

function cards() {
  const s = state().settings,
    rows = state().pools.filter(
      (p) =>
        (p.status === "archived") === (page === 4) &&
        [p.name, p.platformName, p.accountAlias, ...p.models, ...p.tags]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase()),
    );
  rows.sort(
    (a, b) =>
      b.pinned - a.pinned ||
      (s.sortBy === "custom"
        ? a.sortOrder - b.sortOrder
        : s.sortBy === "nextReset"
          ? a.nextResetAt - b.nextResetAt
          : a[s.sortBy].localeCompare(b[s.sortBy])),
  );
  const el = $("#cards");
  if (!el) return;
  el.innerHTML =
    rows.map(card).join("") ||
    `<div class="box empty wide"><p>${page === 4 ? "暂无已归档的额度池" : "没有匹配的额度记录"}</p></div>`;
}

function events(start, end) {
  return active()
    .flatMap((p) => T.projectOccurrences(p, start, end - 1, undefined, 400))
    .sort((a, b) => a.timestamp - b.timestamp);
}

function line(e) {
  return `<div class="row line">
    ${icon(e.pool)}
    <div class="grow">
      <b>${label(e.pool)}</b>
      <div class="card-meta">${esc(e.pool.accountAlias || "")}</div>
    </div>
    <span class="time-pill">${fmt(e.timestamp)}</span>
    ${btn("edit", "查看", e.pool.id, "link")}
  </div>`;
}

function overview() {
  const a = active(),
    s = state().settings,
    n = Date.now(),
    future = a
      .filter((p) => p.nextResetAt > n)
      .sort((a, b) => a.nextResetAt - b.nextResetAt);
  const soonCount = future.filter((p) => p.nextResetAt < n + day).length;
  const exhaustedCount = a.filter((p) => p.status === "exhausted").length;
  const stats = [
    { k: "活跃额度池", v: a.length, cls: "", c: "var(--accent)" },
    {
      k: "24 小时内重置",
      v: soonCount,
      cls: soonCount > 0 ? "stat-soon" : "",
      c: "var(--warning)",
    },
    {
      k: "已用尽",
      v: exhaustedCount,
      cls: exhaustedCount > 0 ? "stat-danger" : "",
      c: "var(--danger)",
    },
    {
      k: "最近一次重置",
      v: future.length ? fmt(future[0].nextResetAt) : "—",
      cls: "stat-next",
      c: "var(--accent-2)",
    },
  ];
  const isMini = document.body.classList.contains("mini");

  return `<div class="stats">${stats
    .map(
      (st) =>
        `<div class="stat-card ${st.cls}" style="--stat-c:${st.c}"><small>${st.k}</small><b>${st.v}</b></div>`,
    )
    .join("")}</div>
${
  a.some((p) => p.isDemo)
    ? `<div class="demo-banner"><span>当前包含演示额度数据，体验后可一键清空并录入自己的 AI 平台额度。</span>${btn("clearDemo", "清除演示", "", "link")}</div>`
    : ""
}
${
  !a.length
    ? `<div class="empty box"><small>倒计时换算 · 北京时间 UTC+8</small><h2>下次什么时候重置？</h2><p>输入客户端显示的剩余时间，实时换算北京时间并预览后保存。</p><input id="quick" placeholder="例如 3天5小时 或 2d 4h 30m" autofocus><div id="result">从现在开始计算</div><div class="row empty-cta">${btn("quickAdd", "记录为额度", "", "primary")}${btn("demo", "加载演示数据")}${btn("wallpaper", "切换壁纸")}</div></div>`
    : `<div class="row tools">
        <h3 class="grow">我的额度</h3>
        <input id="search" placeholder="搜索平台、模型、账号、标签…" value="${esc(query)}">
        <select id="sort">${opts({ nextReset: "按最近重置", platformName: "按平台名称", accountAlias: "按账号别名", custom: "自定义顺序" }, s.sortBy)}</select>
        ${btn("mini", isMini ? "退出极简" : "极简模式", "", isMini ? "active" : "")}
        ${btn("list", s.viewMode === "card" ? "紧凑列表" : "卡片视图")}
      </div>
      <div id="cards" class="grid ${s.viewMode === "card" ? "" : "list"}"></div>
${future
  .filter((p) => p.nextResetAt - n <= 12 * 3600000 && p.remainingPercent >= 50)
  .map(
    (p) =>
      `<div class="alert-banner">⚡ ${label(p)} 将在 12 小时内重置，上次记录仍余 <b>${Number(p.remainingPercent)}%</b>，可优先安排高消耗任务。</div>`,
  )
  .join("")}
      <h2>接下来 7 天</h2>
      <div class="box">${
        events(n, n + 7 * day)
          .slice(0, 6)
          .map(line)
          .join("") || "<p>未来 7 天暂无预计重置</p>"
      }</div>`
}`;
}

function calendar() {
  let start = Date.parse(date(Date.now()) + "T00:00:00+08:00"),
    dt = new Date(start + 8 * 3600000);
  if (week) start += day * (7 * offset - ((dt.getUTCDay() + 6) % 7));
  else
    start =
      Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + offset, 1) - 8 * 3600000;
  let title = week ? date(start) : date(start).slice(0, 7);
  if (!week)
    start -= day * ((new Date(start + 8 * 3600000).getUTCDay() + 6) % 7);
  const count = week ? 7 : 42,
    ev = events(start, start + count * day);

  return `<div class="row tools">
    ${btn("prev", "‹")}
    <b style="min-width:92px;text-align:center">${title}</b>
    ${btn("next", "›")}
    ${btn("today", "今天")}
    <span class="grow"></span>
    ${btn("week", week ? "切换月视图" : "切换周视图")}
  </div>
  <div class="calendar-wrap">
    <div class="calendar">
      ${[..."一二三四五六日"].map((x) => `<div class="cal-weekday">周${x}</div>`).join("")}
      ${Array.from({ length: count }, (_, i) => {
        let t = start + i * day;
        return `<div class="day ${date(t) === date(Date.now()) ? "today" : ""}">
          <div class="day-num">${date(t).slice(5)}</div>
          ${ev
            .filter((e) => e.timestamp >= t && e.timestamp < t + day)
            .map(
              (e) =>
                `<button type="button" style="--c:${color(e.pool)}" data-a="edit" data-id="${esc(e.pool.id)}" title="${label(e.pool)}">${hm(e.timestamp)} ${label(e.pool)}</button>`,
            )
            .join("")}
        </div>`;
      }).join("")}
    </div>
  </div>
  <p style="margin-top:12px">仅显示未来预计重置；过往重置与校准请查看历史记录。</p>`;
}

function historyView() {
  let s = state();
  return `<div class="box">
    <div class="row">
      <h3 class="grow">校准记录</h3>
      ${btn("undo", "恢复最近删除", "", "link")}
    </div>
    ${
      s.calibrations.length
        ? s.calibrations
            .map(
              (c) =>
                `<div class="row line">
                  <span class="time-pill">${fmt(c.timestamp)}</span>
                  <b class="grow">${esc(c.poolName)}</b>
                  <small>${fmt(c.previousNextResetAt)} → ${fmt(c.newNextResetAt)}（${Math.round(c.deltaMs / 60000)} 分钟）</small>
                  ${c.undone ? `<span class="est-tag">已撤销</span>` : btn("back", "撤销", c.id, "link")}
                </div>`,
            )
            .join("")
        : "<p>暂无校准记录</p>"
    }
  </div>
  <div class="box">
    <h3>重置记录</h3>
    ${
      s.history.length
        ? s.history
            .map(
              (h) =>
                `<div class="row line">
                  <span class="time-pill">${fmt(h.scheduledAt)}</span>
                  <b class="grow">${esc(h.poolName)}</b>
                  <small>${esc(h.note)}${h.type === "manual_confirm" ? " · 偏差 " + Math.round(h.deviationMs / 60000) + " 分钟" : ""}</small>
                </div>`,
            )
            .join("")
        : "<p>暂无历史重置记录</p>"
    }
  </div>
  <div class="box">
    <h3>提醒记录</h3>
    ${
      s.notifications.length
        ? s.notifications
            .map(
              (n) =>
                `<div class="row line"><span class="time-pill">${fmt(n.timestamp)}</span><span class="grow">${esc(n.title)}</span></div>`,
            )
            .join("")
        : "<p>暂无提醒记录</p>"
    }
  </div>`;
}

function settings() {
  const s = state().settings;
  const cur = getCurrentWallpaper();
  const dim = s.wallpaperDim ?? cur.defaultDim ?? 20;
  const blur = s.wallpaperBlur ?? 0;
  const isLiquid = s.surfaceStyle !== "frosted";
  const glass = s.glassOpacity ?? (isLiquid ? 26 : 64);

  return `<div class="settings-grid">
    <div class="box">
      <h3>壁纸与视觉风格</h3>
      <p>默认内置赛博朋克、极地冰川、纽约天际线 3 套高清无模糊壁纸，支持液态玻璃与毛玻璃双材质切换。</p>
      <div class="settings-wp-preview">
        <div class="settings-wp-thumb">
          ${cur.src ? `<img src="${esc(cur.thumb || cur.src)}" alt="${esc(cur.name)}">` : ""}
        </div>
        <div class="grow">
          <b>${esc(cur.name)}</b>
          <div class="card-meta">${esc(cur.subtitle || "自定义壁纸")}</div>
        </div>
        ${btn("wallpaper", "管理与添加壁纸", "", "primary")}
      </div>
      <div class="row" style="justify-content:space-between;margin-top:12px">
        <span>界面玻璃材质</span>
        <div class="segmented">
          <button type="button" data-a="setSurface" data-id="liquid" class="${isLiquid ? "active" : ""}">液态玻璃</button>
          <button type="button" data-a="setSurface" data-id="frosted" class="${!isLiquid ? "active" : ""}">经典毛玻璃</button>
        </div>
      </div>
      <div class="row" style="justify-content:space-between;margin-top:10px">
        <span>界面配色模式</span>
        <div class="segmented">
          ${Object.entries({ dark: "深色", light: "浅色", auto: "跟随系统" })
            .map(
              ([k, lbl]) =>
                `<button type="button" data-a="setTheme" data-id="${k}" class="${s.theme === k ? "active" : ""}">${lbl}</button>`,
            )
            .join("")}
        </div>
      </div>
      <div class="sliders-grid">
        <div class="slider-card">
          <div class="slider-head"><span>背景暗化遮罩</span><b id="set-val-wallpaperDim">${dim}%</b></div>
          <input type="range" min="0" max="85" value="${dim}" data-wp-slider="wallpaperDim" />
        </div>
        <div class="slider-card">
          <div class="slider-head"><span>背景柔化模糊</span><b id="set-val-wallpaperBlur">${blur}px</b></div>
          <input type="range" min="0" max="24" value="${blur}" data-wp-slider="wallpaperBlur" />
        </div>
        <div class="slider-card">
          <div class="slider-head"><span>面板底色浓度</span><b id="set-val-glassOpacity">${glass}%</b></div>
          <input type="range" min="12" max="92" value="${glass}" data-wp-slider="glassOpacity" />
        </div>
      </div>
    </div>

    <div class="box">
      <h3>提醒与免打扰</h3>
      <p>${
        Desktop.isDesktop
          ? "北京时间 UTC+8 · 最小化到托盘后仍可在后台准时触发原生系统通知。"
          : "北京时间 UTC+8 · 系统提醒需保持窗口运行，休眠期间可能延迟或错过。"
      }</p>
      <div class="toggle-list">
        ${Object.entries({
          soundEnabled: "重置提醒提示音",
          browserNotifyEnabled: Desktop.isDesktop ? "原生桌面系统通知" : "桌面系统通知",
          dndEnabled: "免打扰时段静音",
        })
          .map(
            ([k, v]) =>
              `<label class="toggle-item"><span>${v}</span><input type="checkbox" data-setting="${k}" ${s[k] ? "checked" : ""}></label>`,
          )
          .join("")}
      </div>
      <div class="row" style="margin-top:14px">
        <small>免打扰时段</small>
        <input type="time" data-setting="dndStart" value="${esc(s.dndStart)}">
        <small>至</small>
        <input type="time" data-setting="dndEnd" value="${esc(s.dndEnd)}">
        ${Desktop.isDesktop ? `<span class="grow"></span>${btn("testNotify", "发送测试通知")}` : ""}
      </div>
    </div>
    ${
      Desktop.isDesktop
        ? `<div class="box">
      <h3>桌面原生体验</h3>
      <p>支持系统托盘常驻倒计时、开机自启与全局快捷键快速呼出。</p>
      <div class="row" style="justify-content:space-between;margin-top:12px">
        <span>点击关闭按钮</span>
        <div class="segmented">
          ${btn("setCloseBehavior", "最小化到托盘", "tray", s.minimizeToTray !== false ? "active" : "")}
          ${btn("setCloseBehavior", "直接退出", "exit", s.minimizeToTray === false ? "active" : "")}
        </div>
      </div>
      <div class="toggle-list">
        <label class="toggle-item"><span>开机自动启动（静默驻留托盘）</span><input type="checkbox" data-setting="autostart" ${Desktop.isAutostartEnabled() ? "checked" : ""}></label>
        <label class="toggle-item"><span>全局呼出 / 隐藏快捷键</span><input type="checkbox" data-setting="globalShortcutEnabled" ${s.globalShortcutEnabled !== false ? "checked" : ""}></label>
      </div>
      <div class="row" style="margin-top:12px">
        <input type="text" id="shortcutInput" class="grow" value="${esc(s.globalShortcut || "CommandOrControl+Shift+Q")}" placeholder="CommandOrControl+Shift+Q" />
        ${btn("applyShortcut", "应用", "", "primary")}
        ${btn("resetShortcut", "恢复默认")}
      </div>
      <small style="display:block;margin-top:8px">Windows 下 <code>CommandOrControl</code> 对应 Ctrl，默认 <code>CommandOrControl+Shift+Q</code>。</small>
    </div>`
        : ""
    }
  </div>

  <div class="box" style="margin-top:16px">
    <h3>本地数据与迁移</h3>
    <p>${
      Desktop.isDesktop
        ? "所有额度数据与自定义壁纸独立保存在系统 AppData 目录，不受浏览器清缓存影响；支持无缝导入旧网页版 JSON 备份。"
        : "所有额度数据保存在当前浏览器 localStorage，零云端上传。更换浏览器或清理站点数据前建议导出 JSON 备份。"
    }</p>
    ${
      Desktop.isDesktop && Desktop.getDataDir()
        ? `<div class="card-meta" style="margin-top:6px;word-break:break-all">数据目录：${esc(Desktop.getDataDir())}</div>`
        : ""
    }
    <div class="row" style="margin-top:14px">
      ${btn("json", "备份 JSON", "", "primary")}
      ${btn("csv", "导出 CSV")}
      ${btn("import", "合并备份")}
      <input id="file" hidden type="file" accept=".json">
      ${Desktop.isDesktop ? btn("openDataDir", "打开数据目录") : ""}
      ${btn("clearDemo", "清除演示")}
      ${btn("undo", "恢复最近删除")}
    </div>
  </div>`;
}

function render() {
  const s = state().settings;
  document.body.classList.toggle(
    "light",
    s.theme === "light" ||
      (s.theme === "auto" &&
        matchMedia("(prefers-color-scheme: light)").matches),
  );
  applyWallpaper();

  const activeCount = active().length;
  const archivedCount = state().pools.filter((p) => p.status === "archived").length;

  $("nav").innerHTML = pages
    .map((p, i) => {
      const badge =
        i === 0 && activeCount > 0
          ? `<span class="nav-badge">${activeCount}</span>`
          : i === 4 && archivedCount > 0
            ? `<span class="nav-badge">${archivedCount}</span>`
            : "";
      return btn(
        "page",
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[i]}"/></svg><span>${p}</span>${badge}`,
        i,
        page === i ? "active" : "",
      );
    })
    .join("");

  renderWpDock();
  $("h1").textContent = pages[page];
  $("section").innerHTML = [
    overview,
    () =>
      '<div class="box"><h3>未来 30 天 · 预计重置时间线</h3>' +
      (events(Date.now(), Date.now() + 30 * day)
        .map(line)
        .join("") || "<p>暂无预计重置安排</p>") +
      "</div>",
    calendar,
    historyView,
    () => '<div class="grid" id="cards"></div>',
    settings,
  ][page]();
  if ($("#cards")) cards();
}

const local = (t) => date(t) + "T" + T.formatTimeInputValue(t, undefined, true);
const field = (key, title, v = "", attr = "") =>
  `<label>${title}<input name="${key}" value="${esc(v)}" ${attr}></label>`;

const form = $("#editorDialog form"),
  dialog = $("#editorDialog");

function edit(p, cal) {
  editing = p;
  observed = Date.now();
  const c = p?.resetConfig || {},
    platform = p?.platformName || "Codex";
  $("#fields").innerHTML =
    `<h2 style="margin-top:0">${cal ? "快速校准" : p ? "编辑额度" : "添加额度"}</h2><div class="form">
${field("platformName", "平台 · 可自行输入", platform, 'list="brands" required')}<datalist id="brands">${C.PLATFORM_PRESETS.map((v) => "<option>" + v.name + "</option>").join("")}</datalist>
${field("name", "额度池名称", p?.name || "每周额度", "required")}
<label>时间来源<select name="mode">${opts({ text: "倒计时 / 自然语言", exact: "指定日期时间", parts: "分别输入天、时、分、秒" }, p && !cal ? "exact" : "text")}</select></label>
<label>重复周期<select name="resetType">${opts({ ...C.RESET_TYPE_LABELS, custom_minutes: "自定义间隔（分钟）" }, p?.resetType || "fixed_weekly")}</select></label>
<div class="wide" id="text">${field("phrase", "剩余时长或时间表达式", "", 'placeholder="3天5小时、2d 4h 30m、明天18:00、每周五下午3点"')}</div>
<div id="parts" class="wide"><div class="row">${["天", "小时", "分钟", "秒"].map((v, i) => field("d" + i, v, "", 'type=number min=0 style="width:100px"')).join("")}</div></div>
<div id="exact" class="wide">${field("target", "下次重置（北京时间）", local(p?.nextResetAt || observed + 7 * day), "type=datetime-local step=1")}</div>
<div id="obs">${field("observed", "观测时间（可改成截图时间）", local(observed), "type=datetime-local step=1")}</div>
<div id="interval">${field("amount", "间隔数值（单位见重复周期）", c.intervalHours || c.intervalDays || c.customMinutes || 5, "type=number min=1 max=525600")}</div>
<div class="wide preview"></div>
${field("remainingPercent", "剩余额度 % · 未知请留空", p?.remainingPercent, "type=number min=0 max=100 step=any")}
${field("accountAlias", "账号别名", p?.accountAlias || "个人")}
<details class="wide"><summary>模型、次数、标签、提醒与外观</summary><div class="form" style="margin-top:10px">
${field("models", "共享模型（逗号分隔）", p?.models.join(","))}${field("subscriptionType", "订阅类型", p?.subscriptionType)}
${field("remainingCount", "剩余次数", p?.remainingCount, "type=number min=0")}${field("totalCount", "总次数", p?.totalCount, "type=number min=1")}
${field("tags", "标签（逗号分隔）", p?.tags.join(","))}${field("color", "卡片主题色", p?.color || "#68d9af", "type=color")}
${field("reminders", "提前分钟数 · 0 为到期", p?.reminders.join(",") ?? "60,15,0")}
<label style="display:flex;align-items:center;gap:8px;margin-top:22px"><input name="notifyEnabled" type=checkbox ${p?.notifyEnabled === false ? "" : "checked"}>开启提醒</label>
${field("notes", "备注", p?.notes)}</div></details></div>`;
  dialog.showModal();
  preview();
  if (!p || cal) form.elements.phrase.focus();
}

function preview() {
  const f = Object.fromEntries(new FormData(form)),
    m = f.mode;
  for (const k of ["text", "parts", "exact"]) $("#" + k).hidden = m !== k;
  $("#obs").hidden = m === "exact";
  let target,
    est = false,
    precision = "exact";
  if (m === "exact") {
    target = Date.parse(f.target + "+08:00");
    if (editing && local(editing.nextResetAt) === f.target) {
      target = editing.nextResetAt;
      est = editing.isEstimated;
      precision = editing.precision;
    }
  } else {
    const phrase =
      m === "text"
        ? f.phrase
        : ["天", "小时", "分钟", "秒"]
            .map((u, i) => (f["d" + i] ? f["d" + i] + u : ""))
            .join("");
    const r = N.parseNaturalInput(phrase, {
      observedAt: Date.parse(f.observed + "+08:00"),
    });
    if (r.ok && f.observed) {
      target = r.nextResetAt;
      est = r.isEstimated;
      precision = r.precision;
      if (r.resetType) form.elements.resetType.value = r.resetType;
    }
  }
  const type = form.elements.resetType.value;
  $("#interval").hidden =
    !type.startsWith("interval") && type !== "custom_minutes";
  if (
    !Number.isFinite(target) ||
    target <= Date.now() ||
    (!$("#interval").hidden && !(+f.amount > 0))
  ) {
    $(".preview").textContent =
      "请输入有效的未来时间，系统将自动推算重置日期。";
    return;
  }
  const d = new Date(target + 8 * 3600000);
  let cfg = {
    weekday: d.getUTCDay(),
    dayOfMonth: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  };
  if (!$("#interval").hidden)
    cfg[
      {
        interval_hours: "intervalHours",
        interval_days: "intervalDays",
        custom_minutes: "customMinutes",
      }[type]
    ] = +f.amount;
  $(".preview").textContent =
    (est ? "估算 · " : "") +
    T.formatDateTimeFull(target, undefined, !est) +
    "　" +
    T.describeResetRule(type, cfg);
  return {
    nextResetAt: target,
    anchorAt: target,
    resetType: type,
    resetConfig: cfg,
    isEstimated: est,
    precision,
  };
}

form.oninput = (e) => {
  if (e.target.name === "platformName")
    form.elements.color.value =
      C.PLATFORM_PRESETS.find((p) => p.name === e.target.value)?.color ||
      "#9988ff";
  preview();
};

form.onsubmit = (e) => {
  e.preventDefault();
  const r = preview();
  if (!r) return;
  const f = Object.fromEntries(new FormData(form)),
    data = {
      ...r,
      status: editing?.status === "archived" ? "archived" : "active",
      notifyEnabled: !!f.notifyEnabled,
    };
  for (const k of [
    "name",
    "platformName",
    "color",
    "remainingPercent",
    "remainingCount",
    "totalCount",
    "subscriptionType",
    "accountAlias",
    "notes",
  ])
    data[k] = f[k];
  for (const k of ["models", "tags", "reminders"])
    data[k] = f[k]
      .split(/[,，]/)
      .map((x) => x.trim())
      .filter(Boolean);
  if (
    (f.totalCount && +f.remainingCount > +f.totalCount) ||
    data.reminders.some((x) => !/^\d+$/.test(x))
  )
    return alert("请检查剩余次数或提醒分钟数");
  if (
    editing &&
    editing.nextResetAt === r.nextResetAt &&
    r.resetType === editing.resetType &&
    r.resetType === "fixed_monthly"
  )
    data.resetConfig.dayOfMonth = editing.resetConfig.dayOfMonth;
  if (editing && editing.nextResetAt !== r.nextResetAt) data.lastResetAt = null;
  if (editing) db.updatePool(editing.id, data);
  else db.addPool(data);
  const saved = db.save();
  if (!saved.ok) return alert("保存失败：" + saved.error);
  dialog.close();
  query = "";
  page = 0;
  render();
  toast("已保存到本机");
};

function find() {
  page = 0;
  query = "";
  render();
  if ($("#search")) $("#search").focus();
  else edit();
}

document.onkeydown = (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === "k" && !dialog.open && !wpDialog.open) {
    e.preventDefault();
    find();
  }
  if (e.key === "Enter" && e.target?.matches?.(".wp-card[data-a='setWp']")) {
    selectWallpaper(e.target.dataset.id);
  }
};

document.oninput = (e) => {
  const x = e.target;
  if (x.id === "quick") {
    const r = N.parseNaturalInput(x.value);
    $("#result").textContent = r.ok
      ? "预计 " + r.formattedNext
      : "请输入剩余时长";
  } else if (x.id === "search") {
    query = x.value;
    cards();
  } else if (x.dataset.wpSlider) {
    const key = x.dataset.wpSlider;
    const val = Number(x.value);
    const s = state().settings;
    const surface = s.surfaceStyle === "frosted" ? "frosted" : "liquid";
    const nextDim = key === "wallpaperDim" ? val : (s.wallpaperDim ?? 20);
    const nextBlur = key === "wallpaperBlur" ? val : (s.wallpaperBlur ?? 0);
    const nextGlass = key === "glassOpacity" ? val : (s.glassOpacity ?? (surface === "frosted" ? 64 : 26));
    applyWallpaperVars(nextDim, nextBlur, nextGlass, surface);
    const unit = key === "wallpaperBlur" ? "px" : "%";
    all(`#val-${key}, #set-val-${key}`).forEach(
      (el) => (el.textContent = val + unit),
    );
    all(`[data-wp-slider="${key}"]`).forEach((inp) => {
      if (inp !== x) inp.value = String(val);
    });
  }
};

document.onchange = async (e) => {
  const x = e.target,
    k = x.dataset.setting;
  if (x.id === "wpUpload" && x.files[0]) {
    await addLocalWallpaperFile(x.files[0]);
    x.value = "";
    return;
  }
  if (x.dataset.wpSlider) {
    db.updateSettings({ [x.dataset.wpSlider]: Number(x.value) });
    return;
  }
  if (x.id === "sort") db.updateSettings({ sortBy: x.value });
  else if (k === "autostart") {
    const res = await Desktop.setAutostart(x.checked);
    if (!res.ok) {
      x.checked = res.enabled;
      toast(res.error || "设置开机自启失败");
    } else {
      toast(res.enabled ? "已开启开机自启" : "已关闭开机自启");
    }
    return;
  } else if (k === "globalShortcutEnabled") {
    const sc = state().settings.globalShortcut || "CommandOrControl+Shift+Q";
    const res = await Desktop.setGlobalShortcut(x.checked, sc);
    if (!res.ok && x.checked) {
      x.checked = false;
      db.updateSettings({ globalShortcutEnabled: false });
      toast(res.error || "注册全局快捷键失败");
    } else {
      db.updateSettings({ globalShortcutEnabled: x.checked });
      toast(x.checked ? `已启用全局快捷键：${sc}` : "已停用全局快捷键");
    }
  } else if (k) {
    if (
      k === "browserNotifyEnabled" &&
      x.checked &&
      (await R.requestBrowserPermission()) !== "granted"
    ) {
      x.checked = false;
      alert("未获得系统通知权限，仍可使用应用内提醒。");
    }
    db.updateSettings({ [k]: x.type === "checkbox" ? x.checked : x.value });
  } else if (x.id === "file" && x.files[0]) {
    try {
      const data = JSON.parse(await x.files[0].text());
      if (
        data.app !== "QuotaFlow" ||
        !Array.isArray(data.data?.pools) ||
        data.data.pools.some(
          (p) =>
            !Number.isFinite(p.nextResetAt) ||
            !Object.hasOwn(C.RESET_TYPE_LABELS, p.resetType),
        )
      )
        throw Error("备份格式不正确");
      if (confirm("合并备份并跳过重复项？")) {
        let r = db.importJSON(data, "merge");
        toast(
          "已合并 " + r.addedPools + " 条，跳过 " + r.skippedDuplicates + " 条",
        );
      }
    } catch (err) {
      alert(err.message);
    }
  } else return;
  render();
};

document.onclick = async (e) => {
  const b = e.target.closest("[data-a]");
  if (!b) return;
  const { a, id } = b.dataset,
    p = state().pools.find((x) => x.id === id);

  switch (a) {
    case "wallpaper":
      return openWallpaperStudio();
    case "closeWp":
      return wpDialog.close();
    case "setWp":
      return selectWallpaper(id);
    case "setSurface":
      return setSurfaceStyle(id);
    case "delWp":
      e.stopPropagation();
      if (confirm("删除这张自定义壁纸？")) await deleteCustomWallpaper(id);
      return;
    case "pickWpFile":
      return $("#wpUpload")?.click();
    case "addWpUrl":
      return addUrlWallpaper($("#wpUrlInput")?.value, $("#wpUrlName")?.value);
    case "resetWpTune": {
      const cur = getCurrentWallpaper();
      const dim = cur.defaultDim ?? 20;
      const isFrosted = state().settings.surfaceStyle === "frosted";
      db.updateSettings({
        wallpaperDim: dim,
        wallpaperBlur: 0,
        glassOpacity: isFrosted ? 64 : 26,
      });
      applyWallpaper();
      if (wpDialog.open) renderWallpaperStudio();
      if (page === 5) render();
      toast("已恢复推荐视觉参数");
      return;
    }
    case "toggleTheme": {
      const isLight = document.body.classList.contains("light");
      db.updateSettings({ theme: isLight ? "dark" : "light" });
      render();
      toast(isLight ? "已切换深色外观" : "已切换浅色外观");
      return;
    }
    case "setTheme":
      db.updateSettings({ theme: id });
      break;
    case "quickAdd": {
      const q = $("#quick").value;
      edit();
      form.elements.phrase.value = q;
      preview();
      return;
    }
    case "page":
      page = +id;
      query = "";
      offset = 0;
      break;
    case "find":
      return find();
    case "edit":
    case "cal":
    case "add":
      return edit(p, a === "cal");
    case "close":
      return dialog.close();
    case "mini":
      document.body.classList.toggle("mini");
      render();
      return;
    case "list":
      db.updateSettings({
        viewMode: state().settings.viewMode === "card" ? "list" : "card",
      });
      break;
    case "prev":
      offset--;
      break;
    case "next":
      offset++;
      break;
    case "today":
      offset = 0;
      break;
    case "week":
      week = !week;
      offset = 0;
      break;
    case "demo":
      db.loadDemoData();
      break;
    case "clearDemo":
      if (confirm("清除演示记录及其修改？")) db.clearDemoData();
      break;
    case "pin":
      db.togglePin(id);
      break;
    case "archive":
      db.toggleArchive(id);
      break;
    case "del":
      if (confirm("删除此额度？可在历史记录中恢复。")) db.deletePool(id);
      break;
    case "dup":
      db.duplicatePool(id);
      break;
    case "up":
      db.moveSortOrder(id, -1);
      db.updateSettings({ sortBy: "custom" });
      break;
    case "confirm":
      if (["rolling_window", "one_time"].includes(p.resetType))
        return edit(p, true);
      if (confirm("确认现在已重置并清空剩余额度记录？"))
        db.confirmManualReset(id);
      break;
    case "undo":
      toast(db.undoDelete() ? "已恢复" : "没有可恢复的记录");
      break;
    case "back": {
      const r = db.undoCalibration(id);
      toast(r.ok ? "已撤销" : r.error);
      break;
    }
    case "copy":
      try {
        await navigator.clipboard.writeText(
          T.formatDateTimeFull(p.nextResetAt),
        );
        toast("时间已复制");
      } catch {
        prompt("复制时间", fmt(p.nextResetAt));
      }
      return;
    case "import":
      return $("#file").click();
    case "setCloseBehavior": {
      const minToTray = id !== "exit";
      db.updateSettings({ minimizeToTray: minToTray });
      await Desktop.setCloseBehavior(minToTray);
      toast(minToTray ? "点击关闭将最小化到系统托盘" : "点击关闭将直接退出应用");
      break;
    }
    case "applyShortcut": {
      const val = ($("#shortcutInput")?.value || "").trim();
      if (!val) {
        toast("请输入有效的快捷键组合");
        return;
      }
      const res = await Desktop.setGlobalShortcut(true, val);
      if (!res.ok) {
        toast(res.error || "快捷键设置失败");
        return;
      }
      db.updateSettings({ globalShortcutEnabled: true, globalShortcut: val });
      toast(`全局快捷键已更新：${val}`);
      break;
    }
    case "resetShortcut": {
      const def = "CommandOrControl+Shift+Q";
      const res = await Desktop.setGlobalShortcut(true, def);
      if (!res.ok) {
        toast(res.error || "恢复默认快捷键失败");
        return;
      }
      db.updateSettings({ globalShortcutEnabled: true, globalShortcut: def });
      toast(`已恢复默认快捷键：${def}`);
      break;
    }
    case "testNotify": {
      const ok = await Desktop.notify({
        title: "QuotaFlow · 桌面通知测试",
        body: "原生通知通道正常，最小化到托盘后也能准时收到额度重置提醒。",
      });
      toast(ok ? "已发送测试通知" : "发送通知失败，请检查系统通知权限");
      return;
    }
    case "openDataDir":
      await Desktop.openDataDir();
      return;
    case "json":
    case "csv": {
      const content = a === "json" ? db.exportJSON() : db.exportCSV();
      const defaultName = "QuotaFlow-" + date(Date.now()) + "." + a;
      if (Desktop.isDesktop) {
        const res = await Desktop.exportTextFile({
          defaultName,
          content,
          filterName: a === "json" ? "JSON 备份文件" : "CSV 表格文件",
          ext: a,
        });
        if (res.handled) {
          if (res.saved) toast("导出成功：" + defaultName);
          return;
        }
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([content], {
          type: "text/plain;charset=utf-8",
        }),
      );
      link.download = defaultName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 3000);
      return;
    }
  }
  render();
};

wpDialog?.addEventListener("click", (e) => {
  if (e.target === wpDialog) wpDialog.close();
});

let lastMinute;
function tick() {
  const n = Date.now();
  $("time").textContent = fmt(n);
  R.checkReminders(db, n, (x) => toast(x.title));
  const changed = db.reconcileAll(n).changed;
  if (
    changed ||
    (lastMinute !== Math.floor(n / 60000) &&
      page === 0 &&
      !$("details[open]") &&
      !$("#quick")?.value &&
      !document.activeElement.matches("input,select") &&
      !dialog.open &&
      !wpDialog.open &&
      !$("#reader")?.open)
  )
    render();
  lastMinute = Math.floor(n / 60000);
  all("[data-clock]").forEach((x) => (x.innerHTML = cdHtml(+x.dataset.clock)));

  if (Desktop.isDesktop) {
    const nextPool = active()
      .filter((p) => p.nextResetAt > n)
      .sort((a, b) => a.nextResetAt - b.nextResetAt)[0];
    if (nextPool) {
      Desktop.updateTrayTooltip(
        `QuotaFlow · 额度时钟\n最近重置：${nextPool.platformName} · ${nextPool.name}\n剩余 ${cdText(nextPool.nextResetAt)}（${fmt(nextPool.nextResetAt)}）`,
      );
    } else {
      Desktop.updateTrayTooltip("QuotaFlow · 额度时钟\n暂无待重置额度");
    }
  }
}

window.onstorage = (e) => {
  if (!Desktop.isDesktop && (e.key === S.STORAGE_KEY || e.key === WP_STORAGE_KEY)) {
    db.load(false);
    render();
  }
};

async function boot() {
  await Desktop.init();
  db = S.createStore(Desktop.getStorageAdapter());
  db.load(false);

  if (!state().settings.glassStyleV2) {
    const s = state().settings;
    const wp = (C.WALLPAPER_PRESETS || []).find((w) => w.id === (s.wallpaperId || "cyberpunk"));
    db.updateSettings({
      glassStyleV2: true,
      surfaceStyle: s.surfaceStyle || "liquid",
      wallpaperBlur: 0,
      wallpaperDim: wp ? wp.defaultDim : 20,
      glassOpacity: 26,
    });
  }

  if (Desktop.isDesktop) {
    const s = state().settings;
    if (!s.desktopInitDone) {
      db.updateSettings({
        desktopInitDone: true,
        browserNotifyEnabled: true,
        minimizeToTray: s.minimizeToTray !== false,
        globalShortcutEnabled: s.globalShortcutEnabled !== false,
        globalShortcut: s.globalShortcut || "CommandOrControl+Shift+Q",
      });
    }
    const latest = state().settings;
    await Desktop.setCloseBehavior(latest.minimizeToTray !== false);
    if (latest.globalShortcutEnabled !== false) {
      const scRes = await Desktop.setGlobalShortcut(
        true,
        latest.globalShortcut || "CommandOrControl+Shift+Q",
      );
      if (!scRes.ok) {
        console.warn("[Desktop] Initial global shortcut failed:", scRes.error);
      }
    }
    const footerLabel = document.querySelector("aside footer span:last-child");
    if (footerLabel) footerLabel.textContent = "本地 AppData 存储 · UTC+8";

    Desktop.onTrayAction((action) => {
      if (action === "toggle_mini") {
        document.body.classList.toggle("mini");
        render();
      } else if (action === "open_ocr") {
        $("#scan")?.click();
      }
    });
    Desktop.onAutostartChanged(() => {
      if (page === 5) render();
    });
  }

  render();
  tick();
  setInterval(tick, 1000);
}

boot();
