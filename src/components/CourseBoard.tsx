import { layoutCourse } from "../domain/courseLayout";
import type { Frame, Point } from "../domain/simulation";
import {
  BOAT_LENGTH_PX, DOWNWIND_MARK, UPWIND_MARK,
  getMarkDistance,
  MARK_REACH_RADIUS_PX,
} from "../domain/simulation";

interface TrackReplay {
  userManeuverTimes?: number[];
  frames: Frame[];
}

export interface CourseComparison {
  replay: TrackReplay;
  variant: "coach" | "no-tack" | "reference";
  label: string;
}

interface CourseBoardProps {
  frame: Frame;
  replay: TrackReplay;
  comparisons?: CourseComparison[];
  leg?: "upwind" | "downwind";
  meetingForecast?: {
    point: Point;
    seconds: number;
  };
}

const pointList = (points: Point[]) =>
  points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

const getBlanketWakePoints = (frame: Frame, project: (p: Point) => Point) => {
  if (!frame.blanket) return "";
  const source = frame.blanket.source === "user" ? frame.user : frame.opponent;
  const radians = frame.blanket.wakeHeading * Math.PI / 180;
  const direction = { x: Math.sin(radians), y: Math.cos(radians) };
  const perpendicular = { x: direction.y, y: -direction.x };
  const startWidth = 5;
  const endWidth = 18;
  const length = 90;
  return pointList([
    { x: source.x + perpendicular.x * startWidth, y: source.y + perpendicular.y * startWidth },
    { x: source.x + direction.x * length + perpendicular.x * endWidth, y: source.y + direction.y * length + perpendicular.y * endWidth },
    { x: source.x + direction.x * length - perpendicular.x * endWidth, y: source.y + direction.y * length - perpendicular.y * endWidth },
    { x: source.x - perpendicular.x * startWidth, y: source.y - perpendicular.y * startWidth },
  ].map(project));
};

function Boat({ position, heading, label, variant }: {
  position: ReturnType<typeof layoutCourse>["user"];
  heading: number;
  label: string;
  variant: "user" | "opponent";
}) {
  const { anchor, icon, label: tag } = position;
  const offset = anchor.x !== icon.x || anchor.y !== icon.y;
  return (
    <g className={`vessel vessel--${variant}`}>
      {offset && <>
        <line className="boat-leader" x1={anchor.x} y1={anchor.y} x2={icon.x} y2={icon.y} />
        <circle className={`boat-anchor boat--${variant}`} cx={anchor.x} cy={anchor.y} r="5" />
      </>}
      <line className="boat-leader" x1={icon.x} y1={icon.y} x2={tag.x} y2={tag.y} />
      <g transform={`translate(${icon.x} ${icon.y}) rotate(${heading})`}>
        <path className={`boat boat--${variant}`} d="M0 -18 Q12 -6 7 14 L-7 14 Q-12 -6 0 -18Z" />
        <path className="boat__mast" d="M0 -12V9 M-5 7H5 M-6 -3H6" fill="none" />
      </g>
      <g transform={`translate(${tag.x} ${tag.y})`}>
        <rect className={`boat-label boat-label--${variant}`} x="-29" y="-15" width="58" height="30" rx="3" />
        <text className="boat-label__text" y="7" textAnchor="middle">{label}</text>
      </g>
    </g>
  );
}

export function CourseBoard({
  frame,
  replay,
  comparisons = [],
  leg = "upwind",
  meetingForecast,
}: CourseBoardProps) {
  const sailed = replay.frames.slice(0, frame.time + 1);
  const tracks = comparisons.map(c => c.replay.frames.slice(0, frame.time + 1).map(f => f.user));
  const visible: Point[] = [...sailed.flatMap(f => [f.user, f.opponent]), ...tracks.flat()];
  if (meetingForecast) visible.push(meetingForecast.point);
  const { dial, project, user, opponent, target, radius } = layoutCourse(
    visible, leg === "upwind" ? UPWIND_MARK : DOWNWIND_MARK, frame.user, frame.opponent,
  );
  const userPosition = user.anchor;
  const opponentPosition = opponent.anchor;
  const gain = frame.relativeGain / BOAT_LENGTH_PX;
  const markDistance = getMarkDistance(frame.user, leg) / BOAT_LENGTH_PX;
  const isAtMark = markDistance <= MARK_REACH_RADIUS_PX / BOAT_LENGTH_PX;
  const meetingForecastPoint = meetingForecast ? project(meetingForecast.point) : null;
  return (
    <section className={isAtMark ? "course-board course-board--at-mark" : "course-board"} aria-label="コース上の自艇と相手艇">
      <div className="course-board__readout">
        <span className="readout-label">相手との差</span>
        <strong className={gain >= 0.05 ? "gain-positive" : gain <= -0.05 ? "gain-negative" : ""}>
          {gain >= 0.05 ? "+" : ""}
          {(Math.abs(gain) < 0.05 ? 0 : gain).toFixed(1)}艇身
        </strong>
        <small>{leg === "upwind" ? "風上" : "風下"}マークまで {markDistance.toFixed(1)}艇身</small>
      </div>

      <svg className="course-map" viewBox="0 0 550 490" role="img" aria-labelledby="course-title course-desc">
        <title id="course-title">420二艇の航跡とラダーラング</title>
        <desc id="course-desc">
          オレンジが自艇、白が相手艇です。近接時は引き出し線の点が艇の位置です。横線は現在の風向に合わせて回転します。
          {meetingForecast ? `破線は約${meetingForecast.seconds}秒先の予測ミート点です。` : ""}
          {frame.blanket ? `${frame.blanket.affected === "user" ? "自艇" : "相手艇"}がブランケットで減速しています。` : ""}
        </desc>
        <defs>
          <pattern id="chart-grid" width="28" height="28" patternUnits="userSpaceOnUse">
            <path d="M 28 0 L 0 0 0 28" className="chart-grid" fill="none" />
          </pattern>
        </defs>

        <rect width="550" height="490" className="course-map__water" />
        <rect x="-1500" y="-500" width="3550" height="1490" fill="url(#chart-grid)" />

        {frame.blanket && (
          <g className="blanket-wake">
            <polygon points={getBlanketWakePoints(frame, project)} />
          </g>
        )}

        <g className="ladder-rungs" transform={`rotate(${frame.windAngle} ${opponentPosition.x} ${opponentPosition.y})`}>
          {Array.from({ length: 21 }, (_, i) => {
            const y = opponentPosition.y + (i - 10) * 60;
            return <line key={i} className={i === 10 ? "opponent-rung" : undefined} x1="-250" y1={y} x2="800" y2={y} />;
          })}
        </g>
        <g className="mean-wind-axis"><line x1={target.x} y1="0" x2={target.x} y2="490" /></g>
        <circle className="mark-reach-zone" cx={target.x} cy={target.y} r={radius} />
        <polyline className="track track--opponent" points={pointList(sailed.map(f => project(f.opponent)))} />
        <polyline className="track track--user" points={pointList(sailed.map(f => project(f.user)))} />
        {comparisons.map((comparison, index) => {
          const points = tracks[index].map(project);
          const end = points.at(-1);
          return (
            <g className="ghost-tracks" key={comparison.variant} aria-label={comparison.label}>
              <polyline className={`track track--${comparison.variant}`} points={pointList(points)} />
              {comparison.variant === "reference" && end && frame.time < comparison.replay.frames.length &&
                <circle className="reference-point" cx={end.x} cy={end.y} r="11" />}
            </g>
          );
        })}
        <g className="course-mark" transform={`translate(${target.x} ${target.y})`}>
          <path d={leg === "upwind" ? "M 0 -16 L 15 12 L -15 12 Z" : "M 0 16 L 15 -12 L -15 -12 Z"} />
        </g>
        {meetingForecast && meetingForecastPoint ? (
          <g className="meeting-forecast" aria-label={`約${meetingForecast.seconds}秒先の予測ミート点`}>
            <line x1={userPosition.x} y1={userPosition.y} x2={meetingForecastPoint.x} y2={meetingForecastPoint.y} />
            <line x1={opponentPosition.x} y1={opponentPosition.y} x2={meetingForecastPoint.x} y2={meetingForecastPoint.y} />
            <circle cx={meetingForecastPoint.x} cy={meetingForecastPoint.y} r="15" />
            <path d={`M ${meetingForecastPoint.x - 6} ${meetingForecastPoint.y - 6} L ${meetingForecastPoint.x + 6} ${meetingForecastPoint.y + 6} M ${meetingForecastPoint.x + 6} ${meetingForecastPoint.y - 6} L ${meetingForecastPoint.x - 6} ${meetingForecastPoint.y + 6}`} />
          </g>
        ) : null}

        {replay.userManeuverTimes?.filter(t => t < frame.time).map(t => {
          const point = project(sailed[t].user);
          return <circle key={t} className="turn-dot" cx={point.x} cy={point.y} r="5" />;
        })}
        {dial !== undefined && <g className="wind-dial" transform={`translate(${dial} 65)`} aria-label={`風上方向 ${frame.windAngle.toFixed(1)}度`}>
          <circle r="39" />
          {Array.from({ length: 24 }, (_, index) =>
            <path key={index} d={index % 6 ? "M0 -36V-32" : "M0 -37V-29"} transform={`rotate(${index*15})`} />
          )}
          <g transform={`rotate(${frame.windAngle})`}>
            <path fill="var(--signal)" d="M0 -27L10 1 0 -3 -10 1Z" />
            <path fill="var(--ink)" d="M0 27L10 4 0 0 -10 4Z" />
          </g>
          <text y="64" textAnchor="middle">風上</text>
        </g>}
        <Boat position={opponent} heading={frame.opponent.heading} label="相手" variant="opponent" />
        <Boat position={user} heading={frame.user.heading} label="自艇" variant="user" />
      </svg>

      {(frame.blanket || meetingForecast) && (
        <div className="course-notice">
          {frame.blanket && <span>{frame.blanket.affected === "user" ? "自艇" : "相手"}が風の影で−{Math.round((1 - frame.blanket.speedMultiplier) * 100)}%</span>}
          {meetingForecast && <span>予測ミートまで約{meetingForecast.seconds}秒</span>}
        </div>
      )}
      {comparisons.length > 0 ? (
        <div className="course-legend" aria-label="航跡の凡例">
          <span><i className="legend-line legend-line--actual" />自艇</span>
          <span><i className="legend-line" />相手</span>
          {comparisons.map((comparison) => (
            <span key={`${comparison.variant}-${comparison.label}`}>
              <i className={`legend-line legend-line--${comparison.variant === "no-tack" ? "hold" : comparison.variant}`} />
              {comparison.label}
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}
