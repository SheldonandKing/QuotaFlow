(function (root) {
  'use strict';

  const Constants = typeof module !== 'undefined' && module.exports
    ? require('./constants.js')
    : root.QuotaFlow.Constants;
  const TimeEngine = typeof module !== 'undefined' && module.exports
    ? require('./timeEngine.js')
    : root.QuotaFlow.TimeEngine;

  const { SCHEMA_VERSION, RESET_TYPES, POOL_STATUS, PRECISION_LEVELS, DEFAULT_SETTINGS } = Constants;

  const STORAGE_KEY = 'quotaflow_state_v1';

  function generateId(prefix) {
    const rnd = Math.random().toString(36).slice(2, 8);
    return `${prefix || 'id'}_${Date.now().toString(36)}_${rnd}`;
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function createMemoryAdapter() {
    const map = Object.create(null);
    return {
      getItem(k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
      setItem(k, v) { map[k] = String(v); },
      removeItem(k) { delete map[k]; }
    };
  }

  function getDefaultAdapter() {
    try {
      if (typeof localStorage !== 'undefined') {
        const probe = '__qf_probe__';
        localStorage.setItem(probe, '1');
        localStorage.removeItem(probe);
        return localStorage;
      }
    } catch (_e) {
      // Fallback if storage restricted
    }
    return createMemoryAdapter();
  }

  function createEmptyState() {
    return {
      schemaVersion: SCHEMA_VERSION,
      pools: [],
      history: [],         // Reset events: { id, poolId, poolName, platformName, scheduledAt, confirmedAt, deviationMs, type, isDemo }
      calibrations: [],    // Calibration logs: { id, poolId, poolName, platformName, timestamp, previousNextResetAt, newNextResetAt, deltaMs, previousStatus, previousPrecision, previousEstimated, note, undone, isDemo }
      notifications: [],   // Fired notification log
      notifiedKeys: {},    // Deduplication map: { "poolId:nextResetAt:minutesBefore": firedAt }
      deletedBuffer: [],   // Undo stack for deleted pools (max 20)
      settings: deepClone(DEFAULT_SETTINGS),
      meta: {
        createdAt: Date.now(),
        updatedAt: Date.now(),
        demoSeeded: false
      }
    };
  }

  /**
   * Isolated demo pools (clearly flagged with isDemo: true) so first-time users immediately see a rich dashboard,
   * and can wipe all demo data with one click without affecting their real records.
   */
  function createDemoPools(nowMs) {
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const tz = DEFAULT_SETTINGS.timezone;

    const p1Next = now + (3 * TimeEngine.MS_DAY) + (5 * TimeEngine.MS_HOUR) + (18 * TimeEngine.MS_MINUTE);
    const p2Next = now + (4 * TimeEngine.MS_HOUR) + (12 * TimeEngine.MS_MINUTE) + (35 * TimeEngine.MS_SECOND);
    const p3Next = TimeEngine.computeNextOccurrence(RESET_TYPES.FIXED_WEEKLY, { weekday: 5, hour: 15, minute: 0 }, now, tz);
    const p4Next = now + (11 * TimeEngine.MS_HOUR) + (40 * TimeEngine.MS_MINUTE);
    const p5Next = TimeEngine.computeNextOccurrence(RESET_TYPES.FIXED_DAILY, { hour: 0, minute: 0 }, now, tz);

    return [
      {
        id: 'demo_pool_antigravity_weekly',
        platformId: 'antigravity',
        platformName: 'Antigravity',
        name: '周额度池（演示）',
        models: ['Gemini 3 Pro', 'Claude Sonnet', 'Agent 浏览器任务'],
        accountAlias: '主力账号',
        subscriptionType: 'AI Pro',
        icon: 'orbit',
        color: '#A855F7',
        resetType: RESET_TYPES.INTERVAL_DAYS,
        resetConfig: { intervalDays: 7 },
        nextResetAt: p1Next,
        lastResetAt: p1Next - 7 * TimeEngine.MS_DAY,
        anchorAt: p1Next,
        remainingPercent: 68,
        remainingCount: null,
        totalCount: null,
        status: POOL_STATUS.ACTIVE,
        notes: '多模型共享周额度示例，可根据客户端实际倒计时随时校准。',
        pinned: true,
        notifyEnabled: true,
        reminders: [1440, 60, 15, 0],
        precision: PRECISION_LEVELS.MINUTE,
        isEstimated: true,
        tags: ['主力', '周周期'],
        lastCalibratedAt: now - 35 * TimeEngine.MS_MINUTE,
        createdAt: now - 2 * TimeEngine.MS_DAY,
        updatedAt: now - 35 * TimeEngine.MS_MINUTE,
        sortOrder: 0,
        isDemo: true
      },
      {
        id: 'demo_pool_claude_5h',
        platformId: 'claude',
        platformName: 'Claude',
        name: '5 小时滚动窗口（演示）',
        models: ['Claude Sonnet', 'Claude Opus'],
        accountAlias: '开发号',
        subscriptionType: 'Pro',
        icon: 'spark',
        color: '#D97757',
        resetType: RESET_TYPES.ROLLING_WINDOW,
        resetConfig: { intervalHours: 5 },
        nextResetAt: p2Next,
        lastResetAt: p2Next - 5 * TimeEngine.MS_HOUR,
        anchorAt: p2Next,
        remainingPercent: 18,
        remainingCount: null,
        totalCount: null,
        status: POOL_STATUS.LOW,
        notes: '滚动窗口额度到期后将标记为“待确认”，不会自动假设官方已重置。',
        pinned: true,
        notifyEnabled: true,
        reminders: [15, 0],
        precision: PRECISION_LEVELS.EXACT,
        isEstimated: false,
        tags: ['高频', '滚动窗口'],
        lastCalibratedAt: now - 15 * TimeEngine.MS_MINUTE,
        createdAt: now - 5 * TimeEngine.MS_HOUR,
        updatedAt: now - 15 * TimeEngine.MS_MINUTE,
        sortOrder: 1,
        isDemo: true
      },
      {
        id: 'demo_pool_chatgpt_codex',
        platformId: 'codex',
        platformName: 'Codex',
        name: '每周代码任务池（演示）',
        models: ['Codex CLI', 'GPT-5 Codex'],
        accountAlias: '个人 Plus',
        subscriptionType: 'Plus',
        icon: 'terminal',
        color: '#22C55E',
        resetType: RESET_TYPES.FIXED_WEEKLY,
        resetConfig: { weekday: 5, hour: 15, minute: 0 },
        nextResetAt: p3Next,
        lastResetAt: p3Next - 7 * TimeEngine.MS_DAY,
        anchorAt: p3Next,
        remainingPercent: null,
        remainingCount: null,
        totalCount: null,
        status: POOL_STATUS.ACTIVE,
        notes: '未录入剩余额度时明确显示“未记录”，不根据时间进度伪造余量。',
        pinned: false,
        notifyEnabled: true,
        reminders: [60, 0],
        precision: PRECISION_LEVELS.MINUTE,
        isEstimated: false,
        tags: ['代码', '固定周期'],
        lastCalibratedAt: now - 6 * TimeEngine.MS_HOUR,
        createdAt: now - 3 * TimeEngine.MS_DAY,
        updatedAt: now - 6 * TimeEngine.MS_HOUR,
        sortOrder: 2,
        isDemo: true
      },
      {
        id: 'demo_pool_chatgpt_deep',
        platformId: 'chatgpt',
        platformName: 'ChatGPT',
        name: '高阶推理池（演示）',
        models: ['o3', 'GPT-5 Thinking'],
        accountAlias: '个人 Plus',
        subscriptionType: 'Plus',
        icon: 'openai',
        color: '#10A37F',
        resetType: RESET_TYPES.INTERVAL_DAYS,
        resetConfig: { intervalDays: 7 },
        nextResetAt: p4Next,
        lastResetAt: p4Next - 7 * TimeEngine.MS_DAY,
        anchorAt: p4Next,
        remainingPercent: 72,
        remainingCount: 36,
        totalCount: 50,
        status: POOL_STATUS.ACTIVE,
        notes: '示例：距离重置不足 12 小时且仍有较多剩余额度，将触发充分利用提醒。',
        pinned: false,
        notifyEnabled: true,
        reminders: [360, 60, 0],
        precision: PRECISION_LEVELS.HOUR,
        isEstimated: true,
        tags: ['推理'],
        lastCalibratedAt: now - 3 * TimeEngine.MS_HOUR,
        createdAt: now - 6 * TimeEngine.MS_DAY,
        updatedAt: now - 3 * TimeEngine.MS_HOUR,
        sortOrder: 3,
        isDemo: true
      },
      {
        id: 'demo_pool_gemini_media',
        platformId: 'gemini',
        platformName: 'Gemini',
        name: '每日深度研究/生图（演示）',
        models: ['Gemini Pro', 'Deep Research'],
        accountAlias: '主力 Google',
        subscriptionType: 'AI Pro',
        icon: 'diamond',
        color: '#6388FF',
        resetType: RESET_TYPES.FIXED_DAILY,
        resetConfig: { hour: 0, minute: 0 },
        nextResetAt: p5Next,
        lastResetAt: p5Next - TimeEngine.MS_DAY,
        anchorAt: p5Next,
        remainingPercent: 0,
        remainingCount: 0,
        totalCount: 20,
        status: POOL_STATUS.EXHAUSTED,
        notes: '每日零点重置示例，展示“已用尽”状态与即将恢复倒计时。',
        pinned: false,
        notifyEnabled: true,
        reminders: [15, 0],
        precision: PRECISION_LEVELS.EXACT,
        isEstimated: false,
        tags: ['每日'],
        lastCalibratedAt: now - 2 * TimeEngine.MS_HOUR,
        createdAt: now - 4 * TimeEngine.MS_DAY,
        updatedAt: now - 2 * TimeEngine.MS_HOUR,
        sortOrder: 4,
        isDemo: true
      }
    ];
  }

  function normalizePool(input, nowMs) {
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const models = Array.isArray(input.models)
      ? input.models.map((s) => String(s).trim()).filter(Boolean)
      : (typeof input.models === 'string'
        ? input.models.split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean)
        : []);

    const tags = Array.isArray(input.tags)
      ? input.tags.map((s) => String(s).trim()).filter(Boolean)
      : (typeof input.tags === 'string'
        ? input.tags.split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean)
        : []);

    const remPct = input.remainingPercent === '' || input.remainingPercent === null || input.remainingPercent === undefined
      ? null
      : Math.max(0, Math.min(100, Number(input.remainingPercent)));

    const remCnt = input.remainingCount === '' || input.remainingCount === null || input.remainingCount === undefined
      ? null
      : Math.max(0, Number(input.remainingCount));

    const totCnt = input.totalCount === '' || input.totalCount === null || input.totalCount === undefined
      ? null
      : Math.max(0, Number(input.totalCount));

    // Only compute percentage from counts if user didn't provide explicit percentage AND provided valid totalCount > 0 & remainingCount
    let finalPct = Number.isNaN(remPct) ? null : remPct;
    if (finalPct === null && remCnt !== null && !Number.isNaN(remCnt) && totCnt !== null && !Number.isNaN(totCnt) && totCnt > 0) {
      finalPct = Math.max(0, Math.min(100, Math.round((remCnt / totCnt) * 100)));
    }

    const nextResetAt = typeof input.nextResetAt === 'number' && !Number.isNaN(input.nextResetAt)
      ? input.nextResetAt
      : now + TimeEngine.MS_DAY;

    let status = input.status || POOL_STATUS.ACTIVE;
    if (status !== POOL_STATUS.ARCHIVED && status !== POOL_STATUS.EXPIRED && status !== POOL_STATUS.PENDING_CONFIRM) {
      if (finalPct === 0 || remCnt === 0) {
        status = POOL_STATUS.EXHAUSTED;
      } else if (finalPct !== null && finalPct <= 20 && status === POOL_STATUS.ACTIVE) {
        status = POOL_STATUS.LOW;
      }
    }

    const reminders = Array.isArray(input.reminders)
      ? Array.from(new Set(input.reminders.map((n) => Math.max(0, Math.round(Number(n)))).filter((n) => !Number.isNaN(n)))).sort((a, b) => b - a)
      : [60, 15, 0];

    return {
      id: input.id || generateId('pool'),
      platformId: String(input.platformId || 'custom').trim(),
      platformName: String(input.platformName || '自定义平台').trim(),
      name: String(input.name || '未命名额度池').trim(),
      models,
      accountAlias: String(input.accountAlias || '默认账号').trim(),
      subscriptionType: String(input.subscriptionType || '').trim(),
      icon: String(input.icon || 'cube').trim(),
      color: /^#[0-9a-fA-F]{3,8}$/.test(String(input.color || '')) ? String(input.color) : '#7C83FF',
      resetType: input.resetType || RESET_TYPES.ONE_TIME,
      resetConfig: input.resetConfig && typeof input.resetConfig === 'object' ? deepClone(input.resetConfig) : {},
      nextResetAt,
      lastResetAt: typeof input.lastResetAt === 'number' && !Number.isNaN(input.lastResetAt) ? input.lastResetAt : null,
      anchorAt: typeof input.anchorAt === 'number' && !Number.isNaN(input.anchorAt) ? input.anchorAt : nextResetAt,
      remainingPercent: finalPct,
      remainingCount: Number.isNaN(remCnt) ? null : remCnt,
      totalCount: Number.isNaN(totCnt) ? null : totCnt,
      status,
      notes: String(input.notes || '').trim(),
      pinned: Boolean(input.pinned),
      notifyEnabled: input.notifyEnabled !== false,
      reminders,
      precision: input.precision || PRECISION_LEVELS.MINUTE,
      isEstimated: Boolean(input.isEstimated),
      tags,
      lastCalibratedAt: typeof input.lastCalibratedAt === 'number' ? input.lastCalibratedAt : now,
      createdAt: typeof input.createdAt === 'number' ? input.createdAt : now,
      updatedAt: now,
      sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : 9999,
      isDemo: Boolean(input.isDemo)
    };
  }

  function migrateState(raw) {
    if (!raw || typeof raw !== 'object') {
      return createEmptyState();
    }
    const base = createEmptyState();
    const version = Number(raw.schemaVersion || 1);

    // Future schema migrations hook cleanly here: if (version < 2) { ... }
    const merged = {
      schemaVersion: Math.max(version, SCHEMA_VERSION),
      pools: Array.isArray(raw.pools) ? raw.pools.map((p) => normalizePool(p, p.updatedAt || Date.now())) : [],
      history: Array.isArray(raw.history) ? raw.history.slice(0, 1000) : [],
      calibrations: Array.isArray(raw.calibrations) ? raw.calibrations.slice(0, 500) : [],
      notifications: Array.isArray(raw.notifications) ? raw.notifications.slice(0, 300) : [],
      notifiedKeys: raw.notifiedKeys && typeof raw.notifiedKeys === 'object' ? raw.notifiedKeys : {},
      deletedBuffer: Array.isArray(raw.deletedBuffer) ? raw.deletedBuffer.slice(0, 20) : [],
      settings: Object.assign({}, deepClone(DEFAULT_SETTINGS), raw.settings || {}),
      meta: Object.assign({}, base.meta, raw.meta || {})
    };
    return merged;
  }

  function createStore(adapter) {
    const backend = adapter || getDefaultAdapter();
    let state = null;
    const listeners = new Set();

    function notify() {
      listeners.forEach((fn) => {
        try { fn(state); } catch (_e) { /* keep store resilient */ }
      });
    }

    function save() {
      state.meta.updatedAt = Date.now();
      try {
        backend.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : '保存失败' };
      }
      notify();
      return { ok: true };
    }

    function load(seedDemoIfEmpty) {
      let parsed = null;
      try {
        const raw = backend.getItem(STORAGE_KEY);
        if (raw) {
          parsed = JSON.parse(raw);
        }
      } catch (_err) {
        parsed = null;
      }

      if (!parsed) {
        state = createEmptyState();
        if (seedDemoIfEmpty !== false) {
          state.pools = createDemoPools(Date.now());
          state.meta.demoSeeded = true;
        }
        save();
      } else {
        state = migrateState(parsed);
      }
      return state;
    }

    function getState() {
      if (!state) load();
      return state;
    }

    function subscribe(fn) {
      listeners.add(fn);
      return function () { listeners.delete(fn); };
    }

    function addPool(input) {
      const s = getState();
      const now = Date.now();
      const maxOrder = s.pools.reduce((acc, p) => Math.max(acc, typeof p.sortOrder === 'number' ? p.sortOrder : 0), -1);
      const pool = normalizePool(Object.assign({}, input, {
        id: input.id || generateId('pool'),
        sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : maxOrder + 1,
        createdAt: now,
        updatedAt: now,
        lastCalibratedAt: now,
        isDemo: Boolean(input.isDemo)
      }), now);
      s.pools.push(pool);
      save();
      return pool;
    }

    function updatePool(poolId, patch) {
      const s = getState();
      const idx = s.pools.findIndex((p) => p.id === poolId);
      if (idx === -1) return null;
      const prev = s.pools[idx];
      const now = Date.now();
      const merged = normalizePool(Object.assign({}, prev, patch, {
        id: prev.id,
        createdAt: prev.createdAt,
        updatedAt: now
      }), now);

      // If nextResetAt changed during edit, log calibration diff automatically
      if (typeof patch.nextResetAt === 'number' && patch.nextResetAt !== prev.nextResetAt && !patch._skipCalibrationLog) {
        merged.lastCalibratedAt = now;
        s.calibrations.unshift({
          id: generateId('cal'),
          poolId: prev.id,
          poolName: merged.name,
          platformName: merged.platformName,
          timestamp: now,
          previousNextResetAt: prev.nextResetAt,
          newNextResetAt: merged.nextResetAt,
          deltaMs: merged.nextResetAt - prev.nextResetAt,
          previousResetType: prev.resetType, previousResetConfig: prev.resetConfig, previousAnchorAt: prev.anchorAt, previousLastResetAt: prev.lastResetAt, previousStatus: prev.status,
          previousPrecision: prev.precision,
          previousEstimated: prev.isEstimated,
          note: patch._calibrationNote || '编辑更新时间',
          undone: false,
          isDemo: prev.isDemo
        });
      }

      s.pools[idx] = merged;
      save();
      return merged;
    }

    function calibratePool(poolId, options) {
      const s = getState();
      const idx = s.pools.findIndex((p) => p.id === poolId);
      if (idx === -1) return null;
      const prev = s.pools[idx];
      const now = typeof options.nowMs === 'number' ? options.nowMs : Date.now();
      const newNextResetAt = options.nextResetAt;
      if (typeof newNextResetAt !== 'number' || Number.isNaN(newNextResetAt)) return null;

      const updated = normalizePool(Object.assign({}, prev, {
        nextResetAt: newNextResetAt,
        anchorAt: options.updateAnchor !== false ? newNextResetAt : prev.anchorAt,
        precision: options.precision || prev.precision,
        isEstimated: typeof options.isEstimated === 'boolean' ? options.isEstimated : prev.isEstimated,
        remainingPercent: options.remainingPercent !== undefined ? options.remainingPercent : prev.remainingPercent,
        remainingCount: options.remainingCount !== undefined ? options.remainingCount : prev.remainingCount,
        totalCount: options.totalCount !== undefined ? options.totalCount : prev.totalCount,
        status: options.status || (prev.status === POOL_STATUS.EXPIRED || prev.status === POOL_STATUS.PENDING_CONFIRM ? POOL_STATUS.ACTIVE : prev.status),
        lastCalibratedAt: now,
        updatedAt: now
      }), now);

      const calRecord = {
        id: generateId('cal'),
        poolId: prev.id,
        poolName: updated.name,
        platformName: updated.platformName,
        timestamp: now,
        previousNextResetAt: prev.nextResetAt,
        newNextResetAt,
        deltaMs: newNextResetAt - prev.nextResetAt,
        previousStatus: prev.status,
        previousPrecision: prev.precision,
        previousEstimated: prev.isEstimated,
        previousAnchorAt: prev.anchorAt,
        note: String(options.note || '快速校准').trim(),
        undone: false,
        isDemo: prev.isDemo
      };

      s.pools[idx] = updated;
      s.calibrations.unshift(calRecord);
      if (s.calibrations.length > 500) s.calibrations.length = 500;
      save();
      return { pool: updated, calibration: calRecord };
    }

    function undoCalibration(calibrationId) {
      const s = getState();
      const cal = s.calibrations.find((c) => c.id === calibrationId);
      if (!cal || cal.undone) return { ok: false, error: '该校准记录已撤销或不存在' };
      const idx = s.pools.findIndex((p) => p.id === cal.poolId);
      if (idx === -1) return { ok: false, error: '对应额度池已被删除' };

      const pool = s.pools[idx];
      const now = Date.now();
      s.pools[idx] = normalizePool(Object.assign({}, pool, {
        resetType: cal.previousResetType || pool.resetType, resetConfig: cal.previousResetConfig || pool.resetConfig, lastResetAt: cal.previousLastResetAt ?? null, nextResetAt: cal.previousNextResetAt,
        anchorAt: typeof cal.previousAnchorAt === 'number' ? cal.previousAnchorAt : cal.previousNextResetAt,
        status: cal.previousStatus || pool.status,
        precision: cal.previousPrecision || pool.precision,
        isEstimated: typeof cal.previousEstimated === 'boolean' ? cal.previousEstimated : pool.isEstimated,
        updatedAt: now
      }), now);

      cal.undone = true;
      cal.undoneAt = now;
      save();
      return { ok: true, pool: s.pools[idx], calibration: cal };
    }

    function confirmManualReset(poolId, options) {
      const opts = options || {};
      const s = getState();
      const idx = s.pools.findIndex((p) => p.id === poolId);
      if (idx === -1) return null;
      const pool = s.pools[idx];
      const now = typeof opts.confirmedAt === 'number' ? opts.confirmedAt : Date.now();
      const tz = s.settings.timezone || Constants.DEFAULT_TIMEZONE;

      const deviationMs = typeof pool.nextResetAt === 'number' ? now - pool.nextResetAt : 0;

      const historyEntry = {
        id: generateId('hist'),
        poolId: pool.id,
        poolName: pool.name,
        platformName: pool.platformName,
        scheduledAt: pool.nextResetAt,
        confirmedAt: now,
        deviationMs,
        type: 'manual_confirm',
        note: String(opts.note || '手动确认已重置').trim(),
        isDemo: pool.isDemo
      };

      let nextResetAt = opts.nextResetAt;
      if (typeof nextResetAt !== 'number') {
        if (pool.resetType !== RESET_TYPES.ONE_TIME && pool.resetType !== RESET_TYPES.ROLLING_WINDOW) {
          nextResetAt = TimeEngine.computeNextOccurrence(pool.resetType, pool.resetConfig, now, tz, now);
        } else if (pool.resetType === RESET_TYPES.ROLLING_WINDOW) {
          const interval = TimeEngine.getRuleIntervalMs(RESET_TYPES.INTERVAL_HOURS, pool.resetConfig) || (5 * TimeEngine.MS_HOUR);
          nextResetAt = now + interval;
        } else {
          nextResetAt = pool.nextResetAt;
        }
      }

      const updated = normalizePool(Object.assign({}, pool, {
        lastResetAt: now,
        nextResetAt,
        anchorAt: nextResetAt,
        status: pool.resetType === RESET_TYPES.ONE_TIME ? POOL_STATUS.EXPIRED : POOL_STATUS.ACTIVE,
        remainingPercent: opts.remainingPercent !== undefined ? opts.remainingPercent : null,
        remainingCount: opts.remainingCount !== undefined ? opts.remainingCount : null,
        lastCalibratedAt: now,
        updatedAt: now
      }), now);

      s.pools[idx] = updated;
      s.history.unshift(historyEntry);
      if (s.history.length > 1000) s.history.length = 1000;
      save();
      return { pool: updated, historyEntry };
    }

    function deletePool(poolId) {
      const s = getState();
      const idx = s.pools.findIndex((p) => p.id === poolId);
      if (idx === -1) return null;
      const [removed] = s.pools.splice(idx, 1);
      s.deletedBuffer.unshift({
        deletedAt: Date.now(),
        pool: deepClone(removed)
      });
      if (s.deletedBuffer.length > 20) s.deletedBuffer.length = 20;
      save();
      return removed;
    }

    function undoDelete(poolId) {
      const s = getState();
      let idx = 0;
      if (poolId) {
        idx = s.deletedBuffer.findIndex((item) => item.pool && item.pool.id === poolId);
      }
      if (idx === -1 || !s.deletedBuffer[idx]) return null;
      const [entry] = s.deletedBuffer.splice(idx, 1);
      const restored = normalizePool(entry.pool, Date.now());
      s.pools.push(restored);
      save();
      return restored;
    }

    function duplicatePool(poolId) {
      const s = getState();
      const orig = s.pools.find((p) => p.id === poolId);
      if (!orig) return null;
      const copy = deepClone(orig);
      delete copy.id;
      copy.name = `${orig.name} (副本)`;
      copy.pinned = false;
      copy.isDemo = false;
      return addPool(copy);
    }

    function toggleArchive(poolId) {
      const s = getState();
      const pool = s.pools.find((p) => p.id === poolId);
      if (!pool) return null;
      const nextStatus = pool.status === POOL_STATUS.ARCHIVED ? POOL_STATUS.ACTIVE : POOL_STATUS.ARCHIVED;
      return updatePool(poolId, { status: nextStatus, _skipCalibrationLog: true });
    }

    function togglePin(poolId) {
      const s = getState();
      const pool = s.pools.find((p) => p.id === poolId);
      if (!pool) return null;
      return updatePool(poolId, { pinned: !pool.pinned, _skipCalibrationLog: true });
    }

    function moveSortOrder(poolId, direction) {
      const s = getState();
      const ordered = s.pools.slice().sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
      const idx = ordered.findIndex((p) => p.id === poolId);
      if (idx === -1) return false;
      const targetIdx = idx + (direction < 0 ? -1 : 1);
      if (targetIdx < 0 || targetIdx >= ordered.length) return false;
      const tmp = ordered[idx];
      ordered[idx] = ordered[targetIdx];
      ordered[targetIdx] = tmp;
      ordered.forEach((p, i) => { p.sortOrder = i; });
      save();
      return true;
    }

    function updateSettings(patch) {
      const s = getState();
      s.settings = Object.assign({}, s.settings, patch);
      save();
      return s.settings;
    }

    function reconcileAll(nowMs) {
      const s = getState();
      const now = typeof nowMs === 'number' ? nowMs : Date.now();
      const tz = s.settings.timezone || Constants.DEFAULT_TIMEZONE;
      let anyChanged = false;
      const events = [];

      for (let i = 0; i < s.pools.length; i++) {
        const res = TimeEngine.reconcilePoolState(s.pools[i], now, tz);
        if (res.changed) {
          anyChanged = true;
          s.pools[i] = res.pool;
          res.passedResets.forEach((pr) => {
            const entry = {
              id: generateId('hist'),
              poolId: res.pool.id,
              poolName: res.pool.name,
              platformName: res.pool.platformName,
              scheduledAt: pr.scheduledAt,
              confirmedAt: pr.type === 'auto_cycle' ? pr.scheduledAt : null,
              deviationMs: pr.type === 'auto_cycle' ? 0 : null,
              type: pr.type,
              note: pr.type === 'auto_cycle'
                ? '按固定周期自动推进'
                : pr.type === 'pending_confirm'
                  ? '滚动窗口到期，等待用户确认'
                  : '单次重置已到期',
              isDemo: res.pool.isDemo
            };
            s.history.unshift(entry);
            events.push(entry);
          });
        }
      }

      if (anyChanged) {
        if (s.history.length > 1000) s.history.length = 1000;
        save();
      }
      return { changed: anyChanged, events };
    }

    function clearDemoData() {
      const s = getState();
      const beforePools = s.pools.length;
      s.pools = s.pools.filter((p) => !p.isDemo);
      s.history = s.history.filter((h) => !h.isDemo);
      s.calibrations = s.calibrations.filter((c) => !c.isDemo);
      s.notifications = s.notifications.filter((n) => !n.isDemo);
      s.deletedBuffer = s.deletedBuffer.filter((d) => !d.pool || !d.pool.isDemo);
      s.meta.demoSeeded = false;
      save();
      return beforePools - s.pools.length;
    }

    function loadDemoData() {
      const s = getState();
      const existingIds = new Set(s.pools.map((p) => p.id));
      const demos = createDemoPools(Date.now()).filter((p) => !existingIds.has(p.id));
      s.pools = s.pools.concat(demos);
      s.meta.demoSeeded = true;
      save();
      return demos.length;
    }

    function clearAllData() {
      state = createEmptyState();
      state.settings.onboardingDismissed = true;
      save();
      return true;
    }

    function exportJSON() {
      const s = getState();
      return JSON.stringify({
        app: 'QuotaFlow',
        exportedAt: new Date().toISOString(),
        schemaVersion: SCHEMA_VERSION,
        data: deepClone(s)
      }, null, 2);
    }

    function exportCSV() {
      const s = getState();
      const tz = s.settings.timezone || Constants.DEFAULT_TIMEZONE;
      const headers = [
        'ID', '平台', '额度池名称', '关联模型', '账号别名', '订阅类型',
        '重置规则', '下一次重置时间', '估算标识', '状态', '剩余额度(%)',
        '剩余次数', '总次数', '置顶', '备注', '最后校准时间', '演示数据'
      ];

      function esc(val) {
        let str = val == null ? "" : String(val); if (/^\s*[=+@-]/.test(str)) str = "\x27" + str;
        if (/[",\r\n]/.test(str)) {
          return '"' + str.replace(/"/g, '""') + '"';
        }
        return str;
      }

      const rows = [headers.map(esc).join(',')];
      s.pools.forEach((p) => {
        rows.push([
          p.id,
          p.platformName,
          p.name,
          (p.models || []).join(' / '),
          p.accountAlias,
          p.subscriptionType,
          TimeEngine.describeResetRule(p.resetType, p.resetConfig),
          TimeEngine.formatDateTimeCompact(p.nextResetAt, tz, true),
          p.isEstimated ? '估算' : '精确',
          (Constants.STATUS_META[p.status] && Constants.STATUS_META[p.status].label) || p.status,
          p.remainingPercent !== null ? p.remainingPercent : '未记录',
          p.remainingCount !== null ? p.remainingCount : '',
          p.totalCount !== null ? p.totalCount : '',
          p.pinned ? '是' : '否',
          p.notes,
          TimeEngine.formatDateTimeCompact(p.lastCalibratedAt, tz, false),
          p.isDemo ? '是' : '否'
        ].map(esc).join(','));
      });

      return '\uFEFF' + rows.join('\r\n');
    }

    /**
     * Import JSON backup.
     * mode: 'merge' (default, deduplicates by ID or platform+name+accountAlias) | 'replace'
     */
    function importJSON(jsonString, mode) {
      let parsed;
      try {
        parsed = typeof jsonString === 'string' ? JSON.parse(jsonString) : jsonString;
      } catch (_e) {
        return { ok: false, error: 'JSON 格式无效，请检查备份文件内容。' };
      }

      const payload = parsed && parsed.data ? parsed.data : parsed;
      if (!payload || !Array.isArray(payload.pools)) {
        return { ok: false, error: '备份文件缺少有效的 pools 数据结构。' };
      }

      const incoming = migrateState(payload);
      if (mode === 'replace') {
        state = incoming;
        save();
        return {
          ok: true,
          mode: 'replace',
          addedPools: incoming.pools.length,
          skippedDuplicates: 0
        };
      }

      // Merge with duplicate detection
      const s = getState();
      const existingIds = new Set(s.pools.map((p) => p.id));
      const existingSigs = new Set(s.pools.map((p) => `${p.platformName}||${p.name}||${p.accountAlias}`.toLowerCase()));

      let addedPools = 0;
      let skippedDuplicates = 0;

      incoming.pools.forEach((p) => {
        const sig = `${p.platformName}||${p.name}||${p.accountAlias}`.toLowerCase();
        if (existingIds.has(p.id) || existingSigs.has(sig)) {
          skippedDuplicates++;
        } else {
          s.pools.push(p);
          existingIds.add(p.id);
          existingSigs.add(sig);
          addedPools++;
        }
      });

      const histIds = new Set(s.history.map((h) => h.id));
      incoming.history.forEach((h) => {
        if (!histIds.has(h.id)) {
          s.history.push(h);
          histIds.add(h.id);
        }
      });

      const calIds = new Set(s.calibrations.map((c) => c.id));
      incoming.calibrations.forEach((c) => {
        if (!calIds.has(c.id)) {
          s.calibrations.push(c);
          calIds.add(c.id);
        }
      });

      s.history.sort((a, b) => (b.confirmedAt || b.scheduledAt || 0) - (a.confirmedAt || a.scheduledAt || 0));
      s.calibrations.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      save();
      return {
        ok: true,
        mode: 'merge',
        addedPools,
        skippedDuplicates
      };
    }

    function recordNotification(notif, dedupeKey) {
      const s = getState();
      if (dedupeKey) {
        if (s.notifiedKeys[dedupeKey]) return false;
        s.notifiedKeys[dedupeKey] = Date.now();
      }
      s.notifications.unshift(Object.assign({ id: generateId('ntf'), timestamp: Date.now(), read: false }, notif));
      if (s.notifications.length > 300) s.notifications.length = 300;
      save();
      return true;
    }

    function markAllNotificationsRead() {
      const s = getState();
      s.notifications.forEach((n) => { n.read = true; });
      save();
    }

    function clearNotificationHistory() {
      const s = getState();
      s.notifications = [];
      save();
    }

    function addCustomPlatform(platform) {
      const s = getState();
      const name = String(platform.name || '').trim();
      if (!name) return null;
      const item = {
        id: 'custom_' + Date.now().toString(36),
        name,
        color: /^#[0-9a-fA-F]{3,8}$/.test(String(platform.color || '')) ? platform.color : '#7C83FF',
        icon: platform.icon || 'cube',
        defaultSub: String(platform.defaultSub || '自定义').trim()
      };
      const list = Array.isArray(s.settings.customPlatforms) ? s.settings.customPlatforms.slice() : [];
      list.push(item);
      s.settings.customPlatforms = list;
      save();
      return item;
    }

    function removeCustomPlatform(platformId) {
      const s = getState();
      s.settings.customPlatforms = (s.settings.customPlatforms || []).filter((p) => p.id !== platformId);
      save();
    }

    return {
      load,
      save,
      getState,
      subscribe,
      addPool,
      updatePool,
      calibratePool,
      undoCalibration,
      confirmManualReset,
      deletePool,
      undoDelete,
      duplicatePool,
      toggleArchive,
      togglePin,
      moveSortOrder,
      updateSettings,
      reconcileAll,
      clearDemoData,
      loadDemoData,
      clearAllData,
      exportJSON,
      exportCSV,
      importJSON,
      recordNotification,
      markAllNotificationsRead,
      clearNotificationHistory,
      addCustomPlatform,
      removeCustomPlatform
    };
  }

  const Storage = {
    STORAGE_KEY,
    generateId,
    createMemoryAdapter,
    createEmptyState,
    createDemoPools,
    normalizePool,
    migrateState,
    createStore
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Storage;
  } else {
    root.QuotaFlow = root.QuotaFlow || {};
    root.QuotaFlow.Storage = Storage;
  }
})(typeof window !== 'undefined' ? window : globalThis);
