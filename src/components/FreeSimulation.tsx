import { readPracticeHistory, readReplayView, saveReplayView, type Launch } from "./practiceStorage";
import { usePauseOnLeave } from "./usePauseOnLeave";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CourseBoard, type CourseComparison } from "./CourseBoard";
import { BOAT_LENGTH_PX, type BlanketState } from "../domain/simulation";
import {
  DEFAULT_FREE_CONFIG,
  analyzeManeuverPoints,
  analyzeShiftTimingChoice,
  analyzeWinningRoute,
  evaluateManeuverPlan,
  getDecisionScene,
  getFreeWindAngle,
  canManeuverAt,
  compareRunsAt,
  getRunLeads,
  MANEUVER_INTERVAL,
  getWindDecisionSnapshot,
  parseFreeScenarioConfig,
  runFreeScenario,
  serializeFreeScenarioConfig,
  type CourseLeg,
  type FreeScenarioConfig,
  type FreeScenarioReplay,
  type ManeuverPointReview,
  type ManeuverReason,
  type ManeuverReasonCall,
  type OpponentDecision,
  type OpponentMode,
  type ShiftTimingAnalysis,
  type WinningRouteAnalysis,
  type WindPattern,
  type WindTempo,
} from "../domain/freeSimulation";
import {
  PRACTICE_HISTORY_STORAGE_KEY,
  createPracticeAttempt,
  findComparisonRun,
  getPracticeRecommendation,
  getPreviousRuns,
  getRecordedCalls,
  getComparableRuns,
  isSamePracticeConfig,
  recordPracticeAttempt,
  type PracticeAttempt,
  type PracticeHistory,
  type PracticeRecommendation,
} from "../domain/practiceHistory";

type FreePhase = "setup" | "playing" | "replay";

// Planning choices must not encode the hidden timing of the next wind shift.
const DEFAULT_PLAN_TIME = 10;
const PLAN_CHOICES = [5, DEFAULT_PLAN_TIME, 20];

interface FreeDrillPreset {
  id: string;
  label: string;
  focus: string;
  tag: string;
  config: FreeScenarioConfig;
}

interface InitialFreeSetup {
  config: FreeScenarioConfig;
  loadedFromSharedLink: boolean;
}

const WIND_PATTERNS: Array<{ value: WindPattern; label: string; note: string }> = [
  { value: "oscillating", label: "何度も振れる", note: "左右に繰り返す" },
  { value: "return", label: "平均へ戻る", note: "暫定ゲインの変化を確認する" },
  { value: "hold", label: "振れたまま", note: "パーシステントシフトを試す" },
  { value: "return-past", label: "反対まで戻る", note: "有利側が逆転する場面を見る" },
];

const WIND_TEMPOS: Array<{ value: WindTempo; label: string; note: string }> = [
  { value: "quick", label: "すばやい", note: "短い振れ" },
  { value: "standard", label: "標準", note: "基本の速さ" },
  { value: "slow", label: "ゆっくり", note: "長い振れ" },
];

const OPPONENT_MODES: Array<{ value: OpponentMode; label: string; note: string }> = [
  { value: "hold", label: "ミート先読み", note: "余裕があれば先にタック" },
  { value: "optimize", label: "最適化", note: "振れ・レイライン・ミートを毎秒判断" },
  { value: "fixed", label: "18秒で先に操作", note: "その後もレイラインを守る" },
  { value: "cover", label: "2秒後にカバー", note: "追従後もレイラインを守る" },
];

const LEG_OPTIONS: Array<{ value: CourseLeg; label: string; action: string }> = [
  { value: "upwind", label: "上り", action: "タック" },
  { value: "downwind", label: "下り", action: "ジャイブ" },
];

const MANEUVER_REASON_OPTIONS: Array<{
  value: ManeuverReason;
  label: string;
  note: string;
}> = [
  { value: "wind", label: "風の振れ", note: "振れの向き" },
  { value: "opponent", label: "相手", note: "ミートや風の影" },
  { value: "mark", label: "マーク", note: "進入角" },
];

const getReasonLabel = (reason: ManeuverReason | null) =>
  MANEUVER_REASON_OPTIONS.find((option) => option.value === reason)?.label ?? "記録なし";

const FREE_DRILL_PRESETS: FreeDrillPreset[] = [
  {
    id: "shift-onset-or-peak",
    label: "振れ始めと最大振れを比べる",
    focus: "早く返す利益と、待つ間のヘダー／操作ロスを同じ海面で比べる",
    tag: "上り・タイミング比較",
    config: {
      leg: "upwind",
      shiftAngle: 12,
      windPattern: "return",
      windTempo: "slow",
      leverageBoatLengths: 12,
      opponentMode: "fixed",
    },
  },
  {
    id: "oscillating-upwind",
    label: "連続するヘダーでタックする",
    focus: "風の変化を見て、タックするタイミングを判断する",
    tag: "上り・連続タック",
    config: {
      leg: "upwind",
      shiftAngle: 12,
      windPattern: "oscillating",
      windTempo: "standard",
      leverageBoatLengths: 14,
      opponentMode: "hold",
    },
  },
  {
    id: "oscillating-downwind",
    label: "下りのジャイブタイミング",
    focus: "上りと有利側が逆になる連続振れを読む",
    tag: "下り・連続ジャイブ",
    config: {
      leg: "downwind",
      shiftAngle: -12,
      windPattern: "oscillating",
      windTempo: "standard",
      leverageBoatLengths: 16,
      opponentMode: "hold",
    },
  },
  {
    id: "single-return",
    label: "1回の振れ戻りを確認する",
    focus: "振れ始め・最大・戻り始めの操作結果を比べる",
    tag: "上り・基本",
    config: {
      leg: "upwind",
      shiftAngle: 12,
      windPattern: "return",
      windTempo: "standard",
      leverageBoatLengths: 14,
      opponentMode: "hold",
    },
  },
  {
    id: "persistent-shift",
    label: "戻らない振れを判断する",
    focus: "振れを追い続けず、長いタックを選ぶ",
    tag: "上り・パーシステント",
    config: {
      leg: "upwind",
      shiftAngle: -14,
      windPattern: "hold",
      windTempo: "quick",
      leverageBoatLengths: 12,
      opponentMode: "hold",
    },
  },
];

const readInitialFreeSetup = (): InitialFreeSetup => {
  if (typeof window === "undefined") {
    return { config: DEFAULT_FREE_CONFIG, loadedFromSharedLink: false };
  }
  const sharedConfig = parseFreeScenarioConfig(window.location.search);
  return {
    config: sharedConfig ?? DEFAULT_FREE_CONFIG,
    loadedFromSharedLink: sharedConfig !== null,
  };
};

const buildScenarioShareUrl = (config: FreeScenarioConfig) => {
  const currentUrl = new URL(window.location.href);
  const url = currentUrl.protocol === "file:"
    ? new URL("https://itou-daiki.github.io/sailing-tactics-trainer/")
    : currentUrl;
  url.search = serializeFreeScenarioConfig(config);
  url.hash = "free-sail";
  return url.toString();
};

const getShiftLabel = (angle: number) => {
  if (angle === 0) return "振れなし 0°";
  const absoluteAngle = Math.abs(angle);
  const displayAngle = Number.isInteger(absoluteAngle)
    ? absoluteAngle.toFixed(0)
    : absoluteAngle.toFixed(1);
  return `${angle > 0 ? "右" : "左"}${displayAngle}°`;
};

const getPatternLabel = (pattern: WindPattern) =>
  WIND_PATTERNS.find((option) => option.value === pattern)?.label ?? "何度も振れる";

const getOpponentLabel = (mode: OpponentMode) =>
  OPPONENT_MODES.find((option) => option.value === mode)?.label ?? "ミート先読み";

const getTempoLabel = (tempo: WindTempo) =>
  WIND_TEMPOS.find((option) => option.value === tempo)?.label ?? "標準";

const normalizeDisplayNumber = (value: number) => Math.abs(value) < 0.05 ? 0 : value;

const formatBoatDifference = (value: number) => {
  const normalized = normalizeDisplayNumber(value);
  return `${normalized > 0 ? "+" : ""}${normalized.toFixed(1)}艇身`;
};

const formatManeuverLoss = (value: number) => {
  const normalized = normalizeDisplayNumber(value);
  return `${normalized > 0 ? "−" : ""}${normalized.toFixed(1)}艇身`;
};

const getExplanation = (
  time: number,
  config: FreeScenarioConfig,
  relativeGain: number,
  maneuverCount: number,
  opponentIsAvoiding = false,
  opponentTackedAtMeeting = false,
  opponentDecision?: OpponentDecision,
  blanket?: BlanketState,
) => {
  const action = config.leg === "upwind" ? "タック" : "ジャイブ";
  if (blanket) {
    const speedLoss = Math.round((1 - blanket.speedMultiplier) * 100);
    return blanket.affected === "user"
      ? `相手の見かけの風の後ろに入り、艇速がクリーンエア比で${speedLoss}%低下。左右へ外れて、きれいな風を取り戻します。`
      : `相手を見かけの風の後ろに置き、相手艇速を${speedLoss}%落としています。カバーだけに集中せず、マークへの角度も確認します。`;
  }
  if (opponentTackedAtMeeting) {
    return `相手は約${opponentDecision?.secondsToMeeting ?? "数"}秒先のミートを予測して${action}します。`;
  }
  if (opponentIsAvoiding) {
    return `ミートまで約${opponentDecision?.secondsToMeeting ?? "数"}秒。相手は今から${action}すると安全余地がないため、${config.leg === "upwind" ? "ベアして" : "さらに下って"}自艇の後ろを通ります。`;
  }
  const angle = getFreeWindAngle(time, config);
  const change = angle - getFreeWindAngle(Math.max(0, time - 1), config);
  if (Math.abs(change) > 0.5) {
    return `風は${change > 0 ? "右" : "左"}へ変化中。相手との前後差はどう変わった？`;
  }
  if (maneuverCount > 0) return "艇速の戻りと、マークへ向かう角度を確認しよう。";
  if (Math.abs(relativeGain) < 0.05) return "前後差はほぼゼロ。2艇の横の距離に注目しよう。";
  return "いま返すと、相手やマークとの位置関係はどう変わる？";
};

function ChoiceButtons<T extends string>({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: Array<{ value: T; label: string; note?: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="free-choice-grid">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? "free-choice free-choice--selected" : "free-choice"}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          <strong>{option.label}</strong>
          {option.note ? <small>{option.note}</small> : null}
          <span className="visually-hidden">：{name}</span>
        </button>
      ))}
    </div>
  );
}

function DrillIndex({
  config,
  onSelect,
}: {
  config: FreeScenarioConfig;
  onSelect: (preset: FreeDrillPreset) => void;
}) {
  return (
    <section className="free-drills" aria-labelledby="free-drills-heading">
      <div className="free-drills__heading">
        <div>
          <div className="section-kicker">COACH DRILLS / すぐ試す海面</div>
          <h3 id="free-drills-heading">練習したい場面を選ぶ</h3>
        </div>
        <span>{FREE_DRILL_PRESETS.length} 場面</span>
      </div>
      <ol className="free-drill-index">
        {FREE_DRILL_PRESETS.map((preset, index) => {
          const selected = isSamePracticeConfig(config, preset.config);
          return (
            <li key={preset.id}>
              <button
                type="button"
                className={selected ? "free-drill is-selected" : "free-drill"}
                aria-pressed={selected}
                onClick={() => onSelect(preset)}
              >
                <span className="free-drill__number">{String(index + 1).padStart(2, "0")}</span>
                <span className="free-drill__copy">
                  <strong>{preset.label}</strong>
                  <small>{preset.focus}</small>
                </span>
                <span className="free-drill__tag">{preset.tag}</span>
                <span className="free-drill__arrow" aria-hidden="true">→</span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function ManeuverPlan({
  config,
  plannedTime,
  onChange,
}: {
  config: FreeScenarioConfig;
  plannedTime: number;
  onChange: (time: number) => void;
}) {
  const maneuverLabel = config.leg === "upwind" ? "タック" : "ジャイブ";

  return (
    <fieldset className="free-plan">
      <legend>7　走る前のプラン</legend>
      <h3>最初の{maneuverLabel}予定を選ぶ</h3>
      <p>予定が来ても自動では返りません。実際の風を見て自分で決めます。</p>
      <div className="free-plan__cues" aria-label={`${maneuverLabel}予定の候補`}>
        {PLAN_CHOICES.map(second => (
          <button key={second} type="button" aria-pressed={plannedTime === second}
            onClick={() => onChange(second)}>{second}秒</button>
        ))}
      </div>
      <div className="free-plan__range">
        <label htmlFor="free-plan-time">自分で時刻を調整</label>
        <output htmlFor="free-plan-time">{plannedTime}秒</output>
        <input
          id="free-plan-time"
          type="range"
          min="1"
          max="40"
          step="1"
          value={plannedTime}
          onChange={(event) => onChange(Number(event.target.value))}
        />
      </div>
    </fieldset>
  );
}

type ShareFeedback = { url: string; status: "shared" | "copied" | "manual" } | null;

function ShareScenario({
  config,
  loadedFromSharedLink,
}: {
  config: FreeScenarioConfig;
  loadedFromSharedLink: boolean;
}) {
  const [feedback, setFeedback] = useState<ShareFeedback>(null);
  const currentUrl = typeof window === "undefined" ? "" : buildScenarioShareUrl(config);
  const currentFeedback = feedback?.url === currentUrl ? feedback.status : null;

  const share = async () => {
    const shareData = {
      title: "SHIFT｜420 TACTICS 練習海面",
      text: "同じ条件で走って、最初のタック／ジャイブを比べよう。",
      url: currentUrl,
    };

    // Web Share must run directly from a user action; clipboard is the fallback.
    // Sources: https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share
    // https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText
    if (typeof navigator.share === "function") {
      try {
        await navigator.share(shareData);
        setFeedback({ url: currentUrl, status: "shared" });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }

    try {
      await navigator.clipboard.writeText(currentUrl);
      setFeedback({ url: currentUrl, status: "copied" });
    } catch {
      setFeedback({ url: currentUrl, status: "manual" });
    }
  };

  return (
    <section className="free-share" aria-labelledby="free-share-heading">
      <div>
        <span className="free-share__label">TEAM LINK / 同じ海面を配る</span>
        <h3 id="free-share-heading">この設定を共有する</h3>
        <p>{loadedFromSharedLink ? "この画面は共有URLの海面から始まっています。" : "登録なしで、今の風・距離・相手設定をそのまま送れます。"}</p>
      </div>
      <button type="button" onClick={share}>海面URLを共有</button>
      <p className="free-share__status" aria-live="polite">
        {currentFeedback === "shared" ? "共有メニューへ送りました。" : null}
        {currentFeedback === "copied" ? "URLをコピーしました。" : null}
        {currentFeedback === "manual" ? "下のURLを長押ししてコピーしてください。" : null}
      </p>
      {currentFeedback === "manual" ? (
        <input
          className="free-share__url"
          aria-label="共有する海面URL"
          readOnly
          value={currentUrl}
          onFocus={(event) => event.currentTarget.select()}
        />
      ) : null}
    </section>
  );
}

function ShiftTimingComparison({
  analysis,
  maneuverLabel,
  actualTime,
  onPractice,
}: {
  analysis: ShiftTimingAnalysis;
  maneuverLabel: string;
  actualTime: number | undefined;
  onPractice: (plannedTime: number) => void;
}) {
  const onsetAdvantage = analysis.gainDifference;
  const lead = Math.abs(onsetAdvantage);
  const leadLabel = lead < 0.05 ? "ほぼ0艇身" : `${lead.toFixed(1)}艇身`;
  const recommendation = analysis.recommendation === "hold"
    ? "振れ始めは平均付近か、今の走りに有利な側です。返さず待つ場合も試してみましょう。"
    : analysis.recommendation === "close"
      ? `差は${leadLabel}です。相手とマークの位置も見比べてください。`
      : analysis.recommendation === "onset"
        ? `振れを確認してすぐ返す方が、${analysis.comparisonTime}秒時点で${leadLabel}前です。ヘダーを長く走らない利益が残りました。`
        : `最大振れまで待つ方が、${analysis.comparisonTime}秒時点で${leadLabel}前です。どちらも1回返しています。操作後の位置関係を比べましょう。`;
  const actualChoice = actualTime === undefined
    ? null
    : actualTime === analysis.onset.maneuverTime ? "onset" : actualTime === analysis.peak.maneuverTime ? "peak" : null;

  return (
    <section className="free-shift-timing" aria-labelledby="free-shift-timing-heading">
      <div className="section-kicker">EARLY OR PEAK / いつ返す？</div>
      <div className="free-shift-timing__heading">
        <h3 id="free-shift-timing-heading">振れ始めと最大振れを直接比べる</h3>
        <span>{analysis.comparisonTime}秒で比較</span>
      </div>
      <p className="free-shift-timing__method">
        同じ風、同じ相手、同じ艇間距離で、最初の{maneuverLabel}時刻だけを変えた仮想試走です。
      </p>
      <div className="free-shift-timing__trials">
        {[analysis.onset, analysis.peak].map((trial) => {
          const isRecommended = analysis.recommendation === trial.choice;
          const isActual = actualChoice === trial.choice;
          const label = trial.choice === "onset" ? "振れ始めを確認" : "最大振れまで待つ";
          return (
            <article
              key={trial.choice}
              className={isRecommended ? "is-recommended" : ""}
              aria-label={`${label}場合の結果`}
            >
              <header>
                <span>{label}</span>
                <strong>{trial.maneuverTime}秒</strong>
              </header>
              <dl>
                <div><dt>その時の風</dt><dd>{getShiftLabel(trial.windAngle)}</dd></div>
                <div><dt>相手との差</dt><dd>{formatBoatDifference(trial.relativeGain)}</dd></div>
                <div><dt>{maneuverLabel}ロス</dt><dd>{formatManeuverLoss(trial.maneuverLoss)}</dd></div>
              </dl>
              <div className="free-shift-timing__flags">
                {isRecommended ? <span>この条件の候補</span> : null}
                {isActual ? <span>今回と同じ初回時刻</span> : null}
              </div>
              <button type="button" onClick={() => onPractice(trial.maneuverTime)}>
                {label}予定で再走する
              </button>
            </article>
          );
        })}
      </div>
      <div className={`free-shift-timing__call free-shift-timing__call--${analysis.recommendation}`}>
        <strong>{analysis.recommendation === "hold" ? "まず、リフトかヘダーかを確認" : "この条件の比較結果"}</strong>
        <p>{recommendation}</p>
      </div>
      <ol className="free-shift-timing__checklist">
        <li><span>1</span>今のタックはヘダーか</li>
        <li><span>2</span>振れ幅で操作ロスを回収できるか</li>
        <li><span>3</span>相手・マーク・風圧で優先が変わるか</li>
      </ol>
      <small className="free-shift-timing__model-note">
        420の教育用モデル内の比較です。実艇では波、クルーワーク、タック後の加速によって差が変わります。
      </small>
    </section>
  );
}

function PlanReview({
  plannedTime,
  maneuverTimes,
  maneuverLabel,
}: {
  plannedTime: number;
  maneuverTimes: number[];
  maneuverLabel: string;
}) {
  const review = evaluateManeuverPlan(plannedTime, maneuverTimes);
  const differenceLabel = review.delta === null
    ? "実行なし"
    : review.delta === 0
      ? "予定どおり"
      : `${Math.abs(review.delta)}秒${review.delta < 0 ? "早い" : "遅い"}`;
  const explanation = review.rating === "not-executed"
    ? `今回は${maneuverLabel}しませんでした。予定を守らなかったこと自体ではなく、風・相手・マークのどれを見て変えたかが振り返りの中心です。`
    : review.rating === "on-plan"
      ? "予定との差は1秒以内です。戦術的に有利だったかは、航跡と前後差で確かめます。"
      : `${review.actualTime}秒に実行し、予定から${differenceLabel}判断でした。予定を変えた合図を、風向・相手との横距離・マーク位置から1つ選んで説明してみましょう。`;

  return (
    <section className="free-plan-review" aria-labelledby="free-plan-review-heading">
      <div className="section-kicker">PLAN → DO → REVIEW</div>
      <h3 id="free-plan-review-heading">予定と実行の違いを確認する</h3>
      <div className="free-plan-review__rail">
        <div><span>PLAN</span><strong>{review.plannedTime}秒</strong><small>走る前</small></div>
        <i aria-hidden="true">→</i>
        <div><span>DO</span><strong>{review.actualTime === null ? "実行なし" : `${review.actualTime}秒`}</strong><small>最初の{maneuverLabel}</small></div>
        <i aria-hidden="true">→</i>
        <div><span>GAP</span><strong>{differenceLabel}</strong><small>予定との差</small></div>
      </div>
      <p>{explanation}</p>
      <div className="free-plan-review__question">
        <strong>次に決めること</strong>
        <span>「予定を守る」か「見る合図を変える」か、どちらか1つ。</span>
      </div>
    </section>
  );
}

function describeConditions(config: FreeScenarioConfig) {
  return [
    config.leg === "upwind" ? "上り" : "下り",
    getShiftLabel(config.shiftAngle),
    getPatternLabel(config.windPattern),
    getTempoLabel(config.windTempo),
    `艇間${config.leverageBoatLengths}艇身`,
    getOpponentLabel(config.opponentMode),
  ].join(" / ");
}

function RecordedCalls({ attempt }: { attempt: PracticeAttempt }) {
  const calls = getRecordedCalls(attempt);
  if (!calls) return null;
  return (
    <div className="history-calls">
      {calls.length ? calls.map(call => (
        <span key={call.time}>{call.time}秒・{getReasonLabel(call.reason)}</span>
      )) : "操作なし"}
    </div>
  );
}

function PracticeProgress({
  comparable, selectedId, onCompare, onRestore,
  saved,
  history,
  recommendation,
  onStartNext,
}: {
  comparable: ReturnType<typeof getComparableRuns>;
  selectedId?: string;
  onCompare: (id: string, second: number) => void;
  onRestore: (attempt: PracticeAttempt) => void;
  saved: boolean;
  history: PracticeHistory;
  recommendation: PracticeRecommendation | null;
  onStartNext: () => void;
}) {
  const [includeOther, setIncludeOther] = useState(false);
  const current = history.attempts.at(-1);
  if (!current || !recommendation) return null;

  const previous = getPreviousRuns(history);
  const visible = previous.filter(run => includeOther || run.sameConditions);
  return (
    <section className="free-practice-progress" aria-labelledby="free-practice-progress-heading" aria-live="polite">
      <div className="section-kicker">PRACTICE LOG / 走りを比べる</div>
      <div className="free-practice-progress__heading">
        <h3 id="free-practice-progress-heading">今回の判断と次の練習</h3>
        <span>直近{history.attempts.length}走</span>
      </div>
      <p className="run-conditions">今回　{describeConditions(current.config)}</p>
      <div className="free-practice-progress__current">
        <div>
          <span>記録と合う根拠</span>
          <strong>
            {current.maneuverCount === 0
              ? "操作なし"
              : <>{current.supportedCallCount}<small> / {current.maneuverCount}回</small></>}
          </strong>
        </div>
        <div>
          <span>マーク</span>
          <strong>{getMarkResultLabel(current.markResult)}</strong>
        </div>
        <div>
          <span>相手との差</span>
          <strong className={current.relativeGain >= 0 ? "gain-positive" : "gain-negative"}>
            {formatBoatDifference(current.relativeGain)}
          </strong>
        </div>
      </div>
      {current.maneuverCount > 0 && <RecordedCalls attempt={current} />}
      <p className="run-note">艇身は各走の終了時に相手と比べた差です。プラスでもマーク到達とは限りません。</p>
      {previous.length > 0 && (
        <>
          <label className="run-filter">
            <input type="checkbox" checked={includeOther} onChange={event => setIncludeOther(event.target.checked)} />
            別の条件も表示する
          </label>
          {!visible.length && <p className="run-note">同じ条件での過去の記録はありません。</p>}
          <ol className="free-practice-progress__history" aria-label="過去の走りとの比較">
            {visible.map(({ attempt, runsAgo, sameConditions }) => {
              const id = `past-${runsAgo}`;
              const selected = selectedId === id;
              return (
                <li key={runsAgo} aria-current={selected || undefined}>
                  <span>{runsAgo}走前 ・ {selected ? "比較中" : sameConditions ? "同じ条件" : "別の条件"}</span>
                  <strong>{getMarkResultLabel(attempt.markResult)}</strong>
                  <span>{formatBoatDifference(attempt.relativeGain)}</span>
                  <RecordedCalls attempt={attempt} />
                  {!sameConditions && <>
                    <small>{describeConditions(attempt.config)}</small>
                    <button type="button" className="history-compare history-restore"
                      onClick={() => onRestore(attempt)}>{runsAgo}走前の条件に戻す</button>
                  </>}
                  {sameConditions && (comparable.some(c => c.runsAgo === runsAgo)
                    ? <button type="button" className="history-compare" onClick={() => onCompare(id, 0)}>
                        <span className="visually-hidden">{runsAgo}走前の走り・</span>
                        {selected ? "比較の最初に戻る" : "この走りと比較する"} ↑
                      </button>
                    : <small>再現できる操作記録がないため要約のみ</small>)}
                  {attempt.maneuverCount > 0 && <small className="history-evidence">
                    記録と合う根拠 {attempt.supportedCallCount}/{attempt.maneuverCount}回
                  </small>}
                </li>
              );
            })}
          </ol>
        </>
      )}
      <div className={`free-practice-progress__next free-practice-progress__next--${recommendation.mode}`}>
        <span>NEXT / 次に試すこと</span>
        <strong>{recommendation.heading}</strong>
        <p>{recommendation.detail}</p>
        <button type="button" className="primary-action" onClick={onStartNext}>
          {recommendation.buttonLabel}
        </button>
      </div>
      <small className="free-practice-progress__storage">{saved ? "条件・操作時刻・根拠をこの端末だけに直近8走まで保存します。" : "端末に保存できません。画面を離れると今回の記録は失われます。"}</small>
    </section>
  );
}

const schedulesMatch = (left: number[], right: number[]) =>
  left.length === right.length && left.every((time, index) => time === right[index]);

const getWinningRouteFirstChange = (
  analysis: WinningRouteAnalysis,
  maneuverLabel: string,
) => {
  const current = analysis.current.maneuverTimes;
  const recommended = analysis.recommended.maneuverTimes;
  if (schedulesMatch(current, recommended)) {
    return `今回の${maneuverLabel}列を、同じ合図で再現する。`;
  }

  const addedTime = recommended.find((time) => !current.includes(time));
  const removedTime = current.find((time) => !recommended.includes(time));
  if (addedTime !== undefined && removedTime === undefined) {
    return `最初の変更：${addedTime}秒に${maneuverLabel}を加える。`;
  }
  if (removedTime !== undefined && addedTime === undefined) {
    return `最初の変更：${removedTime}秒の${maneuverLabel}を見送る。`;
  }

  const firstDifference = Math.max(0, current.findIndex((time, index) => time !== recommended[index]));
  const from = current[firstDifference];
  const to = recommended[firstDifference];
  if (from === undefined) return `最初の変更：${to}秒に${maneuverLabel}する。`;
  if (to === undefined) return `最初の変更：${from}秒の${maneuverLabel}を見送る。`;
  return `最初の変更：${from}秒から${to}秒へ${maneuverLabel}を動かす。`;
};

const getWinningRouteCue = (
  analysis: WinningRouteAnalysis,
  config: FreeScenarioConfig,
) => {
  const recommended = analysis.recommended.maneuverTimes;
  const current = analysis.current.maneuverTimes;
  const firstRecommendedChange = recommended.find((time) => !current.includes(time))
    ?? recommended.find((time, index) => time !== current[index]);
  const firstRemovedTime = current.find((time) => !recommended.includes(time));
  const decisionTime = firstRecommendedChange ?? firstRemovedTime;
  if (decisionTime === undefined) {
    return "風向・相手・マークの3つを同じ順番で確認し、今回の判断を再現します。";
  }

  const sourceSchedule = firstRecommendedChange === undefined ? current : recommended;
  const maneuverCountBefore = sourceSchedule.filter((time) => time < decisionTime).length;
  const tackBefore = maneuverCountBefore % 2 === 0 ? "port" : "starboard";
  const snapshot = getWindDecisionSnapshot(config, decisionTime, tackBefore);
  const windMovement = snapshot.windTrend === "right"
    ? "右へ動く風"
    : snapshot.windTrend === "left"
      ? "左へ動く風"
      : "直近の変化が小さい風";
  if (firstRecommendedChange === undefined) {
    return `${decisionTime}秒は${windMovement}。ここでは小さな振れを追わず、次の変化とマークへの角度を待ちます。`;
  }
  if (snapshot.state === "unfavored") {
    return `${decisionTime}秒は${windMovement}で、操作前は不利側。返して有利側へ移るのが最初の合図です。`;
  }
  if (analysis.current.markResult !== "reached" && analysis.recommended.markResult === "reached") {
    return `${decisionTime}秒は${windMovement}で、操作前は${snapshot.state === "neutral" ? "平均風向付近" : "風に対して有利側"}。この仮想走ではマークに到達しました。進入角の違いを海図で確認しましょう。`;
  }
  return `${decisionTime}秒は${windMovement}。風だけで決めず、マークへの角度と相手より前かを同時に確認します。`;
};

function WinningRouteFeedback({
  analysis,
  config,
  maneuverLabel,
  onJump,
}: {
  analysis: WinningRouteAnalysis;
  config: FreeScenarioConfig;
  maneuverLabel: string;
  onJump: (time: number) => void;
}) {
  const isAlreadyWinning = analysis.status === "already-winning";
  const foundWin = analysis.status === "win-found";
  const heading = isAlreadyWinning
    ? "相手より前でマークに到達しました"
    : foundWin
      ? "相手より前でマークに到達できる操作例"
      : "別の操作を試す例";
  const recommendedLabel = foundWin ? "相手より前になる仮想試走" : isAlreadyWinning ? "今回" : "比較用の仮想試走";
  const nextAction = isAlreadyWinning
    ? `次は画面の秒数を隠すつもりで、同じ風の合図から${maneuverLabel}を再現する。`
    : getWinningRouteFirstChange(analysis, maneuverLabel);

  return (
    <section className={`free-winning-route free-winning-route--${analysis.status}`} aria-labelledby="free-winning-route-heading">
      <div className="section-kicker">NEXT RUN / 次に試す操作</div>
      <div className="free-winning-route__heading">
        <h3 id="free-winning-route-heading">{heading}</h3>
        <span>{analysis.exploredRoutes} ROUTES</span>
      </div>
      <p className="run-note">各走の終了時の相手差です。時刻をそろえた比較は海図で確認できます。</p>
      <div className="free-winning-route__score" aria-label="今回と推奨する仮想試走の比較">
        <div>
          <span>今回</span>
          <strong>{getMarkResultLabel(analysis.current.markResult)}</strong>
          <small>{formatBoatDifference(analysis.current.relativeGain)}｜{analysis.current.endTime}秒</small>
        </div>
        <i aria-hidden="true">→</i>
        <div>
          <span>{recommendedLabel}</span>
          <strong>{getMarkResultLabel(analysis.recommended.markResult)}</strong>
          <small>{formatBoatDifference(analysis.recommended.relativeGain)}｜{analysis.recommended.endTime}秒</small>
        </div>
      </div>
      <div className="free-winning-route__schedule">
        <span>{isAlreadyWinning ? "再現する操作列" : "次に試す操作列"}（タップで時点へ）</span>
        <ol>
          {analysis.recommended.maneuverTimes.length > 0
            ? analysis.recommended.maneuverTimes.map((time, index) => (
                <li key={`${time}-${index}`}>
                  <button type="button" onClick={() => onJump(time)} aria-label={`${time}秒の推奨案をリプレイ`}>
                    <small>{index + 1}</small><strong>{time}秒</strong>
                  </button>
                </li>
              ))
            : <li className="is-hold"><strong>操作なし</strong></li>}
        </ol>
      </div>
      <div className="free-winning-route__call">
        <strong>{nextAction}</strong>
        <p>{getWinningRouteCue(analysis, config)}</p>
      </div>
      <p className="free-winning-route__limit">
        同じ風・相手・初期位置で最大{analysis.exploredRoutes}通りを比較。教材内の勝ちは「マーク到達＋相手より0.1艇身超前」です。実海面の勝利を保証するものではありません。
      </p>
    </section>
  );
}

function BlanketReview({ replay }: { replay: FreeScenarioReplay }) {
  const hadUserBlanket = replay.userBlanketSeconds > 0;
  const hadOpponentBlanket = replay.opponentBlanketSeconds > 0;
  const heading = hadUserBlanket && hadOpponentBlanket
    ? "両艇がブランケットの影響を受けました"
    : hadUserBlanket
      ? `自艇が相手の風下で${replay.userBlanketSeconds}秒減速しました`
      : hadOpponentBlanket
        ? `相手艇を${replay.opponentBlanketSeconds}秒減速させました`
        : "今回はブランケットの影響を受けませんでした";
  const nextCall = hadUserBlanket
    ? "次回：見かけの風の後流から横へ約1艇身外れ、クリーンエアへ移る。"
    : hadOpponentBlanket
      ? "次走：相手を影に置けても、マークへの進入角を失わない時間だけ使う。"
      : "次走：相手との前後差だけでなく、見かけの風の後ろへ重なる瞬間を声に出す。";

  return (
    <section className="free-blanket-review" aria-labelledby="free-blanket-review-heading">
      <div className="section-kicker">AIR CHECK / ブランケット</div>
      <h3 id="free-blanket-review-heading">{heading}</h3>
      <dl>
        <div>
          <dt>自艇が影にいた</dt>
          <dd>{replay.userBlanketSeconds}秒</dd>
          <small>{formatManeuverLoss(replay.userBlanketLoss)}</small>
        </div>
        <div>
          <dt>相手を影に置いた</dt>
          <dd>{replay.opponentBlanketSeconds}秒</dd>
          <small>{formatManeuverLoss(replay.opponentBlanketLoss)}</small>
        </div>
      </dl>
      <p>{nextCall}</p>
      <small className="free-blanket-review__model">
        教材モデル：同じタックで見かけの風の後流が重なる場合に、最大28%減速。後流は最大8艇身まで計算します。420実艇の測定値ではありません。
      </small>
    </section>
  );
}

const getMarkResultLabel = (result: "reached" | "missed" | "timeout") => {
  if (result === "reached") return "マーク到達";
  if (result === "missed") return "マーク外";
  return "時間切れ";
};

function ReplayTransport({
  time,
  endTime,
  isPlaying,
  speed,
  onToggle,
  onStep,
  onSpeedChange,
}: {
  time: number;
  endTime: number;
  isPlaying: boolean;
  speed: number;
  onToggle: () => void;
  onStep: (offset: number) => void;
  onSpeedChange: (speed: number) => void;
}) {
  return (
    <div className="free-replay-transport" aria-label="リプレイ操作">
      <div className="free-replay-transport__time">
        <span>REPLAY</span>
        <strong>{time}<small> / {endTime}秒</small></strong>
      </div>
      <div className="free-replay-transport__buttons">
        <button type="button" onClick={() => onStep(-1)} disabled={time <= 0} aria-label="1秒戻る">−1秒</button>
        <button type="button" className="free-replay-transport__play" onClick={onToggle}>
          {isPlaying ? "停止" : time >= endTime ? "最初から再生" : "再生"}
        </button>
        <button type="button" onClick={() => onStep(1)} disabled={time >= endTime} aria-label="1秒進む">+1秒</button>
      </div>
      <div className="free-replay-speed" aria-label="リプレイ速度">
        <span>速度</span>
        {[0.5, 1, 2].map((option) => (
          <button
            key={option}
            type="button"
            className={speed === option ? "is-active" : ""}
            aria-pressed={speed === option}
            onClick={() => onSpeedChange(option)}
          >
            {option}×
          </button>
        ))}
      </div>
    </div>
  );
}

const getManeuverPointCall = (review: ManeuverPointReview, leg: CourseLeg) => {
  if (review.stateBefore === "neutral") return "平均付近。風だけでは根拠が弱い";
  if (review.stateBefore === "unfavored" && review.stateAfter === "favored") {
    return leg === "upwind" ? "ヘダーを返してリフト側へ" : "風下へ向ける側へジャイブ";
  }
  return leg === "upwind" ? "リフト側から反対タックへ" : "風下へ向ける側から反対ジャイブへ";
};

const getReasonVerdictText = (review: ManeuverPointReview) => {
  if (review.reasonVerdict === "supported") return "宣言した根拠を、同時刻の記録でも確認。";
  if (review.reasonVerdict === "reconsider") {
    return `記録では「${getReasonLabel(review.strongestCue)}」の材料が強い。`;
  }
  if (review.reasonVerdict === "unclear") return "単独の決め手は弱い。複数の材料を比べる。";
  return "次走は、操作前に優先するものを1つコール。";
};

const getTrialPositionLabel = (
  reviewTime: number,
  trialTime: number,
  isCurrent: boolean,
) => {
  if (isCurrent) return "今回";
  const delta = trialTime - reviewTime;
  if (delta < 0) return `${Math.abs(delta)}秒早く`;
  if (delta > 0) return `${delta}秒遅く`;
  return "間隔なし";
};

function ManeuverPointLab({
  onCompare,
  reviews,
  leg,
  maneuverLabel,
  onJump,
}: {
  onCompare: (id: string, time: number) => void;
  reviews: ManeuverPointReview[];
  leg: CourseLeg;
  maneuverLabel: string;
  onJump: (time: number) => void;
}) {
  if (reviews.length === 0) return null;
  return (
    <section className="free-maneuver-lab" aria-labelledby="free-maneuver-lab-heading">
      <div className="section-kicker">POINT LOG / 全操作を点検</div>
      <h3 id="free-maneuver-lab-heading">すべての{maneuverLabel}を確認する</h3>
      <p>まず操作直前の記録と根拠を照合します。次に、その操作だけを4秒ずらした航跡を選んで比べます。</p>
      <ol>
        {reviews.map((review) => {
          const trendLabel = review.windTrend === "right" ? "右へ変化中" : review.windTrend === "left" ? "左へ変化中" : "変化小";
          return (
            <li key={`${review.maneuverNumber}-${review.time}`}>
              <div className="free-maneuver-point__heading">
                <span>POINT {String(review.maneuverNumber).padStart(2, "0")}</span>
                <strong>{review.time}秒｜{getManeuverPointCall(review, leg)}</strong>
              </div>
              <dl>
                <div><dt>風</dt><dd>{getShiftLabel(review.windAngle)}</dd></div>
                <div><dt>変化</dt><dd>{trendLabel}</dd></div>
                <div><dt>前 → 後</dt><dd>{review.tackBefore === "port" ? "ポート" : "スターボード"} → {review.tackAfter === "port" ? "ポート" : "スターボード"}</dd></div>
                <div><dt>前回から</dt><dd>{review.secondsSincePrevious === null ? "最初" : `${review.secondsSincePrevious}秒`}</dd></div>
              </dl>
              <div className={`free-maneuver-reason is-${review.reasonVerdict}`}>
                <div className="free-maneuver-reason__heading">
                  <span>YOUR CALL / 自分の根拠</span>
                  <strong>{getReasonLabel(review.declaredReason)}</strong>
                  <small>{getReasonVerdictText(review)}</small>
                </div>
                <ul aria-label={`${review.maneuverNumber}回目の${maneuverLabel}で確認した3つの材料`}>
                  {MANEUVER_REASON_OPTIONS.map((option) => {
                    const cue = review.tacticalCues[option.value];
                    return (
                      <li key={option.value} className={cue.supported ? "is-supported" : ""}>
                        <span>{cue.supported ? "根拠あり" : "要確認"}</span>
                        <strong>{option.label}</strong>
                        <small>{cue.observation}</small>
                      </li>
                    );
                  })}
                </ul>
              </div>
              <div className="trial-list" aria-label={`${review.maneuverNumber}回目の${maneuverLabel}を前後4秒で比較`}>
                {review.trials.map(trial => (
                  <button key={trial.offset} type="button"
                    onClick={() => trial.offset === 0 ? onJump(review.time)
                      : onCompare(`point-${review.time}-${trial.offset}`, Math.min(review.time, trial.maneuverTime))}>
                    <strong>{getTrialPositionLabel(review.time, trial.maneuverTime, trial.offset === 0)}・{trial.maneuverTime}秒</strong>
                    <span>{getMarkResultLabel(trial.markResult)} {trial.endTime}秒</span>
                    <small>終了時のマーク距離 {trial.markDistance.toFixed(1)}艇身 ／ 操作ロス {formatManeuverLoss(trial.maneuverLoss)}</small>
                    <b>{trial.offset === 0 ? "判断時点を見る" : "海図で比べる"} ↑</b>
                  </button>
                ))}
              </div>
              {review.trials.length < 3 && (
                <p className="free-maneuver-point__warning">開始前・終了時以降の操作や、操作間隔が4秒未満になる案は除外しています。</p>
              )}
              {review.secondsSincePrevious !== null && review.secondsSincePrevious <= 5 ? (
                <p className="free-maneuver-point__warning">回復直後の連続操作です。小さな振れを追い過ぎていないか確認します。</p>
              ) : null}

            </li>
          );
        })}
      </ol>
    </section>
  );
}

function OpponentDecisionReview({
  decision,
  maneuverLabel,
}: {
  decision: OpponentDecision;
  maneuverLabel: string;
}) {
  const canTackSafely = decision.action === "tack";
  const requiredSeconds = decision.maneuverRecoverySeconds + 1;
  const actionLabel = canTackSafely ? `先に${maneuverLabel}` : "下って回避";
  const marginLabel = decision.safetyMarginSeconds >= 0
    ? `+${decision.safetyMarginSeconds}秒`
    : `${decision.safetyMarginSeconds}秒`;
  const reason = canTackSafely
    ? `この教材の${maneuverLabel}回復${decision.maneuverRecoverySeconds}秒と安全余裕1秒を確保できます。相手はミート地点まで待たず、レイライン前で${maneuverLabel}します。`
    : `この教材で必要な${requiredSeconds}秒に足りません。ここで${maneuverLabel}すると、操作中も避ける余地がなくなるため、相手は下って後ろを通ります。`;

  return (
    <section className={`free-meet-check free-meet-check--${decision.action}`} aria-labelledby="free-meet-check-heading">
      <div className="section-kicker">MEET CHECK / 相手は何を見た？</div>
      <div className="free-meet-check__heading">
        <h3 id="free-meet-check-heading">{decision.secondsToMeeting}秒前に、{actionLabel}。</h3>
        <span>{decision.time}秒の判断</span>
      </div>
      <div className="free-meet-check__ruler" aria-label={`ミートまで${decision.secondsToMeeting}秒、タックに必要な時間${requiredSeconds}秒`}>
        <div>
          <small>予測したミート</small>
          <strong>あと{decision.secondsToMeeting}秒</strong>
        </div>
        <i aria-hidden="true">−</i>
        <div>
          <small>教材基準：回復{decision.maneuverRecoverySeconds}秒＋安全1秒</small>
          <strong>必要{requiredSeconds}秒</strong>
        </div>
        <b className={decision.safetyMarginSeconds >= 0 ? "is-safe" : "is-late"}>{marginLabel}</b>
      </div>
      <p>{reason}</p>
      <dl className="free-meet-check__facts">
        <div><dt>すれ違い予測</dt><dd>{decision.closestDistanceBoatLengths.toFixed(1)}艇身</dd></div>
        <div><dt>判断の順番</dt><dd>反対タック → 秒数 → 余地</dd></div>
      </dl>
      <div className="free-meet-check__question">
        <strong>自分なら何をコールする？</strong>
        <span>「ミートまで○秒、タックできる／もう下る」を声に出してからリプレイを進めます。</span>
      </div>
    </section>
  );
}

function FreeWindStrip({
  config,
  time,
  windAngles,
}: {
  config: FreeScenarioConfig;
  time: number;
  windAngles: number[];
}) {
  const angle = windAngles[time] ?? 0;
  const duration = Math.max(1, windAngles.length - 1);
  const caption = `風向の推移　0〜${time}秒`;
  const points = windAngles
    .map((value, index) => `${(index / duration) * 100},${24 - value * 1.05}`)
    .join(" ");
  return (
    <section className="free-wind-strip" aria-label="現在の海面設定と風向">
      <div className="free-wind-strip__live">
        <span className="free-wind-arrow" style={{ transform: `rotate(${angle}deg)` }} aria-hidden="true">↑</span>
        <span><small>現在の風</small><strong>{getShiftLabel(angle)}</strong></span>
      </div>
      <div className="free-wind-strip__graph">
        <span>{caption}</span>
        <svg viewBox="0 0 100 48" preserveAspectRatio="none" role="img" aria-label={caption}>
          <line x1="0" y1="24" x2="100" y2="24" />
          <polyline points={points} />
          <line className="free-wind-cursor" x1={(time / duration) * 100} y1="2" x2={(time / duration) * 100} y2="46" />
        </svg>
      </div>
      <dl className="free-wind-strip__facts">
        <div><dt>レグ</dt><dd>{config.leg === "upwind" ? "上り" : "下り"}</dd></div>
        <div><dt>風の変化</dt><dd>{getTempoLabel(config.windTempo)}</dd></div>
        <div><dt>開始時の艇間</dt><dd>{config.leverageBoatLengths}艇身</dd></div>
        <div><dt>相手</dt><dd>{getOpponentLabel(config.opponentMode)}</dd></div>
      </dl>
    </section>
  );
}

function ShiftDecisionBar({
  config,
  time,
  tack,
}: {
  config: FreeScenarioConfig;
  time: number;
  tack: "port" | "starboard";
}) {
  const snapshot = getWindDecisionSnapshot(config, time, tack);
  const trendLabel = snapshot.windTrend === "right"
    ? "右へ動く"
    : snapshot.windTrend === "left"
      ? "左へ動く"
      : "変化小";
  const stateLabel = snapshot.state === "neutral"
    ? "平均付近"
    : snapshot.state === "favored"
      ? config.leg === "upwind" ? "リフト側" : "風下へ向ける側"
      : config.leg === "upwind" ? "ヘダー側" : "横へ逃げる側";
  const call = tack === "port" ? "ポート" : "スターボード";
  const samples = Array.from({ length: Math.min(12, time) + 1 }, (_, i) => {
    const second = Math.max(0, time - 12) + i;
    return `${96 - 7.5 * (time - second)},${22 - getFreeWindAngle(second, config)}`;
  });
  return (
    <section className={`free-decision-bar is-${snapshot.state}`} aria-label="現在のタックまたはジャイブ判断" aria-live="polite">
      <span className="recent-wind">
        <small>直近の風向</small>
        <svg viewBox="0 0 100 44" role="img" aria-label={`${Math.max(0, time - 12)}秒から${time}秒の風向。上は右振れ、下は左振れ`}>
          <path d="M 0 22 H 100" stroke="currentColor" strokeDasharray="4 4" />
          <polyline points={samples.join(" ")} stroke="var(--suite-title)" strokeWidth="3" fill="none" />
          <circle cx="96" cy={22 - snapshot.windAngle} r="4" fill="var(--signal)" />
        </svg>
      </span>
      <span><small>風向・変化</small><strong>{getShiftLabel(snapshot.windAngle)}<br />{trendLabel}</strong></span>
      <span><small>風に対して</small><strong>{stateLabel}</strong></span>
      <span><small>艇の向き</small><strong>{call}</strong></span>
    </section>
  );
}

function ManeuverReasonPrompt({
  time,
  maneuverLabel,
  onChoose,
  onCancel,
}: {
  onCancel: () => void;
  time: number;
  maneuverLabel: string;
  onChoose: (reason: ManeuverReason) => void;
}) {
  return (
    <section className="free-reason-prompt" aria-labelledby="free-reason-prompt-heading" aria-live="polite">
      <div>
        <span>{time}秒で停止中</span>
        <strong id="free-reason-prompt-heading">何を優先して{maneuverLabel}する？</strong>
        <small>選んだ根拠は後で見直せます。</small>
      </div>
      <div className="free-reason-prompt__choices">
        {MANEUVER_REASON_OPTIONS.map((option) => (
          <button key={option.value} type="button" autoFocus={option.value === "wind"}
            onKeyDown={event => { if (event.repeat) event.preventDefault(); }}
            onClick={() => onChoose(option.value)}>
            <strong>{option.label}</strong>
            <small>{option.note}</small>
          </button>
        ))}
      </div>
      <button className="text-action" type="button" onClick={onCancel}>操作を取り消す</button>
    </section>
  );
}

function FreeSetup({
  config,
  plannedTime,
  loadedFromSharedLink,
  onChange,
  onPlanTimeChange,
  onStart,
}: {
  config: FreeScenarioConfig;
  plannedTime: number;
  loadedFromSharedLink: boolean;
  onChange: (config: FreeScenarioConfig) => void;
  onPlanTimeChange: (time: number) => void;
  onStart: () => void;
}) {
  const selectPreset = (preset: FreeDrillPreset) => {
    onChange({ ...preset.config });
  };

  return (
    <section className="setup-form" aria-labelledby="free-setup-heading">
      <details className="drill-picker">
        <summary>練習例から選ぶ（5場面）</summary>
        <DrillIndex config={config} onSelect={selectPreset} />
      </details>
      <h2 id="free-setup-heading">海面と作戦を決める</h2>

      <fieldset className="free-control-group">
        <legend>1　走るレグ</legend>
        <ChoiceButtons
          name="走るレグ"
          options={LEG_OPTIONS}
          value={config.leg}
          onChange={(leg) => onChange({ ...config, leg })}
        />
      </fieldset>

      <fieldset className="free-control-group">
        <legend>2　最大の風の振れ</legend>
        <div className="free-range-readout">
          <span>左18°</span>
          <output htmlFor="free-shift-angle">{getShiftLabel(config.shiftAngle)}</output>
          <span>右18°</span>
        </div>
        <input
          id="free-shift-angle"
          type="range"
          min="-18"
          max="18"
          step="1"
          value={config.shiftAngle}
          aria-label="最大の風の振れ"
          onChange={(event) => onChange({ ...config, shiftAngle: Number(event.target.value) })}
        />
      </fieldset>

      <fieldset className="free-control-group">
        <legend>3　風の変化速度</legend>
        <ChoiceButtons
          name="風の変化速度"
          options={WIND_TEMPOS}
          value={config.windTempo}
          onChange={(windTempo) => onChange({ ...config, windTempo })}
        />
      </fieldset>

      <fieldset className="free-control-group">
        <legend>4　風は何回動く？</legend>
        <ChoiceButtons
          name="その後の風"
          options={WIND_PATTERNS}
          value={config.windPattern}
          onChange={(windPattern) => onChange({ ...config, windPattern })}
        />
      </fieldset>

      <fieldset className="free-control-group">
        <legend>5　最初の横の距離</legend>
        <div className="free-range-readout">
          <span>近い</span>
          <output htmlFor="free-leverage">{config.leverageBoatLengths}艇身</output>
          <span>遠い</span>
        </div>
        <input
          id="free-leverage"
          type="range"
          min="2"
          max="22"
          step="1"
          value={config.leverageBoatLengths}
          aria-label="最初の横の距離"
          onChange={(event) => onChange({ ...config, leverageBoatLengths: Number(event.target.value) })}
        />
      </fieldset>

      <fieldset className="free-control-group">
        <legend>6　相手の動き</legend>
        <ChoiceButtons
          name="相手の動き"
          options={OPPONENT_MODES}
          value={config.opponentMode}
          onChange={(opponentMode) => onChange({ ...config, opponentMode })}
        />
        <p className="free-opponent-rule-note">
          「最適化」は教育モデル内で、4°以上の振れ、操作回復、レイライン、12秒先のミートを毎秒読みます。共通して、安全に返せる余裕がなければ下って後ろを通ります。実海面の唯一の正解ではありません。
        </p>
      </fieldset>

      <ManeuverPlan
        config={config}
        plannedTime={plannedTime}
        onChange={onPlanTimeChange}
      />

      <ShareScenario config={config} loadedFromSharedLink={loadedFromSharedLink} />

      <button type="button" className="secondary-action" onClick={onStart}>
        この設定で走る →
      </button>
    </section>
  );
}

interface ReferenceRun {
  id: string;
  label: string;
  legend?: string;
  replay: FreeScenarioReplay;
  calls?: ManeuverReasonCall[];
}

interface DecisionSelection {
  name: string;
  calls: ManeuverReasonCall[];
  call: ManeuverReasonCall;
}

function RunComparison({
  config, replay, reference, calls, onJump, onInspect, time,
}: {
  config: FreeScenarioConfig;
  replay: FreeScenarioReplay;
  reference: ReferenceRun;
  time: number;
  calls: ManeuverReasonCall[];
  onJump: (time: number) => void;
  onInspect: (selection: DecisionSelection) => void;
}) {
  const other = reference.replay;
  const end = Math.min(replay.endTime, other.endTime);
  const leads = useMemo(() => getRunLeads(config, replay, other), [config, replay, other]);
  const widest = leads.reduce((best, value, i) => Math.abs(value) > Math.abs(leads[best]) ? i : best, 0);
  const peak = Math.abs(leads[widest]);
  const x = (second: number) => 6 + second / end * 288;
  const y = (second: number) => 42 - 35 * leads[second] / Math.max(peak, 0.1);
  const arrival = replay.markResult === "reached" && other.markResult === "reached"
    ? replay.endTime - other.endTime : null;
  const rows = [
    { name: "今回", run: replay, reasons: calls },
    { name: reference.label, run: other, reasons: reference.calls },
  ];
  return (
    <section className="run-comparison" aria-label="同条件の2走の記録">
      <h3>同じ時刻の自艇を比べる</h3>
      <p className="run-conditions">共通条件　{describeConditions(config)}</p>
      <p>{reference.calls ? reference.label : `仮想走「${reference.label}」`}との前後差を、風に直交する破線で読みます。</p>
      <div className="lead-chart">
        <span>＋ 今回が前</span><span>− 比較走が前</span>
        <svg viewBox="0 0 300 84" role="img" aria-label={`0秒から${end}秒の前後差。最後は${formatBoatDifference(leads[end])}`}>
          <path d="M 6 42 H 294" stroke="currentColor" strokeDasharray="4 3" />
          <polyline points={leads.map((_, second) => `${x(second)},${y(second)}`).join(" ")}
            stroke="var(--suite-title)" strokeWidth="2.5" fill="none" />
          {time <= end && <>
            <line x1={x(time)} x2={x(time)} y1="0" y2="84" stroke="var(--signal)" />
            <circle cx={x(time)} cy={y(time)} r="4" fill="var(--signal)" />
          </>}
        </svg>
        <span>0秒</span><span>{end}秒</span>
      </div>
      {peak >= 0.05 ? <button type="button" onClick={() => onJump(widest)}>
        差が最大の{widest}秒へ（{formatBoatDifference(leads[widest])}）
      </button> : <p>この区間の前後差は0.1艇身未満です。</p>}
      {widest !== end && <button type="button" onClick={() => onJump(end)}>
        共通の最終時刻へ（{end}秒）
      </button>}
      <table className="finish-table">
        <caption>終了時の記録</caption>
        <thead><tr><th>走り</th><th>マーク</th><th>終了</th><th>操作ロス</th></tr></thead>
        <tbody>{rows.map(({ name, run }) => (
          <tr key={name}>
            <th scope="row">{name}</th><td>{getMarkResultLabel(run.markResult)}</td>
            <td>{run.endTime}秒</td><td>{formatManeuverLoss(run.userManeuverLoss)}</td>
          </tr>
        ))}</tbody>
      </table>
      <p>{arrival === null ? "両方が到達したときだけ、到達時間を比べます。"
        : arrival === 0 ? "マーク到達は同時です。"
          : `マーク到達は今回が${Math.abs(arrival)}秒${arrival < 0 ? "早い" : "遅い"}です。`}</p>
      {rows.map(({ name, run, reasons }) => (
        <div className="run-comparison__row" key={name}>
          <strong>{name}　<small>終了時のマーク距離 {run.markDistance.toFixed(1)}艇身</small></strong>
          <div>
            {run.userManeuverTimes.length === 0 ? "操作なし" : reasons ? reasons.map(call => {
              const label = `${call.time}秒・${getReasonLabel(call.reason)}`;
              return (
                <button type="button" key={call.time} aria-label={`${name}の${label}の操作直前を見る`}
                  onClick={() => onInspect({ name, calls: reasons, call })}>{label}</button>
              );
            }) : run.userManeuverTimes.map(second => (
              <button type="button" key={second} disabled={second > replay.endTime}
                onClick={() => onJump(second)}>{second}秒</button>
            ))}
          </div>
        </div>
      ))}
      <p>秒数と根拠を選ぶと、その走りの操作直前に戻れます。</p>
    </section>
  );
}

export function FreeSimulation({ onBack, launch }: { onBack: () => void; launch?: Launch }) {
  const restored = launch?.review;
  const [view] = useState(() => restored && readReplayView(restored));
  const [baselineRun, setBaselineRun] = useState<PracticeAttempt>();
  // Lazy initialization keeps shared-link parsing to the component's initial setup.
  // Source: https://react.dev/reference/react/useState#avoiding-recreating-the-initial-state
  const [initialSetup] = useState<InitialFreeSetup>(() => launch
    ? { config: launch.config, loadedFromSharedLink: false } : readInitialFreeSetup());
  const [phase, setPhase] = useState<FreePhase>(restored ? "replay" : "setup");
  const [draftConfig, setDraftConfig] = useState<FreeScenarioConfig>(initialSetup.config);
  const [activeConfig, setActiveConfig] = useState<FreeScenarioConfig>(initialSetup.config);
  const [draftPlannedTime, setDraftPlannedTime] = useState(() =>
    restored?.plannedTime ?? DEFAULT_PLAN_TIME
  );
  const [activePlannedTime, setActivePlannedTime] = useState(() =>
    restored?.plannedTime ?? DEFAULT_PLAN_TIME
  );
  usePauseOnLeave(useCallback(() => {
    setIsPaused(true);
    setResumeAfterReason(false);
    setIsReplayPlaying(false);
  }, []));
  const [time, setTime] = useState(view?.time ?? restored?.replay.endTime ?? 0);
  const [isPaused, setIsPaused] = useState(false);
  const [liveSpeed, setLiveSpeed] = useState(1);
  const [isReplayPlaying, setIsReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(1);
  const [userManeuverTimes, setUserManeuverTimes] = useState<number[]>(() => restored?.calls.map(call => call.time) ?? []);
  const [maneuverReasonCalls, setManeuverReasonCalls] = useState<ManeuverReasonCall[]>(restored?.calls ?? []);
  const [reasonPromptTime, setReasonPromptTime] = useState<number | null>(null);
  const [resumeAfterReason, setResumeAfterReason] = useState(false);
  const [referenceId, setReferenceId] = useState<string | null>(view?.referenceId ?? null);
  const [inspection, setInspection] = useState<DecisionSelection | null>(null);
  const [historySaved, setHistorySaved] = useState(true);
  const [practiceHistory, setPracticeHistory] = useState<PracticeHistory>(() => restored?.history ?? readPracticeHistory());
  const [runId, setRunId] = useState(0);
  const courseRef = useRef<HTMLDivElement>(null);
  const lastPress = useRef<{ x: number; y: number; time: number } | null>(null);
  const pauseButton = useRef<HTMLButtonElement>(null);
  const tackButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (phase === "playing") courseRef.current?.scrollIntoView({ block: "start" });
  }, [phase, runId]);
  const recordedRunId = useRef<number | null>(restored ? 0 : null);
  const reopened = restored && runId === 0;
  const replay = useMemo(
    () => runFreeScenario(activeConfig, userManeuverTimes),
    [activeConfig, userManeuverTimes],
  );
  const setupReplay = useMemo(() => runFreeScenario(draftConfig, []), [draftConfig]);
  const baseline = useMemo(() => runFreeScenario(activeConfig, []), [activeConfig]);
  const maneuverReviews = useMemo(
    () => phase === "replay" ? analyzeManeuverPoints(activeConfig, userManeuverTimes, maneuverReasonCalls) : [],
    [activeConfig, maneuverReasonCalls, userManeuverTimes, phase],
  );
  const winningRouteAnalysis = useMemo(
    () => phase === "replay" ? analyzeWinningRoute(activeConfig, userManeuverTimes) : null,
    [activeConfig, phase, userManeuverTimes],
  );
  const shiftTimingAnalysis = useMemo(
    () => phase === "replay" && activeConfig.shiftAngle !== 0 ? analyzeShiftTimingChoice(activeConfig) : null,
    [activeConfig, phase],
  );
  const winningRouteReplay = useMemo(() => {
    if (!winningRouteAnalysis
      || winningRouteAnalysis.status === "already-winning"
      || schedulesMatch(
        winningRouteAnalysis.current.maneuverTimes,
        winningRouteAnalysis.recommended.maneuverTimes,
      )) return null;
    return runFreeScenario(activeConfig, winningRouteAnalysis.recommended.maneuverTimes);
  }, [activeConfig, winningRouteAnalysis]);
  const practiceRecommendation = useMemo(
    () => getPracticeRecommendation(practiceHistory),
    [practiceHistory],
  );
  const previousRuns = useMemo(() => {
    const last = practiceHistory.attempts.at(-1);
    return phase === "replay" && last && isSamePracticeConfig(last.config, activeConfig)
      ? getComparableRuns(practiceHistory) : [];
  }, [phase, practiceHistory, activeConfig]);
  const references = useMemo<ReferenceRun[]>(() => {
    if (phase !== "replay") return [];
    const options: ReferenceRun[] = previousRuns.map(({ runsAgo, replay, calls }) => ({
      id: `past-${runsAgo}`, label: `${runsAgo}走前`, replay, calls,
    }));
    for (const point of maneuverReviews) {
      for (const trial of point.trials) {
        if (trial.offset === 0) continue;
        options.push({
          id: `point-${point.time}-${trial.offset}`,
          label: `${point.maneuverNumber}回目を4秒${trial.offset < 0 ? "早く" : "遅く"}`,
          legend: `仮想${trial.maneuverTime}秒（今回${point.time}秒）`,
          replay: runFreeScenario(activeConfig, trial.maneuverTimes),
        });
      }
    }
    if (userManeuverTimes.length) options.push({ id: "hold", label: "操作なし", replay: baseline });
    if (winningRouteReplay) options.push({ id: "example", label: "操作例", replay: winningRouteReplay });
    return options;
  }, [phase, previousRuns, maneuverReviews, activeConfig, userManeuverTimes, baseline, winningRouteReplay]);
  // Only a fresh run without a chosen baseline may default to the latest match.
  const reference = referenceId === null ? references[0] : references.find(option => option.id === referenceId);
  const unavailable = referenceId !== null && referenceId !== "none" && !reference;
  const lastView = useRef<Parameters<typeof saveReplayView>[0] | null>(null);
  useEffect(() => {
    if (phase === "replay") {
      lastView.current = { history: practiceHistory, time, referenceId: referenceId ?? reference?.id ?? "none" };
    }
  }, [phase, practiceHistory, time, referenceId, reference]);
  useEffect(() => {
    if (phase !== "replay") return;
    const save = () => { if (lastView.current) saveReplayView(lastView.current); };
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [phase]);
  const comparisons: CourseComparison[] = reference && time <= reference.replay.endTime
    ? [{ replay: reference.replay, variant: "reference", label: reference.legend ?? reference.label }] : [];
  const difference = reference && compareRunsAt(activeConfig, replay, reference.replay, time);
  const decision = maneuverReviews.find(point => point.time === time);
  const referenceCalls = reference?.calls;
  const referenceCall = referenceCalls?.find(call => call.time === time);
  const sliderRef = useRef<HTMLInputElement>(null);
  const inspectionHeading = useRef<HTMLHeadingElement>(null);
  const inspect = (selection: DecisionSelection) => {
    setIsReplayPlaying(false);
    setInspection(selection);
    // The selected run may outlast the other. Only clamp the shared playhead.
    setTime(Math.min(selection.call.time, replay.endTime, reference?.replay.endTime ?? Infinity));
  };
  useEffect(() => {
    if (phase !== "replay") return;
    courseRef.current?.scrollIntoView({ block: "start" });
    (inspection ? inspectionHeading : sliderRef).current?.focus({ preventScroll: true });
  }, [phase, inspection]);
  const jump = (second: number) => {
    setIsReplayPlaying(false);
    setTime(Math.min(second, replay.endTime));
    courseRef.current?.scrollIntoView({ block: "start" });
    sliderRef.current?.focus({ preventScroll: true });
  };
  const compare = (id: string, second: number) => {
    setReferenceId(id);
    jump(second);
  };

  useEffect(() => {
    if (phase !== "playing" || isPaused) return;
    if (time >= replay.endTime) {
      setPhase("replay");
      return;
    }
    const timer = window.setTimeout(() => setTime((current) => current + 1), 1000 / liveSpeed);
    return () => window.clearTimeout(timer);
  }, [isPaused, liveSpeed, phase, replay.endTime, time, runId]);

  useEffect(() => {
    if (phase !== "replay" || !isReplayPlaying) return;
    if (time >= replay.endTime) {
      setIsReplayPlaying(false);
      return;
    }
    const timer = window.setTimeout(
      () => setTime((current) => Math.min(replay.endTime, current + 1)),
      1000 / replaySpeed,
    );
    return () => window.clearTimeout(timer);
  }, [isReplayPlaying, phase, replay.endTime, replaySpeed, time]);

  useEffect(() => {
    if (phase !== "replay" || recordedRunId.current === runId) return;
    recordedRunId.current = runId;
    const attempt = createPracticeAttempt(activeConfig, maneuverReviews, replay);
    if (attempt.log) attempt.log.plannedTime = activePlannedTime;
    // Freeze the comparison list for this replay, including its "n runs ago"
    // labels. Incorporate other tabs at the next commit, never mid-inspection.
    const latest = historySaved ? readPracticeHistory(practiceHistory) : practiceHistory;
    const nextHistory = recordPracticeAttempt(latest, attempt);
    setPracticeHistory(nextHistory);
    if (baselineRun && isSamePracticeConfig(baselineRun.config, activeConfig)) {
      const runsAgo = findComparisonRun(nextHistory, baselineRun);
      setReferenceId(runsAgo === null ? "unavailable" : `past-${runsAgo}`);
    }
    setBaselineRun(undefined);
    // localStorage is used only as an on-device practice log. Browsers may deny
    // storage, so the current session continues even when persistence fails.
    // Source: https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage
    try {
      window.localStorage.setItem(PRACTICE_HISTORY_STORAGE_KEY, JSON.stringify(nextHistory));
      setHistorySaved(true);
    } catch {
      setHistorySaved(false);
    }
  }, [activeConfig, activePlannedTime, baselineRun, historySaved, maneuverReviews, phase, practiceHistory, replay, runId]);

  const start = (config = draftConfig, plannedTime = draftPlannedTime) => {
    setRunId((id) => id + 1);
    recordedRunId.current = null;
    setReferenceId(null);
    setInspection(null);
    lastPress.current = null;
    setActiveConfig({ ...config });
    setActivePlannedTime(plannedTime);
    setTime(0);
    setUserManeuverTimes([]);
    setManeuverReasonCalls([]);
    setReasonPromptTime(null);
    setResumeAfterReason(false);
    setIsPaused(false);
    setIsReplayPlaying(false);
    setPhase("playing");
  };

  const requestManeuver = () => {
    if (!canManeuver || reasonPromptTime !== null) return;
    setReasonPromptTime(time);
    setResumeAfterReason(!isPaused);
    setIsPaused(true);
  };

  const maneuverWithReason = (reason: ManeuverReason) => {
    if (!canManeuver || reasonPromptTime === null) return;
    // React state arrays are replaced rather than mutated so rapid consecutive
    // calls retain both the maneuver time and its declared reason.
    // Source: https://react.dev/learn/updating-arrays-in-state
    setUserManeuverTimes((current) => [...current, reasonPromptTime]);
    setManeuverReasonCalls((current) => [...current, { time: reasonPromptTime, reason }]);
    setReasonPromptTime(null);
    if (resumeAfterReason) setIsPaused(false);
    setResumeAfterReason(false);
  };

  const changeConditions = (config: FreeScenarioConfig, source?: PracticeAttempt) => {
    setBaselineRun(source ?? (phase === "playing" ? baselineRun : undefined));
    setDraftConfig(config);
    setDraftPlannedTime(isSamePracticeConfig(config, activeConfig)
      ? activePlannedTime : DEFAULT_PLAN_TIME);
    setTime(0);
    setUserManeuverTimes([]);
    setManeuverReasonCalls([]);
    setResumeAfterReason(false);
    setIsPaused(false);
    setReasonPromptTime(null);
    setIsReplayPlaying(false);
    setPhase("setup");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const startRecommendedPractice = () => {
    if (!practiceRecommendation) return;
    const nextConfig = practiceRecommendation.config;
    const nextPlannedTime = isSamePracticeConfig(nextConfig, activeConfig)
      ? activePlannedTime
      : DEFAULT_PLAN_TIME;
    setDraftConfig(nextConfig);
    setDraftPlannedTime(nextPlannedTime);
    start(nextConfig, nextPlannedTime);
  };

  const startShiftTimingPractice = (plannedTime: number) => {
    setDraftConfig(activeConfig);
    setDraftPlannedTime(plannedTime);
    start(activeConfig, plannedTime);
  };

  const displayConfig = phase === "setup" ? draftConfig : activeConfig;
  const displayReplay = phase === "setup" ? setupReplay : replay;
  const displayTime = inspection?.call.time ?? (phase === "setup" ? 0 : time);
  // On a decision second show the same scene that was paused for the call.
  const observed = useMemo(() => {
    if (inspection) return getDecisionScene(activeConfig, inspection.calls.map(c => c.time), inspection.call.time);
    return decision ? getDecisionScene(activeConfig, userManeuverTimes, decision.time) : displayReplay;
  }, [inspection, decision, activeConfig, userManeuverTimes, displayReplay]);
  const currentFrame = observed.frames[displayTime];
  const gain = currentFrame.relativeGain / BOAT_LENGTH_PX;
  const maneuverLabel = activeConfig.leg === "upwind" ? "タック" : "ジャイブ";
  const lastManeuverTime = userManeuverTimes.at(-1);
  const canManeuver = phase === "playing" && time < replay.endTime && canManeuverAt(time, lastManeuverTime);
  const windAngles = observed.frames.slice(0, displayTime + 1).map(frame => frame.windAngle);
  const opponentIsAvoiding = observed.events.some((event) =>
    event.kind === "avoid" && displayTime >= event.time && displayTime <= event.time + 2
  );
  const opponentTackedAtMeeting = observed.events.some((event) =>
    event.kind === "opponent-tack"
      && event.label.includes("ミート前")
      && displayTime === event.time
  );
  const currentOpponentDecision = observed.opponentDecisions.find((decision) =>
    displayTime >= decision.time
      && displayTime <= decision.time + (decision.action === "duck" ? 2 : 0)
  );
  const replayOpponentDecision = [...observed.opponentDecisions]
    .reverse()
    .find((decision) => decision.time <= time);
  const meetingForecast = observed.opponentDecisions.find((decision) =>
    decision.time === displayTime
  );
  const currentExplanation = getExplanation(
    displayTime,
    displayConfig,
    gain,
    observed.userManeuverTimes.filter(t => t <= displayTime).length,
    opponentIsAvoiding,
    opponentTackedAtMeeting,
    currentOpponentDecision,
    currentFrame.blanket,
  );
  const toggleReplay = () => {
    if (isReplayPlaying) {
      setIsReplayPlaying(false);
      return;
    }
    if (time >= replay.endTime) setTime(0);
    setIsReplayPlaying(true);
  };
  const stepReplay = (offset: number) => {
    setIsReplayPlaying(false);
    setTime((current) => Math.min(replay.endTime, Math.max(0, current + offset)));
  };

  return (
    <div className={`free-simulation free-simulation--${phase}`}>
      <div className={phase === "setup" ? "free-workspace free-setup" : "free-workspace"}>
        <div className="free-workspace__course" ref={courseRef}>
          {phase === "setup" ? (
            <div className="setup-heading">
              <div className="section-kicker">SHIFT LAB　／　スタート位置</div>
              <h1>{displayConfig.leg === "upwind" ? "上りのタック" : "下りのジャイブ"}</h1>
            </div>
          ) : !inspection && (
            <div className="run-header">
              <h1>{phase === "playing" ? isPaused ? "一時停止" : "操船中" : reopened ? "直近の走り" : reference ? "航跡比較" : "振り返り"}
                <span>{displayConfig.leg === "upwind" ? "上り" : "下り"}</span>
              </h1>
              {phase === "replay" && (
                <label className="compare-picker">
                  比較する航跡
                  <select value={reference?.id ?? "none"} onChange={event => {
                    const id = event.target.value;
                    const other = references.find(item => item.id === id);
                    setReferenceId(id);
                    setIsReplayPlaying(false);
                    if (other) setTime(Math.min(time, other.replay.endTime));
                  }}>
                    <option value="none">今回だけを見る</option>
                    {references.map(option => (
                      <option key={option.id} value={option.id}>{!option.calls && "仮想走・"}{option.label}{option.calls &&
                        (option.calls.length ? `（初回${option.calls[0].time}秒）` : "（操作なし）")}</option>
                    ))}
                  </select>
                </label>
              )}
              {phase === "playing" ? (
                <>
                  <div className="play-clock"><strong>{time}</strong><span>秒</span></div>
                  <div className="free-live-speed" role="group" aria-label="シミュレーションの進行速度">
                    <span>進行速度</span>
                    {[1, 2, 4].map((speed) => (
                      <button
                        key={speed}
                        type="button"
                        className={liveSpeed === speed ? "is-active" : ""}
                        aria-pressed={liveSpeed === speed}
                        onClick={() => setLiveSpeed(speed)}
                      >
                        {speed}×
                      </button>
                    ))}
                  </div>
                </>
              ) : <strong>{displayTime}秒 <small> / {replay.endTime}秒</small></strong>}
            </div>
          )}
          {inspection && (
            <h2 className="decision-caption" ref={inspectionHeading} tabIndex={-1}>
              <span>{inspection.name}　{displayTime}秒・{maneuverLabel}直前</span>
              <span>根拠「{getReasonLabel(inspection.call.reason)}」</span>
            </h2>
          )}
          {phase !== "setup" ? (
            <ShiftDecisionBar config={displayConfig} time={displayTime} tack={currentFrame.user.tack} />
          ) : null}
          <CourseBoard
            frame={currentFrame}
            replay={observed}
            comparisons={inspection ? [] : comparisons}
            leg={displayConfig.leg}
            meetingForecast={meetingForecast ? {
              point: meetingForecast.meetingPoint,
              seconds: meetingForecast.secondsToMeeting,
            } : undefined}
          />

          {phase === "setup" && (
            <div className="launch-settings">
              <p>{describeConditions(draftConfig)}</p>
              <div>初回の予定 <strong>{draftPlannedTime}秒</strong>　／　操作は4秒間隔</div>
              <button type="button" className="primary-action" onClick={() => start()}>
                この条件でシミュレーションを始める <span aria-hidden="true">→</span>
              </button>
            </div>
          )}
          {inspection && (
            <button className="secondary-action inspection-return" type="button" onClick={() => setInspection(null)}>
              {reference ? "航跡を重ねて比較に戻る" : "リプレイに戻る"}
            </button>
          )}
          {phase === "replay" && !inspection && (
            <div className="chart-controls">
              {reference && (
                <div className="chart-delta">
                  {difference ? <>
                    <strong>{time}秒　{Math.abs(difference.lead) < 0.05 ? "自艇同士の前後差なし"
                      : `今回の艇が${Math.abs(difference.lead).toFixed(1)}艇身${difference.lead > 0 ? "前" : "後ろ"}`}</strong>
                    <span>操作ロス　今回 {formatManeuverLoss(difference.loss)} ／ 比較 {formatManeuverLoss(difference.referenceLoss)}</span>
                  </> : (
                    <button type="button" onClick={() => jump(reference.replay.endTime)}>
                      比較走は{reference.replay.endTime}秒で終了。そこまで戻る
                    </button>
                  )}
                </div>
              )}
              <input
                ref={sliderRef}
                className="timeline-slider"
                type="range"
                min="0"
                max={replay.endTime}
                step="1"
                value={time}
                aria-label="SHIFT LABのリプレイ時刻"
                onChange={(event) => {
                  setIsReplayPlaying(false);
                  setTime(Number(event.target.value));
                }}
              />
              <ReplayTransport
                time={time}
                endTime={replay.endTime}
                isPlaying={isReplayPlaying}
                speed={replaySpeed}
                onToggle={toggleReplay}
                onStep={stepReplay}
                onSpeedChange={setReplaySpeed}
              />
              {(decision || referenceCall) && (
                <p className="decision-caption">
                  {time}秒の判断　{decision ? `今回の操作直前「${getReasonLabel(decision.declaredReason)}」` : "今回は維持"}
                  {referenceCall && referenceCalls && reference && (
                    <button type="button" onClick={() => inspect({
                      name: reference.label, calls: referenceCalls, call: referenceCall,
                    })}>{reference.label}の「{getReasonLabel(referenceCall.reason)}」直前を見る</button>
                  )}
                </p>
              )}
            </div>
          )}

          {phase === "playing" ? (
            <div className="action-dock free-action-dock" onClickCapture={event => {
              // A second tap can hit a reason button that replaced the tack
              // button under the pointer. Keyboard activations have detail 0.
              if (!event.detail) return;
              const last = lastPress.current;
              if (last && event.timeStamp - last.time < 500
                && Math.hypot(event.clientX - last.x, event.clientY - last.y) < 24) {
                event.stopPropagation();
                return;
              }
              lastPress.current = event.target instanceof Element
                && event.target.closest(".tack-action, .free-reason-prompt")
                ? { x: event.clientX, y: event.clientY, time: event.timeStamp } : null;
            }}>
              {reasonPromptTime !== null ? (
                <ManeuverReasonPrompt
                  time={reasonPromptTime}
                  maneuverLabel={maneuverLabel}
                  onChoose={reason => {
                    maneuverWithReason(reason);
                    requestAnimationFrame(() => pauseButton.current?.focus({ preventScroll: true }));
                  }}
                  onCancel={() => {
                    setReasonPromptTime(null);
                    setIsPaused(!resumeAfterReason);
                    requestAnimationFrame(() => tackButton.current?.focus({ preventScroll: true }));
                    setResumeAfterReason(false);
                  }}
                />
              ) : null}
              {reasonPromptTime === null && (
                <p className="sailing-prompt">{currentExplanation}</p>
              )}
              <button type="button" ref={pauseButton} className="pause-action" onClick={() => setIsPaused((current) => !current)} disabled={reasonPromptTime !== null}>
                {isPaused ? "再開" : "一時停止"}
              </button>
              <button type="button" ref={tackButton} className="tack-action" onClick={requestManeuver} disabled={!canManeuver || reasonPromptTime !== null}>
                <span>今、{maneuverLabel}</span>
                <small>{!canManeuver && lastManeuverTime !== undefined
                  ? `あと${Math.max(0, lastManeuverTime + MANEUVER_INTERVAL - time)}秒で操作可` : "根拠をコール → 実行"}</small>
              </button>
              <button type="button" className="text-action" onClick={() => changeConditions(activeConfig)}>中止して条件を変える</button>
            </div>
          ) : null}
        </div>

        <aside className="free-workspace__controls">
          {phase === "setup" ? (
            <FreeSetup
              config={draftConfig}
              plannedTime={draftPlannedTime}
              loadedFromSharedLink={initialSetup.loadedFromSharedLink && isSamePracticeConfig(draftConfig, initialSetup.config)}
              onChange={setDraftConfig}
              onPlanTimeChange={setDraftPlannedTime}
              onStart={() => start()}
            />
          ) : null}

          {phase !== "setup" && (
            <FreeWindStrip config={displayConfig} time={displayTime} windAngles={windAngles} />
          )}
          {phase === "playing" || inspection ? (
            <section className="free-watch" aria-labelledby="free-watch-heading">
              <h2 id="free-watch-heading">{inspection ? "何を見て、ここで返した？" : "自艇と相手の状態"}</h2>

              <dl className="free-live-data">
                <div><dt>相手との差</dt><dd>{formatBoatDifference(gain)}</dd></div>
                <div><dt>現在の横距離</dt><dd>{(currentFrame.leverage / BOAT_LENGTH_PX).toFixed(1)}艇身</dd></div>
                <div><dt>操作回数</dt><dd>{observed.userManeuverTimes.length}回</dd></div>
                <div><dt>相手の状態</dt><dd>{opponentTackedAtMeeting ? `ミート前に${maneuverLabel}` : opponentIsAvoiding ? "ベア中" : `${observed.opponentManeuverTimes.filter(t => t <= displayTime).length}回操作`}</dd></div>
                <div><dt>空気</dt><dd>{currentFrame.blanket?.affected === "user" ? `影で−${Math.round((1 - currentFrame.blanket.speedMultiplier) * 100)}%` : currentFrame.blanket?.affected === "opponent" ? `相手を−${Math.round((1 - currentFrame.blanket.speedMultiplier) * 100)}%` : "クリーン"}</dd></div>
                <div><dt>基準艇速との比</dt><dd>{Math.round(currentFrame.user.speed / (activeConfig.leg === "upwind" ? 8.4 : 7.2) * 100)}%</dd></div>
                {!inspection && <>
                  <div><dt>最初の予定</dt><dd>{activePlannedTime}秒</dd></div>
                  <div><dt>最初の実行</dt><dd>{userManeuverTimes[0] === undefined ? "まだ" : `${userManeuverTimes[0]}秒`}</dd></div>
                </>}
              </dl>
              {!inspection && (
                <button type="button" className="secondary-action free-reset-action" onClick={() => start(activeConfig, activePlannedTime)}>
                  同じ条件で最初から
                </button>
              )}
            </section>
          ) : null}

          {phase === "replay" && !inspection ? (
            <section className="free-replay" aria-labelledby="free-replay-heading">
              <h2 id="free-replay-heading" className="visually-hidden">操作の結果を確認する</h2>
              {unavailable && <p role="status">選んだ記録を再現できないため、今回だけを表示しています。</p>}
              <div className={`free-mark-result free-mark-result--${replay.markResult}`}>
                <span>今回の結果</span>
                <strong>
                  {replay.markResult === "reached"
                    ? `${activeConfig.leg === "upwind" ? "風上" : "風下"}マークに到達`
                    : replay.markResult === "missed"
                      ? "マークを外して通過"
                      : "制限時間で終了"}
                </strong>
                <small>{replay.endTime}秒　｜　マークとの距離 {replay.markDistance.toFixed(1)}艇身</small>
              </div>
              {!historySaved && <p role="status">端末に保存できません。この画面では続けて比較できます。</p>}
              {reference && <RunComparison time={time} config={activeConfig} replay={replay} reference={reference}
                calls={maneuverReasonCalls} onJump={jump} onInspect={inspect} />}
              {userManeuverTimes.length === 0 && (
                <p className="run-note">今回は操作なし。次は風か艇の位置を合図に、同じ条件で一度返してみよう。</p>
              )}
              <button type="button" className="secondary-action free-reset-action" onClick={() => start(activeConfig, activePlannedTime)}>
                同じ条件で最初から
              </button>
              <PracticeProgress
                saved={historySaved}
                history={practiceHistory}
                comparable={previousRuns}
                selectedId={reference?.id}
                onCompare={compare}
                onRestore={attempt => changeConditions(attempt.config, attempt)}
                recommendation={practiceRecommendation}
                onStartNext={startRecommendedPractice}
              />
              <div className="free-replay-actions">
                <button type="button" className="secondary-action" onClick={() => changeConditions(activeConfig)}>条件を変える</button>
                <button type="button" className="text-action" onClick={onBack}>コース一覧へ</button>
              </div>
              <ManeuverPointLab reviews={maneuverReviews} leg={activeConfig.leg}
                maneuverLabel={maneuverLabel} onCompare={compare} onJump={second => {
                  const call = maneuverReasonCalls.find(c => c.time === second);
                  if (call) inspect({ name: "今回", calls: maneuverReasonCalls, call });
                }} />

              <details className="analysis-detail">
                <summary>操作例・予定と実行・風の影を詳しく見る</summary>
                {winningRouteAnalysis ? (
                  <WinningRouteFeedback
                    analysis={winningRouteAnalysis}
                    config={activeConfig}
                    maneuverLabel={maneuverLabel}
                    onJump={second => compare(winningRouteReplay ? "example" : "none", second)}
                  />
                ) : null}

                <BlanketReview replay={replay} />

                {(!reopened || restored.plannedTime !== undefined) && <PlanReview
                  plannedTime={activePlannedTime}
                  maneuverTimes={userManeuverTimes}
                  maneuverLabel={maneuverLabel}
                />}

                {shiftTimingAnalysis ? (
                  <ShiftTimingComparison
                    analysis={shiftTimingAnalysis}
                    maneuverLabel={maneuverLabel}
                    actualTime={userManeuverTimes[0]}
                    onPractice={startShiftTimingPractice}
                  />
                ) : null}

                <div className="event-strip" aria-label="重要な出来事">
                  {replay.events.map((event, index) => (
                    <button
                      key={`${event.kind}-${event.time}-${index}`}
                      type="button"
                      className={time === event.time ? "event-chip event-chip--active" : "event-chip"}
                      onClick={() => jump(event.time)}
                    >
                      <span>{event.time}秒</span>{event.label}
                    </button>
                  ))}
                </div>
                {replayOpponentDecision ? (
                  <OpponentDecisionReview
                    decision={replayOpponentDecision}
                    maneuverLabel={maneuverLabel}
                  />
                ) : null}
                <dl className="free-live-data free-live-data--replay">
                  <div><dt>現在の差</dt><dd>{formatBoatDifference(gain)}</dd></div>
                  <div><dt>最も有利</dt><dd>{formatBoatDifference(replay.maxRelativeGain)}</dd></div>
                  <div><dt>最も不利</dt><dd>{formatBoatDifference(replay.minRelativeGain)}</dd></div>
                  <div><dt>{maneuverLabel}の艇速ロス</dt><dd>{formatManeuverLoss(replay.userManeuverLoss)}</dd></div>
                  <div><dt>自艇のブランケット損失</dt><dd>{formatManeuverLoss(replay.userBlanketLoss)}</dd></div>
                  <div><dt>相手のブランケット損失</dt><dd>{formatManeuverLoss(replay.opponentBlanketLoss)}</dd></div>
                </dl>
                <div className="coach-note free-coach-note">
                  <span className="coach-note__tape">この時点</span>
                  <p>{currentExplanation}</p>
                </div>
              </details>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
