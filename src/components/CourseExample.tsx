import { useMemo, useState } from "react";
import { compareRunsAt, DEFAULT_FREE_CONFIG, runFreeScenario, type CourseLeg } from "../domain/freeSimulation";
import { CourseBoard } from "./CourseBoard";

// A separate, completed example. No samples, calls or plans from it enter the practice log.
export function CourseExample({ leg }: { leg: CourseLeg }) {
  const [second, setSecond] = useState(42);
  const [overlay, setOverlay] = useState(false);
  const { config, run, later } = useMemo(() => {
    const config = { ...DEFAULT_FREE_CONFIG, leg, windTempo: "slow" as const,
      windPattern: "return-past" as const, shiftAngle: leg === "upwind" ? 13 : -13, leverageBoatLengths: 16 };
    return { config, run: runFreeScenario(config, [12, 29]), later: runFreeScenario(config, [16, 29]) };
  }, [leg]);
  const frame = run.frames[second];
  const angle = frame.windAngle;
  const lead = compareRunsAt(config, run, later, second)!.lead;
  const action = leg === "upwind" ? "タック" : "ジャイブ";
  return (
    <figure className="example">
      <figcaption>
        <strong>航跡の見本 <span>／ {second}秒</span></strong>
        <span>風向　{!angle ? "中央" : (angle > 0 ? "右" : "左") + Math.abs(angle).toFixed(1) + "°"}</span>
      </figcaption>
      <CourseBoard leg={leg} frame={frame} replay={run}
        comparisons={overlay ? [{ variant: "reference", label: "初回を4秒遅く", replay: later }] : []} />
      <div className="example-scrub">
        <span>0秒</span>
        <input type="range" value={second} min={0} max={45} step={1} aria-label="見本を再生する時刻"
          aria-valuetext={`${second}秒`} onChange={e => setSecond(Number(e.target.value))} />
        <span>45秒</span>
      </div>
      <div className="example-compare">
        <button type="button" aria-pressed={overlay} onClick={() => setOverlay(!overlay)}>
          {overlay ? "比較を外す" : "4秒ずらして比較"}
        </button>
        <span aria-live="polite">{overlay
          ? Math.abs(lead) < .05 ? "自艇同士の前後差なし"
            : `自艇が${Math.abs(lead).toFixed(1)}艇身${lead > 0 ? "前" : "後ろ"}`
          : second < 12 ? "まだ操作なし" : `${second < 29 ? "12秒" : "12秒と29秒"}に${action}`}</span>
      </div>
    </figure>
  );
}
