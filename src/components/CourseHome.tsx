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
  onOpenFreeSimulation: () => void;
  onOpenRaceSimulation: () => void;
}) {
  const completed = getCompletedCount(progress);
  const recommendedId = getRecommendedLessonId(progress);
  const recommended = LESSONS.find((lesson) => lesson.id === recommendedId)!;

  return (
    <div className="course-home">
      <section className="course-intro" aria-labelledby="course-title">
        <h1 id="course-title">風の振れを読んで、艇を返す</h1>
        <p>上りではタック、下りではジャイブで進む向きを変えます。</p>
      </section>

      <section className="free-launch free-launch--primary" aria-labelledby="free-launch-title">
        <div className="free-launch__copy">
          <div className="section-kicker">SHIFT LAB ・ 1対1</div>
          <h2 id="free-launch-title">返すタイミングを比べる</h2>
          <p>「今、タック」か「今、ジャイブ」を押し、判断の根拠を選びます。前後4秒ずらした場合の差を艇身で確認できます。</p>
        </div>
        <button type="button" onClick={onOpenFreeSimulation}>
          SHIFT LABを始める <span aria-hidden="true">→</span>
        </button>
      </section>

      <section className="race-launch" aria-labelledby="race-launch-title">
        <div className="race-launch__copy">
          <div className="section-kicker">RACE LAB ・ 艇団</div>
          <h2 id="race-launch-title">スタートから第1上マークを目指す</h2>
          <p>スタート1分前から、加速やタックを選んで走ります。初級は解説付きの4艇、中級は8艇です。</p>
        </div>
        <button type="button" onClick={onOpenRaceSimulation}>
          RACE LABを始める <span aria-hidden="true">→</span>
        </button>
      </section>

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

      <section className="recommended-drill" aria-labelledby="recommended-title">
        <div>
          <span>次におすすめ</span>
          <h2 id="recommended-title">{recommended.number.toString().padStart(2, "0")}　{recommended.shortTitle}</h2>
          <p>{recommended.objective}</p>
        </div>
        <button type="button" onClick={() => onOpenLesson(recommended.id)}>
          このレッスンを始める <span aria-hidden="true">→</span>
        </button>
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
