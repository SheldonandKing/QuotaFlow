(function (root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const DEFAULT_TIMEZONE = 'Asia/Shanghai';

  const PLATFORM_PRESETS = [
    { id: 'chatgpt', name: 'ChatGPT', color: '#10A37F', icon: 'openai', defaultSub: 'Plus / Pro' },
    { id: 'codex', name: 'Codex', color: '#22C55E', icon: 'terminal', defaultSub: 'CLI / Plus' },
    { id: 'claude', name: 'Claude', color: '#D97757', icon: 'spark', defaultSub: 'Pro / Max' },
    { id: 'gemini', name: 'Gemini', color: '#6388FF', icon: 'diamond', defaultSub: 'AI Pro / Ultra' },
    { id: 'antigravity', name: 'Antigravity', color: '#A855F7', icon: 'orbit', defaultSub: 'AI Pro / Team' },
    { id: 'cursor', name: 'Cursor', color: '#38BDF8', icon: 'cursor', defaultSub: 'Pro' },
    { id: 'deepseek', name: 'DeepSeek', color: '#4F7DF3', icon: 'wave', defaultSub: 'API / Web' },
    { id: 'custom', name: '自定义平台', color: '#7C83FF', icon: 'cube', defaultSub: '自定义' }
  ];

  const ICON_KEYS = [
    'openai', 'terminal', 'spark', 'diamond', 'orbit', 'cursor', 'wave', 'cube', 'cpu', 'bolt', 'layers', 'globe'
  ];

  const RESET_TYPES = {
    FIXED_DAILY: 'fixed_daily',
    FIXED_WEEKLY: 'fixed_weekly',
    FIXED_MONTHLY: 'fixed_monthly',
    INTERVAL_HOURS: 'interval_hours',
    INTERVAL_DAYS: 'interval_days',
    CUSTOM_MINUTES: 'custom_minutes',
    ROLLING_WINDOW: 'rolling_window',
    ONE_TIME: 'one_time'
  };

  const RESET_TYPE_LABELS = {
    fixed_daily: '每天固定时间',
    fixed_weekly: '每周固定时间',
    fixed_monthly: '每月固定日期',
    interval_hours: '固定间隔（小时）',
    interval_days: '固定间隔（天）',
    custom_minutes: '自定义周期',
    rolling_window: '滚动窗口（到期待确认）',
    one_time: '单次重置（不循环）'
  };

  const POOL_STATUS = {
    ACTIVE: 'active',
    LOW: 'low',
    EXHAUSTED: 'exhausted',
    EXPIRED: 'expired',
    PENDING_CONFIRM: 'pending_confirm',
    ARCHIVED: 'archived'
  };

  const STATUS_META = {
    active: { label: '正常', tone: 'success' },
    low: { label: '余量偏低', tone: 'warning' },
    exhausted: { label: '已用尽', tone: 'danger' },
    expired: { label: '已到期', tone: 'muted' },
    pending_confirm: { label: '待确认', tone: 'warning' },
    archived: { label: '已归档', tone: 'muted' }
  };

  const PRECISION_LEVELS = {
    EXACT: 'exact',
    MINUTE: 'minute',
    HOUR: 'hour',
    DAY: 'day'
  };

  const WEEKDAY_NAMES_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const WEEKDAY_FULL_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

  const REMINDER_PRESETS = [
    { minutes: 1440, label: '提前 24 小时' },
    { minutes: 360, label: '提前 6 小时' },
    { minutes: 60, label: '提前 1 小时' },
    { minutes: 15, label: '提前 15 分钟' },
    { minutes: 0, label: '重置时提醒' }
  ];

  const WALLPAPER_PRESETS = [
    {
      id: 'cyberpunk',
      name: '赛博朋克',
      subtitle: 'Cyberpunk Megacity',
      description: '暗夜霓虹摩天峡谷，青紫与暖琥珀流光',
      src: 'assets/wallpapers/cyberpunk.jpg',
      accent: '#A78BFA',
      accentSecondary: '#22D3EE',
      defaultDim: 20,
      builtin: true
    },
    {
      id: 'glacier',
      name: '极地冰川',
      subtitle: 'Arctic Glacier',
      description: '蓝冰浮屿与深邃冰湖，静谧通透的极境视野',
      src: 'assets/wallpapers/glacier.jpg',
      accent: '#38BDF8',
      accentSecondary: '#67E8F9',
      defaultDim: 26,
      builtin: true
    },
    {
      id: 'nyc-skyline',
      name: '纽约天际线',
      subtitle: 'New York Skyline',
      description: '曼哈顿暮色天际线与东河倒影，典雅都会光影',
      src: 'assets/wallpapers/nyc-skyline.jpg',
      accent: '#F59E0B',
      accentSecondary: '#818CF8',
      defaultDim: 22,
      builtin: true
    },
    {
      id: 'none',
      name: '纯净极简',
      subtitle: 'Pure Canvas',
      description: '无背景图片，呈现克制柔和的深空渐变底色',
      src: '',
      accent: '#8B7BFF',
      accentSecondary: '#34D399',
      defaultDim: 0,
      builtin: true
    }
  ];

  const DEFAULT_SETTINGS = {
    theme: 'dark',
    timezone: DEFAULT_TIMEZONE,
    surfaceStyle: 'liquid',
    wallpaperId: 'cyberpunk',
    wallpaperDim: 20,
    wallpaperBlur: 0,
    glassOpacity: 26,
    sidebarCollapsed: false,
    minimalMode: false,
    widgetMode: false,
    viewMode: 'card',
    sortBy: 'nextReset',
    groupBy: 'none',
    soundEnabled: false,
    browserNotifyEnabled: false,
    dndEnabled: false,
    dndStart: '23:00',
    dndEnd: '08:00',
    defaultReminders: [60, 15, 0],
    customPlatforms: [],
    onboardingDismissed: false,
    highRemainingAlertHours: 12,
    highRemainingAlertPct: 50,
    minimizeToTray: true,
    globalShortcutEnabled: true,
    globalShortcut: 'CommandOrControl+Shift+Q'
  };

  const Constants = {
    SCHEMA_VERSION,
    DEFAULT_TIMEZONE,
    PLATFORM_PRESETS,
    WALLPAPER_PRESETS,
    ICON_KEYS,
    RESET_TYPES,
    RESET_TYPE_LABELS,
    POOL_STATUS,
    STATUS_META,
    PRECISION_LEVELS,
    WEEKDAY_NAMES_ZH,
    WEEKDAY_FULL_ZH,
    REMINDER_PRESETS,
    DEFAULT_SETTINGS
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Constants;
  } else {
    root.QuotaFlow = root.QuotaFlow || {};
    root.QuotaFlow.Constants = Constants;
  }
})(typeof window !== 'undefined' ? window : globalThis);
