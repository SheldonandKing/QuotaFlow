(function (root) {
  "use strict";

  const STORAGE_KEY = "quotaflow_state_v1";
  const WP_STORAGE_KEY = "quotaflow_wallpapers_v1";

  const tauri = typeof window !== "undefined" ? window.__TAURI__ : null;
  const invoke =
    tauri && tauri.core && typeof tauri.core.invoke === "function"
      ? tauri.core.invoke
      : null;
  const convertFileSrc =
    tauri && tauri.core && typeof tauri.core.convertFileSrc === "function"
      ? tauri.core.convertFileSrc
      : (p) => p;
  const listenEvent =
    tauri && tauri.event && typeof tauri.event.listen === "function"
      ? tauri.event.listen
      : null;

  const isDesktop = Boolean(invoke);

  const memoryMap = Object.create(null);
  let saveQueue = Promise.resolve();
  let customWallpapers = [];
  let dataDir = "";
  let autostartEnabled = false;
  let lastTrayTooltip = "";
  let initialized = false;

  function safeLocalStorageGet(key) {
    try {
      return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  function safeLocalStorageSet(key, val) {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(key, val);
        return { ok: true };
      }
      return { ok: false, error: "当前环境不支持 localStorage" };
    } catch (err) {
      return {
        ok: false,
        error:
          err && err.name === "QuotaExceededError"
            ? "浏览器本地空间已满，请删除旧的自定义壁纸或使用网络图片链接"
            : "保存失败",
      };
    }
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || "");
        const idx = res.indexOf(",");
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = () => reject(new Error("读取图片字节失败"));
      reader.readAsDataURL(blob);
    });
  }

  function extFromFile(file) {
    const byName = (file.name || "").match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
    if (byName && ["png", "jpg", "jpeg", "webp", "avif"].includes(byName)) {
      return byName;
    }
    const byMime = (file.type || "").split("/")[1]?.toLowerCase();
    if (byMime === "jpeg") return "jpg";
    if (byMime && ["png", "jpg", "webp", "avif"].includes(byMime)) {
      return byMime;
    }
    return "png";
  }

  function hydrateWallpaperEntry(raw) {
    if (!raw || typeof raw.id !== "string") return null;
    const entry = Object.assign({}, raw);
    if (entry.source === "local" && entry.filePath) {
      entry.src = convertFileSrc(entry.filePath);
      entry.thumb = entry.thumbPath
        ? convertFileSrc(entry.thumbPath)
        : entry.src;
    }
    if (typeof entry.src !== "string" || !entry.src) return null;
    return entry;
  }

  function stripForIndex(entry) {
    return {
      id: entry.id,
      name: entry.name,
      subtitle: entry.subtitle || (entry.source === "url" ? "网络壁纸" : "本地图片"),
      src: entry.source === "url" ? entry.src : "",
      thumb: entry.source === "url" ? entry.thumb || entry.src : "",
      filePath: entry.filePath || undefined,
      thumbPath: entry.thumbPath || undefined,
      source: entry.source || "local",
      accent: entry.accent || "#A78BFA",
      accentSecondary: entry.accentSecondary || "#38BDF8",
      defaultDim: typeof entry.defaultDim === "number" ? entry.defaultDim : 42,
      builtin: false,
    };
  }

  async function migrateLegacyWallpapers(legacyRaw) {
    let parsed;
    try {
      parsed = JSON.parse(legacyRaw);
    } catch {
      return [];
    }
    if (!Array.isArray(parsed) || !parsed.length) return [];

    const migrated = [];
    for (const item of parsed) {
      if (!item || typeof item.id !== "string" || typeof item.src !== "string") {
        continue;
      }
      if (item.source === "local" && item.src.startsWith("data:image/")) {
        const match = item.src.match(/^data:image\/([a-z0-9+]+);base64,(.+)$/i);
        if (match) {
          const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
          const dataBase64 = match[2];
          let thumbBase64 = null;
          if (typeof item.thumb === "string" && item.thumb.startsWith("data:image/")) {
            const tm = item.thumb.match(/^data:image\/[a-z0-9+]+;base64,(.+)$/i);
            if (tm) thumbBase64 = tm[1];
          }
          const safeId = item.id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
          const meta = stripForIndex(Object.assign({}, item, { id: safeId }));
          try {
            const saved = await invoke("save_wallpaper_file", {
              id: safeId,
              ext: ["png", "jpg", "jpeg", "webp", "avif"].includes(ext) ? ext : "png",
              dataBase64,
              thumbBase64,
              entryJson: JSON.stringify(meta),
            });
            meta.filePath = saved.filePath;
            meta.thumbPath = saved.thumbPath || undefined;
            const hydrated = hydrateWallpaperEntry(meta);
            if (hydrated) migrated.push(hydrated);
          } catch (err) {
            console.warn("[Desktop] Failed migrating legacy wallpaper:", err);
          }
        }
      } else if (item.source === "url" || /^https?:\/\//i.test(item.src)) {
        migrated.push(Object.assign({}, item, { source: "url", builtin: false }));
      }
    }

    if (migrated.length) {
      try {
        await invoke("save_wallpaper_index", {
          indexJson: JSON.stringify(migrated.map(stripForIndex)),
        });
      } catch (err) {
        console.warn("[Desktop] save_wallpaper_index during migration failed:", err);
      }
    }
    return migrated;
  }

  async function init() {
    if (initialized) {
      return { isDesktop, dataDir, autostartEnabled };
    }
    initialized = true;

    if (!isDesktop) {
      return { isDesktop: false, dataDir: "", autostartEnabled: false };
    }

    try {
      const diskState = await invoke("load_state");
      if (diskState && typeof diskState === "string" && diskState.trim()) {
        memoryMap[STORAGE_KEY] = diskState;
      } else {
        const legacyState = safeLocalStorageGet(STORAGE_KEY);
        if (legacyState && legacyState.trim()) {
          memoryMap[STORAGE_KEY] = legacyState;
          await invoke("save_state", { content: legacyState });
        }
      }
    } catch (err) {
      console.warn("[Desktop] load_state failed:", err);
      const legacyState = safeLocalStorageGet(STORAGE_KEY);
      if (legacyState) memoryMap[STORAGE_KEY] = legacyState;
    }

    try {
      const wpRaw = await invoke("list_wallpapers");
      const parsed = JSON.parse(wpRaw || "[]");
      customWallpapers = Array.isArray(parsed)
        ? parsed.map(hydrateWallpaperEntry).filter(Boolean)
        : [];
      if (customWallpapers.length === 0) {
        const legacyWp = safeLocalStorageGet(WP_STORAGE_KEY);
        if (legacyWp) {
          customWallpapers = await migrateLegacyWallpapers(legacyWp);
        }
      }
    } catch (err) {
      console.warn("[Desktop] list_wallpapers failed:", err);
      customWallpapers = [];
    }

    try {
      dataDir = await invoke("get_data_dir");
    } catch {
      dataDir = "";
    }

    try {
      autostartEnabled = Boolean(await invoke("get_autostart"));
    } catch {
      autostartEnabled = false;
    }

    return { isDesktop: true, dataDir, autostartEnabled };
  }

  function getStorageAdapter() {
    if (!isDesktop) {
      return typeof localStorage !== "undefined" ? localStorage : undefined;
    }
    return {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(memoryMap, key)
          ? memoryMap[key]
          : null;
      },
      setItem(key, val) {
        const str = String(val);
        memoryMap[key] = str;
        if (key === STORAGE_KEY) {
          saveQueue = saveQueue
            .then(() => invoke("save_state", { content: str }))
            .catch((err) => console.warn("[Desktop] save_state failed:", err));
        }
      },
      removeItem(key) {
        delete memoryMap[key];
        if (key === STORAGE_KEY) {
          saveQueue = saveQueue
            .then(() => invoke("save_state", { content: "" }))
            .catch((err) => console.warn("[Desktop] remove state failed:", err));
        }
      },
    };
  }

  function getCustomWallpapers() {
    if (isDesktop) {
      return customWallpapers.slice();
    }
    try {
      const raw = safeLocalStorageGet(WP_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((w) => w && typeof w.id === "string" && typeof w.src === "string")
        : [];
    } catch {
      return [];
    }
  }

  async function saveLocalWallpaper(file, customName, compressFn) {
    const baseName =
      (customName || "").trim() ||
      file.name.replace(/\.[^.]+$/, "").slice(0, 24) ||
      "自定义壁纸";
    const id = "custom_wp_" + Date.now().toString(36);

    if (!isDesktop) {
      let encoded = await compressFn(file, 1920, 0.84);
      const list = getCustomWallpapers();
      const entry = {
        id,
        name: baseName,
        subtitle: "本地图片",
        src: encoded.src,
        thumb: encoded.thumb,
        source: "local",
        accent: "#A78BFA",
        accentSecondary: "#38BDF8",
        defaultDim: 42,
        builtin: false,
      };
      let res = safeLocalStorageSet(WP_STORAGE_KEY, JSON.stringify([entry, ...list]));
      if (!res.ok) {
        encoded = await compressFn(file, 1440, 0.74);
        entry.src = encoded.src;
        entry.thumb = encoded.thumb;
        res = safeLocalStorageSet(WP_STORAGE_KEY, JSON.stringify([entry, ...list]));
      }
      if (!res.ok) return res;
      return { ok: true, entry };
    }

    try {
      const ext = extFromFile(file);
      const dataBase64 = await blobToBase64(file);
      let thumbBase64 = null;
      try {
        const thumbRes = await compressFn(file, 420, 0.8);
        const match = String(thumbRes.thumb || "").match(/^data:image\/[a-z0-9+]+;base64,(.+)$/i);
        if (match) thumbBase64 = match[1];
      } catch {
        thumbBase64 = null;
      }

      const meta = {
        id,
        name: baseName,
        subtitle: "本地高清壁纸",
        src: "",
        thumb: "",
        source: "local",
        accent: "#A78BFA",
        accentSecondary: "#38BDF8",
        defaultDim: 42,
        builtin: false,
      };
      const saved = await invoke("save_wallpaper_file", {
        id,
        ext,
        dataBase64,
        thumbBase64,
        entryJson: JSON.stringify(meta),
      });
      meta.filePath = saved.filePath;
      meta.thumbPath = saved.thumbPath || undefined;
      const hydrated = hydrateWallpaperEntry(meta);
      customWallpapers = [hydrated, ...customWallpapers.filter((w) => w.id !== id)];
      return { ok: true, entry: hydrated };
    } catch (err) {
      return {
        ok: false,
        error: typeof err === "string" ? err : err?.message || "保存桌面壁纸失败",
      };
    }
  }

  async function saveUrlWallpaper(entry) {
    if (!isDesktop) {
      const list = getCustomWallpapers();
      const res = safeLocalStorageSet(WP_STORAGE_KEY, JSON.stringify([entry, ...list]));
      return res.ok ? { ok: true, entry } : res;
    }
    try {
      const next = [entry, ...customWallpapers.filter((w) => w.id !== entry.id)];
      await invoke("save_wallpaper_index", {
        indexJson: JSON.stringify(next.map(stripForIndex)),
      });
      customWallpapers = next;
      return { ok: true, entry };
    } catch (err) {
      return {
        ok: false,
        error: typeof err === "string" ? err : err?.message || "保存网络壁纸失败",
      };
    }
  }

  async function deleteCustomWallpaper(id) {
    if (!isDesktop) {
      const next = getCustomWallpapers().filter((w) => w.id !== id);
      return safeLocalStorageSet(WP_STORAGE_KEY, JSON.stringify(next));
    }
    try {
      await invoke("delete_wallpaper_item", { id });
      customWallpapers = customWallpapers.filter((w) => w.id !== id);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: typeof err === "string" ? err : err?.message || "删除壁纸失败",
      };
    }
  }

  async function notify(payload) {
    if (!isDesktop) return false;
    try {
      await invoke("send_native_notification", {
        title: String(payload?.title || "QuotaFlow 提醒"),
        body: String(payload?.body || ""),
      });
      return true;
    } catch (err) {
      console.warn("[Desktop] send_native_notification failed:", err);
      return false;
    }
  }

  function requestNotificationPermission() {
    return Promise.resolve("granted");
  }

  function updateTrayTooltip(tooltip) {
    if (!isDesktop) return;
    const text = String(tooltip || "QuotaFlow · 额度时钟");
    if (text === lastTrayTooltip) return;
    lastTrayTooltip = text;
    invoke("update_tray_tooltip", { tooltip: text }).catch(() => {});
  }

  async function setCloseBehavior(minimizeToTray) {
    if (!isDesktop) return;
    try {
      await invoke("set_close_behavior", { minimizeToTray: Boolean(minimizeToTray) });
    } catch (err) {
      console.warn("[Desktop] set_close_behavior failed:", err);
    }
  }

  async function setAutostart(enabled) {
    if (!isDesktop) return { ok: false, enabled: false };
    try {
      const actual = Boolean(await invoke("set_autostart", { enabled: Boolean(enabled) }));
      autostartEnabled = actual;
      return { ok: true, enabled: actual };
    } catch (err) {
      return {
        ok: false,
        enabled: autostartEnabled,
        error: typeof err === "string" ? err : err?.message || "设置开机自启失败",
      };
    }
  }

  async function setGlobalShortcut(enabled, shortcut) {
    if (!isDesktop) return { ok: false, enabled: false, shortcut: "" };
    try {
      const status = await invoke("set_global_shortcut", {
        enabled: Boolean(enabled),
        shortcut: String(shortcut || ""),
      });
      return {
        ok: true,
        enabled: Boolean(status?.enabled),
        shortcut: status?.shortcut || shortcut,
      };
    } catch (err) {
      return {
        ok: false,
        enabled: false,
        error: typeof err === "string" ? err : err?.message || "设置全局快捷键失败",
      };
    }
  }

  async function openDataDir() {
    if (!isDesktop) return;
    await invoke("open_data_dir");
  }

  async function exportTextFile({ defaultName, content, filterName, ext }) {
    if (!isDesktop) return { handled: false, saved: false };
    try {
      const saved = await invoke("export_text_file", {
        defaultName,
        content,
        filterName,
        ext,
      });
      return { handled: true, saved: Boolean(saved) };
    } catch (err) {
      console.warn("[Desktop] export_text_file failed:", err);
      return { handled: false, saved: false };
    }
  }

  function onTrayAction(handler) {
    if (!listenEvent || typeof handler !== "function") return () => {};
    let unlisten = null;
    listenEvent("tray-action", (event) => {
      handler(event.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }

  function onAutostartChanged(handler) {
    if (!listenEvent || typeof handler !== "function") return () => {};
    let unlisten = null;
    listenEvent("autostart-changed", (event) => {
      autostartEnabled = Boolean(event.payload);
      handler(autostartEnabled);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }

  root.QuotaFlowDesktop = {
    isDesktop,
    WP_STORAGE_KEY,
    init,
    getDataDir: () => dataDir,
    isAutostartEnabled: () => autostartEnabled,
    getStorageAdapter,
    getCustomWallpapers,
    saveLocalWallpaper,
    saveUrlWallpaper,
    deleteCustomWallpaper,
    notify,
    requestNotificationPermission,
    updateTrayTooltip,
    setCloseBehavior,
    setAutostart,
    setGlobalShortcut,
    openDataDir,
    exportTextFile,
    onTrayAction,
    onAutostartChanged,
  };
})(typeof window !== "undefined" ? window : globalThis);
