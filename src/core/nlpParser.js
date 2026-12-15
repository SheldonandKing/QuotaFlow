(function (root) {
  'use strict';

  const Constants = typeof module !== 'undefined' && module.exports
    ? require('./constants.js')
    : root.QuotaFlow.Constants;
  const TimeEngine = typeof module !== 'undefined' && module.exports
    ? require('./timeEngine.js')
    : root.QuotaFlow.TimeEngine;

  const { RESET_TYPES, PRECISION_LEVELS, DEFAULT_TIMEZONE } = Constants;

  const CN_WEEKDAY_MAP = {
    '日': 0, '天': 0,
    '一': 1, '1': 1,
    '二': 2, '2': 2,
    '三': 3, '3': 3,
    '四': 4, '4': 4,
    '五': 5, '5': 5,
    '六': 6, '6': 6
  };

  function parseTimeOfDay(text) {
    // Handles: 凌晨2点, 上午9点半, 下午3点15分, 晚上8点, 18:00, 18:30:10, 9点, 0点
    const periodMatch = text.match(/(凌晨|早上|清晨|上午|中午|下午|傍晚|晚上|夜间|半夜)/);
    const period = periodMatch ? periodMatch[1] : '';

    const colonMatch = text.match(/(\d{1,2})\s*[:：]\s*(\d{1,2})(?:\s*[:：]\s*(\d{1,2}))?/);
    if (colonMatch) {
      let hour = Number(colonMatch[1]);
      const minute = Number(colonMatch[2]);
      const second = colonMatch[3] !== undefined ? Number(colonMatch[3]) : 0;
      hour = adjustPeriodHour(hour, period);
      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59) {
        return {
          hour,
          minute,
          second,
          precision: colonMatch[3] !== undefined ? PRECISION_LEVELS.EXACT : PRECISION_LEVELS.MINUTE
        };
      }
    }

    const cnTimeMatch = text.match(/(\d{1,2})\s*[点时](?:\s*(半)|(?:\s*(\d{1,2})\s*分?(?:\s*(\d{1,2})\s*秒?)?))?/);
    if (cnTimeMatch) {
      let hour = Number(cnTimeMatch[1]);
      let minute = 0;
      let second = 0;
      if (cnTimeMatch[2] === '半') {
        minute = 30;
      } else if (cnTimeMatch[3] !== undefined) {
        minute = Number(cnTimeMatch[3]);
      }
      if (cnTimeMatch[4] !== undefined) {
        second = Number(cnTimeMatch[4]);
      }
      hour = adjustPeriodHour(hour, period);
      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59) {
        return {
          hour,
          minute,
          second,
          precision: cnTimeMatch[4] !== undefined ? PRECISION_LEVELS.EXACT : PRECISION_LEVELS.MINUTE
        };
      }
    }

    return null;
  }

  function adjustPeriodHour(hour, period) {
    if (!period) return hour;
    if ((period === '下午' || period === '傍晚' || period === '晚上' || period === '夜间') && hour >= 1 && hour <= 11) {
      return hour + 12;
    }
    if (period === '中午' && hour >= 1 && hour <= 5) {
      return hour + 12;
    }
    if ((period === '凌晨' || period === '半夜') && hour === 12) {
      return 0;
    }
    return hour;
  }

  /**
   * Parse natural language Chinese / English quota reset input.
   * Examples:
   * - "3天5小时"
   * - "2d 4h 30m"
   * - "5小时23分钟"
   * - "明天18:00"
   * - "下周三凌晨2点"
   * - "每周五下午3点"
   * - "每天早上8点"
   * - "每隔5小时"
   * - "每月1日0点"
   * - "2026-12-20 15:30"
   */
  function parseNaturalInput(rawText, options) {
    const opts = options || {};
    const nowMs = typeof opts.observedAt === 'number' && !Number.isNaN(opts.observedAt)
      ? opts.observedAt
      : Date.now();
    const tz = opts.timeZone || DEFAULT_TIMEZONE;

    const text = String(rawText || '').trim();
    if (!text) {
      return { ok: false, error: '请输入时间描述，例如“3天5小时”或“每周五下午3点”' };
    }

    // 1. Recurring rules: 每天 / 每周X / 每月X日 / 每隔N小时 / 每隔N天
    const everyIntervalMatch = text.match(/每(?:隔)?\s*(\d+(?:\.\d+)?)\s*(天|日|d|小时|时|h|分钟|分|m)/i);
    if (everyIntervalMatch) {
      const value = Number(everyIntervalMatch[1]);
      const unit = everyIntervalMatch[2].toLowerCase();
      if (value > 0) {
        if (unit === '天' || unit === '日' || unit === 'd') {
          const resetConfig = { intervalDays: value };
          const nextResetAt = TimeEngine.computeNextOccurrence(RESET_TYPES.INTERVAL_DAYS, resetConfig, nowMs, tz, nowMs);
          return {
            ok: true,
            mode: 'recurring',
            resetType: RESET_TYPES.INTERVAL_DAYS,
            resetConfig,
            nextResetAt,
            precision: PRECISION_LEVELS.MINUTE,
            isEstimated: false,
            summary: `每隔 ${value} 天重置`,
            formattedNext: TimeEngine.formatDateTimeFull(nextResetAt, tz, false)
          };
        }
        if (unit === '小时' || unit === '时' || unit === 'h') {
          const resetConfig = { intervalHours: value };
          const nextResetAt = TimeEngine.computeNextOccurrence(RESET_TYPES.INTERVAL_HOURS, resetConfig, nowMs, tz, nowMs);
          return {
            ok: true,
            mode: 'recurring',
            resetType: RESET_TYPES.INTERVAL_HOURS,
            resetConfig,
            nextResetAt,
            precision: PRECISION_LEVELS.MINUTE,
            isEstimated: false,
            summary: `每隔 ${value} 小时重置`,
            formattedNext: TimeEngine.formatDateTimeFull(nextResetAt, tz, false)
          };
        }
        if (unit === '分钟' || unit === '分' || unit === 'm') {
          const resetConfig = { customMinutes: Math.round(value) };
          const nextResetAt = TimeEngine.computeNextOccurrence(RESET_TYPES.CUSTOM_MINUTES, resetConfig, nowMs, tz, nowMs);
          return {
            ok: true,
            mode: 'recurring',
            resetType: RESET_TYPES.CUSTOM_MINUTES,
            resetConfig,
            nextResetAt,
            precision: PRECISION_LEVELS.MINUTE,
            isEstimated: false,
            summary: `每隔 ${Math.round(value)} 分钟重置`,
            formattedNext: TimeEngine.formatDateTimeFull(nextResetAt, tz, false)
          };
        }
      }
    }

    if (/^每天/.test(text)) {
      const tod = parseTimeOfDay(text) || { hour: 0, minute: 0, second: 0, precision: PRECISION_LEVELS.MINUTE };
      const resetConfig = { hour: tod.hour, minute: tod.minute, second: tod.second };
      const nextResetAt = TimeEngine.computeNextOccurrence(RESET_TYPES.FIXED_DAILY, resetConfig, nowMs, tz);
      return {
        ok: true,
        mode: 'recurring',
        resetType: RESET_TYPES.FIXED_DAILY,
        resetConfig,
        nextResetAt,
        precision: tod.precision,
        isEstimated: false,
        summary: `每天 ${TimeEngine.pad2(tod.hour)}:${TimeEngine.pad2(tod.minute)} 固定重置`,
        formattedNext: TimeEngine.formatDateTimeFull(nextResetAt, tz, false)
      };
    }

    const everyWeekMatch = text.match(/每(?:周|星期|礼拜)\s*([日天一二三四五六1-6])/);
    if (everyWeekMatch) {
      const weekday = CN_WEEKDAY_MAP[everyWeekMatch[1]];
      const tod = parseTimeOfDay(text) || { hour: 0, minute: 0, second: 0, precision: PRECISION_LEVELS.MINUTE };
      const resetConfig = { weekday, hour: tod.hour, minute: tod.minute, second: tod.second };
      const nextResetAt = TimeEngine.computeNextOccurrence(RESET_TYPES.FIXED_WEEKLY, resetConfig, nowMs, tz);
      return {
        ok: true,
        mode: 'recurring',
        resetType: RESET_TYPES.FIXED_WEEKLY,
        resetConfig,
        nextResetAt,
        precision: tod.precision,
        isEstimated: false,
        summary: `每${Constants.WEEKDAY_NAMES_ZH[weekday]} ${TimeEngine.pad2(tod.hour)}:${TimeEngine.pad2(tod.minute)} 固定重置`,
        formattedNext: TimeEngine.formatDateTimeFull(nextResetAt, tz, false)
      };
    }

    const everyMonthMatch = text.match(/每月\s*(\d{1,2})\s*[日号]?/);
    if (everyMonthMatch) {
      const dayOfMonth = Math.min(31, Math.max(1, Number(everyMonthMatch[1])));
      const tod = parseTimeOfDay(text) || { hour: 0, minute: 0, second: 0, precision: PRECISION_LEVELS.MINUTE };
      const resetConfig = { dayOfMonth, hour: tod.hour, minute: tod.minute, second: tod.second };
      const nextResetAt = TimeEngine.computeNextOccurrence(RESET_TYPES.FIXED_MONTHLY, resetConfig, nowMs, tz);
      return {
        ok: true,
        mode: 'recurring',
        resetType: RESET_TYPES.FIXED_MONTHLY,
        resetConfig,
        nextResetAt,
        precision: tod.precision,
        isEstimated: false,
        summary: `每月 ${dayOfMonth} 日 ${TimeEngine.pad2(tod.hour)}:${TimeEngine.pad2(tod.minute)} 固定重置`,
        formattedNext: TimeEngine.formatDateTimeFull(nextResetAt, tz, false)
      };
    }

    // 2. Explicit absolute date: YYYY-MM-DD HH:mm(:ss) or MM月DD日 HH:mm
    const isoMatch = text.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/);
    if (isoMatch) {
      const year = Number(isoMatch[1]);
      const month = Number(isoMatch[2]);
      const day = Number(isoMatch[3]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= TimeEngine.daysInMonth(year, month)) {
        const rest = text.slice(isoMatch.index + isoMatch[0].length);
        const tod = parseTimeOfDay(rest) || { hour: 0, minute: 0, second: 0, precision: PRECISION_LEVELS.MINUTE };
        const nextResetAt = TimeEngine.fromZonedParts({ year, month, day, hour: tod.hour, minute: tod.minute, second: tod.second }, tz);
        return {
          ok: true,
          mode: 'exact_datetime',
          resetType: null,
          resetConfig: null,
          nextResetAt,
          precision: tod.precision,
          isEstimated: false,
          summary: '指定日期与时间',
          formattedNext: TimeEngine.formatDateTimeFull(nextResetAt, tz, tod.precision === PRECISION_LEVELS.EXACT)
        };
      }
    }

    const mdMatch = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
    if (mdMatch) {
      const pNow = TimeEngine.getZonedParts(nowMs, tz);
      let year = pNow.year;
      const month = Number(mdMatch[1]);
      const day = Number(mdMatch[2]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        const rest = text.slice(mdMatch.index + mdMatch[0].length);
        const tod = parseTimeOfDay(rest) || { hour: 0, minute: 0, second: 0, precision: PRECISION_LEVELS.MINUTE };
        let clampedDay = Math.min(day, TimeEngine.daysInMonth(year, month));
        let candidate = TimeEngine.fromZonedParts({ year, month, day: clampedDay, hour: tod.hour, minute: tod.minute, second: tod.second }, tz);
        if (candidate <= nowMs) {
          year += 1;
          clampedDay = Math.min(day, TimeEngine.daysInMonth(year, month));
          candidate = TimeEngine.fromZonedParts({ year, month, day: clampedDay, hour: tod.hour, minute: tod.minute, second: tod.second }, tz);
        }
        return {
          ok: true,
          mode: 'exact_datetime',
          resetType: null,
          resetConfig: null,
          nextResetAt: candidate,
          precision: tod.precision,
          isEstimated: false,
          summary: '指定月日与时间',
          formattedNext: TimeEngine.formatDateTimeFull(candidate, tz, false)
        };
      }
    }

    // 3. Relative day expressions: 今天 / 明天 / 后天 / 大后天
    const relDayMatch = text.match(/(今天|今日|明天|明日|后天|大后天)/);
    if (relDayMatch) {
      const offsetMap = { '今天': 0, '今日': 0, '明天': 1, '明日': 1, '后天': 2, '大后天': 3 };
      const delta = offsetMap[relDayMatch[1]];
      const pNow = TimeEngine.getZonedParts(nowMs, tz);
      const targetDate = TimeEngine.addCalendarDays(pNow.year, pNow.month, pNow.day, delta);
      const tod = parseTimeOfDay(text) || { hour: 0, minute: 0, second: 0, precision: PRECISION_LEVELS.MINUTE };
      const nextResetAt = TimeEngine.fromZonedParts({
        year: targetDate.year,
        month: targetDate.month,
        day: targetDate.day,
        hour: tod.hour,
        minute: tod.minute,
        second: tod.second
      }, tz);
      return {
        ok: true,
        mode: 'exact_datetime',
        resetType: null,
        resetConfig: null,
        nextResetAt,
        precision: tod.precision,
        isEstimated: false,
        summary: `${relDayMatch[1]} ${TimeEngine.pad2(tod.hour)}:${TimeEngine.pad2(tod.minute)}`,
        formattedNext: TimeEngine.formatDateTimeFull(nextResetAt, tz, false)
      };
    }

    // 4. Relative weekday: 下周三凌晨2点 / 本周五15:30 / 周六 20:00
    const relWeekMatch = text.match(/(下周|下星期|下礼拜|本周|这周|周|星期|礼拜)\s*([日天一二三四五六1-6])/);
    if (relWeekMatch) {
      const prefix = relWeekMatch[1];
      const targetWeekday = CN_WEEKDAY_MAP[relWeekMatch[2]];
      const pNow = TimeEngine.getZonedParts(nowMs, tz);
      const tod = parseTimeOfDay(text) || { hour: 0, minute: 0, second: 0, precision: PRECISION_LEVELS.MINUTE };

      // Chinese week starts on Monday (Mon=1 .. Sun=7)
      const nowIsoDay = pNow.weekday === 0 ? 7 : pNow.weekday;
      const targetIsoDay = targetWeekday === 0 ? 7 : targetWeekday;

      let deltaDays;
      if (prefix.startsWith('下')) {
        deltaDays = (7 - nowIsoDay) + targetIsoDay;
      } else if (prefix === '本周' || prefix === '这周') {
        deltaDays = targetIsoDay - nowIsoDay;
      } else {
        deltaDays = (targetWeekday - pNow.weekday + 7) % 7;
      }

      let targetDate = TimeEngine.addCalendarDays(pNow.year, pNow.month, pNow.day, deltaDays);
      let candidate = TimeEngine.fromZonedParts({
        year: targetDate.year,
        month: targetDate.month,
        day: targetDate.day,
        hour: tod.hour,
        minute: tod.minute,
        second: tod.second
      }, tz);

      if (!prefix.startsWith('下') && candidate <= nowMs) {
        targetDate = TimeEngine.addCalendarDays(targetDate.year, targetDate.month, targetDate.day, 7);
        candidate = TimeEngine.fromZonedParts({
          year: targetDate.year,
          month: targetDate.month,
          day: targetDate.day,
          hour: tod.hour,
          minute: tod.minute,
          second: tod.second
        }, tz);
      }

      return {
        ok: true,
        mode: 'exact_datetime',
        resetType: null,
        resetConfig: null,
        nextResetAt: candidate,
        precision: tod.precision,
        isEstimated: false,
        summary: `${prefix}${relWeekMatch[2]} ${TimeEngine.pad2(tod.hour)}:${TimeEngine.pad2(tod.minute)}`,
        formattedNext: TimeEngine.formatDateTimeFull(candidate, tz, false)
      };
    }

    // 5. Duration / Countdown expression: "3天5小时", "2d 4h 30m", "5小时23分钟", "1天半"
    const normalized = text.replace(/半/g, '.5');
    let days = 0;
    let hours = 0;
    let minutes = 0;
    let seconds = 0;
    let matchedAny = false;
    let hasDay = false;
    let hasHour = false;
    let hasMin = false;
    let hasSec = false;

    const unitRegex = /(\d+(?:\.\d+)?)\s*(天|日|days?|d|小时|钟头|时|hours?|hrs?|h|分钟|分|mins?|minutes?|m|秒钟|秒|secs?|seconds?|s)/gi;
    let m;
    while ((m = unitRegex.exec(normalized)) !== null) {
      const val = Number(m[1]);
      const u = m[2].toLowerCase();
      if (Number.isNaN(val) || val < 0) continue;
      if (/^(天|日|day|days|d)$/.test(u)) {
        days += val;
        hasDay = true;
        matchedAny = true;
      } else if (/^(小时|钟头|时|hour|hours|hr|hrs|h)$/.test(u)) {
        hours += val;
        hasHour = true;
        matchedAny = true;
      } else if (/^(分钟|分|min|mins|minute|minutes|m)$/.test(u)) {
        minutes += val;
        hasMin = true;
        matchedAny = true;
      } else if (/^(秒钟|秒|sec|secs|second|seconds|s)$/.test(u)) {
        seconds += val;
        hasSec = true;
        matchedAny = true;
      }
    }

    if (matchedAny) {
      const calc = TimeEngine.calculateFromCountdown({
        days,
        hours,
        minutes,
        seconds: hasSec ? seconds : 0,
        observedAt: nowMs
      });
      if (!calc.ok) return calc;

      const precision = hasSec
        ? PRECISION_LEVELS.EXACT
        : hasMin
          ? PRECISION_LEVELS.MINUTE
          : hasHour
            ? PRECISION_LEVELS.HOUR
            : PRECISION_LEVELS.DAY;

      return {
        ok: true,
        mode: 'countdown',
        resetType: null,
        resetConfig: null,
        durationMs: calc.durationMs,
        countdownParts: { days, hours, minutes, seconds },
        nextResetAt: calc.nextResetAt,
        precision,
        isEstimated: !hasSec,
        summary: `倒计时反推（${TimeEngine.formatDurationHuman(calc.durationMs)}后）`,
        formattedNext: TimeEngine.formatDateTimeFull(calc.nextResetAt, tz, hasSec)
      };
    }

    return {
      ok: false,
      error: '无法识别该时间表达。支持如“3天5小时”、“2d 4h 30m”、“明天18:00”、“下周三凌晨2点”、“每周五下午3点”。'
    };
  }

  const NlpParser = {
    parseNaturalInput,
    parseTimeOfDay
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = NlpParser;
  } else {
    root.QuotaFlow = root.QuotaFlow || {};
    root.QuotaFlow.NlpParser = NlpParser;
  }
})(typeof window !== 'undefined' ? window : globalThis);
