import { expect, it } from "vitest";
import { layoutCourse, placeFleet } from "./courseLayout";
import { DEFAULT_FREE_CONFIG, runFreeScenario } from "./freeSimulation";
import { DOWNWIND_MARK, UPWIND_MARK } from "./simulation";

it("近接、マーク到達、コース外への通過でも、両艇・マーク・ラベルを海図内に分けて置く", () => {
  for (const leg of ["upwind", "downwind"] as const) {
    const mark = leg === "upwind" ? UPWIND_MARK : DOWNWIND_MARK;
    const cases = [[mark, mark], [mark, { x: 260, y: mark.y }]];
    for (const shiftAngle of [-18, 0, 18]) {
      for (const leverageBoatLengths of [2, 22]) {
        const run = runFreeScenario({ ...DEFAULT_FREE_CONFIG, shiftAngle, leg, leverageBoatLengths }, []);
        for (const f of run.frames) cases.push([f.user, f.opponent]);
      }
    }
    for (const [a, b] of cases) {
      const { user, opponent, target, project } = layoutCourse([a, b], mark, a, b);
      const boxes = [
        ...[user, opponent].flatMap(boat => [
          { ...boat.icon, w: 18, h: 18 }, { ...boat.label, w: 29, h: 15 },
        ]),
        { ...target, w: 16, h: 16 },
      ];
      for (const [i, box] of boxes.entries()) {
        if (box.x < box.w || box.y < box.h || box.x + box.w > 550 || box.y + box.h > 490
          || boxes.slice(i + 1).some(q => Math.abs(q.x - box.x) < box.w + q.w
            && Math.abs(q.y - box.y) < box.h + q.h)) {
          throw new Error(JSON.stringify({ a, b, boxes }));
        }
      }
      const origin = project({ x: 0, y: 0 });
      const diagonal = project({ x: 10, y: 10 });
      expect(diagonal.x - origin.x).toBeCloseTo(origin.y - diagonal.y);
    }
  }
});


it("マークの近くで8艇が重なってもマークと各艇を隠さず、実位置は変えない", () => {
  const mark = { x: 50, y: 13 };
  for (const spot of [mark, { x: 50, y: 120 }, { x: 17, y: 134 }]) {
    const icons = placeFleet(Array.from({ length: 8 }, () => spot), mark);
    for (const [i, icon] of icons.entries()) {
      expect(icon.anchor).toEqual(spot);
      expect(icon.x).toBeGreaterThanOrEqual(3.5);
      expect(icon.y).toBeLessThanOrEqual(134.5);
      for (const other of [...icons.slice(0, i), mark]) {
        expect(Math.hypot(icon.x - other.x, icon.y - other.y)).toBeGreaterThanOrEqual(7);
      }
    }
  }
});
