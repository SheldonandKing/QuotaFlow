(function (root) {
  'use strict';

  const Constants = typeof module !== 'undefined' && module.exports
    ? require('./constants.js')
    : root.QuotaFlow.Constants;
  const TimeEngine = typeof module !== 'undefined' && module.exports
    ? require('./timeEngine.js')
    : root.QuotaFlow.TimeEngine;

  const { POOL_STATUS } = Constants;

  function computeDashboardMetrics(pools, nowMs) {
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const active = (pools || []).filter((p) => p.status !== POOL_STATUS.ARCHIVED);

    let within24h = 0;
    let within7d = 0;
    let exhausted = 0;
    let pendingConfirm = 0;
    let earliestPool = null;

    active.forEach((p) => {
      if (p.status === POOL_STATUS.EXHAUSTED) exhausted++;
      if (p.status === POOL_STATUS.PENDING_CONFIRM) pendingConfirm++;

      if (typeof p.nextResetAt === 'number' && p.nextResetAt > now && p.status !== POOL_STATUS.EXPIRED) {
        const diff = p.nextResetAt - now;
        if (diff <= TimeEngine.MS_DAY) within24h++;
        if (diff <= 7 * TimeEngine.MS_DAY) within7d++;
        if (!earliestPool || p.nextResetAt < earliestPool.nextResetAt) {
          earliestPool = p;
        }
      }
    });

    return {
      totalActive: active.length,
      totalArchived: (pools || []).length - active.length,
      within24h,
      within7d,
      exhausted,
      pendingConfirm,
      earliestPool
    };
  }

  /**
   * Generate practical usage advice strictly from user-recorded data.
   * Never fabricates or assumes platform limits.
   */
  function generateUsageAdvisories(pools, settings, nowMs) {
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const cfg = settings || Constants.DEFAULT_SETTINGS;
    const alertHours = Number(cfg.highRemainingAlertHours) || 12;
    const alertPct = Number(cfg.highRemainingAlertPct) || 50;

    const active = (pools || []).filter((p) => p.status !== POOL_STATUS.ARCHIVED);
    const advisories = [];

    // 1. High remaining quota + resetting soon ("不要浪费即将重置的额度")
    active.forEach((p) => {
      if (
        p.remainingPercent !== null &&
        p.remainingPercent >= alertPct &&
        typeof p.nextResetAt === 'number' &&
        p.nextResetAt > now &&
        (p.nextResetAt - now) <= alertHours * TimeEngine.MS_HOUR &&
        p.status !== POOL_STATUS.EXPIRED
      ) {
        advisories.push({
          id: `adv_expiring_${p.id}`,
          type: 'expiring_high_remaining',
          tone: 'warning',
          poolId: p.id,
          title: `${p.platformName} · ${p.name} 即将重置，当前仍剩 ${p.remainingPercent}%`,
          detail: `约 ${TimeEngine.formatDurationHuman(p.nextResetAt - now)} 后重置，可优先将重度任务分配到该额度池。`
        });
      }
    });

    // 2. Pending confirmation rolling windows
    active.forEach((p) => {
      if (p.status === POOL_STATUS.PENDING_CONFIRM) {
        advisories.push({
          id: `adv_confirm_${p.id}`,
          type: 'pending_confirm',
          tone: 'info',
          poolId: p.id,
          title: `${p.platformName} · ${p.name} 已到预计恢复点，等待确认`,
          detail: '该额度池为滚动窗口或非固定规则，请在客户端核实后点击“确认重置”或“快速校准”。'
        });
      }
    });

    // 3. If an exhausted pool has an alternative active pool with recorded remaining >= 30%
    const exhaustedPools = active.filter((p) => p.status === POOL_STATUS.EXHAUSTED && typeof p.nextResetAt === 'number' && p.nextResetAt > now);
    const healthyPools = active
      .filter((p) => p.status === POOL_STATUS.ACTIVE && p.remainingPercent !== null && p.remainingPercent >= 30)
      .sort((a, b) => (a.nextResetAt - now) - (b.nextResetAt - now));

    if (exhaustedPools.length > 0 && healthyPools.length > 0) {
      const soonestEx = exhaustedPools.slice().sort((a, b) => a.nextResetAt - b.nextResetAt)[0];
      const rec = healthyPools[0];
      advisories.push({
        id: `adv_switch_${soonestEx.id}_${rec.id}`,
        type: 'switch_suggestion',
        tone: 'success',
        poolId: rec.id,
        title: `当前优先建议：使用 ${rec.platformName} · ${rec.name}（已记录余量 ${rec.remainingPercent}%）`,
        detail: `${soonestEx.platformName} · ${soonestEx.name} 已用尽，将在 ${TimeEngine.formatDurationHuman(soonestEx.nextResetAt - now)} 后恢复。`
      });
    }

    return advisories;
  }

  /**
   * Compute per-pool historical reset intervals and prediction deviation statistics.
   */
  function computePoolHistoryStats(pools, history, calibrations) {
    const byPool = new Map();

    (pools || []).forEach((p) => {
      byPool.set(p.id, {
        poolId: p.id,
        poolName: p.name,
        platformName: p.platformName,
        color: p.color,
        resetCount: 0,
        manualConfirmCount: 0,
        calibrationCount: 0,
        avgIntervalMs: null,
        avgDeviationMs: null,
        avgAbsDeviationMs: null,
        timestamps: [],
        deviations: []
      });
    });

    (history || []).forEach((h) => {
      if (!byPool.has(h.poolId)) {
        byPool.set(h.poolId, {
          poolId: h.poolId,
          poolName: h.poolName || '已删除额度池',
          platformName: h.platformName || '--',
          color: '#7C83FF',
          resetCount: 0,
          manualConfirmCount: 0,
          calibrationCount: 0,
          avgIntervalMs: null,
          avgDeviationMs: null,
          avgAbsDeviationMs: null,
          timestamps: [],
          deviations: []
        });
      }
      const stat = byPool.get(h.poolId);
      stat.resetCount++;
      if (h.type === 'manual_confirm') {
        stat.manualConfirmCount++;
      }
      const ts = h.confirmedAt || h.scheduledAt;
      if (typeof ts === 'number') stat.timestamps.push(ts);
      if (typeof h.deviationMs === 'number' && !Number.isNaN(h.deviationMs)) {
        stat.deviations.push(h.deviationMs);
      }
    });

    (calibrations || []).forEach((c) => {
      if (c.undone) return;
      if (byPool.has(c.poolId)) {
        byPool.get(c.poolId).calibrationCount++;
      }
    });

    const result = [];
    byPool.forEach((stat) => {
      if (stat.timestamps.length >= 2) {
        const sorted = stat.timestamps.slice().sort((a, b) => a - b);
        let sum = 0;
        for (let i = 1; i < sorted.length; i++) {
          sum += sorted[i] - sorted[i - 1];
        }
        stat.avgIntervalMs = Math.round(sum / (sorted.length - 1));
      }
      if (stat.deviations.length > 0) {
        const sumDev = stat.deviations.reduce((a, b) => a + b, 0);
        const sumAbs = stat.deviations.reduce((a, b) => a + Math.abs(b), 0);
        stat.avgDeviationMs = Math.round(sumDev / stat.deviations.length);
        stat.avgAbsDeviationMs = Math.round(sumAbs / stat.deviations.length);
      }
      result.push(stat);
    });

    return result.sort((a, b) => (b.resetCount + b.calibrationCount) - (a.resetCount + a.calibrationCount));
  }

  const Analytics = {
    computeDashboardMetrics,
    generateUsageAdvisories,
    computePoolHistoryStats
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Analytics;
  } else {
    root.QuotaFlow = root.QuotaFlow || {};
    root.QuotaFlow.Analytics = Analytics;
  }
})(typeof window !== 'undefined' ? window : globalThis);
