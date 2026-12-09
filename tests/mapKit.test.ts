// What the trip map asks for, and when. Each file used to wait for the one before it: the style
// for MapLibre, MapLibre's worker for a map to be made, the index of the ground's tiles for the
// style to be on that map. Four round trips in a row before a first tile, on a phone's signal.
// Now they are asked for together (utils/mapKit), and that order is what's checked here, with
// MapLibre and the network stood in for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { baseStyleUrl } from "~/utils/topoStyle";

const WORKER = "/_nuxt/maplibre-worker.mjs";
vi.mock("maplibre-gl", () => ({ setWorkerUrl: vi.fn() }));
vi.mock("maplibre-contour", () => ({
  default: {
    DemSource: class {
      setupMaplibre() {}
      contourProtocolUrl() {
        return "dem-contour://{z}/{x}/{y}";
      }
    },
  },
}));
vi.mock("maplibre-gl/dist/maplibre-gl-worker.mjs?url", () => ({ default: "/_nuxt/maplibre-worker.mjs" }));
vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));

const ORIGINS = { style: "https://tiles.example", elevation: "https://dem.example" };
const INDEX = "https://tiles.example/planet";
const STYLE = {
  version: 8,
  sources: { openmaptiles: { type: "vector", url: INDEX }, shade: { type: "raster", tiles: ["https://tiles.example/{z}/{x}/{y}.png"] } },
  layers: [],
};

/** every address asked for, in order, and what the network says to a style's */
let asked: string[] = [];
let styleAnswer: () => Promise<Response>;
beforeEach(() => {
  asked = [];
  styleAnswer = async () => new Response(JSON.stringify(STYLE));
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      asked.push(url);
      return url.includes("/styles/") ? styleAnswer() : Promise.resolve(new Response("{}"));
    }),
  );
  // the kit and its styles are kept for the page: a fresh page a test
  vi.resetModules();
});
afterEach(() => void vi.unstubAllGlobals());

const kitModule = () => import("~/utils/mapKit");
const times = (url: string) => asked.filter((u) => u === url).length;
const settled = () => new Promise((r) => setTimeout(r, 0));

describe("what the map asks for", () => {
  it("asks for the ground's style as it asks for MapLibre, before MapLibre has come", async () => {
    const { loadMapKit } = await kitModule();
    const kit = loadMapKit(ORIGINS, "light");
    // nothing awaited yet: an import can't have resolved
    expect(asked).toEqual([baseStyleUrl(ORIGINS.style, "light")]);
    await kit;
  });

  it("asks for the index of the style's tiles as soon as the style says where it is, and for nothing a source doesn't name", async () => {
    const { loadMapKit } = await kitModule();
    await loadMapKit(ORIGINS, "light");
    await settled();
    expect(times(INDEX)).toBe(1);
    expect(asked.some((u) => u.includes("{z}"))).toBe(false);
  });

  it("asks for the worker's file beside MapLibre, not when the first map is made", async () => {
    const { loadMapKit } = await kitModule();
    await loadMapKit(ORIGINS);
    expect(times(WORKER)).toBe(1);
  });

  it("hands the map the style it already asked for, and asks for neither it nor its index twice", async () => {
    const { loadMapKit } = await kitModule();
    const kit = await loadMapKit(ORIGINS, "light");
    expect(await kit.baseStyle("light")).toEqual(STYLE);
    await loadMapKit(ORIGINS, "light");
    await settled();
    expect(times(baseStyleUrl(ORIGINS.style, "light"))).toBe(1);
    expect(times(INDEX)).toBe(1);
  });

  it("asks for the other scheme's style only when a map wants it", async () => {
    const { loadMapKit } = await kitModule();
    const kit = await loadMapKit(ORIGINS, "light");
    expect(times(baseStyleUrl(ORIGINS.style, "dark"))).toBe(0);
    await kit.baseStyle("dark");
    expect(times(baseStyleUrl(ORIGINS.style, "dark"))).toBe(1);
  });

  it("asks for no style where none was named", async () => {
    const { loadMapKit } = await kitModule();
    await loadMapKit(ORIGINS);
    expect(asked.filter((u) => u.includes("/styles/"))).toEqual([]);
  });

  it("keeps no style that didn't come: the map draws plain ground without it, and the next one asks again", async () => {
    styleAnswer = () => Promise.reject(new TypeError("offline"));
    const { loadMapKit } = await kitModule();
    const kit = await loadMapKit(ORIGINS, "light");
    // the ask made beside MapLibre has failed by now, so the map's own is a second try
    expect(await kit.baseStyle("light")).toBeNull();
    expect(times(baseStyleUrl(ORIGINS.style, "light"))).toBe(2);
    expect(times(INDEX)).toBe(0);
    styleAnswer = async () => new Response(JSON.stringify(STYLE));
    expect(await kit.baseStyle("light")).toEqual(STYLE);
    expect(times(baseStyleUrl(ORIGINS.style, "light"))).toBe(3);
  });

  it("reads a style the server refused as one that didn't come", async () => {
    styleAnswer = async () => new Response("no", { status: 503 });
    const { loadMapKit } = await kitModule();
    const kit = await loadMapKit(ORIGINS);
    expect(await kit.baseStyle("light")).toBeNull();
    expect(times(INDEX)).toBe(0);
  });
});

describe("the map started before it is opened", () => {
  const device = (dark: boolean) => vi.stubGlobal("window", { matchMedia: () => ({ matches: dark }) });

  it("asks for MapLibre, its worker and the device's own ground: dark on a dark device", async () => {
    device(true);
    const { warmMap } = await kitModule();
    warmMap(ORIGINS);
    expect(asked).toEqual([baseStyleUrl(ORIGINS.style, "dark")]);
    await settled();
    await settled();
    expect(times(WORKER)).toBe(1);
    expect(times(INDEX)).toBe(1);
  });

  it("asks for the light ground otherwise", async () => {
    device(false);
    const { warmMap } = await kitModule();
    warmMap(ORIGINS);
    expect(asked).toEqual([baseStyleUrl(ORIGINS.style, "light")]);
  });

  it("leaves the map that opens after it nothing to ask for again", async () => {
    device(false);
    const { loadMapKit, warmMap } = await kitModule();
    warmMap(ORIGINS);
    const kit = await loadMapKit(ORIGINS, "light");
    await kit.baseStyle("light");
    await settled();
    expect(times(baseStyleUrl(ORIGINS.style, "light"))).toBe(1);
    expect(times(WORKER)).toBe(1);
    expect(times(INDEX)).toBe(1);
  });
});
