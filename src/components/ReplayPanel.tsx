import { useRef } from "react";
import type { ScenarioReplay } from "../domain/simulation";
import { BOAT_LENGTH_PX } from "../domain/simulation";

const phaseExplanation = (time: number) => {
  if (time <= 4) return "まだ平均風向です。2艇の横の距離に注目してください。";
  if (time < 10) return "右振れで横の距離が前後差にどう表れた？";
  if (time <= 16) return "右振れは最大です。前をクロスできれば、ゲインを位置関係に変えられます。";
  if (time < 28) return "風が戻っています。横に離れたままだと、暫定ゲインも小さくなります。";
  if (time < 34) return "風は平均へ戻りました。残った差は、航跡とタックのタイミングで生まれた差です。";
  return "自動操船中。マークまでの距離と相手との差を確認します。";
};

export function ReplayPanel({
  replay, coach, hold,
  time,
  onTimeChange,
}: {
  replay: ScenarioReplay;
  coach: ScenarioReplay;
  hold: ScenarioReplay;
  time: number;
  onTimeChange: (time: number) => void;
}) {
  const slider = useRef<HTMLInputElement>(null);
  const selectTime = (value: number) => {
    onTimeChange(value);
    slider.current?.focus({ preventScroll: true });
  };
  const atTack = time === replay.userTackTime;
  const current = (atTack ? hold : replay).frames[time];
  let maxGain = Number.NEGATIVE_INFINITY;
  for (const frame of replay.frames.slice(0, time + 1)) {
    maxGain = Math.max(maxGain, frame.relativeGain / BOAT_LENGTH_PX);
  }

  const rows = [{ label: "コーチ例", run: coach }, { label: "タックなし", run: hold }];
  return (
    <section className="replay-panel" aria-labelledby="replay-heading">
      <div className="section-kicker">REPLAY / 振り返る</div>
      <h2 id="replay-heading">同じ秒の差を比べる</h2>

      <div className="timeline-readout">
        <strong>{time}秒{atTack && "・タック直前"}</strong>
        <span>{atTack
          ? `風は${current.windAngle === 0 ? "中央" : "右" + current.windAngle.toFixed(1) + "°"}。何を見て返した？ 1秒進めて航跡を比べます。`
          : phaseExplanation(time)}</span>
      </div>

      <input
        ref={slider}
        className="timeline-slider"
        type="range"
        min="0"
        max={replay.endTime}
        step="1"
        value={time}
        aria-label="リプレイ時刻"
        onChange={(event) => onTimeChange(Number(event.target.value))}
      />

      <div className="event-strip" aria-label="重要な出来事">
        {atTack ? (
          <button type="button" className="secondary-action" onClick={() => selectTime(time + 1)}>
            1秒進めて比較に戻る
          </button>
        ) : replay.events.map((event) => (
          <button
            key={`${event.kind}-${event.time}`}
            type="button"
            className={time === event.time ? "event-chip event-chip--active" : "event-chip"}
            onClick={() => selectTime(event.time)}
          >
            <span>{event.time}秒</span>
            {event.label}
          </button>
        ))}
      </div>

      <dl className="live-measures">
        <div>
          <dt>相手との差</dt>
          <dd>{current.relativeGain >= 0 ? "+" : ""}{(current.relativeGain / BOAT_LENGTH_PX).toFixed(1)}艇身</dd>
        </div>
        <div>
          <dt>横の距離</dt>
          <dd>{(current.leverage / BOAT_LENGTH_PX).toFixed(1)}艇身</dd>
        </div>
        <div>
          <dt>ここまでの最大差</dt>
          <dd>+{maxGain.toFixed(1)}艇身</dd>
        </div>
      </dl>

      {!atTack && <dl className="lesson-comparison">
        {rows.map(({ label, run }) => {
          const frame = run.frames[time];
          const lead = frame && (current.relativeGain - frame.relativeGain) / BOAT_LENGTH_PX;
          return (
            <div key={label}>
              <dt>{label}と比較</dt>
              <dd>{!frame ? `${run.endTime}秒で終了` : Math.abs(lead) < 0.05 ? "前後差なし"
                : `自艇が${Math.abs(lead).toFixed(1)}艇身${lead > 0 ? "前" : "後ろ"}`}</dd>
            </div>
          );
        })}
      </dl>}
      {!atTack && <p>同じ相手を基準に、風上方向の差を比べます。34秒からは全艇が自動操船です。</p>}
    </section>
  );
}
