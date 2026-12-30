import { useEffect, useState } from "react";
import { DEFAULT_FREE_CONFIG, type CourseLeg } from "../domain/freeSimulation";
import { PRACTICE_HISTORY_STORAGE_KEY, restoreLatestRun } from "../domain/practiceHistory";
import { readPracticeHistory, type Launch } from "./practiceStorage";
import { CourseExample } from "./CourseExample";
import { LESSONS, type LessonId } from "../domain/lessons";
import {
  getCompletedCount,
  getMasteryLabel,
  getRecommendedLessonId,
  type CourseProgress,
} from "../domain/progress";

export function CourseHome({
  progress,
  saved,
  onOpenLesson,
  onOpenFreeSimulation,
  onOpenRaceSimulation,
}: {
  progress: CourseProgress;
  saved: boolean;
  onOpenLesson: (lessonId: LessonId) => void;
  onOpenFreeSimulation: (options: Launch) => void;
  onOpenRaceSimulation: () => void;
}) {
  const completed = getCompletedCount(progress);
  const recommendedId = getRecommendedLessonId(progress);
  const recommended = LESSONS.find((lesson) => lesson.id === recommendedId)!;

  const [leg, setLeg] = useState<CourseLeg>("upwind");
  const [review, setReview] = useState(() => restoreLatestRun(readPracticeHistory()));
  useEffect(() => {
    const refresh = () => setReview(restoreLatestRun(readPracticeHistory()));
    const sync = (e: StorageEvent) => {
      if (e.key === PRACTICE_HISTORY_STORAGE_KEY || e.key === null) refresh();
    };
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);

  return (
    <div className="course-home">
      <section className="launch" aria-labelledby="launch-title">
        <div className="launch-copy">
          <div className="section-kicker">SHIFT LAB　／　1対1</div>
          <h1 id="launch-title">風の振れを読んで、<br />どこで返す？</h1>
          <p>風向と相手の位置を見て、自分で艇を返そう。<br />同じ風で走り直し、航跡を重ねて比べられます。</p>
          <div className="leg-switch" role="group" aria-label="練習するレグ">
            <button type="button" aria-pressed={leg === "upwind"} onClick={() => setLeg("upwind")}>上り・タック</button>
            <button type="button" aria-pressed={leg === "downwind"} onClick={() => setLeg("downwind")}>下り・ジャイブ</button>
          </div>
        </div>
        <CourseExample leg={leg} />
        <div className="launch-actions">
          <button type="button" className="dit-action" onClick={() => onOpenFreeSimulation({ config: { ...DEFAULT_FREE_CONFIG, leg } })}>
            SHIFT LABを始める <span aria-hidden="true">→</span>
          </button>
          {review && (
            <button type="button" className="resume-log" onClick={() => onOpenFreeSimulation({ config: review.config, review })}>
              直近の走りを開く <span>{review.config.leg === "upwind" ? "上り" : "下り"}・{review.replay.endTime}秒</span>
            </button>
          )}
        </div>
      </section>

      <div className="training-paths">
        <button type="button" onClick={() => onOpenLesson(recommended.id)}>
          <svg viewBox="0 0 68 60" aria-hidden="true">
            <path d="M5 9l58 12M5 24l58 12M5 39l58 12" strokeDasharray="4 3"/>
            <path d="M12 28l12 -10 -2 16Z" fill="white"/><path d="M40 35l12 -10 -2 16Z" fill="var(--signal)"/>
          </svg>
          <span><small>初めての方へ　／　基礎 {recommended.number.toString().padStart(2,"0")}</small>
            <strong>{recommended.shortTitle}</strong>
            <span>このレッスンを始める</span>
          </span>
          <b aria-hidden="true">→</b>
        </button>
        <button type="button" onClick={onOpenRaceSimulation}>
          <svg viewBox="0 0 68 60" aria-hidden="true">
            <path d="M5 25h58" strokeDasharray="4 3"/><circle cx="5" cy="25" r="3" fill="var(--wind)"/>
            <path d="M48 22h16l-3 6H51Z" fill="white"/>
            {[0,1,2,3].map(i => <path key={i} d="M0 -8L5 7H-5Z" transform={`translate(${11+i*15} ${39+i%2*7}) rotate(-12)`} fill={i===1 ? "var(--signal)" : "white"}/>)}
          </svg>
          <span><small>艇団練習　／　4艇・8艇</small><strong>スタートから第1上マークへ</strong><span>RACE LABを始める</span></span>
          <b aria-hidden="true">→</b>
        </button>
      </div>

      <section className="training-log" aria-labelledby="training-log-title">
        <div className="training-log__heading">
          <div>
            <div className="section-kicker">TRAINING LOG / 進捗</div>
            <h2 id="training-log-title">{completed} / {LESSONS.length} レッスン完了</h2>
          </div>
          <span>{saved ? "この端末に自動保存" : "端末に保存できないため、この画面のみで記録"}</span>
        </div>
        <div className="progress-rail" aria-label={`${LESSONS.length}レッスン中${completed}レッスン完了`}>
          {LESSONS.map((lesson) => {
            const score = progress.lessons[lesson.id]?.bestScore;
            return (
              <span
                key={lesson.id}
                className={score === undefined ? "" : score >= 70 ? "is-complete" : "needs-review"}
                title={`${lesson.shortTitle}: ${getMasteryLabel(score)}`}
              />
            );
          })}
        </div>
      </section>

      <section className="lesson-index" aria-labelledby="lesson-index-title">
        <div className="lesson-index__heading">
          <div className="section-kicker">COURSE / 段階的に学ぶ</div>
          <h2 id="lesson-index-title">5つの基礎レッスン</h2>
        </div>
        <ol>
          {LESSONS.map((lesson) => {
            const record = progress.lessons[lesson.id];
            return (
              <li key={lesson.id}>
                <button type="button" onClick={() => onOpenLesson(lesson.id)}>
                  <span className="lesson-index__number">{lesson.number.toString().padStart(2, "0")}</span>
                  <span className="lesson-index__copy">
                    <strong>{lesson.shortTitle}</strong>
                    <small>{lesson.summary}</small>
                  </span>
                  <span className="lesson-index__meta">
                    <small>{lesson.duration}</small>
                    <strong className={record && record.bestScore < 70 ? "needs-review-text" : ""}>
                      {record ? <>{record.attempts}回<br />直近 {record.lastScore}<br />最高 {record.bestScore}</> : "未実施"}
                    </strong>
                  </span>
                  <span className="lesson-index__arrow" aria-hidden="true">→</span>
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      <aside className="course-principle">
        <strong>評価する内容</strong>
        <p>基礎レッスンは最高70点以上で完了です。点数は教材内の目安です。実際に見た風や相手の位置を言葉にしてみましょう。</p>
      </aside>
    </div>
  );
}
