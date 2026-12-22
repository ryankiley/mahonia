// What the bar under the expanded map says as a gesture ends (app/composables/useRouteMapEdit):
// the way on after a rub leaves a gap, and the answer to a line drawn where it can't go, which
// the gesture's end used to write over with the tool's own hint.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Map as GlMap, MapMouseEvent } from "maplibre-gl";
import { editHint, useRouteMapEdit, type Tool } from "~/composables/useRouteMapEdit";
import { routeOnMapTrails, snapToMapTrails } from "~/utils/trails";
import { daysName, type EditDays } from "~~/shared/routeDays";
import { cumulativeM, decodePolyline, joinPieces, routePieces } from "~~/shared/polyline";
import type { LatLon } from "~~/shared/routeCodec";
import { at, east, en } from "./helpers/trailTiles";

// the trails are what a test says they are: a rub takes no routing, a stroke off the route is
// refused before any, and a drag's route comes when the test lets it
vi.mock("~/utils/trails", () => ({ routeOnMapTrails: vi.fn(), snapToMapTrails: vi.fn() }));

/** two metres a pixel, the route's start (the helpers' corner) at (100, 400), north up */
const M_PX = 2;
const toPx = (lon: number, lat: number) => {
  const { e, n } = en({ lat, lon });
  return { x: 100 + e / M_PX, y: 400 - n / M_PX };
};
const fromPx = (x: number, y: number) => {
  const p = at((x - 100) * M_PX, (400 - y) * M_PX);
  return { lng: p.lon, lat: p.lat };
};

/** what the edit has handed the map to draw, by source */
const drawn = new Map<string, { features: { geometry: { coordinates: unknown } }[] }>();
/** the map's zoom: close in, unless a test takes it out (the pixels above stay two metres) */
let zoom = 15;
/** a zoom the edit asks of the camera lands at once, as a test has no frames to ease through;
 *  the map is caught mid-zoom only where a test says so */
let zooming = false;
const easeTo = vi.fn((o: { zoom?: number }) => void (zoom = o.zoom ?? zoom));
const dragPan = { enable: vi.fn(), disable: vi.fn() };
const canvas = { style: {} } as unknown as HTMLCanvasElement;
const map = {
  project: ([lon, lat]: [number, number]) => toPx(lon, lat),
  unproject: ([x, y]: [number, number]) => fromPx(x, y),
  getZoom: () => zoom,
  isZooming: () => zooming,
  easeTo,
  getCenter: () => ({ lat: at(0, 0).lat, lng: at(0, 0).lon }),
  getCanvas: () => canvas,
  dragPan,
  addSource: (id: string, s: { data: never }) => drawn.set(id, s.data),
  getSource: (id: string) => (drawn.has(id) ? { setData: (data: never) => drawn.set(id, data) } : undefined),
  removeSource: (id: string) => drawn.delete(id),
  addLayer: () => {},
  getLayer: () => undefined,
  hasImage: () => true,
} as unknown as GlMap;
/** the arrows on the line: which image each stretch carries, and its ends as pixels across the map */
const arrows = () =>
  ((drawn.get("route-edit-arrows")?.features ?? []) as unknown as GeoJSON.Feature<GeoJSON.LineString>[]).map((f) => {
    const across = f.geometry.coordinates.map((c) => Math.round(toPx(c[0]!, c[1]!).x));
    return { both: String(f.properties!.icon).startsWith("route-arrows "), from: across[0]!, to: across.at(-1)! };
  });
/** the dots on the line, as pixels across the map */
const dots = () => (drawn.get("route-edit-anchors")?.features ?? []).map((f) => Math.round(toPx(...(f.geometry.coordinates as [number, number])).x));

function editing(line: LatLon[], save = vi.fn(), fresh = false, days?: EditDays) {
  const edit = useRouteMapEdit({
    map: () => map,
    styled: () => true,
    line: () => line,
    trailM: () => undefined,
    origin: "",
    reachPx: () => 12,
    mapPoint: (x, y) => [x, y],
    ink: () => ({ line: "#000", edge: "#fff", rim: "#fff" }),
    dayInk: (day) => ({ line: `day ${day + 1}`, edge: "#fff", rim: "#fff" }),
    save,
    days: () => days ?? { of: [], said: false },
    redraw: () => {},
  });
  edit.start(fresh);
  return edit;
}

/** a press at (x, y) as MapLibre tells of one, the mouse's unless `event` says otherwise */
const pressed = (x: number, y: number, event: object = { button: 0, clientX: x, clientY: y }) => ({
  originalEvent: event,
  point: { x, y },
  lngLat: fromPx(x, y),
  preventDefault: vi.fn(),
});

/** a press at (x, y), moves through the points after it, and a lift at the last, which is not
 *  waited for; what the map heard is handed back */
function press(edit: ReturnType<typeof editing>, path: [number, number][], event?: object) {
  const down = pressed(...path[0]!, event);
  const from = zoom;
  edit.onDown(down as unknown as MapMouseEvent);
  // MapLibre stops the camera at the end of a press that's claimed, a zoom begun in it included
  if (down.preventDefault.mock.calls.length) zoom = from;
  for (const [x, y] of path.slice(1)) window.dispatchEvent(new MouseEvent("pointermove", { clientX: x, clientY: y }));
  const [x1, y1] = path.at(-1)!;
  window.dispatchEvent(new MouseEvent("pointerup", { clientX: x1, clientY: y1 }));
  return down;
}

/** a finger's tap at (x, y), as a phone makes one: a touch, and once it lifts the mouse press the
 *  browser makes of it, with no pointer events of its own, unless the touch said not to */
async function tap(edit: ReturnType<typeof editing>, x: number, y: number) {
  const canvas = new EventTarget();
  press(edit, [[x, y]], { target: canvas, touches: [{ clientX: x, clientY: y }] });
  await new Promise((r) => setTimeout(r, 0));
  const lifted = new Event("touchend", { cancelable: true });
  canvas.dispatchEvent(lifted);
  if (lifted.defaultPrevented) return;
  edit.onDown(pressed(x, y) as unknown as MapMouseEvent);
}

/** the same, and whatever the gesture's end waits on has come */
async function gesture(edit: ReturnType<typeof editing>, path: [number, number][]) {
  press(edit, path);
  await vi.waitFor(() => expect(edit.busy.value).toBe(false));
  await new Promise((r) => setTimeout(r, 0));
}

/** from x0 to x1 at height y, a point every 20 pixels */
const across = (x0: number, x1: number, y: number): [number, number][] =>
  Array.from({ length: Math.abs(x1 - x0) / 20 + 1 }, (_, i) => [x0 + Math.sign(x1 - x0) * i * 20, y]);

/** through these corners in turn, a point every 20 pixels */
const through = (...corners: [number, number][]): [number, number][] =>
  corners.slice(1).flatMap(([x1, y1], i) => {
    const [x0, y0] = corners[i]!;
    const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 20);
    return Array.from({ length: n + (i ? 0 : 1) }, (_, k) => {
      const t = (k + (i ? 1 : 0)) / n;
      return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t] as [number, number];
    });
  });

let live: ReturnType<typeof editing> | null = null;
afterEach(async () => {
  await live?.leave();
  live = null;
  zoom = 15;
  zooming = false;
  easeTo.mockClear();
  dragPan.enable.mockClear();
  dragPan.disable.mockClear();
  vi.mocked(routeOnMapTrails).mockReset();
  vi.mocked(snapToMapTrails).mockReset();
});

/** the trails, for a drag: a leg from each point asked for to the next */
const routesBetween = () =>
  vi.mocked(routeOnMapTrails).mockImplementation(async (_origin, pts) => pts.slice(1).map((p, i) => ({ points: [pts[i]!, p], onTrail: true })));

/** the matcher answers every line drawn as it was drawn, on the trail */
const drawnAsIs = () =>
  vi.mocked(snapToMapTrails).mockImplementation(async (_origin, pts) => ({ stretches: [{ points: [...pts], onTrail: true }] }) as never);

// east(3000) starts with a dot every kilometre: 100, 600, 1100 and 1600 pixels across
describe("a dot dropped on the dot next to it", () => {
  it("makes one dot of the two, and one step back parts them again", async () => {
    const edit = (live = editing(east(3000)));
    routesBetween();
    expect(dots()).toEqual([100, 600, 1100, 1600]);
    await gesture(edit, [
      [600, 400],
      [850, 380],
      [1100, 400],
    ]);
    expect(dots()).toEqual([100, 1100, 1600]);
    edit.undo();
    expect(dots()).toEqual([100, 600, 1100, 1600]);
  });

  it("ends the walk there when the dot is its first or its last", async () => {
    const edit = (live = editing(east(3000)));
    routesBetween();
    await gesture(edit, [
      [100, 400],
      [350, 380],
      [600, 400],
    ]);
    expect(dots()).toEqual([600, 1100, 1600]);
  });

  it("leaves the line as it was when what was dropped there is the line itself, taken hold of between two dots", async () => {
    const edit = (live = editing(east(3000)));
    routesBetween();
    await gesture(edit, [
      [850, 400],
      [950, 380],
      [1100, 400],
    ]);
    expect(dots()).toEqual([100, 600, 1100, 1600]);
    expect(edit.canUndo.value).toBe(false);
  });
});

describe("a tap with the drag tool", () => {
  it("takes a dot out, the line routed between the two either side, and leaves an end where it is", async () => {
    const edit = (live = editing(east(3000)));
    routesBetween();
    await gesture(edit, [[600, 400]]);
    expect(dots()).toEqual([100, 1100, 1600]);
    await gesture(edit, [[100, 400]]);
    expect(dots()).toEqual([100, 1100, 1600]);
    edit.undo();
    expect(dots()).toEqual([100, 600, 1100, 1600]);
    expect(edit.canUndo.value).toBe(false);
  });

  it("changes nothing on the line between two dots", async () => {
    const edit = (live = editing(east(3000)));
    routesBetween();
    await gesture(edit, [[850, 400]]);
    expect(dots()).toEqual([100, 600, 1100, 1600]);
    expect(edit.canUndo.value).toBe(false);
    expect(routeOnMapTrails).not.toHaveBeenCalled();
  });

  it("joins a gap up along the trails, as one step", async () => {
    const edit = (live = editing(east(3000)));
    routesBetween();
    edit.setTool("erase");
    // rubbed out from 1.1 km to 1.9 km
    await gesture(edit, across(650, 1050, 400));
    edit.setTool("drag");
    await gesture(edit, [[850, 400]]);
    expect(edit.note.value).toBe("");
    expect(routeOnMapTrails).toHaveBeenCalledTimes(1);
    edit.undo();
    expect(edit.note.value).toBe("Tap the gap to join it along the trails, or drag it onto one.");
  });
});

// Ryan, 2026-12-08: "drawing a trail might just be an out and back. not always a loop". A line
// that started on the route and finished on it was always a stretch redrawn, so the way back,
// drawn from the walk's end over the way out, redrew the way out and added nothing.
describe("a line drawn on from the walk's end", () => {
  /** the trails are wherever a line is drawn, and Done says how long the walk has become */
  async function drawn(...corners: [number, number][]) {
    const save = vi.fn();
    const edit = (live = editing(east(3000), save));
    drawnAsIs();
    edit.setTool("draw");
    await gesture(edit, through(...corners));
    await edit.leave();
    const [, reshaped] = save.mock.calls.at(-1) as [LatLon[], { geometry: string }];
    return Math.round(cumulativeM(decodePolyline(reshaped.geometry)).at(-1)! / 100) / 10;
  }

  it("is the way back, where it comes back over the route: the walk out and back", async () => {
    // from the end, 3 km out, back over the route to a kilometre from its start
    expect(await drawn([1600, 400], [600, 400])).toBe(5);
  });

  it("is the way home, where it comes round to the start: a loop", async () => {
    // 400 m north of the end, back west above the route, and down to its start
    expect(await drawn([1600, 400], [1600, 200], [100, 200], [100, 400])).toBe(6.8);
  });

  it("and between two places part-way along is that stretch redrawn, whichever way it's drawn", async () => {
    // against the route: from 2 km along, 200 m north, and back onto it at 1 km
    expect(await drawn([1100, 400], [1100, 300], [600, 300], [600, 400])).toBe(3.4);
  });
});

// Two areas with no walk between them are one route in pieces (tests/routePieces): the pen makes
// one by drawing clear of the route, or by leaving a gap open, and joins two only when told to.
describe("a route in separate parts", () => {
  /** what Done saved: each part's length, in kilometres */
  const parts = (save: ReturnType<typeof vi.fn>) =>
    routePieces(decodePolyline((save.mock.calls.at(-1) as [unknown, { geometry: string }])[1].geometry)).map((p) => Math.round(cumulativeM(p).at(-1)! / 100) / 10);
  /** 2 km east from the corner, and 1 km more, 600 m north of its end: 100 to 1100 pixels
   *  across at 400 down, and 1300 to 1800 at 100 */
  const TWO = joinPieces([east(2000), Array.from({ length: 21 }, (_, i) => at(2400 + i * 50, 600))]);

  it("takes a line drawn clear of the route as another part of it", async () => {
    const save = vi.fn();
    const edit = (live = editing(east(3000), save));
    drawnAsIs();
    edit.setTool("draw");
    await gesture(edit, across(300, 900, 100));
    await edit.leave();
    expect(parts(save)).toEqual([3, 1.2]);
  });

  it("saves a gap nobody joined as two parts", async () => {
    const save = vi.fn();
    const edit = (live = editing(east(3000), save));
    edit.setTool("erase");
    await gesture(edit, across(650, 1050, 400));
    await edit.leave();
    expect(parts(save)).toEqual([1.1, 1.1]);
    expect(edit.editing.value).toBe(false);
  });

  it("draws nothing between the parts, and a dot at each of their ends", () => {
    live = editing(TWO);
    const kinds = (drawn.get("route-edit") as unknown as { features: { properties: { kind: string } }[] }).features.map((f) => f.properties.kind);
    expect(new Set(kinds)).toEqual(new Set(["kept"]));
    expect(dots()).toEqual([100, 600, 1100, 1300, 1800]);
  });

  it("draws on from a part's own end, and leaves the next one where it is", async () => {
    const save = vi.fn();
    const edit = (live = editing(TWO, save));
    drawnAsIs();
    edit.setTool("draw");
    // from the first part's end, 600 m south
    await gesture(edit, through([1100, 400], [1100, 700]));
    await edit.leave();
    expect(parts(save)).toEqual([2.6, 1]);
  });

  it("joins two parts with a line drawn from one to the next, whichever way it's drawn", async () => {
    for (const way of [through([1100, 400], [1300, 100]), through([1300, 100], [1100, 400])]) {
      const save = vi.fn();
      const edit = (live = editing(TWO, save));
      drawnAsIs();
      edit.setTool("draw");
      await gesture(edit, way);
      await edit.leave();
      expect(parts(save)).toEqual([3.7]);
    }
  });

  it("rubs out no further than the part the rub began on", async () => {
    const save = vi.fn();
    const edit = (live = editing(TWO, save));
    edit.setTool("erase");
    // along the first part's last 400 m, then over to the second part and along it
    await gesture(edit, [...through([900, 400], [1100, 400]), ...through([1300, 100], [1500, 100])]);
    await edit.leave();
    expect(parts(save)).toEqual([1.6, 1]);
  });

  it("dabs a little off a part's end with a tap on its dot, and nothing off the next part's start", async () => {
    const edit = (live = editing(TWO));
    edit.setTool("erase");
    await gesture(edit, [[1100, 400]]);
    const [, , end, start, last] = dots();
    expect(1100 - end!).toBeGreaterThan(5);
    expect(1100 - end!).toBeLessThan(40);
    expect([start, last]).toEqual([1300, 1800]);
  });

  it("drags a part's end without a route to the next part asked for", async () => {
    const save = vi.fn();
    const edit = (live = editing(TWO, save));
    routesBetween();
    await gesture(edit, [[1100, 400], [1100, 420], [1100, 500]]);
    for (const [, pts] of vi.mocked(routeOnMapTrails).mock.calls) expect(pts).toHaveLength(2);
    await edit.leave();
    expect(parts(save)).toHaveLength(2);
  });

  it("has arrows along each part, and none from one to the next", () => {
    live = editing(TWO);
    const [f, ...rest] = drawn.get("route-edit-arrows")!.features;
    expect(rest).toEqual([]);
    const across = (f!.geometry.coordinates as [number, number][][]).map((part) => part.map((c) => Math.round(toPx(...c).x)));
    expect(across.map((part) => [part[0], part.at(-1)])).toEqual([[100, 1100], [1300, 1800]]);
  });
});

// A way back drawn over its way out was one line with no way back in it (Ryan, 2026-12-21).
describe("the arrows on the line being edited", () => {
  it("point the way it was drawn", () => {
    live = editing(east(3000));
    expect(arrows()).toEqual([{ both: false, from: 100, to: 1600 }]);
  });

  it("point both ways over a way back, as soon as it is drawn", async () => {
    const edit = (live = editing(east(3000)));
    vi.mocked(snapToMapTrails).mockImplementation(async (_origin, pts) => ({ stretches: [{ points: [...pts], onTrail: true }] }) as never);
    edit.setTool("draw");
    // from the end, 3 km out, back over the route to a kilometre from its start
    await gesture(edit, across(1600, 600, 400));
    // one way up to where the way back stops, and pairs along the way back, pointing the way it goes
    const out = arrows().find((a) => !a.both);
    const back = arrows().find((a) => a.both);
    expect(out!.from).toBe(100);
    expect(Math.abs(out!.to - 600)).toBeLessThan(15);
    expect(Math.abs(back!.from - 1600)).toBeLessThan(5);
    expect(back!.to).toBe(600);
  });

  it("stop at a gap and start again after it", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    await gesture(edit, across(650, 1050, 400));
    const [before, after, ...rest] = arrows();
    expect(rest).toEqual([]);
    expect(before!.from).toBe(100);
    expect(before!.to).toBeLessThan(700);
    expect(after!.from).toBeGreaterThan(1000);
    expect(after!.to).toBe(1600);
  });
});

// Ryan, 2026-12-21: "erase is prone to erasing too much". A tap took the whole stretch between two
// dots, and a rub took everything between two passes of the line where it came near itself.
describe("the eraser", () => {
  it("dabs out only the line under a tap", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    await gesture(edit, [[850, 400]]);
    const [from, to] = dots().slice(2, 4);
    expect(to! - from!).toBeGreaterThan(15);
    expect(to! - from!).toBeLessThan(60);
  });

  it("starts anywhere, and rubs the line out from where it comes to it", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    const before = dots();
    // nowhere near it, the map stays put and nothing is rubbed out
    await gesture(edit, across(600, 900, 200));
    expect(dots()).toEqual(before);
    expect(edit.canUndo.value).toBe(false);
    await gesture(edit, through([600, 200], [600, 400], [900, 400]));
    const [from, to] = dots().slice(1, 3);
    expect([from! - 600, to! - 900].every((off) => Math.abs(off) < 5)).toBe(true);
  });

  it("dabs out what a quick stroke crosses, however far apart its moves", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    await gesture(edit, [[850, 200], [850, 600]]);
    const [from, to] = dots().slice(2, 4);
    expect(from!).toBeLessThan(850);
    expect(to!).toBeGreaterThan(850);
    expect(to! - from!).toBeLessThan(60);
  });

  it("takes only what is rubbed on a line that comes back beside itself", async () => {
    const save = vi.fn();
    // 2 km out, and back 10 m north of the way out
    const edit = (live = editing([...east(2000), ...Array.from({ length: 41 }, (_, i) => at(2000 - i * 50, 10))], save));
    edit.setTool("erase");
    // along the way out, the finger straying to the way back's side
    await gesture(edit, across(400, 600, 397));
    await edit.leave();
    const left = (save.mock.calls.at(-1) as [unknown, { trailM: number }])[1].trailM;
    expect(4010 - left).toBeGreaterThan(300);
    expect(4010 - left).toBeLessThan(600);
  });
});

// Ryan, 2026-12-21: "make it easier to drag a starting dot and ending dot onto each other to make it
// a loop", and "some kind of attraction at the end of the draw"
describe("a loop", () => {
  /** out east and round to 200 m north of the start, 100 pixels up from it */
  const NEARLY = [...east(2000), at(2000, 1000), at(0, 1000), at(0, 200)];
  const saved = (save: ReturnType<typeof vi.fn>) => {
    const line = decodePolyline((save.mock.calls.at(-1) as [unknown, { geometry: string }])[1].geometry);
    return { km: Math.round(cumulativeM(line).at(-1)! / 100) / 10, openM: Math.round(cumulativeM([line[0]!, line.at(-1)!]).at(-1)!) };
  };

  it("is closed by dragging either end dot near the other, all of the walk kept", async () => {
    for (const [from, to] of [[[100, 300], [115, 390]], [[100, 400], [115, 310]]] as [[number, number], [number, number]][]) {
      const save = vi.fn();
      const edit = (live = editing(NEARLY, save));
      routesBetween();
      await gesture(edit, [from, [130, 350], to]);
      await edit.leave();
      expect(saved(save)).toEqual({ km: 6, openM: 0 });
    }
  });

  it("isn't closed by an end dragged near the other and off it again", async () => {
    const save = vi.fn();
    const edit = (live = editing(NEARLY, save));
    routesBetween();
    await gesture(edit, [[100, 300], [130, 350], [110, 395], [200, 330]]);
    await edit.leave();
    expect(saved(save).openM).toBeGreaterThan(200);
  });

  it("is closed by a line drawn back near where it began", async () => {
    const save = vi.fn();
    const edit = (live = editing([], save, true));
    drawnAsIs();
    await gesture(edit, through([100, 400], [600, 400], [600, 100], [100, 100], [100, 380]));
    await edit.leave();
    expect(saved(save).openM).toBe(0);
  });

  it("is closed by a line drawn on from the end to near the start", async () => {
    const save = vi.fn();
    const edit = (live = editing(east(1000), save));
    drawnAsIs();
    edit.setTool("draw");
    await gesture(edit, through([600, 400], [600, 100], [100, 100], [100, 380]));
    await edit.leave();
    expect(saved(save).openM).toBe(0);
  });

  it("is left open where the line is drawn on past the start", async () => {
    const save = vi.fn();
    const edit = (live = editing([], save, true));
    drawnAsIs();
    await gesture(edit, through([100, 400], [600, 400], [600, 100], [120, 100], [120, 500]));
    await edit.leave();
    expect(saved(save).openM).toBeGreaterThan(150);
  });
});

// Nothing to press to keep a change (Ryan, 2026-12-21: "actions are always committed once they're
// made"): each is saved as it's made, and undoing it takes it back out of the list.
describe("saving, as the route is drawn", () => {
  it("saves after each change, always from the line the edit began on", async () => {
    const save = vi.fn();
    const edit = (live = editing(east(3000), save));
    edit.setTool("erase");
    await gesture(edit, across(1300, 1650, 400));
    expect(save).toHaveBeenCalledTimes(1);
    await gesture(edit, across(1000, 1300, 400));
    expect(save).toHaveBeenCalledTimes(2);
    const [[line1, r1], [line2, r2]] = save.mock.calls as [LatLon[], { trailM: number }][];
    expect(line2).toBe(line1);
    expect(r2!.trailM).toBeLessThan(r1!.trailM);
  });

  it("puts back what was there once everything is undone, and saves it again on redo", async () => {
    const save = vi.fn();
    const edit = (live = editing(east(3000), save));
    edit.setTool("erase");
    await gesture(edit, across(1300, 1650, 400));
    edit.undo();
    await vi.waitFor(() => expect(save.mock.calls.at(-1)![1]).toBe("before"));
    edit.redo();
    await vi.waitFor(() => expect(save.mock.calls.at(-1)![1]).toHaveProperty("geometry"));
  });

  it("takes the route away once all of it is rubbed out", async () => {
    const save = vi.fn();
    const edit = (live = editing(east(1000), save));
    edit.setTool("erase");
    await gesture(edit, across(100, 640, 400));
    expect(save.mock.calls.at(-1)![1]).toBe("none");
  });

  it("saves nothing where nothing was changed", async () => {
    const save = vi.fn();
    const edit = (live = editing(east(3000), save));
    await edit.leave();
    expect(save).not.toHaveBeenCalled();
    expect(edit.editing.value).toBe(false);
  });

  it("stays, saying so, where the route can't be saved, and tries again on the way out", async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error("no")).mockRejectedValueOnce(new Error("no"));
    const edit = (live = editing(east(3000), save));
    edit.setTool("erase");
    await gesture(edit, across(1300, 1650, 400));
    expect(edit.note.value).toContain("Couldn’t save the route.");
    await edit.leave();
    expect(edit.editing.value).toBe(true);
    await edit.leave();
    expect(edit.editing.value).toBe(false);
  });
});

describe("the edit bar, as a gesture ends", () => {
  it("says what becomes of the gap a rub has left, and how to join it", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    // along the line from 1.1 km to 1.9 km
    await gesture(edit, across(650, 1050, 400));
    expect(edit.note.value).toBe("There’s a gap in your route. Draw across it to join the two parts.");
    edit.setTool("drag");
    expect(edit.note.value).toBe("Tap the gap to join it along the trails, or drag it onto one.");
  });

  it("stops speaking of a gap once it is undone, and speaks of it again on redo", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    await gesture(edit, across(650, 1050, 400));
    edit.undo();
    expect(edit.note.value).toBe("");
    edit.redo();
    expect(edit.note.value).toBe("There’s a gap in your route. Draw across it to join the two parts.");
  });

  it("saves the line a drag's last route leaves, the edit left before that route has come", async () => {
    const save = vi.fn();
    const edit = (live = editing(east(3000), save));
    let answer = () => {};
    const routed = new Promise<void>((r) => (answer = r));
    // the trails, once asked: a leg from each point to the next, and slow
    vi.mocked(routeOnMapTrails).mockImplementation(async (_origin, pts) => {
      await routed;
      return pts.slice(1).map((p, i) => ({ points: [pts[i]!, p], onTrail: true }));
    });
    // the line taken hold of 1.2 km along and dragged 200 m north
    press(edit, [
      [700, 400],
      [700, 350],
      [700, 300],
    ]);
    const left = edit.leave();
    expect(save).not.toHaveBeenCalled();
    answer();
    await left;
    expect(save).toHaveBeenCalledTimes(1);
    expect(edit.editing.value).toBe(false);
  });

  it("answers a line that leaves the route part-way and ends nowhere with where to draw it", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("draw");
    // from 1 km along the route to 600 m north of it
    await gesture(edit, through([600, 400], [600, 100]));
    expect(edit.note.value).toBe("Start the line on the route and finish it back on the route, draw on from an end, or draw clear of it for a separate line.");
  });
});

// Two areas a road apart, each walked on days of its own: the pen's own reading joins a line to
// the route wherever it touches it, and a day's Draw never does.
describe("a day picked, then drawn", () => {
  /** a stroke stays on the trail it was drawn on */
  const drawnAsSketched = () => vi.mocked(snapToMapTrails).mockImplementation(async (_o, pts) => ({ stretches: [{ points: [...pts], onTrail: true }] }) as never);
  /** the bar's list as it reads: each row's days, and its length or that it has none to draw */
  const list = (edit: ReturnType<typeof editing>) =>
    edit.dayList.value.map((r) => `${r.days.length ? daysName(r.days) : "No day"}: ${r.lines.length ? Math.round(r.lines.reduce((m, k) => m + edit.segments.value[k]!.lengthM, 0) / 100) / 10 : "draw"}`);
  const lastDays = (save: ReturnType<typeof vi.fn>) => save.mock.calls.at(-1)![2];

  it("starts anywhere, on the route's own end too, joins nothing, and is that day's", async () => {
    drawnAsSketched();
    const save = vi.fn();
    const edit = (live = editing(east(1000), save, false, { of: [[0]], said: true, count: 3 }));
    expect(list(edit)).toEqual(["Day 1: 1", "Day 2: draw", "Day 3: draw"]);
    edit.drawDay(2);
    expect([edit.tool.value, edit.picked.value]).toEqual(["day", 2]);
    // from the route's finish, where Draw a line would have drawn it on
    await gesture(edit, across(600, 900, 400));
    expect(list(edit)).toEqual(["Day 1: 1", "Day 2: draw", "Day 3: 0.6"]);
    // one line to a press of it: the pen is Draw a line's again
    expect([edit.tool.value, edit.picked.value]).toEqual(["draw", null]);
    expect(routePieces(decodePolyline(save.mock.calls.at(-1)![1].geometry))).toHaveLength(2);
    expect(lastDays(save)).toEqual([[0], [2]]);
    edit.undo();
    expect(list(edit)).toEqual(["Day 1: 1", "Day 2: draw", "Day 3: draw"]);
  });

  it("is put down again by a second press, or by another tool", () => {
    const edit = (live = editing(east(1000), vi.fn(), false, { of: [[0]], said: true, count: 3 }));
    edit.drawDay(1);
    edit.drawDay(1);
    expect([edit.tool.value, edit.picked.value]).toEqual(["draw", null]);
    edit.drawDay(1);
    edit.setTool("erase");
    expect(edit.picked.value).toBeNull();
  });

  it("takes a first line drawn with no day picked for every day's, and says nothing of days to the list", async () => {
    drawnAsSketched();
    const save = vi.fn();
    const edit = (live = editing([], save, true, { of: [], said: false, count: 4, rest: [2] }));
    expect(list(edit)).toEqual(["Day 1: draw", "Day 2: draw", "Day 3: draw", "Day 4: draw"]);
    await gesture(edit, across(100, 600, 400));
    expect(list(edit)).toEqual(["Days 1–2, 4: 1", "Day 3: draw"]);
    expect(lastDays(save)).toBeUndefined();
    // drawn clear of it, the next is the second day's, and the first line the first's
    await gesture(edit, across(100, 600, 100));
    expect(list(edit)).toEqual(["Day 1: 1", "Day 2: 1", "Day 3: draw", "Day 4: draw"]);
    expect(lastDays(save)).toEqual([[0], [1]]);
  });

  it("leaves a line cut along by days to them, once another is drawn", async () => {
    drawnAsSketched();
    const save = vi.fn();
    const edit = (live = editing(east(1000), save, false, { of: [[0, 1, 2, 3]], said: false, count: 4, cut: [0, 1] }));
    expect(list(edit)).toEqual(["Days 1–4: 1"]);
    edit.setTool("draw");
    await gesture(edit, across(700, 900, 100));
    expect(list(edit)).toEqual(["Days 1–2: 1", "Day 3: 0.4", "Day 4: draw"]);
  });

  it("lists a day once with a gap erased in its line, and to draw again once it's all erased", async () => {
    const edit = (live = editing(east(2000), vi.fn(), false, { of: [[0]], said: true, count: 2 }));
    edit.setTool("erase");
    // 300 px of the map is 600 m
    await gesture(edit, across(700, 1000, 400));
    expect(edit.segments.value).toHaveLength(2);
    expect(list(edit)).toEqual(["Day 1: 1.4", "Day 2: draw"]);
    edit.undo();
    await gesture(edit, across(0, 2200, 400));
    expect(list(edit)).toEqual(["Day 1: draw", "Day 2: draw"]);
  });

  it("lists nothing on a trip of one day, and says nothing of its days", async () => {
    drawnAsSketched();
    const save = vi.fn();
    const edit = (live = editing(east(1000), save, false, { of: [[0]], said: false, count: 1 }));
    edit.setTool("draw");
    await gesture(edit, across(700, 900, 100));
    expect(edit.dayList.value).toEqual([]);
    expect(lastDays(save)).toBeUndefined();
  });

  it("hands over every line's days once one is given its own, and undoes it", async () => {
    const save = vi.fn();
    const two = joinPieces([east(1000), east(1000).map((p) => ({ ...p, lat: p.lat - 0.01 }))]);
    const edit = (live = editing(two, save, false, { of: [[1], [2]], said: false }));
    expect(edit.segments.value.map((s) => s.days)).toEqual([[1], [2]]);
    edit.setDays(0, [1, 2]);
    edit.setDays(1, [3]);
    expect(edit.edited.value).toBe(true);
    edit.undo();
    edit.undo();
    expect(edit.segments.value.map((s) => s.days)).toEqual([[1], [2]]);
    expect(edit.edited.value).toBe(false);
    edit.redo();
    edit.redo();
    await edit.leave();
    expect(lastDays(save)).toEqual([[1, 2], [3]]);
  });
});

describe("a path selected", () => {
  const walks = (edit: ReturnType<typeof editing>) => edit.path.value?.walks.map((w) => `${w.day + 1}: ${Math.round(w.m / 10) / 100}`);
  const last = (save: ReturnType<typeof vi.fn>) => save.mock.calls.at(-1)!;
  const splits = () =>
    ((drawn.get("route-edit-anchors")?.features ?? []) as unknown as GeoJSON.Feature<GeoJSON.Point>[])
      .filter((f) => f.properties!.key === "split")
      .map((f) => Math.round(toPx(...(f.geometry.coordinates as [number, number])).x));

  it("is the one tapped, and let go of by another tap or one off the line", async () => {
    const two = joinPieces([east(1000), east(1000).map((p) => ({ ...p, lat: p.lat - 0.01 }))]);
    const save = vi.fn();
    const edit = (live = editing(two, save, false, { of: [[0], [1]], said: true, count: 2 }));
    await gesture(edit, [[300, 400]]);
    expect(edit.selected.value).toBe(0);
    await gesture(edit, [[300, 400]]);
    expect(edit.selected.value).toBeNull();
    edit.select(1);
    edit.onTap(pressed(300, 100) as unknown as MapMouseEvent);
    expect(edit.selected.value).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("splits into equal days, one press at a time, and undoes it", async () => {
    const save = vi.fn();
    const edit = (live = editing(east(3000), save, false, { of: [[0]], said: false, count: 1 }));
    edit.select(0);
    expect(edit.path.value).toMatchObject({ pieces: 1 });
    edit.split(3);
    expect(walks(edit)).toEqual(["1: 1", "2: 1", "3: 1"]);
    expect(splits()).toEqual([600, 1100]);
    await edit.leave();
    expect(last(save)[2]).toEqual([[0, 1, 2]]);
    expect(last(save)[3]).toEqual([{ was: 0, m: null }, { id: expect.any(String), m: null }, { id: expect.any(String), m: null }]);
    const again = (live = editing(east(3000), save, false, { of: [[0]], said: false, count: 1 }));
    again.select(0);
    again.split(2);
    again.undo();
    expect([again.dayCount.value, again.path.value?.pieces, again.edited.value]).toEqual([1, 1, false]);
    again.redo();
    expect([again.dayCount.value, again.path.value?.pieces]).toEqual([2, 2]);
  });

  it("takes the empty day after it, and adds one where the next has something in it", () => {
    const holds = { id: "c", sortOrder: 2, title: "Fly home" };
    const edit = (live = editing(east(4000), vi.fn(), false, { of: [[0]], said: true, count: 3, days: [{ pieces: [0] }, null, holds] }));
    edit.select(0);
    edit.split(2);
    expect([edit.dayCount.value, edit.path.value!.days]).toEqual([3, [0, 1]]);
    edit.split(3);
    // the day with something in it is the fourth now
    expect([edit.dayCount.value, edit.path.value!.days]).toEqual([4, [0, 1, 2]]);
    // and fewer takes the added day off again
    edit.split(1);
    expect([edit.dayCount.value, edit.path.value!.days]).toEqual([3, [0]]);
  });

  it("moves the other paths' days down with it", async () => {
    const save = vi.fn();
    const two = joinPieces([east(1000), east(1000).map((p) => ({ ...p, lat: p.lat - 0.01 }))]);
    const edit = (live = editing(two, save, false, { of: [[0], [1]], said: true, count: 2, days: [{ pieces: [0] }, { pieces: [1] }] }));
    edit.select(0);
    edit.split(2);
    expect(edit.segments.value.map((s) => s.days)).toEqual([[0, 1], [2]]);
    expect(walks(edit)).toEqual(["1: 0.5", "2: 0.5"]);
  });

  it("slides a split along the line, the others where they are", async () => {
    const save = vi.fn();
    const edit = (live = editing(east(3000), save, false, { of: [[0, 1, 2]], said: true, count: 3, days: [0, 1, 2].map(() => ({ pieces: [0] })) }));
    edit.select(0);
    expect(walks(edit)).toEqual(["1: 1", "2: 1", "3: 1"]);
    await gesture(edit, across(600, 800, 400));
    expect(walks(edit)).toEqual(["1: 1.4", "2: 0.6", "3: 1"]);
    expect(last(save)[3].map((d: { m: number | null }) => d.m && Math.round(d.m / 10) * 10)).toEqual([1400, 600, null]);
    // no further than leaves the next day some of it
    await gesture(edit, across(800, 1500, 400));
    expect(walks(edit)).toEqual(["1: 1.75", "2: 0.25", "3: 1"]);
    edit.undo();
    edit.undo();
    expect(walks(edit)).toEqual(["1: 1", "2: 1", "3: 1"]);
  });

  it("goes back to the days' own distances, though saving has since changed them on the list", () => {
    const a: { pieces: number[]; distanceM?: number } = { pieces: [0], distanceM: 1400 };
    const ranges = [{ fromM: 0, toM: 1400 }, { fromM: 1400, toM: 2000 }];
    const edit = (live = editing(east(2000), vi.fn(), false, { of: [[0, 1]], said: true, count: 2, days: [a, { pieces: [0] }], ranges }));
    edit.select(0);
    expect(walks(edit)).toEqual(["1: 1.4", "2: 0.6"]);
    edit.split(2);
    expect(walks(edit)).toEqual(["1: 1", "2: 1"]);
    delete a.distanceM;
    edit.undo();
    expect(walks(edit)).toEqual(["1: 1.4", "2: 0.6"]);
  });

  it("colours its dots by the day they're on, and has a pointer on a line and a hand on a dot", () => {
    const edit = (live = editing(east(3000), vi.fn(), false, { of: [[0, 1]], said: true, count: 2, days: [{ pieces: [0] }, { pieces: [0] }] }));
    const colours = () => (drawn.get("route-edit-anchors")!.features as unknown as GeoJSON.Feature[]).filter((f) => typeof f.properties!.key === "boolean").map((f) => f.properties!.color);
    expect(new Set(colours())).toEqual(new Set([null]));
    edit.select(0);
    expect([colours()[0], colours().at(-1)]).toEqual(["day 1", "day 2"]);
    const cursor = (x: number, y: number) => {
      edit.hover(pressed(x, y) as unknown as MapMouseEvent);
      return map.getCanvas().style.cursor;
    };
    // the line, its first end, the dot between its days, and off it
    expect([cursor(400, 400), cursor(100, 400), cursor(850, 400), cursor(400, 100)]).toEqual(["pointer", "grab", "grab", ""]);
  });

  it("shows a day given a path of its own all of it, as it's saved, and not a distance typed on another", () => {
    const two = joinPieces([east(2000), east(1000).map((p) => ({ ...p, lat: p.lat - 0.01 }))]);
    const ranges = [{ fromM: 0, toM: 500 }, { fromM: 500, toM: 2000 }];
    const edit = (live = editing(two, vi.fn(), false, { of: [[0, 1], []], said: true, count: 2, days: [{ pieces: [0], distanceM: 500 }, { pieces: [0] }], ranges }));
    edit.setDays(0, [1]);
    edit.setDays(1, [0]);
    edit.select(1);
    expect(walks(edit)).toEqual(["1: 1"]);
  });

  it("is deleted whole, its days kept", async () => {
    const save = vi.fn();
    const two = joinPieces([east(1000), east(1000).map((p) => ({ ...p, lat: p.lat - 0.01 }))]);
    const edit = (live = editing(two, save, false, { of: [[0], [1]], said: true, count: 2 }));
    edit.select(0);
    edit.removePath();
    expect(edit.selected.value).toBeNull();
    expect([edit.dayCount.value, edit.segments.value.map((s) => s.days)]).toEqual([2, [[1]]]);
    edit.undo();
    expect(edit.segments.value.map((s) => s.days)).toEqual([[0], [1]]);
  });
});

// The stroke being drawn and the stretch being rubbed out have a source of their own. A drag
// draws neither, so its moves, and the router's answers to them, leave that source alone
// rather than handing the map an empty draft again on each; a rub still shows its stretch as
// it goes, and takes it away as it lifts.
describe("the draft, through a gesture", () => {
  const drafts = () => {
    const sent: unknown[] = [];
    const set = drawn.set.bind(drawn);
    vi.spyOn(drawn, "set").mockImplementation((id, data) => {
      if (id === "route-edit-draft") sent.push(data);
      return set(id, data);
    });
    return sent;
  };
  afterEach(() => vi.restoreAllMocks());

  it("is left alone by a drag", async () => {
    const edit = (live = editing(east(3000)));
    routesBetween();
    const sent = drafts();
    await gesture(edit, [
      [700, 400],
      [700, 380],
      [700, 350],
      [700, 320],
      [700, 300],
    ]);
    expect(drawn.get("route-edit")!.features.length).toBeGreaterThan(0);
    expect(sent).toEqual([]);
    expect(drawn.get("route-edit-draft")!.features).toEqual([]);
  });

  it("shows a rub's stretch as it goes, and nothing once it lifts", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    const sent = drafts() as { features: unknown[] }[];
    await gesture(edit, across(650, 1050, 400));
    expect(sent.some((d) => d.features.length > 0)).toBe(true);
    expect(sent.at(-1)!.features).toEqual([]);
    expect(drawn.get("route-edit-draft")!.features).toEqual([]);
  });
});

// What the bar says before anything is tried (a first-time walkthrough, 2026-12-20): the drag
// tool over a map with nothing drawn said "Drag the line onto a trail", and the pen at county
// zoom said nothing until a stroke had already panned the map instead of drawing.
describe("the edit bar, before a press", () => {
  const says = (tool: Tool, line: boolean, gaps = false, drawable = true) => editHint({ tool, line, gaps, drawable });

  it("says to draw the route first, while there's nothing to drag or erase, and nothing once there is", () => {
    expect(says("drag", false)).toBe("Use Draw a line to draw the route first.");
    expect(says("erase", false)).toBe("Use Draw a line to draw the route first.");
    expect(says("draw", false)).toBe("");
    expect(says("drag", true)).toBe("");
  });

  it("says nothing of zooming in, further out than the pen draws", () => {
    expect(says("draw", false, false, false)).toBe("");
    expect(says("draw", true, false, false)).toBe("");
    expect(says("draw", true, true, false)).toBe("");
    expect(says("draw", true, true, true)).toBe("Draw across the gap to join the two sides.");
    // the other tools work at any zoom
    expect(says("drag", true, false, false)).toBe("");
  });

  it("speaks of a hike, never a walk", () => {
    const all = (["drag", "draw", "erase"] as Tool[]).flatMap((tool) =>
      [false, true].flatMap((line) => [false, true].flatMap((gaps) => [false, true].map((drawable) => editHint({ tool, line, gaps, drawable })))),
    );
    expect(all.filter((s) => /\bwalk/i.test(s))).toEqual([]);
  });

  it("on a route not yet drawn, says so for each tool picked", () => {
    const edit = (live = editing([], vi.fn(), true));
    expect(edit.note.value).toBe("");
    edit.setTool("drag");
    expect(edit.note.value).toBe("Use Draw a line to draw the route first.");
    edit.setTool("erase");
    expect(edit.note.value).toBe("Use Draw a line to draw the route first.");
  });

  it("follows the zoom as the map comes to rest: the gap is spoken of where the pen can draw across it", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    await gesture(edit, across(650, 1050, 400));
    zoom = 9;
    edit.setTool("draw");
    expect(edit.note.value).toBe("");
    zoom = 13;
    edit.onZoomEnd();
    expect(edit.note.value).toBe("Draw across the gap to join the two sides.");
  });

  it("leaves what a stroke had to say until a zoom changes what the pen can do", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("draw");
    await gesture(edit, through([600, 400], [600, 100]));
    const refused = "Start the line on the route and finish it back on the route, draw on from an end, or draw clear of it for a separate line.";
    expect(edit.note.value).toBe(refused);
    zoom = 13;
    edit.onZoomEnd();
    expect(edit.note.value).toBe(refused);
    zoom = 9;
    edit.onZoomEnd();
    expect(edit.note.value).toBe("");
  });
});

// A tap on a phone is a touch and then a mouse press the browser makes of it, which nothing ever
// lifts: the edit took it for another press, still down when the next stroke was drawn.
describe("a tap with the pen on a phone", () => {
  for (const [where, from] of [["close in", 15], ["too far out to draw", 9]] as const)
    it(`leaves the next stroke to start where it starts, ${where}`, async () => {
      zoom = from;
      const edit = (live = editing([], vi.fn(), true));
      await tap(edit, 400, 300);
      drawnAsIs();
      await gesture(edit, across(700, 900, 500));
      expect(edit.canUndo.value).toBe(true);
      const { lat, lng: lon } = fromPx(700, 500);
      expect(vi.mocked(snapToMapTrails).mock.lastCall![1][0]).toEqual({ lat, lon });
    });
});

// The pen further out than it draws: the press was refused and MapLibre panned the map under it
// (a first-time walkthrough, 2026-12-20). Now the press takes the map in, to where it was made.
describe("a pen press too far out to draw", () => {
  it("zooms the map in to where the trails show, centred on the press, and pans nothing", async () => {
    zoom = 9;
    const edit = (live = editing([], vi.fn(), true));
    press(edit, [[400, 300]]);
    expect(zoom).toBe(13);
    // the map's pan stays out of the press, and is back once it lifts
    expect(dragPan.disable).toHaveBeenCalledBefore(dragPan.enable);
    const ll = fromPx(400, 300);
    expect(easeTo).toHaveBeenCalledTimes(1);
    expect(easeTo.mock.calls[0]![0]).toMatchObject({ center: [ll.lng, ll.lat], zoom: 13 });
    await vi.waitFor(() => expect(edit.busy.value).toBe(false));
    expect(edit.canUndo.value).toBe(false);
    expect(snapToMapTrails).not.toHaveBeenCalled();
  });

  it("goes no more than six levels at a press, so a press on the whole world lands on a region", () => {
    zoom = 2;
    const edit = (live = editing([], vi.fn(), true));
    press(edit, [[400, 300]]);
    expect(easeTo.mock.calls[0]![0]).toMatchObject({ zoom: 8 });
  });

  it("draws nothing on a press while it's still zooming", async () => {
    zoom = 9;
    const edit = (live = editing([], vi.fn(), true));
    press(edit, [[400, 300]]);
    // still zooming, and past where the pen draws
    zooming = true;
    press(edit, [
      [400, 300],
      [500, 300],
      [600, 300],
    ]);
    expect(zoom).toBe(13);
    expect(dragPan.disable).toHaveBeenCalledTimes(2);
    expect(easeTo).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(snapToMapTrails).not.toHaveBeenCalled();
    zooming = false;
    drawnAsIs();
    await gesture(edit, across(300, 900, 300));
    expect(edit.canUndo.value).toBe(true);
  });

  it("draws, once the map is in", async () => {
    zoom = 9;
    const edit = (live = editing([], vi.fn(), true));
    press(edit, [[400, 300]]);
    drawnAsIs();
    await gesture(edit, across(300, 900, 300));
    expect(edit.canUndo.value).toBe(true);
    expect(easeTo).toHaveBeenCalledTimes(1);
  });
});
