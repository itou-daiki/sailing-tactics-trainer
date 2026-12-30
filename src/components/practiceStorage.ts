import {
  EMPTY_PRACTICE_HISTORY, parsePracticeHistory, PRACTICE_HISTORY_STORAGE_KEY,
  type PracticeHistory, type restoreLatestRun,
} from "../domain/practiceHistory";
import type { FreeScenarioConfig } from "../domain/freeSimulation";

export interface Launch {
  config: FreeScenarioConfig;
  review?: NonNullable<ReturnType<typeof restoreLatestRun>>;
}

export const readPracticeHistory = (fallback = EMPTY_PRACTICE_HISTORY): PracticeHistory => {
  try {
    return parsePracticeHistory(window.localStorage.getItem(PRACTICE_HISTORY_STORAGE_KEY));
  } catch {
    return fallback;
  }
};

// A view is local to this tab. It never edits the shared practice records.
const VIEW_KEY = "shift-420-replay-view-v1";
interface ReplayView {
  history: PracticeHistory;
  time: number;
  referenceId: string;
}

export function saveReplayView({ history, time, referenceId }: ReplayView) {
  try {
    const ids = history.attempts.map(a => a.completedAt);
    window.sessionStorage.setItem(VIEW_KEY, JSON.stringify({ ids, time, referenceId }));
  } catch {
    // Private browsing may disable storage. The active replay still works.
  }
}

export function readReplayView({ history, replay }: NonNullable<Launch["review"]>) {
  try {
    const view = JSON.parse(window.sessionStorage.getItem(VIEW_KEY) ?? "null");
    const ids = history.attempts.map(a => a.completedAt);
    // A relative selection (e.g. past-3) is safe only on this exact log.
    if (new Set(ids).size !== ids.length || !Array.isArray(view?.ids)
      || view.ids.length !== ids.length || !ids.every((id, i) => id === view.ids[i])
      || typeof view.referenceId !== "string" || !Number.isInteger(view.time)
      || view.time < 0 || view.time > replay.endTime) return null;
    return { time: view.time as number, referenceId: view.referenceId as string };
  } catch {
    return null;
  }
}
