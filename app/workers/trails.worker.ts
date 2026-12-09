/**
 * The trail engine off the page's thread: tiles fetched, read into a network and matched or
 * routed here, and the ground's heights read along a line, so a long route's snap or a drag's
 * reroute never stalls a frame. One service of each for the worker's life, so what they have
 * read stays read (shared/trails/service.ts, shared/trails/terrain.ts).
 *
 * In: a TrailRequest (app/utils/trailMessages.ts). Out: { id, ok: true, result } or
 * { id, ok: false, error }.
 */
import { TrailService } from "../../shared/trails/service";
import { Terrain, type Rgba } from "../../shared/trails/terrain";
import type { Matched, Stretch } from "../../shared/trails/match";
import type { TrailRequest, TrailResponse } from "../utils/trailMessages";

const ctx = self as unknown as {
  postMessage(m: TrailResponse): void;
  onmessage: ((e: MessageEvent<TrailRequest>) => void) | null;
};

/** A WebP tile as pixels, exactly as stored: no colour management, no premultiplying, either
 *  of which would change the heights the colours encode. */
async function decode(bytes: ArrayBuffer): Promise<Rgba> {
  const bmp = await createImageBitmap(new Blob([bytes], { type: "image/webp" }), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("no 2d canvas");
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return g.getImageData(0, 0, canvas.width, canvas.height);
}

const services = new Map<string, TrailService>();
const terrains = new Map<string, Terrain>();

ctx.onmessage = async (e) => {
  const m = e.data;
  try {
    let result: Matched | Stretch[] | number[];
    if (m.t === "heights") {
      let terrain = terrains.get(m.origin);
      if (!terrain) terrains.set(m.origin, (terrain = new Terrain({ origin: m.origin, decode })));
      result = await terrain.heightsAlong(m.points);
    } else {
      let service = services.get(m.origin);
      if (!service) services.set(m.origin, (service = new TrailService({ origin: m.origin })));
      result = m.t === "snap" ? await service.snap(m.points, m.preset, m.mPerPx) : await service.route(m.anchors, m.free, m.mPerPx);
    }
    ctx.postMessage({ id: m.id, ok: true, result });
  } catch (err) {
    ctx.postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
