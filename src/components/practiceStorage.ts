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
