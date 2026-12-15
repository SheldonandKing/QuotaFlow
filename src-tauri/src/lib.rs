use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as AutostartExt};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;

const TRAY_ID: &str = "main-tray";

pub struct AppDesktopState {
    pub minimize_to_tray: AtomicBool,
    pub allow_exit: AtomicBool,
    pub current_shortcut: Mutex<Option<String>>,
    pub tray_autostart_item: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
}

impl Default for AppDesktopState {
    fn default() -> Self {
        Self {
            minimize_to_tray: AtomicBool::new(true),
            allow_exit: AtomicBool::new(false),
            current_shortcut: Mutex::new(None),
            tray_autostart_item: Mutex::new(None),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SavedWallpaperResult {
    file_path: String,
    thumb_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShortcutStatus {
    enabled: bool,
    shortcut: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WallpaperEntryMeta {
    id: String,
    #[serde(default)]
    file_path: Option<String>,
    #[serde(default)]
    thumb_path: Option<String>,
}

fn app_data_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录：{e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建应用数据目录：{e}"))?;
    Ok(dir)
}

fn wallpapers_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app_data_root(app)?.join("wallpapers");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建壁纸目录：{e}"))?;
    Ok(dir)
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
    }
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("data");
    let tmp_path = path.with_file_name(format!(".{file_name}.tmp"));
    {
        let mut file = fs::File::create(&tmp_path).map_err(|e| format!("创建临时文件失败：{e}"))?;
        file.write_all(bytes).map_err(|e| format!("写入临时文件失败：{e}"))?;
        file.sync_all().map_err(|e| format!("同步磁盘失败：{e}"))?;
    }
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp_path, path).map_err(|e| format!("替换目标文件失败：{e}"))?;
    Ok(())
}

fn validate_safe_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 64
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("无效的壁纸标识符".to_string());
    }
    Ok(())
}

fn validate_image_ext(ext: &str) -> Result<String, String> {
    let lower = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    match lower.as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "avif" => Ok(lower),
        _ => Err("仅支持 PNG / JPG / WebP / AVIF 图片格式".to_string()),
    }
}

fn show_and_focus_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        let minimized = win.is_minimized().unwrap_or(false);
        let focused = win.is_focused().unwrap_or(false);
        if visible && !minimized && focused {
            let _ = win.hide();
        } else {
            show_and_focus_main(app);
        }
    }
}

#[tauri::command]
fn load_state(app: AppHandle) -> Result<Option<String>, String> {
    let path = app_data_root(&app)?.join("state.json");
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path).map_err(|e| format!("读取状态文件失败：{e}"))?;
    if content.trim().is_empty() {
        return Ok(None);
    }
    Ok(Some(content))
}

#[tauri::command]
fn save_state(app: AppHandle, content: String) -> Result<(), String> {
    let path = app_data_root(&app)?.join("state.json");
    atomic_write(&path, content.as_bytes())
}

#[tauri::command]
fn get_data_dir(app: AppHandle) -> Result<String, String> {
    let dir = app_data_root(&app)?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
fn open_data_dir(app: AppHandle) -> Result<(), String> {
    let dir = app_data_root(&app)?;
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("打开目录失败：{e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("打开目录失败：{e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("打开目录失败：{e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn list_wallpapers(app: AppHandle) -> Result<String, String> {
    let dir = wallpapers_dir(&app)?;
    let index_path = dir.join("index.json");
    if !index_path.exists() {
        return Ok("[]".to_string());
    }
    let raw = fs::read_to_string(&index_path).map_err(|e| format!("读取壁纸索引失败：{e}"))?;
    let items: Vec<Value> = serde_json::from_str(&raw).unwrap_or_default();
    let filtered: Vec<Value> = items
        .into_iter()
        .filter(|item| {
            let source = item.get("source").and_then(|v| v.as_str()).unwrap_or("");
            if source == "local" {
                if let Some(fp) = item.get("filePath").and_then(|v| v.as_str()) {
                    return Path::new(fp).exists();
                }
                return false;
            }
            true
        })
        .collect();
    serde_json::to_string(&filtered).map_err(|e| format!("序列化壁纸索引失败：{e}"))
}

#[tauri::command]
fn save_wallpaper_file(
    app: AppHandle,
    id: String,
    ext: String,
    data_base64: String,
    thumb_base64: Option<String>,
    entry_json: String,
) -> Result<SavedWallpaperResult, String> {
    validate_safe_id(&id)?;
    let safe_ext = validate_image_ext(&ext)?;
    let dir = wallpapers_dir(&app)?;

    let raw_bytes = BASE64
        .decode(data_base64.trim())
        .map_err(|e| format!("图片数据解码失败：{e}"))?;
    if raw_bytes.len() > 26 * 1024 * 1024 {
        return Err("壁纸文件超过 25MB 上限".to_string());
    }

    let file_path = dir.join(format!("{id}.{safe_ext}"));
    atomic_write(&file_path, &raw_bytes)?;

    let thumb_path_str = if let Some(tb64) = thumb_base64 {
        let tb = BASE64
            .decode(tb64.trim())
            .map_err(|e| format!("缩略图解码失败：{e}"))?;
        let tp = dir.join(format!("{id}_thumb.webp"));
        atomic_write(&tp, &tb)?;
        Some(tp.to_string_lossy().to_string())
    } else {
        None
    };

    let file_path_str = file_path.to_string_lossy().to_string();
    let mut entry: Value =
        serde_json::from_str(&entry_json).map_err(|e| format!("壁纸元数据格式无效：{e}"))?;
    if let Some(obj) = entry.as_object_mut() {
        obj.insert("filePath".to_string(), Value::String(file_path_str.clone()));
        if let Some(ref tp) = thumb_path_str {
            obj.insert("thumbPath".to_string(), Value::String(tp.clone()));
        }
    }

    let index_path = dir.join("index.json");
    let mut list: Vec<Value> = if index_path.exists() {
        fs::read_to_string(&index_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    list.retain(|item| item.get("id").and_then(|v| v.as_str()) != Some(id.as_str()));
    list.insert(0, entry);

    let serialized = serde_json::to_string_pretty(&list).map_err(|e| format!("序列化壁纸列表失败：{e}"))?;
    atomic_write(&index_path, serialized.as_bytes())?;

    Ok(SavedWallpaperResult {
        file_path: file_path_str,
        thumb_path: thumb_path_str,
    })
}

#[tauri::command]
fn save_wallpaper_index(app: AppHandle, index_json: String) -> Result<(), String> {
    let dir = wallpapers_dir(&app)?;
    let parsed: Vec<Value> =
        serde_json::from_str(&index_json).map_err(|e| format!("壁纸索引 JSON 无效：{e}"))?;
    let serialized =
        serde_json::to_string_pretty(&parsed).map_err(|e| format!("序列化壁纸索引失败：{e}"))?;
    atomic_write(&dir.join("index.json"), serialized.as_bytes())
}

#[tauri::command]
fn delete_wallpaper_item(app: AppHandle, id: String) -> Result<(), String> {
    validate_safe_id(&id)?;
    let dir = wallpapers_dir(&app)?;
    let index_path = dir.join("index.json");
    if index_path.exists() {
        let raw = fs::read_to_string(&index_path).unwrap_or_else(|_| "[]".to_string());
        let list: Vec<Value> = serde_json::from_str(&raw).unwrap_or_default();
        let mut next_list = Vec::with_capacity(list.len());
        for item in list {
            let item_id = item.get("id").and_then(|v| v.as_str()).unwrap_or("");
            if item_id == id {
                if let Ok(meta) = serde_json::from_value::<WallpaperEntryMeta>(item.clone()) {
                    if let Some(fp) = meta.file_path {
                        let p = PathBuf::from(fp);
                        if p.starts_with(&dir) && p.exists() {
                            let _ = fs::remove_file(p);
                        }
                    }
                    if let Some(tp) = meta.thumb_path {
                        let p = PathBuf::from(tp);
                        if p.starts_with(&dir) && p.exists() {
                            let _ = fs::remove_file(p);
                        }
                    }
                }
            } else {
                next_list.push(item);
            }
        }
        let serialized =
            serde_json::to_string_pretty(&next_list).map_err(|e| format!("序列化失败：{e}"))?;
        atomic_write(&index_path, serialized.as_bytes())?;
    }

    // Best-effort cleanup of any matching files in wallpapers directory
    if let Ok(entries) = fs::read_dir(&dir) {
        let prefix = format!("{id}.");
        let thumb_prefix = format!("{id}_thumb.");
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(&prefix) || name.starts_with(&thumb_prefix) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    Ok(())
}

#[tauri::command]
fn update_tray_tooltip(app: AppHandle, tooltip: String) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_tooltip(Some(&tooltip))
            .map_err(|e| format!("更新托盘提示失败：{e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn set_close_behavior(state: State<'_, AppDesktopState>, minimize_to_tray: bool) {
    state
        .minimize_to_tray
        .store(minimize_to_tray, Ordering::Relaxed);
}

#[tauri::command]
fn send_native_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(&title)
        .body(&body)
        .show()
        .map_err(|e| format!("发送系统通知失败：{e}"))
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> Result<bool, String> {
    app.autolaunch()
        .is_enabled()
        .map_err(|e| format!("读取开机自启状态失败：{e}"))
}

#[tauri::command]
fn set_autostart(
    app: AppHandle,
    state: State<'_, AppDesktopState>,
    enabled: bool,
) -> Result<bool, String> {
    let manager = app.autolaunch();
    if enabled {
        manager
            .enable()
            .map_err(|e| format!("开启开机自启失败：{e}"))?;
    } else {
        manager
            .disable()
            .map_err(|e| format!("关闭开机自启失败：{e}"))?;
    }
    let actual = manager.is_enabled().unwrap_or(enabled);
    if let Ok(guard) = state.tray_autostart_item.lock() {
        if let Some(ref item) = *guard {
            let _ = item.set_checked(actual);
        }
    }
    Ok(actual)
}

#[tauri::command]
fn get_global_shortcut_status(state: State<'_, AppDesktopState>) -> ShortcutStatus {
    let shortcut = state
        .current_shortcut
        .lock()
        .ok()
        .and_then(|g| g.clone());
    ShortcutStatus {
        enabled: shortcut.is_some(),
        shortcut,
    }
}

#[tauri::command]
fn set_global_shortcut(
    app: AppHandle,
    state: State<'_, AppDesktopState>,
    enabled: bool,
    shortcut: String,
) -> Result<ShortcutStatus, String> {
    let gs = app.global_shortcut();

    // Unregister previous shortcut if any
    if let Ok(mut guard) = state.current_shortcut.lock() {
        if let Some(prev) = guard.take() {
            if let Ok(prev_parsed) = prev.parse::<Shortcut>() {
                let _ = gs.unregister(prev_parsed);
            }
        }
    }
    let _ = gs.unregister_all();

    if !enabled {
        return Ok(ShortcutStatus {
            enabled: false,
            shortcut: None,
        });
    }

    let trimmed = shortcut.trim();
    if trimmed.is_empty() {
        return Err("快捷键不能为空".to_string());
    }

    let parsed: Shortcut = trimmed
        .parse()
        .map_err(|e| format!("快捷键格式无效（示例：CommandOrControl+Shift+Q）：{e}"))?;

    gs.register(parsed)
        .map_err(|e| format!("快捷键 {trimmed} 注册失败，可能与其他应用冲突：{e}"))?;

    if let Ok(mut guard) = state.current_shortcut.lock() {
        *guard = Some(trimmed.to_string());
    }

    Ok(ShortcutStatus {
        enabled: true,
        shortcut: Some(trimmed.to_string()),
    })
}

#[tauri::command]
async fn export_text_file(
    app: AppHandle,
    default_name: String,
    content: String,
    filter_name: String,
    ext: String,
) -> Result<bool, String> {
    let clean_ext = ext.trim().trim_start_matches('.').to_string();
    let app_clone = app.clone();
    let chosen = tauri::async_runtime::spawn_blocking(move || {
        app_clone
            .dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter(&filter_name, &[clean_ext.as_str()])
            .blocking_save_file()
    })
    .await
    .map_err(|e| format!("保存对话框任务失败：{e}"))?;

    let Some(file_path) = chosen else {
        return Ok(false);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("无法解析保存路径：{e}"))?;
    atomic_write(&path, content.as_bytes())?;
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppDesktopState::default())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_and_focus_main(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        toggle_main_window(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);

            let show_item = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
            let mini_item = MenuItem::with_id(app, "toggle_mini", "极简模式", true, None::<&str>)?;
            let ocr_item = MenuItem::with_id(app, "open_ocr", "截图识别", true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let autostart_item = CheckMenuItem::with_id(
                app,
                "toggle_autostart",
                "开机自启",
                true,
                autostart_enabled,
                None::<&str>,
            )?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出 QuotaFlow", true, None::<&str>)?;

            if let Ok(mut guard) = app.state::<AppDesktopState>().tray_autostart_item.lock() {
                *guard = Some(autostart_item.clone());
            }

            let menu = Menu::with_items(
                app,
                &[
                    &show_item,
                    &mini_item,
                    &ocr_item,
                    &sep1,
                    &autostart_item,
                    &sep2,
                    &quit_item,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::with_id(TRAY_ID)
                .menu(&menu)
                .tooltip("QuotaFlow · 额度时钟")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        show_and_focus_main(app);
                    }
                    "toggle_mini" => {
                        show_and_focus_main(app);
                        let _ = app.emit("tray-action", "toggle_mini");
                    }
                    "open_ocr" => {
                        show_and_focus_main(app);
                        let _ = app.emit("tray-action", "open_ocr");
                    }
                    "toggle_autostart" => {
                        let manager = app.autolaunch();
                        let currently = manager.is_enabled().unwrap_or(false);
                        let res = if currently {
                            manager.disable()
                        } else {
                            manager.enable()
                        };
                        if res.is_ok() {
                            let next = manager.is_enabled().unwrap_or(!currently);
                            if let Ok(guard) =
                                app.state::<AppDesktopState>().tray_autostart_item.lock()
                            {
                                if let Some(ref item) = *guard {
                                    let _ = item.set_checked(next);
                                }
                            }
                            let _ = app.emit("autostart-changed", next);
                        }
                    }
                    "quit" => {
                        app.state::<AppDesktopState>()
                            .allow_exit
                            .store(true, Ordering::Relaxed);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_and_focus_main(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;

            if std::env::args().any(|a| a == "--minimized") {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppDesktopState>();
                if !state.allow_exit.load(Ordering::Relaxed)
                    && state.minimize_to_tray.load(Ordering::Relaxed)
                {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            get_data_dir,
            open_data_dir,
            list_wallpapers,
            save_wallpaper_file,
            save_wallpaper_index,
            delete_wallpaper_item,
            update_tray_tooltip,
            set_close_behavior,
            send_native_notification,
            get_autostart,
            set_autostart,
            get_global_shortcut_status,
            set_global_shortcut,
            export_text_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running QuotaFlow");
}
