// What the bar under the expanded map says as a gesture ends (app/composables/useRouteMapEdit):
// the way on after a rub leaves a gap, and the answer to a line drawn where it can't go, which
// the gesture's end used to write over with the tool's own hint.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Map as GlMap, MapMouseEvent } from "maplibre-gl";
import { useRouteMapEdit } from "~/composables/useRouteMapEdit";
import type { LatLon } from "~~/shared/routeCodec";
import { at, east, en } from "./helpers/trailTiles";

// nothing here reaches the trails: the rub takes no routing, and the stroke is refused first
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

const map = {
  project: ([lon, lat]: [number, number]) => toPx(lon, lat),
  unproject: ([x, y]: [number, number]) => fromPx(x, y),
  getZoom: () => 15,
  getCenter: () => ({ lat: at(0, 0).lat, lng: at(0, 0).lon }),
  getCanvas: () => ({ style: {} }),
  dragPan: { enable: () => {}, disable: () => {} },
} as unknown as GlMap;

function editing(line: LatLon[]) {
  const edit = useRouteMapEdit({
    map: () => map,
    styled: () => false,
    line: () => line,
    trailM: () => undefined,
    origin: "",
    reachPx: () => 12,
    mapPoint: (x, y) => [x, y],
    ink: () => ({ line: "#000", edge: "#fff", rim: "#fff" }),
    save: vi.fn(),
    redraw: () => {},
  });
  edit.start();
  return edit;
}

/** a press at (x, y), moves through the points after it, and a lift at the last */
async function gesture(edit: ReturnType<typeof editing>, path: [number, number][]) {
  const [x0, y0] = path[0]!;
  const ll = fromPx(x0, y0);
  edit.onDown({
    originalEvent: { button: 0, clientX: x0, clientY: y0 },
    point: { x: x0, y: y0 },
    lngLat: ll,
    preventDefault: () => {},
  } as unknown as MapMouseEvent);
  for (const [x, y] of path.slice(1)) window.dispatchEvent(new MouseEvent("pointermove", { clientX: x, clientY: y }));
  const [x1, y1] = path.at(-1)!;
  window.dispatchEvent(new MouseEvent("pointerup", { clientX: x1, clientY: y1 }));
  await vi.waitFor(() => expect(edit.busy.value).toBe(false));
  await new Promise((r) => setTimeout(r, 0));
}

/** from x0 to x1 at height y, a point every 20 pixels */
const across = (x0: number, x1: number, y: number): [number, number][] =>
  Array.from({ length: Math.abs(x1 - x0) / 20 + 1 }, (_, i) => [x0 + Math.sign(x1 - x0) * i * 20, y]);

let live: ReturnType<typeof editing> | null = null;
afterEach(() => {
  live?.cancel();
  live = null;
});

describe("the edit bar, as a gesture ends", () => {
  it("says how to join the gap a rub has left", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    // along the line from 1.1 km to 1.9 km
    await gesture(edit, across(650, 1050, 400));
    expect(edit.note.value).toBe("Rub out more, or join the gap up: tap it with Drag the line, or draw across it.");
    edit.setTool("drag");
    expect(edit.note.value).toBe("Tap the gap to join it along the trails, or drag it onto one.");
  });

  it("stops speaking of a gap once it is undone, and speaks of it again on redo", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("erase");
    await gesture(edit, across(650, 1050, 400));
    edit.undo();
    expect(edit.note.value).toBe("Rub out a stretch of the line, or tap between two points to take that out.");
    edit.redo();
    expect(edit.note.value).toBe("Rub out more, or join the gap up: tap it with Drag the line, or draw across it.");
  });

  it("answers a line drawn nowhere near the route with where to draw it", async () => {
    const edit = (live = editing(east(3000)));
    edit.setTool("draw");
    // 600 m north of the route, and along it
    await gesture(edit, across(300, 900, 100));
    expect(edit.note.value).toBe("Start the line on the route and finish it back on the route, or draw on from an end.");
  });
});
