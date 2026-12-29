import { describe, expect, it } from "vitest";
import { createPracticeAttempt, parsePracticeHistory, getComparableRuns } from "./practiceHistory";
import {
  DEFAULT_FREE_CONFIG as sea,
  analyzeManeuverPoints,
  compareRunsAt,
  getRunLeads,
  parseFreeScenarioConfig,
  serializeFreeScenarioConfig,
  runFreeScenario,
} from "./freeSimulation";

describe("判断した秒に観測できた材料", () => {
  it("返したことで起こる相手のミート対応を、返す根拠にしない", () => {
    const before = runFreeScenario(sea, []);
    expect(before.opponentDecisions.filter(d => d.time <= 12)).toHaveLength(0);
    const [point] = analyzeManeuverPoints(sea, [12, 16], [{ time: 12, reason: "opponent" }]);
    expect(point.tacticalCues.opponent.supported).toBe(false);
    expect(point.tacticalCues.opponent.observation).toContain("12.0艇身");
    expect(point.reasonVerdict).toBe("reconsider");
  });
});

describe("実走と同じ制約で比較", () => {
  it("連打と終了後の入力は航跡・操作列・ロスに残さない", () => {
    const clean = runFreeScenario(sea, [12, 16]);
    const repeated = runFreeScenario(sea, [0, 12, 12, 13, 15, 16, clean.endTime, 119]);
    expect(repeated.userManeuverTimes).toEqual([12, 16]);
    expect(repeated).toEqual(clean);
    expect(clean.userManeuverLoss).toBeCloseTo(2 * 0.84 * 1.66);
  });
});

describe("同じ海面での走り直し", () => {
  const make = (times: number[]) => createPracticeAttempt(sea, analyzeManeuverPoints(sea, times,
    times.map(time => ({ time, reason: "wind" }))), runFreeScenario(sea, times));

  it("旧形式と別条件は要約のまま、同条件の時刻と根拠からだけ再現する", () => {
    const first = make([12, 16]);
    const old = { ...first, log: undefined };
    const different = { ...first, config: { ...sea, windTempo: "slow" } };
    const corrupt = { ...first, log: { ...first.log, calls: [{ time: 0, reason: "?" }] } };
    const history = parsePracticeHistory(JSON.stringify({
      version: 1, attempts: [first, old, different, corrupt, make([])],
    }));
    expect(history.attempts).toHaveLength(5);
    const candidates = getComparableRuns(history);
    expect(candidates.map(c => c.runsAgo)).toEqual([4]);
    expect(candidates[0].calls).toEqual([{ time: 12, reason: "wind" }, { time: 16, reason: "wind" }]);
    expect(candidates[0].replay).toEqual(runFreeScenario(sea, [12, 16]));
  });
});

it("自艇同士の前後差は相手の反応に依存する相手差とは区別し、共通の秒でのみ求める", () => {
  for (const leg of ["upwind", "downwind"] as const) {
    const config = { ...sea, leg, opponentMode: "cover" as const };
    const a = runFreeScenario(config, [12, 16]);
    const b = runFreeScenario(config, [16]);
    expect(compareRunsAt(config, a, b, 12)?.lead).toBe(0);
    expect(compareRunsAt(config, a, b, 16)?.lead).toBeLessThan(0);
    expect(compareRunsAt(config, a, b, 16)?.lead).toBeCloseTo(-compareRunsAt(config, b, a, 16)!.lead);
    expect(compareRunsAt(config, a, b, 16)?.loss).toBeCloseTo(leg === "upwind" ? 1.3944 : 0.6912);
    expect(compareRunsAt(config, a, b, 16)?.referenceLoss).toBe(0);
    expect(compareRunsAt(config, a, b, Math.min(a.endTime, b.endTime) + 1)).toBeNull();
  }
});

it("共有条件からの再走で両艇・風・損失を復元し、各仮想走では選んだ1回だけを正確に移す", () => {
  const times = [1, 5, 14, 20, 32, 56];
  for (const leg of ["upwind", "downwind"] as const) {
    for (const windPattern of ["oscillating", "return", "hold", "return-past"] as const) {
      for (const shiftAngle of [-18, 0, 18]) {
        const config = { ...sea, leg, windPattern, shiftAngle,
          leverageBoatLengths: shiftAngle < 0 ? 2 : 22, opponentMode: "cover" as const };
        const replay = runFreeScenario(config, times);
        const loaded = parseFreeScenarioConfig(serializeFreeScenarioConfig(config))!;
        expect(runFreeScenario(loaded, replay.userManeuverTimes)).toEqual(replay);
        expect(compareRunsAt(config, replay, replay, replay.endTime)?.loss).toBeCloseTo(replay.userManeuverLoss);
        const points = analyzeManeuverPoints(config, times);
        expect(points.map(p => p.time)).toEqual(replay.userManeuverTimes);
        for (const [i, point] of points.entries()) {
          for (const trial of point.trials) {
            expect(trial.maneuverTimes).toEqual(replay.userManeuverTimes.map((t, j) => t + (i === j ? trial.offset : 0)));
            expect(trial.maneuverTimes.every((t, j, all) =>
              t > 0 && t < trial.endTime && (!j || t - all[j - 1] >= 4))).toBe(true);
          }
        }
      }
    }
  }
}, 30000);

it("前後差の推移は共通の終了秒までで、同一操作なら常に0艇身", () => {
  const a = runFreeScenario(sea, [16]);
  const b = runFreeScenario(sea, [12, 16]);
  const leads = getRunLeads(sea, a, b);
  expect(leads).toHaveLength(62);
  expect(leads.slice(0, 13).every(lead => lead === 0)).toBe(true);
  expect(leads[61]).toBeCloseTo(-5.4, 1);
  expect(getRunLeads(sea, a, a)).toEqual(new Array(a.endTime + 1).fill(0));
});
