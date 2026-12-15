(function (root) {
  'use strict';

  const Constants = typeof module !== 'undefined' && module.exports
    ? require('./constants.js')
    : root.QuotaFlow.Constants;

  const { RESET_TYPES, POOL_STATUS, PRECISION_LEVELS, WEEKDAY_NAMES_ZH, WEEKDAY_FULL_ZH, DEFAULT_TIMEZONE } = Constants;

  const MS_SECOND = 1000;
  const MS_MINUTE = 60 * MS_SECOND;
  const MS_HOUR = 60 * MS_MINUTE;
  const MS_DAY = 24 * MS_HOUR;

  function pad2(n) {
    return String(Math.floor(Math.abs(n))).padStart(2, '0');
  }

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
  }

  function daysInMonth(year, month1To12) {
    const table = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return table[(month1To12 - 1 + 12) % 12];
  }

  /**
   * Extract wall-clock date/time components for a UTC epoch ms in an IANA timezone.
   */
  function getZonedParts(epochMs, timeZone) {
    const tz = timeZone || DEFAULT_TIMEZONE;
    const d = new Date(epochMs);
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
      hourCycle: 'h23'
    });
    const parts = dtf.formatToParts(d);
    const map = {};
    for (let i = 0; i < parts.length; i++) {
      map[parts[i].type] = parts[i].value;
    }
    const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      hour,
      minute: Number(map.minute),
      second: Number(map.second),
      weekday: weekdayMap[map.weekday] !== undefined ? weekdayMap[map.weekday] : new Date(epochMs).getDay()
    };
  }

  /**
   * Convert wall-clock fields in a given IANA timezone into UTC epoch ms.
   * Iterative convergence handles DST zones and fixed-offset zones like Asia/Shanghai accurately.
   */
  function fromZonedParts(parts, timeZone) {
    const tz = timeZone || DEFAULT_TIMEZONE;
    const year = Number(parts.year);
    const month = Number(parts.month);
    const day = Number(parts.day);
    const hour = Number(parts.hour || 0);
    const minute = Number(parts.minute || 0);
    const second = Number(parts.second || 0);

    const targetUtc = Date.UTC(year, month - 1, day, hour, minute, second, 0);
    let guess = targetUtc;
    for (let i = 0; i < 3; i++) {
      const actual = getZonedParts(guess, tz);
      const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second, 0);
      const diff = targetUtc - actualAsUtc;
      if (diff === 0) break;
      guess += diff;
    }
    return guess;
  }

  function addCalendarDays(year, month, day, deltaDays) {
    const dt = new Date(Date.UTC(year, month - 1, day + deltaDays, 12, 0, 0));
    return {
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      day: dt.getUTCDate()
    };
  }

  function startOfZonedDay(epochMs, timeZone) {
    const p = getZonedParts(epochMs, timeZone);
    return fromZonedParts({ year: p.year, month: p.month, day: p.day, hour: 0, minute: 0, second: 0 }, timeZone);
  }

  /**
   * Mode A: Reverse-calculate next reset time from remaining countdown + observation timestamp.
   */
  function calculateFromCountdown(input) {
    const days = Math.max(0, Number(input.days) || 0);
    const hours = Math.max(0, Number(input.hours) || 0);
    const minutes = Math.max(0, Number(input.minutes) || 0);
    const seconds = Math.max(0, Number(input.seconds) || 0);
    const observedAt = typeof input.observedAt === 'number' && !Number.isNaN(input.observedAt)
      ? input.observedAt
      : Date.now();

    const durationMs = Math.round(
      days * MS_DAY + hours * MS_HOUR + minutes * MS_MINUTE + seconds * MS_SECOND
    );

    if (durationMs <= 0) {
      return { ok: false, error: '剩余倒计时必须大于 0' };
    }

    const hasExplicitSeconds = input.seconds !== '' && input.seconds !== null && input.seconds !== undefined && Number(input.seconds) > 0;
    const hasExplicitMinutes = input.minutes !== '' && input.minutes !== null && input.minutes !== undefined && Number(input.minutes) > 0;
    const hasExplicitHours = input.hours !== '' && input.hours !== null && input.hours !== undefined && Number(input.hours) > 0;

    let precision = PRECISION_LEVELS.EXACT;
    let isEstimated = false;

    if (hasExplicitSeconds) {
      precision = PRECISION_LEVELS.EXACT;
      isEstimated = false;
    } else if (hasExplicitMinutes) {
      precision = PRECISION_LEVELS.MINUTE;
      isEstimated = true;
    } else if (hasExplicitHours) {
      precision = PRECISION_LEVELS.HOUR;
      isEstimated = true;
    } else {
      precision = PRECISION_LEVELS.DAY;
      isEstimated = true;
    }

    const nextResetAt = observedAt + durationMs;
    return {
      ok: true,
      observedAt,
      durationMs,
      nextResetAt,
      precision,
      isEstimated
    };
  }

  /**
   * Compute interval duration in milliseconds for interval-based rules.
   */
  function getRuleIntervalMs(resetType, resetConfig) {
    const cfg = resetConfig || {};
    switch (resetType) {
      case RESET_TYPES.FIXED_DAILY:
        return MS_DAY;
      case RESET_TYPES.FIXED_WEEKLY:
        return 7 * MS_DAY;
      case RESET_TYPES.FIXED_MONTHLY:
        return 30 * MS_DAY; // nominal fallback for progress bar when lastResetAt absent
      case RESET_TYPES.INTERVAL_HOURS: {
        const h = Number(cfg.intervalHours);
        return h > 0 ? Math.round(h * MS_HOUR) : null;
      }
      case RESET_TYPES.INTERVAL_DAYS: {
        const d = Number(cfg.intervalDays);
        return d > 0 ? Math.round(d * MS_DAY) : null;
      }
      case RESET_TYPES.CUSTOM_MINUTES: {
        const totalMin = Number(cfg.customMinutes);
        if (totalMin > 0) return Math.round(totalMin * MS_MINUTE);
        const combo = (Number(cfg.days) || 0) * 1440 + (Number(cfg.hours) || 0) * 60 + (Number(cfg.minutes) || 0);
        return combo > 0 ? Math.round(combo * MS_MINUTE) : null;
      }
      default:
        return null;
    }
  }

  /**
   * Compute the first occurrence strictly greater than `afterMs` for a recurring rule.
   */
  function computeNextOccurrence(resetType, resetConfig, afterMs, timeZone, anchorMs) {
    const tz = timeZone || DEFAULT_TIMEZONE;
    const cfg = resetConfig || {};
    const ref = typeof afterMs === 'number' ? afterMs : Date.now();

    if (resetType === RESET_TYPES.FIXED_DAILY) {
      const hour = Math.min(23, Math.max(0, Number(cfg.hour) || 0));
      const minute = Math.min(59, Math.max(0, Number(cfg.minute) || 0));
      const second = Math.min(59, Math.max(0, Number(cfg.second) || 0));
      const p = getZonedParts(ref, tz);
      let candidate = fromZonedParts({ year: p.year, month: p.month, day: p.day, hour, minute, second }, tz);
      if (candidate <= ref) {
        const nextDay = addCalendarDays(p.year, p.month, p.day, 1);
        candidate = fromZonedParts({ year: nextDay.year, month: nextDay.month, day: nextDay.day, hour, minute, second }, tz);
      }
      return candidate;
    }

    if (resetType === RESET_TYPES.FIXED_WEEKLY) {
      const targetWeekday = ((Number(cfg.weekday) || 0) % 7 + 7) % 7;
      const hour = Math.min(23, Math.max(0, Number(cfg.hour) || 0));
      const minute = Math.min(59, Math.max(0, Number(cfg.minute) || 0));
      const second = Math.min(59, Math.max(0, Number(cfg.second) || 0));
      const p = getZonedParts(ref, tz);
      let delta = (targetWeekday - p.weekday + 7) % 7;
      let targetDate = addCalendarDays(p.year, p.month, p.day, delta);
      let candidate = fromZonedParts({ year: targetDate.year, month: targetDate.month, day: targetDate.day, hour, minute, second }, tz);
      if (candidate <= ref) {
        targetDate = addCalendarDays(targetDate.year, targetDate.month, targetDate.day, 7);
        candidate = fromZonedParts({ year: targetDate.year, month: targetDate.month, day: targetDate.day, hour, minute, second }, tz);
      }
      return candidate;
    }

    if (resetType === RESET_TYPES.FIXED_MONTHLY) {
      const desiredDay = Math.min(31, Math.max(1, Number(cfg.dayOfMonth) || 1));
      const hour = Math.min(23, Math.max(0, Number(cfg.hour) || 0));
      const minute = Math.min(59, Math.max(0, Number(cfg.minute) || 0));
      const second = Math.min(59, Math.max(0, Number(cfg.second) || 0));
      const p = getZonedParts(ref, tz);
      let year = p.year;
      let month = p.month;
      let clampedDay = Math.min(desiredDay, daysInMonth(year, month));
      let candidate = fromZonedParts({ year, month, day: clampedDay, hour, minute, second }, tz);
      if (candidate <= ref) {
        month += 1;
        if (month > 12) {
          month = 1;
          year += 1;
        }
        clampedDay = Math.min(desiredDay, daysInMonth(year, month));
        candidate = fromZonedParts({ year, month, day: clampedDay, hour, minute, second }, tz);
      }
      return candidate;
    }

    if (
      resetType === RESET_TYPES.INTERVAL_HOURS ||
      resetType === RESET_TYPES.INTERVAL_DAYS ||
      resetType === RESET_TYPES.CUSTOM_MINUTES
    ) {
      const intervalMs = getRuleIntervalMs(resetType, cfg);
      if (!intervalMs || intervalMs <= 0) return null;
      const base = typeof anchorMs === 'number' && !Number.isNaN(anchorMs) ? anchorMs : ref;
      if (base > ref) {
        return base;
      }
      const steps = Math.floor((ref - base) / intervalMs) + 1;
      return base + steps * intervalMs;
    }

    return null;
  }

  /**
   * Compute previous occurrence before a given reset timestamp (used for accurate elapsed-time progress bar).
   */
  function computePreviousOccurrence(resetType, resetConfig, nextResetAt, timeZone) {
    const tz = timeZone || DEFAULT_TIMEZONE;
    const cfg = resetConfig || {};
    if (typeof nextResetAt !== 'number') return null;

    if (resetType === RESET_TYPES.FIXED_DAILY) {
      const p = getZonedParts(nextResetAt, tz);
      const prev = addCalendarDays(p.year, p.month, p.day, -1);
      return fromZonedParts({ year: prev.year, month: prev.month, day: prev.day, hour: p.hour, minute: p.minute, second: p.second }, tz);
    }

    if (resetType === RESET_TYPES.FIXED_WEEKLY) {
      const p = getZonedParts(nextResetAt, tz);
      const prev = addCalendarDays(p.year, p.month, p.day, -7);
      return fromZonedParts({ year: prev.year, month: prev.month, day: prev.day, hour: p.hour, minute: p.minute, second: p.second }, tz);
    }

    if (resetType === RESET_TYPES.FIXED_MONTHLY) {
      const desiredDay = Math.min(31, Math.max(1, Number(cfg.dayOfMonth) || 1));
      const p = getZonedParts(nextResetAt, tz);
      let year = p.year;
      let month = p.month - 1;
      if (month < 1) {
        month = 12;
        year -= 1;
      }
      const clampedDay = Math.min(desiredDay, daysInMonth(year, month));
      return fromZonedParts({ year, month, day: clampedDay, hour: p.hour, minute: p.minute, second: p.second }, tz);
    }

    const intervalMs = getRuleIntervalMs(resetType, cfg);
    if (intervalMs) {
      return nextResetAt - intervalMs;
    }
    return null;
  }

  /**
   * Reconcile a pool against `nowMs` (handles offline gaps, multiple missed cycles, sleep/wake).
   * Returns { changed, pool, passedResets: [{ scheduledAt, resolvedAt, type }] }
   */
  function reconcilePoolState(pool, nowMs, timeZone) {
    if (!pool || pool.status === POOL_STATUS.ARCHIVED) {
      return { changed: false, pool, passedResets: [] };
    }
    if (typeof pool.nextResetAt !== 'number' || Number.isNaN(pool.nextResetAt)) {
      return { changed: false, pool, passedResets: [] };
    }

    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    if (pool.nextResetAt > now) {
      return { changed: false, pool, passedResets: [] };
    }

    const tz = timeZone || DEFAULT_TIMEZONE;
    const updated = Object.assign({}, pool);
    const passedResets = [];

    if (pool.resetType === RESET_TYPES.ONE_TIME) {
      if (updated.status !== POOL_STATUS.EXPIRED) {
        updated.status = POOL_STATUS.EXPIRED;
        updated.updatedAt = now;
        passedResets.push({ scheduledAt: pool.nextResetAt, resolvedAt: now, type: 'expired' });
        return { changed: true, pool: updated, passedResets };
      }
      return { changed: false, pool, passedResets: [] };
    }

    if (pool.resetType === RESET_TYPES.ROLLING_WINDOW) {
      if (updated.status !== POOL_STATUS.PENDING_CONFIRM) {
        updated.status = POOL_STATUS.PENDING_CONFIRM;
        updated.updatedAt = now;
        passedResets.push({ scheduledAt: pool.nextResetAt, resolvedAt: now, type: 'pending_confirm' });
        return { changed: true, pool: updated, passedResets };
      }
      return { changed: false, pool, passedResets: [] };
    }

    // Recurring fixed or interval rules: walk forward cleanly from anchor/nextResetAt
    const anchor = typeof pool.anchorAt === 'number' ? pool.anchorAt : pool.nextResetAt;
    const intervalMs = getRuleIntervalMs(pool.resetType, pool.resetConfig);

    let lastPassed = pool.nextResetAt;
    let nextTarget = null;

    if (
      (pool.resetType === RESET_TYPES.INTERVAL_HOURS ||
        pool.resetType === RESET_TYPES.INTERVAL_DAYS ||
        pool.resetType === RESET_TYPES.CUSTOM_MINUTES) &&
      intervalMs
    ) {
      const stepsFromFirst = Math.floor((now - pool.nextResetAt) / intervalMs);
      const countMissed = stepsFromFirst + 1;
      // Record up to 10 most recent missed occurrences to avoid unbounded array growth if offline for years
      const startIdx = Math.max(0, countMissed - 10);
      for (let i = startIdx; i < countMissed; i++) {
        passedResets.push({
          scheduledAt: pool.nextResetAt + i * intervalMs,
          resolvedAt: now,
          type: 'auto_cycle'
        });
      }
      lastPassed = pool.nextResetAt + stepsFromFirst * intervalMs;
      nextTarget = computeNextOccurrence(pool.resetType, pool.resetConfig, now, tz, anchor);
      // Ensure monotonicity aligned with original anchor
      if (nextTarget <= now) {
        nextTarget = lastPassed + intervalMs;
      }
    } else {
      // Calendar-based recurring (daily / weekly / monthly)
      let cursor = pool.nextResetAt;
      let guard = 0;
      while (cursor <= now && guard < 1500) {
        passedResets.push({ scheduledAt: cursor, resolvedAt: now, type: 'auto_cycle' });
        lastPassed = cursor;
        cursor = computeNextOccurrence(pool.resetType, pool.resetConfig, cursor + 1000, tz, anchor);
        guard++;
      }
      if (cursor <= now) {
        cursor = computeNextOccurrence(pool.resetType, pool.resetConfig, now, tz, anchor);
      }
      nextTarget = cursor;
      if (passedResets.length > 10) {
        passedResets.splice(0, passedResets.length - 10);
      }
    }

    if (typeof nextTarget === 'number' && nextTarget > now) {
      updated.lastResetAt = lastPassed;
      updated.nextResetAt = nextTarget;
      updated.anchorAt = anchor;
      // Reset exhausted/low state back to active after cycle rollover; never fabricate remaining %
      if (updated.status === POOL_STATUS.EXHAUSTED || updated.status === POOL_STATUS.LOW || updated.status === POOL_STATUS.PENDING_CONFIRM) {
        updated.status = POOL_STATUS.ACTIVE;
      }
      updated.remainingPercent = null;
      updated.remainingCount = null;
      updated.updatedAt = now;
      return { changed: true, pool: updated, passedResets };
    }

    return { changed: false, pool, passedResets: [] };
  }

  /**
   * Compute strictly time-based cycle elapsed progress (never actual quota usage!).
   */
  function getCycleProgress(pool, nowMs, timeZone) {
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    if (!pool || typeof pool.nextResetAt !== 'number') {
      return { known: false, elapsedPercent: null, elapsedMs: null, cycleDurationMs: null, startAt: null };
    }

    let startAt = typeof pool.lastResetAt === 'number' && pool.lastResetAt < pool.nextResetAt
      ? pool.lastResetAt
      : computePreviousOccurrence(pool.resetType, pool.resetConfig, pool.nextResetAt, timeZone);

    if (startAt === null && typeof pool.createdAt === 'number' && pool.createdAt < pool.nextResetAt) {
      startAt = pool.createdAt;
    }

    if (startAt === null || startAt >= pool.nextResetAt) {
      return { known: false, elapsedPercent: null, elapsedMs: null, cycleDurationMs: null, startAt: null };
    }

    const cycleDurationMs = pool.nextResetAt - startAt;
    const elapsedMs = Math.max(0, Math.min(cycleDurationMs, now - startAt));
    const elapsedPercent = Math.round((elapsedMs / cycleDurationMs) * 1000) / 10;
    return {
      known: true,
      elapsedPercent: Math.max(0, Math.min(100, elapsedPercent)),
      elapsedMs,
      cycleDurationMs,
      startAt
    };
  }

  /**
   * Project all reset events for a pool inside [rangeStartMs, rangeEndMs].
   */
  function projectOccurrences(pool, rangeStartMs, rangeEndMs, timeZone, maxCount) {
    const limit = maxCount || 64;
    if (!pool || pool.status === POOL_STATUS.ARCHIVED || typeof pool.nextResetAt !== 'number') {
      return [];
    }

    const events = [];
    const tz = timeZone || DEFAULT_TIMEZONE;
    const isRecurring =
      pool.resetType !== RESET_TYPES.ONE_TIME &&
      pool.resetType !== RESET_TYPES.ROLLING_WINDOW;

    if (!isRecurring) {
      if (pool.nextResetAt >= rangeStartMs && pool.nextResetAt <= rangeEndMs) {
        events.push({
          poolId: pool.id,
          timestamp: pool.nextResetAt,
          isProjected: false,
          pool
        });
      }
      return events;
    }

    let cursor = pool.nextResetAt;
    let isFirst = true;
    let guard = 0;

    while (cursor <= rangeEndMs && events.length < limit && guard < 400) {
      if (cursor >= rangeStartMs) {
        events.push({
          poolId: pool.id,
          timestamp: cursor,
          isProjected: !isFirst,
          pool
        });
      }
      const next = computeNextOccurrence(pool.resetType, pool.resetConfig, cursor + 1000, tz, pool.anchorAt || pool.nextResetAt);
      if (!next || next <= cursor) break;
      cursor = next;
      isFirst = false;
      guard++;
    }

    return events;
  }

  /**
   * Format countdown string from remaining milliseconds without decrementing state.
   */
  function formatCountdown(remainingMs, options) {
    const opts = options || {};
    const precision = opts.precision || PRECISION_LEVELS.EXACT;
    const isEstimated = Boolean(opts.isEstimated);

    if (typeof remainingMs !== 'number' || Number.isNaN(remainingMs)) {
      return { text: '--:--:--', expired: false, parts: null };
    }

    if (remainingMs <= 0) {
      return { text: '00:00:00', expired: true, parts: { days: 0, hours: 0, minutes: 0, seconds: 0 } };
    }

    const totalSec = Math.floor(remainingMs / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;

    const parts = { days, hours, minutes, seconds };

    // When precision is hour/day and estimated, avoid misleading fake seconds
    if (isEstimated && (precision === PRECISION_LEVELS.HOUR || precision === PRECISION_LEVELS.DAY)) {
      const prefix = opts.noTilde ? '' : '~';
      if (days > 0) {
        return { text: `${prefix}${days}天 ${pad2(hours)}时 ${pad2(minutes)}分`, expired: false, parts };
      }
      return { text: `${prefix}${pad2(hours)}时 ${pad2(minutes)}分`, expired: false, parts };
    }

    if (isEstimated && precision === PRECISION_LEVELS.MINUTE && opts.hideEstimatedSeconds) {
      const prefix = opts.noTilde ? '' : '~';
      if (days > 0) {
        return { text: `${prefix}${days}天 ${pad2(hours)}:${pad2(minutes)}`, expired: false, parts };
      }
      return { text: `${prefix}${pad2(hours)}:${pad2(minutes)}`, expired: false, parts };
    }

    if (days > 0) {
      return {
        text: `${days}天 ${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`,
        expired: false,
        parts
      };
    }

    return {
      text: `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`,
      expired: false,
      parts
    };
  }

  function formatDateTimeFull(epochMs, timeZone, includeSeconds) {
    if (typeof epochMs !== 'number' || Number.isNaN(epochMs)) return '未设置';
    const p = getZonedParts(epochMs, timeZone);
    const wk = WEEKDAY_FULL_ZH[p.weekday];
    const timeStr = includeSeconds
      ? `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`
      : `${pad2(p.hour)}:${pad2(p.minute)}`;
    return `${p.year}年${p.month}月${p.day}日 ${wk} ${timeStr}`;
  }

  function formatDateTimeCompact(epochMs, timeZone, includeSeconds) {
    if (typeof epochMs !== 'number' || Number.isNaN(epochMs)) return '未设置';
    const p = getZonedParts(epochMs, timeZone);
    const wk = WEEKDAY_NAMES_ZH[p.weekday];
    const timeStr = includeSeconds
      ? `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`
      : `${pad2(p.hour)}:${pad2(p.minute)}`;
    return `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${wk} ${timeStr}`;
  }

  function formatDateShort(epochMs, timeZone) {
    if (typeof epochMs !== 'number' || Number.isNaN(epochMs)) return '--';
    const p = getZonedParts(epochMs, timeZone);
    return `${p.month}月${p.day}日 ${WEEKDAY_NAMES_ZH[p.weekday]}`;
  }

  function formatTimeOnly(epochMs, timeZone, includeSeconds) {
    if (typeof epochMs !== 'number' || Number.isNaN(epochMs)) return '--:--';
    const p = getZonedParts(epochMs, timeZone);
    return includeSeconds
      ? `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`
      : `${pad2(p.hour)}:${pad2(p.minute)}`;
  }

  function formatRelativeTime(epochMs, nowMs) {
    if (typeof epochMs !== 'number' || Number.isNaN(epochMs)) return '从未';
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const diff = now - epochMs;
    const abs = Math.abs(diff);
    const suffix = diff >= 0 ? '前' : '后';
    if (abs < 60 * 1000) return diff >= 0 ? '刚刚' : '即将';
    if (abs < 3600 * 1000) return `${Math.floor(abs / 60000)} 分钟${suffix}`;
    if (abs < 86400 * 1000) return `${Math.floor(abs / 3600000)} 小时${suffix}`;
    return `${Math.floor(abs / 86400000)} 天${suffix}`;
  }

  function formatDurationHuman(ms) {
    if (typeof ms !== 'number' || Number.isNaN(ms)) return '--';
    const sign = ms < 0 ? '-' : '';
    const abs = Math.abs(ms);
    if (abs < 1000) return '0 秒';
    const d = Math.floor(abs / MS_DAY);
    const h = Math.floor((abs % MS_DAY) / MS_HOUR);
    const m = Math.floor((abs % MS_HOUR) / MS_MINUTE);
    const s = Math.floor((abs % MS_MINUTE) / MS_SECOND);
    const out = [];
    if (d > 0) out.push(`${d}天`);
    if (h > 0) out.push(`${h}小时`);
    if (m > 0) out.push(`${m}分钟`);
    if (s > 0 && d === 0) out.push(`${s}秒`);
    return sign + (out.join(' ') || '0秒');
  }

  function formatDateInputValue(epochMs, timeZone) {
    const p = getZonedParts(epochMs, timeZone);
    return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  }

  function formatTimeInputValue(epochMs, timeZone, withSeconds) {
    const p = getZonedParts(epochMs, timeZone);
    return withSeconds
      ? `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`
      : `${pad2(p.hour)}:${pad2(p.minute)}`;
  }

  function describeResetRule(resetType, resetConfig) {
    const cfg = resetConfig || {};
    const hm = `${pad2(cfg.hour || 0)}:${pad2(cfg.minute || 0)}`;
    switch (resetType) {
      case RESET_TYPES.FIXED_DAILY:
        return `每天 ${hm}`;
      case RESET_TYPES.FIXED_WEEKLY:
        return `每${WEEKDAY_NAMES_ZH[((Number(cfg.weekday) || 0) % 7 + 7) % 7]} ${hm}`;
      case RESET_TYPES.FIXED_MONTHLY:
        return `每月 ${cfg.dayOfMonth || 1} 日 ${hm}`;
      case RESET_TYPES.INTERVAL_HOURS:
        return `每隔 ${cfg.intervalHours || 5} 小时`;
      case RESET_TYPES.INTERVAL_DAYS:
        return `每隔 ${cfg.intervalDays || 7} 天`;
      case RESET_TYPES.CUSTOM_MINUTES: {
        const ms = getRuleIntervalMs(resetType, cfg);
        return ms ? `每 ${formatDurationHuman(ms)}` : '自定义周期';
      }
      case RESET_TYPES.ROLLING_WINDOW:
        return '滚动窗口（不自动假设恢复）';
      case RESET_TYPES.ONE_TIME:
        return '单次重置（不自动循环）';
      default:
        return '自定义规则';
    }
  }

  const TimeEngine = {
    MS_SECOND,
    MS_MINUTE,
    MS_HOUR,
    MS_DAY,
    pad2,
    isLeapYear,
    daysInMonth,
    getZonedParts,
    fromZonedParts,
    addCalendarDays,
    startOfZonedDay,
    calculateFromCountdown,
    getRuleIntervalMs,
    computeNextOccurrence,
    computePreviousOccurrence,
    reconcilePoolState,
    getCycleProgress,
    projectOccurrences,
    formatCountdown,
    formatDateTimeFull,
    formatDateTimeCompact,
    formatDateShort,
    formatTimeOnly,
    formatRelativeTime,
    formatDurationHuman,
    formatDateInputValue,
    formatTimeInputValue,
    describeResetRule
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = TimeEngine;
  } else {
    root.QuotaFlow = root.QuotaFlow || {};
    root.QuotaFlow.TimeEngine = TimeEngine;
  }
})(typeof window !== 'undefined' ? window : globalThis);
