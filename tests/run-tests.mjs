import assert from "node:assert/strict";
import T from "../src/core/timeEngine.js";
import N from "../src/core/nlpParser.js";
import S from "../src/core/storage.js";
const t = Date.parse("2027-12-30T16:00:00+08:00"),
  hour = 3600000;
const parse = (s) => N.parseNaturalInput(s, { observedAt: t });
assert.equal(parse("3天5小时").nextResetAt, t + 77 * hour);
assert.equal(parse("2d 4h 30m").nextResetAt, t + 52.5 * hour);
assert.equal(parse("3天5小时").isEstimated, true);
assert.equal(
  T.formatDateInputValue(parse("3天5小时").nextResetAt),
  "2028-01-02",
);
assert.equal(
  T.formatDateInputValue(
    T.computeNextOccurrence(
      "fixed_monthly",
      { dayOfMonth: 31, hour: 8 },
      Date.parse("2028-02-01"),
    ),
  ),
  "2028-02-29",
);
const mem = S.createMemoryAdapter(),
  db = S.createStore(mem);
db.load(false);
const p = db.addPool({
  name: "Weekly",
  models: ["A", "B"],
  resetType: "fixed_weekly",
  resetConfig: { weekday: 4, hour: 16 },
  nextResetAt: t,
  remainingPercent: 0,
});
assert.equal(S.createStore(mem).load(false).pools[0].nextResetAt, t);
db.reconcileAll(t + 24 * hour * 16);
const pool = db.getState().pools[0];
assert.equal(pool.nextResetAt, t + 24 * hour * 21);
assert.equal(pool.remainingPercent, null);
assert.equal(pool.models.length, 2);
assert.equal(
  T.reconcilePoolState({ ...p, resetType: "rolling_window" }, t + hour).pool
    .status,
  "pending_confirm",
);
db.updatePool(p.id, { nextResetAt: t + 30 * 24 * hour, resetType: "one_time" });
db.undoCalibration(db.getState().calibrations[0].id);
assert.equal(db.getState().pools[0].resetType, "fixed_weekly");
db.deletePool(p.id);
db.undoDelete();
assert.equal(db.getState().pools.length, 1);
const backup = db.exportJSON();
db.clearAllData();
db.importJSON(backup, "merge");
db.importJSON(backup, "merge");
assert.equal(db.getState().pools.length, 1);
assert(db.exportCSV().includes("Weekly"));
console.log("QuotaFlow tests passed");
