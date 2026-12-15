# QuotaFlow 桌面化与开源工程化状态

## 当前已完成（2026-12-15）
- **Tauri 2 桌面化改造完成**：
  - 新增 `src-tauri/` 工程配置与 Rust 原生后端（`Cargo.toml`、`tauri.conf.json`、`capabilities/default.json`、`src/lib.rs`、`src/main.rs`），默认窗口 1280×820（最小 960×640）、居中、启用 `dragDropEnabled: false` 保留 HTML5 原生图片拖拽、配置适配 Tauri 2 IPC / Asset Protocol / Tesseract.js 6 WASM 的严格 CSP。
  - **单实例保护**：接入 `tauri-plugin-single-instance`，重复启动自动唤起已有窗口。
  - **独立 AppData 持久化与无损迁移**：新增 `src/desktop.js` 桥接层，状态落盘 `<AppData>/state.json`，自定义本地壁纸原图直接存入 `<AppData>/wallpapers/`（突破 `localStorage` 5MB 限制）；首次启动桌面版自动迁移旧 `localStorage` 数据，同时保留网页版回退与旧版 JSON 备份导入。
  - **原生桌面交互**：
    - 系统托盘常驻与悬停倒计时预览（`显示主窗口 / 极简模式 / 截图识别 / 开机自启 / 退出`）。
    - 关闭主窗口默认最小化到托盘继续计时，可在设置中切换为直接退出。
    - 接入 `tauri-plugin-notification` 原生系统通知、`tauri-plugin-autostart` 开机自启、`tauri-plugin-global-shortcut` 全局快捷键（默认 `CommandOrControl+Shift+Q`）与 `tauri-plugin-dialog` 原生导出保存框。
  - **高分辨率图标**：基于品牌 Q-时钟矢量图形生成 1024×1024 源图 `assets/icon-source.png`，并通过 `tauri icon` 生成全套多尺寸 `src-tauri/icons/*` 及同步更新根目录 `QuotaFlow.ico`。
- **核心能力 100% 保留**：
  - `src/core/*` 全部时间引擎、NLP 解析、存储与提醒逻辑保持不变，单测全通。
  - 液态玻璃（Liquid Glass，默认）/ 经典毛玻璃（Frosted Glass）、深浅色/跟随系统、3 套内置高清无模糊壁纸与自定义壁纸全部保留。
  - 离线截图 OCR（`src/scan.js` + `vendor/` Tesseract.js 6）完整保留。
- **GitHub 开源工程化完成**：
  - 补齐 `.gitignore`（排除 `node_modules/`、`dist/`、`vendor/`、`src-tauri/target/` 等，其中 `vendor/` 由 `scripts/pack-ocr.mjs` 自动重建）、MIT `LICENSE`、中英双语 `README.md`（含 Unsplash 壁纸致谢）与 `.github/workflows/release.yml`（推送 `v*` 标签自动构建 Windows + macOS 安装包并发布 Release）。
