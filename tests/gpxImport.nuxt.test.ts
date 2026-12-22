// A route file is read asynchronously, through the editor controller — which is a
// singleton. So "which list is open" can change while a file is being read, and a
// late parse must not land its route on whatever list came next; and the pin offer
// the file leaves behind is only good for the list it was made on.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref, shallowRef, nextTick } from "vue";
import { useGpxImport } from "~/composables/useGpxImport";
import { applyOps, MAX_WAYPOINTS, type Op } from "~~/shared/ops";
import { cumulativeM, decodePolyline, routePieces } from "~~/shared/polyline";
import { TOO_LONG } from "~~/shared/trails/limits";
import type { ListSnapshot, Waypoint } from "~~/shared/types";
import { snapshotFor } from "./helpers/list";

// The trails worker is the browser's; here its answer is whatever a test says it is.
const { snapToMapTrails, heightsOnMapTerrain } = vi.hoisted(() => ({ snapToMapTrails: vi.fn(), heightsOnMapTerrain: vi.fn() }));
vi.mock("~/utils/trails", () => ({ snapToMapTrails, heightsOnMapTerrain }));
beforeEach(() => {
  snapToMapTrails.mockReset();
  heightsOnMapTerrain.mockReset();
});

const snapshot = (title: string, overrides: Partial<ListSnapshot> = {}): ListSnapshot =>
  snapshotFor({ shareCode: "SNAPCODE0001", slug: "test-list", title, ...overrides });

const track = `<?xml version="1.0"?>
<gpx version="1.1"><trk><trkseg>
  <trkpt lat="45.5000" lon="-121.7000"><ele>1000</ele></trkpt>
  <trkpt lat="45.5100" lon="-121.6900"><ele>1100</ele></trkpt>
</trkseg></trk></gpx>`;

// more marked places than a list can hold, spread along the track so none dedupe
const trackWithPins = track.replace(
  "</trkseg></trk>",
  `</trkseg></trk>${Array.from(
    { length: MAX_WAYPOINTS + 50 },
    (_, i) => `<wpt lat="${(45.5 + (i / (MAX_WAYPOINTS + 50)) * 0.01).toFixed(6)}" lon="${(-121.7 + (i / (MAX_WAYPOINTS + 50)) * 0.01).toFixed(6)}"><name>Place ${i}</name></wpt>`,
  ).join("")}`,
);

// the input only needs this much File; holding `text()` keeps a real parse in flight
function fileOf(text: string, hold?: (release: (t: string) => void) => void) {
  const bytes = new TextEncoder().encode(text);
  // `hold` keeps the browser's read of the whole file pending until it's released, however
  // the reader asks for it (the twelve-byte sniff of its head stays immediate)
  const held = () => new Promise<string>((resolve) => hold!(resolve));
  const file = {
    size: bytes.length,
    slice: () => ({ arrayBuffer: async () => bytes.buffer }),
    arrayBuffer: () => (hold ? held().then((t) => new TextEncoder().encode(t).buffer) : Promise.resolve(bytes.buffer)),
    text: () => (hold ? held() : Promise.resolve(text)),
  };
  const input = document.createElement("input");
  Object.defineProperty(input, "files", { value: [file] });
  return { target: input } as unknown as Event;
}

describe("a route file read that outlives its list", () => {
  it("drops a parse that finishes after the controller has loaded another list", async () => {
    const epochRef = shallowRef(1);
    const current = ref<ListSnapshot | null>(snapshot("First list"));
    const setMeta = vi.fn();
    const importer = useGpxImport({
      epochRef,
      snapshot: current,
      setMeta,
      addWaypoint: vi.fn(),
      reshapeRoute: vi.fn(),
    });

    let release: ((t: string) => void) | undefined;
    const reading = importer.onGpx(fileOf(track, (r) => (release = r)));
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    expect(importer.gpxBusy.value).toBe(true);

    // the same controller loads a second list before the browser finishes the read
    epochRef.value++;
    current.value = snapshot("Second list");
    release!(track);
    await reading;

    expect(setMeta).not.toHaveBeenCalled();
    expect(importer.pending.value).toBeNull();
    expect(importer.gpxBusy.value).toBe(false);
  });

  it("clears a held offer, and takes no yes for it, once the list changes", async () => {
    const epochRef = shallowRef(1);
    const current = ref<ListSnapshot | null>(snapshot("A list"));
    const addWaypoint = vi.fn();
    const importer = useGpxImport({
      epochRef,
      snapshot: current,
      setMeta: vi.fn(),
      addWaypoint,
      reshapeRoute: vi.fn(),
    });
    await importer.onGpx(fileOf(trackWithPins));
    expect(importer.pending.value?.pins.length).toBeGreaterThan(0);

    // `dispose(); startDraft()` swaps the list in one tick without unmounting the head
    epochRef.value = 2;
    await nextTick();
    expect(importer.pending.value).toBeNull();

    // and an offer captured before the swap is no answer for the new list either
    importer.pending.value = { geometry: "", pins: [], kindOf: () => "landmark", epoch: 1 };
    await importer.confirmPins();
    expect(addWaypoint).not.toHaveBeenCalled();
  });
});

describe("the pin offer is bounded by the room the list has", () => {
  const routeEnds = [
    { id: "wp-start", kind: "trailhead" as const, alongM: 0 },
    { id: "wp-end", kind: "end" as const, alongM: 1_000 },
  ];

  it("offers only as many pins as fit after the route's own ends", async () => {
    const current = ref<ListSnapshot | null>(snapshot("Empty list"));
    const importer = useGpxImport({
      epochRef: shallowRef(1),
      snapshot: current,
      // the reducer seeds the ends when the geometry lands; the offer must count them
      setMeta: vi.fn(() => { current.value!.waypoints = routeEnds; }),
      addWaypoint: vi.fn(),
      reshapeRoute: vi.fn(),
    });
    await importer.onGpx(fileOf(trackWithPins));
    expect(importer.pending.value?.pins).toHaveLength(MAX_WAYPOINTS - routeEnds.length);
  });

  it("stops at the cap if the list filled while the offer stood", async () => {
    const current = ref<ListSnapshot | null>(snapshot("Empty list"));
    const addWaypoint = vi.fn();
    const importer = useGpxImport({
      epochRef: shallowRef(1),
      snapshot: current,
      setMeta: vi.fn(() => { current.value!.waypoints = routeEnds; }),
      addWaypoint,
      reshapeRoute: vi.fn(),
    });
    await importer.onGpx(fileOf(trackWithPins));
    // a collaborator takes every slot while the question is on screen: a yes now
    // must not queue a single op the reducer would drop
    current.value!.waypoints = Array.from({ length: MAX_WAYPOINTS }, (_, i) => ({
      id: `waypoint-${i}`,
      kind: "landmark" as const,
      alongM: i * 10,
    }));
    await importer.confirmPins();
    expect(addWaypoint).not.toHaveBeenCalled();
  });
});

// A list can have a distance before it has a route: the one typed off a sign. The file's
// measurement went over it without a word (18 mi became 8.2 in the review that found it).
describe("a typed distance the file's own takes the place of", () => {
  // a list whose setMeta lands, as the reducer's does
  function importerOn(start: Partial<ListSnapshot>) {
    const current = ref<ListSnapshot | null>(snapshot("Trip", start));
    const importer = useGpxImport({
      epochRef: shallowRef(1),
      snapshot: current,
      setMeta: (patch) => {
        current.value = { ...current.value!, ...patch } as ListSnapshot;
      },
      addWaypoint: vi.fn(),
      reshapeRoute: vi.fn(),
    });
    return { current, importer };
  }
  const TYPED_M = 28_968; // 18 mi

  it("says so, and puts the typed figure back when asked", async () => {
    const { current, importer } = importerOn({ trailDistanceM: TYPED_M });
    await importer.onGpx(fileOf(track));
    const fileM = current.value!.trailDistanceM!;
    expect(fileM).not.toBe(TYPED_M);
    expect(importer.replaced.value).toMatchObject({ wasM: TYPED_M, nowM: fileM });

    importer.keepTyped();
    expect(current.value!.trailDistanceM).toBe(TYPED_M);
    expect(importer.replaced.value).toBeNull();
    // the route itself stays: only the figure went back
    expect(current.value!.routeGeometry).toBeTruthy();
  });

  it("says nothing of a total several trails had set aside, nor offers it back", async () => {
    const day = (id: string, sortOrder: number) => ({
      id,
      sortOrder,
      distanceM: 8_000,
      entries: [{ id: `${id}-w`, label: "Hike", kind: "walk" as const, trailUrl: `https://www.alltrails.com/trail/japan/${id}` }],
    });
    const { importer } = importerOn({ trailDistanceM: TYPED_M, days: [day("taisen", 0), day("aso", 1)] });
    await importer.onGpx(fileOf(track));
    expect(importer.replaced.value).toBeNull();
  });

  it("says nothing when there was no typed distance to lose", async () => {
    // none at all
    const blank = importerOn({});
    await blank.importer.onGpx(fileOf(track));
    expect(blank.importer.replaced.value).toBeNull();

    // one a file put there: replacing a file changes the distance as a matter of course
    const second = importerOn({});
    await second.importer.onGpx(fileOf(track));
    second.current.value = { ...second.current.value!, trailDistanceM: TYPED_M };
    await second.importer.onGpx(fileOf(track));
    expect(second.importer.replaced.value).toBeNull();

    // the same distance, give or take a track's noise
    const measured = blank.current.value!.trailDistanceM!;
    const close = importerOn({ trailDistanceM: measured + 50 });
    await close.importer.onGpx(fileOf(track));
    expect(close.importer.replaced.value).toBeNull();
  });

  it("drops the notice once the distance is typed over", async () => {
    const { current, importer } = importerOn({ trailDistanceM: TYPED_M });
    await importer.onGpx(fileOf(track));
    expect(importer.replaced.value).not.toBeNull();
    current.value = { ...current.value!, trailDistanceM: 5_000 };
    await nextTick();
    expect(importer.replaced.value).toBeNull();
  });
});

// The file's line goes onto the map's own trails on the way in, and the file's line is one
// tap away. Where the trails can't be had, or the map has few along it, the file's is kept.
describe("an imported line onto the map's trails", () => {
  const ORIGIN = "https://tiles.test";
  // the same two ends as `track`, by way of a bend the trail takes
  const onTrail = [
    { lat: 45.5, lon: -121.7 },
    { lat: 45.5035, lon: -121.6975 },
    { lat: 45.51, lon: -121.69 },
  ];

  // a list whose ops land through the real reducer, so the pins and the ends behave as stored
  function importerOn(opts: { trailOrigin?: string } = { trailOrigin: ORIGIN }) {
    const current = ref<ListSnapshot | null>(snapshot("Trip"));
    const epochRef = shallowRef(1);
    const apply = (ops: Op[]) => {
      current.value = applyOps(JSON.parse(JSON.stringify(current.value)), ops) as ListSnapshot;
    };
    let n = 0;
    const importer = useGpxImport(
      {
        epochRef,
        snapshot: current,
        setMeta: (patch) => apply([{ t: "setMeta", patch }]),
        addWaypoint: (alongM, kind, label) => apply([{ t: "addWaypoint", waypoint: { id: `pin-${++n}`, kind, alongM, label } }]),
        reshapeRoute: (patch, pins) => {
          apply([{ t: "setMeta", patch }]);
          const kept = new Set(pins.map((p) => p.id));
          const seeded = new Set((current.value!.waypoints ?? []).map((w) => w.id));
          apply([
            ...[...seeded].filter((id) => !kept.has(id)).map((id): Op => ({ t: "removeWaypoint", id })),
            ...pins.map((p): Op => (seeded.has(p.id) ? { t: "updateWaypoint", id: p.id, patch: p } : { t: "addWaypoint", waypoint: p })),
          ]);
        },
      },
      opts,
    );
    return { current, epochRef, importer };
  }
  const lengthOf = (geometry: string | undefined) => cumulativeM(decodePolyline(geometry ?? "")).at(-1) ?? 0;

  it("keeps the trail's line and its length, and the file's climb", async () => {
    snapToMapTrails.mockResolvedValue({ points: onTrail, stretches: [{ points: onTrail, onTrail: true }], coverage: 1 });
    const { current, importer } = importerOn();
    await importer.onGpx(fileOf(track));

    expect(snapToMapTrails).toHaveBeenCalledWith(ORIGIN, [{ lat: 45.5, lon: -121.7 }, { lat: 45.51, lon: -121.69 }], "track");
    expect(decodePolyline(current.value!.routeGeometry!)).toHaveLength(3);
    expect(current.value!.trailDistanceM).toBe(Math.round(lengthOf(current.value!.routeGeometry)));
    expect(current.value!.trailAscentM).toBe(100);
    expect(importer.snapped.value?.kind).toBe("snapped");
  });

  it("puts the file's own line back, with the pins placed since", async () => {
    snapToMapTrails.mockResolvedValue({ points: onTrail, stretches: [{ points: onTrail, onTrail: true }], coverage: 1 });
    const { current, importer } = importerOn();
    await importer.onGpx(fileOf(track));
    const snappedM = current.value!.trailDistanceM!;
    // a pin dropped halfway, and the finish named
    current.value!.waypoints!.push({ id: "spring", kind: "water", alongM: Math.round(snappedM / 2), label: "Spring" });
    current.value!.waypoints!.find((w) => w.kind === "end")!.label = "Lake";

    importer.keepFileLine();

    expect(decodePolyline(current.value!.routeGeometry!)).toHaveLength(2);
    const fileM = current.value!.trailDistanceM!;
    expect(fileM).toBeLessThan(snappedM);
    const pins = current.value!.waypoints! as Waypoint[];
    expect(pins.map((w) => w.id).sort()).toEqual(["spring", "wp-end", "wp-start"]);
    expect(pins.find((w) => w.kind === "end")).toMatchObject({ label: "Lake", alongM: Math.round(lengthOf(current.value!.routeGeometry)) });
    // the spring stays at its place, near the middle of the straight line
    expect(Math.abs(pins.find((w) => w.id === "spring")!.alongM - fileM / 2)).toBeLessThan(fileM * 0.1);
    expect(importer.snapped.value).toBeNull();
  });

  // two areas of one trip: the trails would be asked for a way from one to the other, 100 km of
  // road, if the two were matched as one line
  describe("a file of several tracks", () => {
    const far = `<trk><trkseg><trkpt lat="44.5000" lon="-121.7000"><ele>500</ele></trkpt><trkpt lat="44.5100" lon="-121.6900"><ele>650</ele></trkpt></trkseg></trk>`;
    const two = track.replace("</gpx>", `${far}</gpx>`);
    const snapsOnly = (ok: (lat: number) => boolean) =>
      snapToMapTrails.mockImplementation(async (_o: string, pts: { lat: number; lon: number }[]) => {
        if (!ok(pts[0]!.lat)) throw new Error("tile 1/2: 503");
        const bend = { lat: pts[0]!.lat + 0.005, lon: -121.6955 };
        return { points: [pts[0]!, bend, pts[1]!], stretches: [], coverage: 1 };
      });

    it("matches each track on its own, and keeps them apart", async () => {
      snapsOnly(() => true);
      const { current, importer } = importerOn();
      await importer.onGpx(fileOf(two));
      expect(snapToMapTrails.mock.calls.map((c) => c[1])).toEqual([
        [{ lat: 45.5, lon: -121.7 }, { lat: 45.51, lon: -121.69 }],
        [{ lat: 44.5, lon: -121.7 }, { lat: 44.51, lon: -121.69 }],
      ]);
      expect(routePieces(decodePolyline(current.value!.routeGeometry!)).map((p) => p.length)).toEqual([3, 3]);
      // 2.8 km or so of trail, and none of the 110 between
      expect(current.value!.trailDistanceM).toBeLessThan(3_000);
      expect(current.value!.trailAscentM).toBe(250);
      expect(current.value!.trailDescentM ?? 0).toBe(0);
      importer.keepFileLine();
      expect(routePieces(decodePolyline(current.value!.routeGeometry!)).map((p) => p.length)).toEqual([2, 2]);
    });

    it("keeps the file's line for the one the trails can't take", async () => {
      snapsOnly((lat) => lat > 45);
      const { current, importer } = importerOn();
      await importer.onGpx(fileOf(two));
      expect(routePieces(decodePolyline(current.value!.routeGeometry!)).map((p) => p.length)).toEqual([3, 2]);
      expect(importer.snapped.value?.kind).toBe("snapped");
    });

    it("says the trails couldn't be reached when none could", async () => {
      snapsOnly(() => false);
      const { current, importer } = importerOn();
      await importer.onGpx(fileOf(two));
      expect(routePieces(decodePolyline(current.value!.routeGeometry!)).map((p) => p.length)).toEqual([2, 2]);
      expect(importer.snapped.value?.kind).toBe("unreached");
    });
  });

  it("keeps the file's line when the trails can't be reached, and says so", async () => {
    snapToMapTrails.mockRejectedValue(new Error("tile 1/2: 503"));
    const { current, importer } = importerOn();
    await importer.onGpx(fileOf(track));
    expect(decodePolyline(current.value!.routeGeometry!)).toHaveLength(2);
    expect(importer.snapped.value?.kind).toBe("unreached");
  });

  it("keeps the file's line where the map has few trails along it", async () => {
    snapToMapTrails.mockResolvedValue({ points: onTrail, stretches: [{ points: onTrail, onTrail: false }], coverage: 0.2 });
    const { current, importer } = importerOn();
    await importer.onGpx(fileOf(track));
    expect(decodePolyline(current.value!.routeGeometry!)).toHaveLength(2);
    expect(importer.snapped.value?.kind).toBe("sparse");
  });

  it("says a route too long to snap was kept as it is", async () => {
    snapToMapTrails.mockRejectedValue(new Error(TOO_LONG));
    const { importer } = importerOn();
    await importer.onGpx(fileOf(track));
    expect(importer.snapped.value?.kind).toBe("long");
  });

  it("writes nothing when the list changes while the trails are read", async () => {
    let answer: (m: unknown) => void = () => {};
    snapToMapTrails.mockReturnValue(new Promise((r) => (answer = r)));
    const { current, epochRef, importer } = importerOn();
    const reading = importer.onGpx(fileOf(track));
    await vi.waitFor(() => expect(importer.gpxStage.value).toBe("snapping"));
    epochRef.value++;
    answer({ points: onTrail, stretches: [], coverage: 1 });
    await reading;
    expect(current.value!.routeGeometry).toBeFalsy();
    expect(importer.snapped.value).toBeNull();
  });
});

// A planner's export of a line drawn on a map often carries no heights, and its climb was
// stored as nothing. It takes them from the ground under it, the map's own elevation tiles.
describe("a file with no heights", () => {
  const flat = track.replace(/<ele>\d+<\/ele>/g, "");
  function importerOn() {
    const current = ref<ListSnapshot | null>(snapshot("Trip"));
    const setMeta = vi.fn();
    const importer = useGpxImport(
      { epochRef: shallowRef(1), snapshot: current, setMeta, addWaypoint: vi.fn(), reshapeRoute: vi.fn() },
      { elevationOrigin: "https://dem.test" },
    );
    return { importer, setMeta };
  }

  it("takes its climb and profile from the terrain under its line", async () => {
    // 1.4 km, every 18 m, up 300 m
    heightsOnMapTerrain.mockImplementation(async (_o: string, line: unknown[]) => {
      expect(line).toHaveLength(2);
      return Array.from({ length: 80 }, (_, i) => 1000 + (300 * i) / 79);
    });
    const { importer, setMeta } = importerOn();
    await importer.onGpx(fileOf(flat));
    const patch = setMeta.mock.calls[0]![0];
    expect(heightsOnMapTerrain).toHaveBeenCalledWith("https://dem.test", expect.any(Array));
    expect(patch.trailAscentM).toBeGreaterThan(250);
    expect(patch.trailDescentM).toBe(0);
    expect(patch.trailProfile).toBeTruthy();
  });

  it("reads each track's ground apart, and climbs nothing between them", async () => {
    // 1,000 m up to 1,300 under the first, 200 up to 300 under the second
    heightsOnMapTerrain.mockImplementation(async (_o: string, line: { lat: number }[]) =>
      Array.from({ length: 80 }, (_, i) => (line[0]!.lat > 45 ? 1000 + (300 * i) / 79 : 200 + (100 * i) / 79)),
    );
    const { importer, setMeta } = importerOn();
    const second = `<trk><trkseg><trkpt lat="44.5000" lon="-121.7000"/><trkpt lat="44.5100" lon="-121.6900"/></trkseg></trk>`;
    await importer.onGpx(fileOf(flat.replace("</gpx>", `${second}</gpx>`)));
    expect(heightsOnMapTerrain).toHaveBeenCalledTimes(2);
    const patch = setMeta.mock.calls[0]![0];
    expect(patch.trailAscentM).toBeGreaterThan(350);
    expect(patch.trailAscentM).toBeLessThanOrEqual(400);
    expect(patch.trailDescentM).toBe(0);
  });

  it("keeps none when the terrain can't be had", async () => {
    heightsOnMapTerrain.mockRejectedValue(new Error("elevation 12/1/2: 503"));
    const { importer, setMeta } = importerOn();
    await importer.onGpx(fileOf(flat));
    expect(setMeta.mock.calls[0]![0]).toMatchObject({ trailAscentM: 0, trailProfile: "" });
  });

  it("doesn't ask when the file has heights of its own", async () => {
    const { importer } = importerOn();
    await importer.onGpx(fileOf(track));
    expect(heightsOnMapTerrain).not.toHaveBeenCalled();
  });
});

describe("a file for one day of a trip", () => {
  it("hands its line over and leaves the route's own fields alone", async () => {
    const setMeta = vi.fn();
    const into = vi.fn(async () => {});
    const importer = useGpxImport({ snapshot: ref<ListSnapshot | null>(snapshot("Trip")), setMeta, addWaypoint: vi.fn(), reshapeRoute: vi.fn() });
    await importer.onGpx(fileOf(track), into);
    expect(into.mock.calls).toEqual([[[expect.objectContaining({ lat: 45.5, lon: -121.7 }), expect.objectContaining({ lat: 45.51, lon: -121.69 })]]]);
    expect(setMeta).not.toHaveBeenCalled();
    expect(importer.gpxBusy.value).toBe(false);
  });
});
