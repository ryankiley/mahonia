// Where a walk goes back the way it came (shared/wayBack): what the map's arrows point both ways
// along, so a miss leaves a way back unsaid and a false find says a one-way trail is walked twice.
import { describe, expect, it } from "vitest";
import { arrowSpans, between } from "~~/shared/wayBack";
import { at, east, lengthM } from "./helpers/trailTiles";

type Line = ReturnType<typeof east>;
const back = (line: Line) => [...line].reverse().slice(1);
const near100 = (m: number) => Math.round(m / 100) * 100;
/** the stretches with arrows, in order, to the nearest 100 m, as "one 0-1000" and "both 1000-2000" */
const said = (line: Line) =>
  arrowSpans(line)
    .sort((a, b) => a.fromM - b.fromM)
    .map((s) => `${s.both ? "both" : "one"} ${near100(s.fromM)}-${near100(s.toM)}`);
/** a circle of radius r whose westmost point is `at(e, 0)`, walked round from there */
const round = (e: number, r: number, turns = 1) =>
  Array.from({ length: 72 * turns + 1 }, (_, i) => at(e + r - r * Math.cos((i / 36) * Math.PI), r * Math.sin((i / 36) * Math.PI)));

describe("the arrows point both ways, along the way back only,", () => {
  it("on a walk out and back, from the point it turns at", () => {
    const line = [...east(1000), ...back(east(1000))];
    expect(said(line)).toEqual(["both 1000-2000"]);
    expect(arrowSpans(line)[0]!.fromM).toBeCloseTo(lengthM(east(1000)), 5);
  });

  it("on a straight line with a point only at its ends", () => {
    expect(said([at(0, 0), at(1000, 0), at(0, 0)])).toEqual(["both 1000-2000"]);
  });

  it("on a lollipop's stem, and one way round its loop", () => {
    const line = [...east(1000), ...round(1000, 300).slice(1), ...back(east(1000))];
    const top = near100(lengthM(line) - 1000);
    expect(said(line)).toEqual([`one 1000-${top}`, `both ${top}-${top + 1000}`]);
  });

  it("on a spur to a viewpoint, and one way along the walk it leaves", () => {
    const line = [...east(1000), at(1000, 100), at(1000, 200), at(1000, 300), at(1000, 200), at(1000, 100), ...east(2000).slice(20)];
    expect(said(line)).toEqual(["one 0-1000", "both 1300-1600", "one 1600-2600"]);
  });

  it("every time but the first, on ground walked out, back and out again", () => {
    expect(said([...east(1000), ...back(east(1000)), ...east(1000).slice(1)])).toEqual(["both 1000-2000", "both 2000-3000"]);
  });

  it("on the trunk and both branches of two days out from one camp", () => {
    const north = [...east(500), at(500, 250), at(500, 500)];
    const south = [...east(500), at(500, -250), at(500, -500)];
    const line = [...north, ...back(north), ...south.slice(1), ...back(south)];
    expect(said(line)).toEqual(["both 1000-2000", "both 2000-2500", "both 3000-4000"]);
  });

  it("and not on a loop walked between a stem and a spur off its top", () => {
    const spur = [at(1000, -100), at(1000, -200), at(1000, -300)];
    const line = [...east(1000), ...round(1000, 300).slice(1), ...spur, ...back(spur), ...[...east(1000)].reverse()];
    const top = near100(lengthM([...east(1000), ...round(1000, 300).slice(1)]));
    expect(said(line)).toEqual([`one 1000-${top}`, `both ${top + 300}-${top + 600}`, `both ${top + 600}-${top + 1600}`]);
  });

  it("and never one way as well, out to a hairpin whose legs all but touch", () => {
    // each way back lies beside the other leg too, whose heading is the wrong one's
    const up = [at(6, 8), at(40, 26), at(16, 10), at(7, 4), at(0, -2)];
    expect(arrowSpans([...up, ...back(up)]).map((s) => s.both)).toEqual([true]);
  });
});

describe("the arrows point one way", () => {
  const one = (line: Line) => expect(arrowSpans(line)).toEqual([{ fromM: 0, toM: lengthM(line), both: false }]);

  it("round a loop, and round a lake walked twice the same way", () => {
    one(round(0, 300));
    one(round(0, 300, 2));
  });

  it("up switchbacks twelve metres apart", () => {
    one(Array.from({ length: 6 }, (_, n) => (n % 2 ? [at(150, n * 12), at(0, n * 12)] : [at(0, n * 12), at(150, n * 12)])).flat());
  });

  it("round a loop too small to be anything but a turn", () => {
    const loop = arrowSpans([...east(1000), ...round(1000, 14).slice(1), ...back(east(1000))]).filter((s) => !s.both);
    expect(loop).toHaveLength(1);
    expect(loop[0]!.toM - loop[0]!.fromM).toBeGreaterThan(60);
  });

  it("nowhere, with no line to walk", () => {
    expect(arrowSpans([])).toEqual([]);
  });
});

it("what is left between stretches is in order, whatever order they came in and wherever they overlap", () => {
  const taken = [
    { fromM: 500, toM: 700 },
    { fromM: 100, toM: 300 },
    { fromM: 200, toM: 400 },
  ];
  expect(between(taken, 1000)).toEqual([
    { fromM: 0, toM: 100 },
    { fromM: 400, toM: 500 },
    { fromM: 700, toM: 1000 },
  ]);
  expect(between([{ fromM: 0, toM: 1000 }], 1000)).toEqual([]);
});
