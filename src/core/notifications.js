(function (root) {
  'use strict';

  const Constants = typeof module !== 'undefined' && module.exports
    ? require('./constants.js')
    : root.QuotaFlow.Constants;
  const TimeEngine = typeof module !== 'undefined' && module.exports
    ? require('./timeEngine.js')
    : root.QuotaFlow.TimeEngine;

  const { POOL_STATUS } = Constants;

  function parseHmToMinutes(hm) {
    const m = String(hm || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  }

  /**
   * Check whether `nowMs` falls inside configured quiet hours (supports overnight spans like 23:00-08:00).
   */
  function isInQuietHours(settings, nowMs) {
    if (!settings || !settings.dndEnabled) return false;
    const start = parseHmToMinutes(settings.dndStart);
    const end = parseHmToMinutes(settings.dndEnd);
    if (start === null || end === null || start === end) return false;

    const p = TimeEngine.getZonedParts(nowMs, settings.timezone || Constants.DEFAULT_TIMEZONE);
    const currentMin = p.hour * 60 + p.minute;

    if (start < end) {
      return currentMin >= start && currentMin < end;
    }
    return currentMin >= start || currentMin < end;
  }

  function playGentleChime() {
    try {
      const AudioCtx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch (_e) {
      // Ignore autoplay restriction errors gracefully
    }
  }

  function sendSystemNotification(title, body) {
    // Tauri 2 native desktop notification
    if (
      typeof window !== 'undefined' &&
      window.QuotaFlowDesktop &&
      window.QuotaFlowDesktop.isDesktop
    ) {
      window.QuotaFlowDesktop.notify({ title, body });
      return true;
    }
    // Desktop wrapper hook (Electron fallback)
    if (typeof window !== 'undefined' && window.electronAPI && typeof window.electronAPI.notify === 'function') {
      window.electronAPI.notify({ title, body });
      return true;
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(title, { body, silent: true });
        return true;
      } catch (_e) {
        return false;
      }
    }
    return false;
  }

  /**
   * Evaluate all active pools for due reminders.
   * Fires each (poolId, nextResetAt, minutesBefore) at most once.
   */
  function checkReminders(store, nowMs, onInAppNotify) {
    const state = store.getState();
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const settings = state.settings || Constants.DEFAULT_SETTINGS;
    const quiet = isInQuietHours(settings, now);
    const fired = [];

    state.pools.forEach((pool) => {
      if (!pool.notifyEnabled || pool.status === POOL_STATUS.ARCHIVED || pool.status === POOL_STATUS.EXPIRED) {
        return;
      }
      if (typeof pool.nextResetAt !== 'number') return;

      const reminders = Array.isArray(pool.reminders) ? pool.reminders : [];
      reminders.forEach((minutesBefore) => {
        const triggerAt = pool.nextResetAt - minutesBefore * TimeEngine.MS_MINUTE;
        // Fire window: from triggerAt up to 10 minutes after triggerAt (prevents ancient spam on reopen)
        if (now >= triggerAt && now - triggerAt <= 10 * TimeEngine.MS_MINUTE) {
          const dedupeKey = `${pool.id}:${pool.nextResetAt}:${minutesBefore}`;
          if (state.notifiedKeys && state.notifiedKeys[dedupeKey]) {
            return;
          }

          const title = minutesBefore === 0
            ? `${pool.platformName} · ${pool.name} 已到重置时间`
            : `${pool.platformName} · ${pool.name} 将在 ${TimeEngine.formatDurationHuman(minutesBefore * TimeEngine.MS_MINUTE)} 后重置`;

          const body = `预计重置时间：${TimeEngine.formatDateTimeCompact(pool.nextResetAt, settings.timezone, false)}（账号：${pool.accountAlias}）`;

          const recorded = store.recordNotification({
            poolId: pool.id,
            platformName: pool.platformName,
            poolName: pool.name,
            title,
            body,
            minutesBefore,
            suppressedByDnd: quiet,
            isDemo: pool.isDemo
          }, dedupeKey);

          if (recorded) {
            fired.push({ pool, title, body, minutesBefore, quiet });
            if (!quiet) {
              if (typeof onInAppNotify === 'function') {
                onInAppNotify({ title, body, pool });
              }
              if (settings.browserNotifyEnabled) {
                sendSystemNotification(title, body);
              }
              if (settings.soundEnabled) {
                playGentleChime();
              }
            }
          }
        }
      });
    });

    return fired;
  }

  function requestBrowserPermission() {
    if (
      typeof window !== 'undefined' &&
      window.QuotaFlowDesktop &&
      window.QuotaFlowDesktop.isDesktop
    ) {
      return window.QuotaFlowDesktop.requestNotificationPermission();
    }
    if (typeof Notification === 'undefined') {
      return Promise.resolve('unsupported');
    }
    if (Notification.permission === 'granted') {
      return Promise.resolve('granted');
    }
    return Notification.requestPermission();
  }

  const Notifications = {
    isInQuietHours,
    playGentleChime,
    sendSystemNotification,
    checkReminders,
    requestBrowserPermission
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Notifications;
  } else {
    root.QuotaFlow = root.QuotaFlow || {};
    root.QuotaFlow.Notifications = Notifications;
  }
})(typeof window !== 'undefined' ? window : globalThis);
