import { DOWNWIND_MARK, MARK_REACH_RADIUS_PX, UPWIND_MARK, type Point } from "./simulation";

// Uniform scale keeps heading, ladder rungs and the actual reach radius in
// agreement. Fit only the tracks already sailed, never a predicted finish.
export function layoutCourse(visible: Point[], mark: Point, boat: Point, rival: Point) {
  const xs = visible.map(p => p.x);
  const ys = visible.map(p => p.y);
  const left = Math.min(mark.x - 175, ...xs);
  const right = Math.max(mark.x + 175, ...xs);
  const bottom = Math.min(DOWNWIND_MARK.y, ...ys);
  const top = Math.max(UPWIND_MARK.y, ...ys);
  const scale = Math.min(438 / (right - left), 378 / (top - bottom));
  const project = ({ x, y }: Point) => ({
    x: 275 + (x - (right + left) / 2) * scale,
    y: 245 - (y - (top + bottom) / 2) * scale,
  });
  const target = project(mark);
  const trail = visible.map(project);
  const occupied = [{ ...target, w: 17, h: 17 }];
  const place = (anchor: Point, side: number, w: number, h: number, label = false) => {
    // Prefer a near, outward position. Keep labels off the track where possible.
    let fallback: Point | undefined;
    for (let radius = label ? 38 : 0; radius <= 200; radius += 10) {
      for (const [dx, dy] of [[side, 0], [0, 1], [0, -1], [-side, 0],
        [side, 1], [side, -1], [-side, 1], [-side, -1]]) {
        const x = anchor.x + dx * radius;
        const y = anchor.y + dy * radius;
        if (x < w + 3 || x > 547 - w || y < h + 3 || y > 487 - h) continue;
        if (occupied.some(p => Math.abs(x - p.x) < w + p.w + 3
          && Math.abs(y - p.y) < h + p.h + 3)) continue;
        fallback ??= { x, y };
        if (label && trail.some(p => Math.abs(x - p.x) < w + 3 && Math.abs(y - p.y) < h + 3)) {
          if (radius <= 60) continue;
          return fallback;
        }
        return { x, y };
      }
    }
    return fallback ?? anchor;
  };
  const locate = (point: Point, side: number) => {
    const anchor = project(point);
    const icon = place(anchor, side, 18, 18);
    occupied.push({ ...icon, w: 18, h: 18 });
    return { anchor, icon };
  };
  const side = boat.x >= rival.x ? 1 : -1;
  const a = locate(boat, side);
  const b = locate(rival, -side);
  const label = place(a.icon, side, 29, 15, true);
  occupied.push({ ...label, w: 29, h: 15 });
  const otherLabel = place(b.icon, -side, 29, 15, true);
  // The compass is secondary. Keep course positions and tracks unobscured even
  // if both upper corners are occupied by a wide tack or a comparison track.
  const dial = [56, 494].find(x =>
    ![a.icon, b.icon, label, otherLabel, target, ...trail].some(p => p.y < 155 && Math.abs(x - p.x) < 74));
  return {
    dial, project, target, radius: MARK_REACH_RADIUS_PX * scale,
    user: { ...a, label },
    opponent: { ...b, label: otherLabel },
  };
}

// RACE LAB uses a 100 × 138 chart. Preserve the exact positions for the
// tracks and leader dots. Place the user's symbol first, then nearby boats.
export function placeFleet(points: Point[], mark: Point) {
  const occupied = [mark];
  return points.map(anchor => {
    const side = anchor.x < mark.x ? -1 : 1;
    for (let radius = 0; radius <= 140; radius += 3.6) {
      for (const [dx, dy] of [[side, 0], [-side, 0], [0, 1], [0, -1],
        [side, 1], [side, -1], [-side, 1], [-side, -1]]) {
        const x = anchor.x + radius * dx;
        const y = anchor.y + radius * dy;
        if (x < 3.5 || x > 96.5 || y < 3.5 || y > 134.5) continue;
        if (occupied.some(point => Math.hypot(x - point.x, y - point.y) < 7)) continue;
        if (points.some(point => point !== anchor && Math.hypot(x - point.x, y - point.y) < 3.5)) continue;
        occupied.push({ x, y });
        return { x, y, anchor };
      }
    }
    return { ...anchor, anchor };
  });
}
