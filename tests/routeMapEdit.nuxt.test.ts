// What the bar under the expanded map says as a gesture ends (app/composables/useRouteMapEdit):
// the way on after a rub leaves a gap, and the answer to a line drawn where it can't go, which
// the gesture's end used to write over with the tool's own hint.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Map as GlMap, MapMouseEvent } from "maplibre-gl";
import { editHint, useRouteMapEdit, type Tool } from "~/composables/useRouteMapEdit";
import { routeOnMapTrails, snapToMapTrails } from "~/utils/trails";
import { cumulativeM, decodePolyline } from "~~/shared/polyline";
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
const map = {
  project: ([lon, lat]: [number, number]) => toPx(lon, lat),
  unproject: ([x, y]: [number, number]) => fromPx(x, y),
  getZoom: () => zoom,
  isZooming: () => zooming,
  easeTo,
  getCenter: () => ({ lat: at(0, 0).lat, lng: at(0, 0).lon }),
  getCanvas: () => ({ style: {} }),
  dragPan: { enable: () => {}, disable: () => {} },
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

function editing(line: LatLon[], save = vi.fn(), fresh = false) {
  const edit = useRouteMapEdit({
    map: () => map,
    styled: () => true,
    line: () => line,
    trailM: () => undefined,
    origin: "",
    reachPx: () => 12,
    mapPoint: (x, y) => [x, y],
    ink: () => ({ line: "#000", edge: "#fff", rim: "#fff" }),
    save,
    redraw: () => {},
  });
  edit.start(fresh);
  return edit;
}

/** a press at (x, y), moves through the points after it, and a lift at the last, which is not
 *  waited for; what the map heard is handed back */
function press(edit: ReturnType<typeof editing>, path: [number, number][]) {
  const [x0, y0] = path[0]!;
  const ll = fromPx(x0, y0);
  const down = { originalEvent: { button: 0, clientX: x0, clientY: y0 }, point: { x: x0, y: y0 }, lngLat: ll, preventDefault: vi.fn() };
  edit.onDown(down as unknown as MapMouseEvent);
  for (const [x, y] of path.slice(1)) window.dispatchEvent(new MouseEvent("pointermove", { clientX: x, clientY: y }));
  const [x1, y1] = path.at(-1)!;
  window.dispatchEvent(new MouseEvent("pointerup", { clientX: x1, clientY: y1 }));
  return down;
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
afterEach(() => {
  live?.cancel();
  live = null;
  zoom = 15;
  zooming = false;
  easeTo.mockClear();
  vi.mocked(routeOnMapTrails).mockReset();
  vi.mocked(snapToMapTrails).mockReset();
});

/** the trails, for a drag: a leg from each point asked for to the next */
const routesBetween = () =>
  vi.mocked(routeOnMapTrails).mockImplementation(async (_origin, pts) => pts.slice(1).map((p, i) => ({ points: [pts[i]!, p], onTrail: true })));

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
    expect(edit.note.value).toBe("Drag the line onto a trail. Tap a point to take it out.");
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
    vi.mocked(snapToMapTrails).mockImplementation(async (_origin, pts) => ({ stretches: [{ points: [...pts], onTrail: true }] }) as never);
    edit.setTool("draw");
    await gesture(edit, through(...corners));
    await edit.done();
    const [, reshaped] = save.mock.calls[0] as [LatLon[], { geometry: string }];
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

describe("the edit bar, as a gesture ends", () => {
  it("says how to join the gap a rub has left", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    // along the line from 1.1 km to 1.9 km
    await gesture(edit, across(650, 1050, 400));
    expect(edit.note.value).toBe("Erase more, or join the gap up: tap it with Drag the line, or draw across it.");
    edit.setTool("drag");
    expect(edit.note.value).toBe("Tap the gap to join it along the trails, or drag it onto one.");
  });

  it("stops speaking of a gap once it is undone, and speaks of it again on redo", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    await gesture(edit, across(650, 1050, 400));
    edit.undo();
    expect(edit.note.value).toBe("Drag along the line to erase it, or tap between two points to erase that part.");
    edit.redo();
    expect(edit.note.value).toBe("Erase more, or join the gap up: tap it with Drag the line, or draw across it.");
  });

  it("saves on Done the line a drag's last route leaves, pressed before that route has come", async () => {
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
    const done = edit.done();
    expect(save).not.toHaveBeenCalled();
    answer();
    await done;
    expect(save).toHaveBeenCalledTimes(1);
    expect(edit.editing.value).toBe(false);
  });

  it("answers a line drawn nowhere near the route with where to draw it", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("draw");
    // 600 m north of the route, and along it
    await gesture(edit, across(300, 900, 100));
    expect(edit.note.value).toBe("Start the line on the route and finish it back on the route, or draw on from an end.");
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

  it("says to draw the route first, while there's nothing to drag or erase", () => {
    expect(says("drag", false)).toBe("Use Draw a line to draw the route first.");
    expect(says("erase", false)).toBe("Use Draw a line to draw the route first.");
    expect(says("draw", false)).toBe("Draw the hike along the trails, from where it starts.");
    expect(says("drag", true)).toBe("Drag the line onto a trail. Tap a point to take it out.");
  });

  it("says the pen's press takes the map in, further out than it draws", () => {
    expect(says("draw", false, false, false)).toBe("Tap where the hike starts to zoom in there.");
    expect(says("draw", true, false, false)).toBe("Tap the map to zoom in close enough to draw.");
    expect(says("draw", true, true, false)).toBe("Tap the map to zoom in close enough to draw.");
    expect(says("draw", true, true, true)).toBe("Draw across the gap to join the route up.");
    // the other tools work at any zoom
    expect(says("drag", true, false, false)).toBe("Drag the line onto a trail. Tap a point to take it out.");
  });

  it("speaks of a hike, never a walk", () => {
    const all = (["drag", "draw", "erase"] as Tool[]).flatMap((tool) =>
      [false, true].flatMap((line) => [false, true].flatMap((gaps) => [false, true].map((drawable) => editHint({ tool, line, gaps, drawable })))),
    );
    expect(all.filter((s) => /\bwalk/i.test(s))).toEqual([]);
  });

  it("on a route not yet drawn, says so for each tool picked", () => {
    const edit = (live = editing([], vi.fn(), true));
    expect(edit.note.value).toBe("Draw the hike along the trails, from where it starts.");
    edit.setTool("drag");
    expect(edit.note.value).toBe("Use Draw a line to draw the route first.");
    edit.setTool("erase");
    expect(edit.note.value).toBe("Use Draw a line to draw the route first.");
  });

  it("follows the zoom as the map comes to rest, so the pen's hint is right before it's tried", () => {
    zoom = 8;
    const edit = (live = editing([], vi.fn(), true));
    expect(edit.note.value).toBe("Tap where the hike starts to zoom in there.");
    zoom = 12;
    edit.onZoomEnd();
    expect(edit.note.value).toBe("Draw the hike along the trails, from where it starts.");
    zoom = 9;
    edit.onZoomEnd();
    expect(edit.note.value).toBe("Tap where the hike starts to zoom in there.");
  });

  it("leaves what a stroke had to say until a zoom changes what the pen can do", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("draw");
    await gesture(edit, across(300, 900, 100));
    const refused = "Start the line on the route and finish it back on the route, or draw on from an end.";
    expect(edit.note.value).toBe(refused);
    zoom = 13;
    edit.onZoomEnd();
    expect(edit.note.value).toBe(refused);
    zoom = 9;
    edit.onZoomEnd();
    expect(edit.note.value).toBe("Tap the map to zoom in close enough to draw.");
  });
});

// The pen further out than it draws: the press was refused and MapLibre panned the map under it
// (a first-time walkthrough, 2026-12-20). Now the press takes the map in, to where it was made.
describe("a pen press too far out to draw", () => {
  it("zooms the map in to where the trails show, centred on the press, and pans nothing", async () => {
    zoom = 9;
    const edit = (live = editing([], vi.fn(), true));
    const down = press(edit, [[400, 300]]);
    expect(down.preventDefault).toHaveBeenCalled();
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

  it("draws nothing on a press while it's still zooming, as a phone's tap presses twice", async () => {
    zoom = 9;
    const edit = (live = editing([], vi.fn(), true));
    press(edit, [[400, 300]]);
    // still zooming, and past where the pen draws: the mouse press a tap becomes, as it lifts
    zooming = true;
    const down = press(edit, [
      [400, 300],
      [500, 300],
      [600, 300],
    ]);
    expect(down.preventDefault).toHaveBeenCalled();
    expect(easeTo).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(snapToMapTrails).not.toHaveBeenCalled();
    zooming = false;
    vi.mocked(snapToMapTrails).mockImplementation(async (_origin, pts) => ({ stretches: [{ points: [...pts], onTrail: true }] }) as never);
    await gesture(edit, across(300, 900, 300));
    expect(edit.canUndo.value).toBe(true);
  });

  it("draws, once the map is in", async () => {
    zoom = 9;
    const edit = (live = editing([], vi.fn(), true));
    press(edit, [[400, 300]]);
    vi.mocked(snapToMapTrails).mockImplementation(async (_origin, pts) => ({ stretches: [{ points: [...pts], onTrail: true }] }) as never);
    await gesture(edit, across(300, 900, 300));
    expect(edit.canUndo.value).toBe(true);
    expect(easeTo).toHaveBeenCalledTimes(1);
  });
});
