# QuotaFlow · 额度时钟

**面向多 AI 平台的本地优先（Local-First）额度重置时间管理桌面应用**  
A local-first desktop app built with **Tauri 2** for tracking AI quota reset countdowns across platforms without accounts, API keys, or cloud sync.

---

## 核心亮点 · Highlights

- **零账号凭证 · Zero Credentials**：不登录官方账号、不收集 Cookie/Token/API Key，全手动与自然语言录入，100% 尊重平台边界与个人隐私。
- **完全离线隐私 · 100% Local & Offline**：桌面版通过系统 `AppData` 独立目录持久化数据（不再受浏览器清缓存影响），同时保留静态网页版与旧版 JSON 备份无缝合并导入。
- **任意平台通用 · Platform Agnostic**：内置 ChatGPT、Codex、Claude、Gemini、Antigravity、Cursor、DeepSeek 等预设，同时支持自由添加任意自定义平台、共享模型池与滚动窗口状态机。
- **本地离线截图 OCR · Offline Screenshot OCR**：集成 Tesseract.js 6（`eng` + `chi_sim`），按 `Win+Shift+S` 截图后 `Ctrl+V` 粘贴、拖拽或选图即可本机离线识别倒计时与剩余百分比，截图绝不上传。
- **液态玻璃 & 高清壁纸 · Liquid Glass UI**：
  - 默认 **液态玻璃（Liquid Glass）** 与 **经典毛玻璃（Frosted Glass）** 双材质切换，兼容深色 / 浅色 / 跟随系统。
  - 内置 3 套 2400×1600 高清无模糊壁纸（赛博朋克、极地冰川、纽约天际线）+ 纯净模式，支持本地高清壁纸独立存储（突破 `localStorage` 5MB 限制）、网络直链及暗化/模糊/透明度实时调优。
- **原生桌面体验 · Native Desktop Experience**：
  - **系统托盘常驻**：托盘悬停显示「最近一次额度重置倒计时」，右键支持显示主窗口、极简模式、截图识别、开机自启与退出。
  - **后台守护提醒**：点击关闭默认最小化到托盘继续后台计时与原生系统通知（可在设置中切换为直接退出）。
  - **全局快捷键**：默认 `Ctrl+Shift+Q`（macOS 为 `Cmd+Shift+Q`）随时呼出或隐藏窗口，可在设置中自定义或开关。
  - **单实例保护**：防止误开多窗口导致数据写冲突。

---

## 界面预览 · Screenshots

> 发布首个版本或截取实机画面后，可将截图置于 `docs/screenshots/` 目录并在此展示：

| 额度总览（液态玻璃） | 壁纸工作室 & 材质调优 | 离线截图 OCR 识别 |
| :---: | :---: | :---: |
| *待补充 `docs/screenshots/overview.png`* | *待补充 `docs/screenshots/wallpaper.png`* | *待补充 `docs/screenshots/ocr.png`* |

---

## 下载与安装 · Download & Install

### 桌面版（推荐）
前往 [GitHub Releases](../../releases) 下载对应系统的安装包：
- **Windows**：`.exe`（NSIS 安装向导）或 `.msi`（Windows Installer）
- **macOS**：`.dmg`（通用磁盘映像）

> 提示：若从旧版浏览器版本升级，可在原网页「设置与备份」导出 `.json` 备份，再在桌面版中点击「合并备份」一键导入。

### 静态网页版（免安装回退）
本仓库仍完整兼容直接用浏览器打开根目录 `index.html`（需先执行 `npm run pack:ocr` 生成本地 OCR 资源）。

---

## 本地开发与构建 · Development & Build

### 环境依赖
- **Node.js** >= 20
- **Rust**（`rustc` / `cargo`）与对应平台构建工具（Windows 下需 C++ 构建工具链及 WebView2；macOS 下需 Xcode Command Line Tools）

### 常用命令

```bash
# 1. 安装前端依赖（含 Tauri CLI 与 Tesseract 语言包）
npm install

# 2. 生成离线 OCR 资源（约 10 MB，详情见下方说明）
npm run pack:ocr

# 3. 运行语法检查与核心单测（时间引擎 / 自然语言解析 / 存储状态机）
npm run build

# 4. 启动 Tauri 2 桌面开发模式
npm run tauri:dev

# 5. 构建发布版桌面安装包
npm run tauri:build
```

### 关于 `vendor/` 离线 OCR 资源说明
`vendor/ocr-data.js`（约 10 MB，内嵌 Tesseract.js 6 WASM Worker 与 `eng` / `chi_sim` 语言模型）和 `vendor/tesseract.min.js` **未提交到 Git 仓库**，以保持代码仓库轻量整洁。  
它们由 `scripts/pack-ocr.mjs` 从 `package-lock.json` 锁定的 npm 包确定性生成；`npm run prepare:dist`、`npm run dev:web`、`npm run tauri:build` 及 GitHub Actions 发布流水线都会自动检查并生成该目录。

---

## 核心页面 · Pages

- **额度总览**：倒计时实时时钟、24 小时内即将重置预警、高余量充分利用提示、极简模式与搜索（`Ctrl+K`）。
- **重置时间线**：未来 30 天按时间轴排布的所有预计重置节点。
- **重置日历**：周视图 / 月视图可视化重置日程。
- **历史记录**：校准历史（支持一键撤销）、自动/手动重置记录、系统提醒日志与误删恢复。
- **已归档**：暂不使用的额度池归档与恢复。
- **设置与备份**：壁纸管理与实时调优、桌面行为（关闭最小化到托盘 / 开机自启 / 全局快捷键 / 测试通知）、AppData 数据目录直达、JSON 备份合并与 CSV 导出。

---

## 版权与致谢 · Credits & Licenses

- **开源协议**：本项目基于 [MIT License](LICENSE) 开源。
- **内置高清壁纸致谢**：
  - `assets/wallpapers/cyberpunk.jpg`（赛博朋克）、`assets/wallpapers/glacier.jpg`（极地冰川）、`assets/wallpapers/nyc-skyline.jpg`（纽约天际线）均来自 [Unsplash](https://unsplash.com/) 摄影作品，遵循 [Unsplash License](https://unsplash.com/license) 免费许可使用。
- **核心开源组件**：
  - [Tauri 2](https://v2.tauri.app/) — 轻量安全的跨平台桌面应用框架
  - [Tesseract.js 6](https://github.com/naptha/tesseract.js) — 纯本地 WASM 离线光学字符识别引擎
