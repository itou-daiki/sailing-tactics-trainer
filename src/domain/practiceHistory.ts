import { canManeuverAt, runFreeScenario, type ManeuverReasonCall } from "./freeSimulation";
import type {
  FreeScenarioConfig,
  FreeScenarioReplay,
  ManeuverPointReview,
  ManeuverReason,
  WindPattern,
} from "./freeSimulation";
import type { MarkResult } from "./simulation";

export const PRACTICE_HISTORY_STORAGE_KEY = "shift-420-practice-history-v1";
export const PRACTICE_HISTORY_LIMIT = 8;

export interface PracticeAttempt {
  completedAt: string;
  // Older v1 summaries have no operation log. Never infer their missing calls.
  log?: { plannedTime?: number; model: 1; endTime: number; calls: ManeuverReasonCall[] };
  config: FreeScenarioConfig;
  maneuverCount: number;
  recordedCallCount: number;
  supportedCallCount: number;
  focusReason: ManeuverReason | null;
  markResult: MarkResult;
  relativeGain: number;
}

export interface PracticeHistory {
  version: 1;
  attempts: PracticeAttempt[];
}

export interface PracticeRecommendation {
  mode: "repeat" | "transfer";
  heading: string;
  detail: string;
  buttonLabel: string;
  config: FreeScenarioConfig;
}

export const EMPTY_PRACTICE_HISTORY: PracticeHistory = { version: 1, attempts: [] };

const WIND_PATTERNS: WindPattern[] = ["oscillating", "hold", "return", "return-past"];
const WIND_PATTERN_LABELS: Record<WindPattern, string> = {
  oscillating: "何度も振れる",
  hold: "振れたまま",
  return: "平均へ戻る",
  "return-past": "反対まで戻る",
};
const NEXT_WIND_PATTERN: Record<WindPattern, WindPattern> = {
  oscillating: "return-past",
  "return-past": "return",
  return: "hold",
  hold: "oscillating",
};
const REASON_LABELS: Record<ManeuverReason, string> = {
  wind: "風の振れ",
  opponent: "相手",
  mark: "マーク",
};

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isFreeScenarioConfig = (value: unknown): value is FreeScenarioConfig => {
  if (typeof value !== "object" || value === null) return false;
  const config = value as Partial<FreeScenarioConfig>;
  return (config.leg === "upwind" || config.leg === "downwind")
    && isFiniteNumber(config.shiftAngle) && Number.isInteger(config.shiftAngle) && Math.abs(config.shiftAngle) <= 18
    && WIND_PATTERNS.includes(config.windPattern as WindPattern)
    && ["quick", "standard", "slow"].includes(config.windTempo ?? "")
    && isFiniteNumber(config.leverageBoatLengths) && Number.isInteger(config.leverageBoatLengths)
    && config.leverageBoatLengths >= 2 && config.leverageBoatLengths <= 22
    && ["hold", "optimize", "fixed", "cover"].includes(config.opponentMode ?? "");
};

const isPracticeAttempt = (value: unknown): value is PracticeAttempt => {
  if (typeof value !== "object" || value === null) return false;
  const attempt = value as Partial<PracticeAttempt>;
  return typeof attempt.completedAt === "string"
    && isFreeScenarioConfig(attempt.config)
    && Number.isInteger(attempt.maneuverCount)
    && (attempt.maneuverCount ?? -1) >= 0
    && Number.isInteger(attempt.recordedCallCount)
    && (attempt.recordedCallCount ?? -1) >= 0
    && (attempt.recordedCallCount ?? 1) <= (attempt.maneuverCount ?? 0)
    && Number.isInteger(attempt.supportedCallCount)
    && (attempt.supportedCallCount ?? -1) >= 0
    && (attempt.supportedCallCount ?? 1) <= (attempt.recordedCallCount ?? 0)
    && (attempt.focusReason === null || ["wind", "opponent", "mark"].includes(attempt.focusReason ?? ""))
    && ["reached", "missed", "timeout"].includes(attempt.markResult ?? "")
    && isFiniteNumber(attempt.relativeGain);
};

export function parsePracticeHistory(raw: string | null): PracticeHistory {
  if (!raw) return EMPTY_PRACTICE_HISTORY;

  try {
    const parsed = JSON.parse(raw) as Partial<PracticeHistory>;
    if (parsed.version !== 1 || !Array.isArray(parsed.attempts)) {
      return EMPTY_PRACTICE_HISTORY;
    }
    return {
      version: 1,
      attempts: parsed.attempts
        .filter(isPracticeAttempt)
        .slice(-PRACTICE_HISTORY_LIMIT),
    };
  } catch {
    return EMPTY_PRACTICE_HISTORY;
  }
}

export function createPracticeAttempt(
  config: FreeScenarioConfig,
  reviews: ManeuverPointReview[],
  replay: FreeScenarioReplay,
  completedAt = new Date().toISOString(),
): PracticeAttempt {
  const reviewToReconsider = reviews.find((review) =>
    review.reasonVerdict === "reconsider" && review.strongestCue !== null
  );
  return {
    completedAt,
    log: {
      model: 1,
      endTime: replay.endTime,
      calls: reviews.flatMap(({ time, declaredReason }) =>
        declaredReason ? [{ time, reason: declaredReason }] : []
      ),
    },
    config: { ...config },
    maneuverCount: reviews.length,
    recordedCallCount: reviews.filter((review) => review.declaredReason !== null).length,
    supportedCallCount: reviews.filter((review) => review.reasonVerdict === "supported").length,
    focusReason: reviewToReconsider?.strongestCue ?? null,
    markResult: replay.markResult,
    relativeGain: replay.finalRelativeGain,
  };
}

export function recordPracticeAttempt(
  history: PracticeHistory,
  attempt: PracticeAttempt,
): PracticeHistory {
  return {
    version: 1,
    attempts: [...history.attempts, attempt].slice(-PRACTICE_HISTORY_LIMIT),
  };
}

export function isSamePracticeConfig(
  left: FreeScenarioConfig,
  right: FreeScenarioConfig,
): boolean {
  return left.leg === right.leg
    && left.shiftAngle === right.shiftAngle
    && left.windPattern === right.windPattern
    && left.windTempo === right.windTempo
    && left.leverageBoatLengths === right.leverageBoatLengths
    && left.opponentMode === right.opponentMode;
}

export function getPreviousRuns(history: PracticeHistory) {
  const current = history.attempts.at(-1);
  if (!current) return [];
  return history.attempts.slice(0, -1).reverse().map((attempt, index) => ({
    attempt,
    runsAgo: index + 1,
    sameConditions: isSamePracticeConfig(current.config, attempt.config),
  }));
}

// A "runs ago" number belongs to one snapshot. Re-resolve after appending
// the run and merging any intervening writes from another tab.
export function findComparisonRun(history: PracticeHistory, source: PracticeAttempt) {
  const matches = getPreviousRuns(history).filter(({ attempt, sameConditions }) =>
    sameConditions && attempt.completedAt === source.completedAt &&
    isSamePracticeConfig(attempt.config, source.config));
  if (matches.length !== 1) return null;
  const { attempt, runsAgo } = matches[0];
  const saved = restoreAttempt(attempt);
  const calls = getRecordedCalls(source);
  if (!saved || !calls || saved.calls.length !== calls.length ||
    !saved.calls.every((call, i) => call.time === calls[i].time && call.reason === calls[i].reason)) return null;
  return runsAgo;
}

export function getRecordedCalls(attempt: PracticeAttempt) {
  const log = attempt.log;
  if (log?.model !== 1 || !Array.isArray(log.calls)
    || log.calls.length !== attempt.maneuverCount || log.calls.length !== attempt.recordedCallCount
    || !log.calls.every((call, i, calls) => call && canManeuverAt(call.time, calls[i - 1]?.time)
      && ["wind", "opponent", "mark"].includes(call.reason))) return null;

  return log.calls;
}

// Check the same invariants for a reopened log and for an overlaid boat.
function restoreAttempt(attempt: PracticeAttempt) {
  const log = attempt.log;
  const calls = getRecordedCalls(attempt);
  if (!log || !calls) return null;
  const replay = runFreeScenario(attempt.config, calls.map(call => call.time));
  if (replay.userManeuverTimes.length !== log.calls.length || replay.endTime !== log.endTime
    || replay.markResult !== attempt.markResult
    || Math.abs(replay.finalRelativeGain - attempt.relativeGain) > 1e-6) return null;
  const plan = log.plannedTime;
  const plannedTime = typeof plan === "number" && Number.isInteger(plan) && plan >= 1 && plan <= 40 ? plan : undefined;
  return { replay, calls: log.calls, plannedTime };
}

export function restoreLatestRun(history: PracticeHistory) {
  const attempt = history.attempts.at(-1);
  if (!attempt) return null;
  const result = restoreAttempt(attempt);
  return result && { ...result, history, config: attempt.config };
}

export function getComparableRuns(history: PracticeHistory) {
  return getPreviousRuns(history).flatMap(({ attempt, runsAgo, sameConditions }) => {
    const result = sameConditions && restoreAttempt(attempt);
    return result ? [{ runsAgo, replay: result.replay, calls: result.calls }] : [];
  });
}

const isConfirmedAttempt = (attempt: PracticeAttempt) =>
  attempt.maneuverCount > 0
  && attempt.markResult === "reached"
  && attempt.recordedCallCount === attempt.maneuverCount
  && attempt.supportedCallCount === attempt.maneuverCount;

export function getPracticeRecommendation(
  history: PracticeHistory,
): PracticeRecommendation | null {
  const current = history.attempts.at(-1);
  if (!current) return null;

  const repeat = (heading: string, detail: string, buttonLabel: string): PracticeRecommendation => ({
    mode: "repeat",
    heading,
    detail,
    buttonLabel,
    config: { ...current.config },
  });

  if (current.maneuverCount === 0) {
    return repeat(
      "操作を1回入れて比べる",
      "次は、風の振れ・相手・マークのどれを優先するか決めてから操作します。",
      "同じ条件で操作する",
    );
  }
  if (current.recordedCallCount < current.maneuverCount) {
    return repeat(
      "操作前のコールをそろえる",
      "すべての操作で根拠を選ぶと、判断と海面の記録を照合できます。",
      "同じ条件でコールする",
    );
  }
  if (current.supportedCallCount < current.recordedCallCount) {
    const focus = current.focusReason ? `「${REASON_LABELS[current.focusReason]}」` : "風・相手・マーク";
    return repeat(
      "根拠を見直してもう一度",
      `次は${focus}を先に確認し、同じ条件でタイミングを選び直します。`,
      "同じ条件で確かめる",
    );
  }
  if (current.markResult !== "reached") {
    return repeat(
      "マーク到達までの操作を組み直す",
      "改善案の仮想航跡を見てから、同じ条件でマークまで走ります。",
      "同じ条件で走り直す",
    );
  }

  const previous = history.attempts.at(-2);
  if (previous && isSamePracticeConfig(previous.config, current.config) && isConfirmedAttempt(previous)) {
    const windPattern = NEXT_WIND_PATTERN[current.config.windPattern];
    return {
      mode: "transfer",
      heading: "風の変化を変えて試す",
      detail: `次は「${WIND_PATTERN_LABELS[windPattern]}」。同じ判断基準が別の海面でも使えるか確認します。`,
      buttonLabel: "次の条件で走る",
      config: { ...current.config, windPattern },
    };
  }

  return repeat(
    "同じ条件でもう一度確認する",
    "同じ見方で、もう一度マークへ到達できるか確認します。2回続けてできたら風の変化を変えます。",
    "同じ条件でもう一度",
  );
}
