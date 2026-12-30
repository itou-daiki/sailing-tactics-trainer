import { describe, expect, it } from "vitest";
import {
  createPracticeAttempt, findComparisonRun, getComparableRuns, parsePracticeHistory,
  recordPracticeAttempt, restoreLatestRun, type PracticeHistory,
} from "./practiceHistory";
import {
  DEFAULT_FREE_CONFIG as sea,
  analyzeManeuverPoints,
  compareRunsAt,
  getRunLeads,
  getDecisionScene,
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

  it("選んだ記録は別タブの追記後も追跡し、8走から外れても代わりの走りを選ばない", () => {
    const source = { ...make([18, 34]), completedAt: "A" };
    const near = { ...make([14, 34]), completedAt: "B" };
    const other = createPracticeAttempt({ ...sea, windTempo: "quick" }, [],
      runFreeScenario({ ...sea, windTempo: "quick" }, []), "C");
    let history: PracticeHistory = { version: 1, attempts: [source, near, other] };
    expect(findComparisonRun(history, source)).toBeNull();
    for (let i = 3; i <= 8; i++) {
      history = recordPracticeAttempt(history, { ...near, completedAt: String(i) });
      expect(findComparisonRun(parsePracticeHistory(JSON.stringify(history)), source)).toBe(i < 8 ? i : null);
    }
  });

  it("完了時刻だけが同じ別の根拠や壊れたログには切り替えない", () => {
    const source = { ...make([15]), completedAt: "A" };
    const latest = { ...make([11]), completedAt: "B" };
    const changed = { ...source, log: { ...source.log!, calls: [{ time: 15, reason: "mark" as const }] } };
    for (const previous of [[changed], [source, changed], [{ ...source, log: undefined }]]) {
      expect(findComparisonRun({ version: 1, attempts: [...previous, latest] }, source)).toBeNull();
    }
  });

  it("一覧から直近の記録を開き直しても予定・時刻・根拠を変えず、ログにない予定は推定しない", () => {
    const last = make([8, 18]);
    const history = parsePracticeHistory(JSON.stringify({ version: 1, attempts: [make([4]), last] }));
    const original = JSON.stringify(history);
    expect(restoreLatestRun(history)?.calls).toEqual(last.log!.calls);
    expect(restoreLatestRun(history)?.plannedTime).toBeUndefined();
    expect(JSON.stringify(history)).toEqual(original);
    for (const value of [1, 19, 40, 0, 41, 4.2]) {
      history.attempts[1].log!.plannedTime = value;
      expect(restoreLatestRun(history)?.plannedTime).toEqual([1, 19, 40].includes(value) ? value : undefined);
    }
  });

  it("再現できない直近の要約を古い走行で置き換えない", () => {
    const last = make([14]);
    for (const log of [null, undefined, { ...last.log, endTime: 1 }, { ...last.log, calls: [{time:14, reason:"?"}] }]) {
      const history = parsePracticeHistory(JSON.stringify({ version: 1, attempts: [make([8]), { ...last, log }] }));
      expect(restoreLatestRun(history)).toBeNull();
    }
  });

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

describe("別の風を挟んで戻ったときの判断", () => {
  const first = {
    leg: "downwind", shiftAngle: -15, windPattern: "return-past", windTempo: "quick",
    leverageBoatLengths: 9, opponentMode: "cover",
  } as const;

  it("2走前に選んだ根拠と操作前の艇・風を復元し、同秒に起きた相手の反応を除く", () => {
    const calls = [
      { time: 6, reason: "wind" }, { time: 21, reason: "opponent" }, { time: 55, reason: "mark" },
    ] as const;
    const times = calls.map(c => c.time);
    const record = createPracticeAttempt(first, analyzeManeuverPoints(first, times, [...calls]), runFreeScenario(first, times));
    const slower = { ...first, windTempo: "slow" as const };
    const history = parsePracticeHistory(JSON.stringify({ version: 1, attempts: [
      record, createPracticeAttempt(slower, [], runFreeScenario(slower, [])),
      createPracticeAttempt(first, [], runFreeScenario(first, [])),
    ] }));
    const [past] = getComparableRuns(history);
    expect(past.runsAgo).toBe(2);
    expect(past.calls).toEqual(calls);
    expect(past.replay.opponentDecisions[0].time).toBe(6);
    expect(getDecisionScene(first, past.replay.userManeuverTimes, 6).opponentDecisions).toEqual([]);
    const scene = getDecisionScene(first, past.replay.userManeuverTimes, 21);
    expect(scene.frames).toEqual(runFreeScenario(first, [6]).frames.slice(0, 22));
    expect(scene.frames.at(-1)?.user.tack).toBe("starboard");
    expect(scene.frames.at(-1)?.opponent.tack).toBe("starboard");
    expect(scene.opponentDecisions.map(d => d.time)).toEqual([6]);
    expect(scene.userManeuverTimes).toEqual([6]);
    expect(scene.events.every(event => event.time <= 21)).toBe(true);
    expect(getDecisionScene(first, [6, 21, 30, 40], 21)).toEqual(scene);
  });

  it("3回目を変えて到達の成否と相手差が逆転しても、2回目の判断材料と見立ては同じ", () => {
    const review = (last: number) => {
      const times = [6, 21, last];
      const run = runFreeScenario(first, times);
      const point = analyzeManeuverPoints(first, times, [{ time: 21, reason: "opponent" }])[1];
      const { tacticalCues, declaredReason, reasonVerdict, strongestCue } = point;
      return { run, decision: { tacticalCues, declaredReason, reasonVerdict, strongestCue } };
    };
    const early = review(40);
    const late = review(55);
    expect(early.run.markResult).toBe("reached");
    expect(early.run.finalRelativeGain).toBeLessThan(0);
    expect(late.run.markResult).toBe("missed");
    expect(late.run.finalRelativeGain).toBeGreaterThan(0);
    expect(early.decision).toEqual(late.decision);
  });

  it("6条件のうちどの1つが違っても比較しない。根拠と時刻の異なる走は同条件であれば残す", () => {
    const changed = [
      { leg: "upwind" }, { shiftAngle: 15 }, { windPattern: "hold" },
      { windTempo: "slow" }, { leverageBoatLengths: 10 }, { opponentMode: "hold" },
    ] as const;
    const attempts = [first, ...changed.map(change => ({ ...first, ...change })), first].map((config, i) => {
      const time = i === 0 ? 6 : 29;
      const reason = i === 0 ? "wind" : "mark";
      return createPracticeAttempt(config, analyzeManeuverPoints(config, [time], [{ time, reason }]), runFreeScenario(config, [time]));
    });
    const runs = getComparableRuns({ version: 1, attempts });
    expect(runs.map(r => r.runsAgo)).toEqual([7]);
    expect(runs[0].calls).toEqual([{ time: 6, reason: "wind" }]);
  });
});
