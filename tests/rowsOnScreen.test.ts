// Which rows the Gear ↔ Packing switch measures (Ryan, 2026-12-07: "I've noticed some
// lag"). The editor's rows skip their contents while off screen, and measuring a row
// nested in a skipped group makes the browser lay that whole group out to answer. So the
// rows inside an off-screen row are never asked for their box.
import { describe, expect, it } from "vitest";
import { rowsOnScreen } from "../app/utils/rowsOnScreen";

const VIEWPORT = 900;

interface FakeRow {
  name: string;
  measured: number;
  getBoundingClientRect(): { top: number; bottom: number; height: number };
  contains(other: FakeRow): boolean;
}

/** A row at `top`, `height` tall, with the rows nested in it. */
function row(name: string, top: number, height: number, nested: FakeRow[] = []): FakeRow {
  const self: FakeRow = {
    name,
    measured: 0,
    getBoundingClientRect() {
      self.measured++;
      return { top, bottom: top + height, height };
    },
    contains: (other) => other === self || nested.includes(other),
  };
  return self;
}
const names = (found: { el: FakeRow; from: number }[]) => found.map(({ el, from }) => `${el.name}:${from}`);

describe("rowsOnScreen — the rows a switch has to move", () => {
  it("gives the rows that show, each with the height it is drawn at", () => {
    const rows = [row("above", -100, 64), row("cut by the top", -20, 64), row("middle", 400, 80), row("cut by the bottom", 880, 64), row("below", 900, 64)];
    expect(names(rowsOnScreen(rows, VIEWPORT))).toEqual(["cut by the top:64", "middle:80", "cut by the bottom:64"]);
  });

  it("never measures a row nested in a group that is off screen", () => {
    const up = [row("stake", -2000, 64), row("guyline", -1936, 64)];
    const down = [row("spoon", 3064, 64), row("lighter", 3128, 64)];
    const rows = [row("tent", -2064, 64, up), ...up, row("pad", 300, 64), row("cook kit", 3000, 64, down), ...down];
    expect(names(rowsOnScreen(rows, VIEWPORT))).toEqual(["pad:64"]);
    expect([...up, ...down].map((r) => r.measured)).toEqual([0, 0, 0, 0]);
  });

  it("measures the rows nested in a group that is on screen", () => {
    const nested = [row("stake", 164, 64), row("guyline", 228, 64)];
    const rows = [row("tent", 100, 192, nested), ...nested];
    expect(names(rowsOnScreen(rows, VIEWPORT))).toEqual(["tent:192", "stake:64", "guyline:64"]);
  });

  it("drops a row that takes no room, and doesn't ask the rows inside it", () => {
    const nested = [row("stake", 0, 0)];
    const rows = [row("filtered out", 0, 0, nested), ...nested, row("pad", 300, 64)];
    expect(names(rowsOnScreen(rows, VIEWPORT))).toEqual(["pad:64"]);
    expect(nested[0]!.measured).toBe(0);
  });

  it("picks up again after an off-screen group: the next row is asked", () => {
    const nested = [row("stake", -500, 64)];
    const next = row("pad", 10, 64);
    rowsOnScreen([row("tent", -564, 64, nested), ...nested, next], VIEWPORT);
    expect(next.measured).toBe(1);
  });
});
