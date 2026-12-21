// GPX — reading a route file the browser already has.
//
// The file never leaves the device. There is no upload and no request: `File.text()` and
// `DOMParser`, both built in. That isn't only a privacy nicety — the site's CSP is
// `connect-src 'self'`, so sending it anywhere is not an option that exists, and the
// claim "your file stays in your browser" is therefore literally true rather than a
// promise. No XML dependency either; the bundle budget's whole argument forbids one.
// The connector's gpx_url is the one other reader (server/utils/routeLink.ts): a public
// file an assistant names by its link, fetched by the server and read with an XML parser
// of the server's own, passed in as readRouteFile's `readXml`. Nothing on the browser's
// path changes for it, and nothing it parses with reaches the bundle.
//
// What this does NOT do is take over the route's numbers. It fills the distance and climb
// fields in for confirmation and the typed values stay the source of truth — a mangled
// track can't silently rewrite a route somebody entered by hand. Same conservatism
// trailLink.ts applies to names.
//
// LOADED ON DEMAND. Everything here runs once, when somebody picks a file, so ListHead
// reaches it through `await import()` and none of it lands on the first load of a plain
// packing list. The arithmetic the reducer and the charts need — parsing a stored profile,
// climbs per day, grade bands — lives in profile.ts precisely so this file can stay off
// that path. Import FROM profile.ts freely; never make profile.ts import from here.
import { bpmOf, fitRoute, isFit } from "./fit";
import { cutAt, haversineM, joinPieces, MAX_ROUTE_PIECES, pieceStarts, routePieces, segmentAt, validLatLon } from "./polyline";
import { CLIMB_SAMPLE_M, filledElevations, resampleByDistance, totalClimb } from "./profile";
import type { WaypointKind } from "./types";

/** One point off the track. `ele` is often absent — plenty of tracks carry no elevation. `hr`
 *  is the heart rate a watch recorded there, in beats a minute, read for /trail-spin's line and
 *  never kept: nothing stores a track's points, only the shape drawn from them. */
export interface TrackPoint {
  lat: number;
  lon: number;
  ele?: number;
  hr?: number;
  /** the first point of a track after the file's first: the route's pieces (routeCodec's
   *  PIECES), which nothing walks between */
  jump?: true;
}

/**
 * A file's TRACKS, each its own piece of the route (Ryan, 2026-12-21: "a file with several
 * tracks becomes several segments"): a GPX's <trk>s and <rte>s, a KML's placemarks, a GeoJSON's
 * features, a TCX's activities and courses. A file of two days' walks in two places is two
 * lines, never one with the drive between them drawn in.
 *
 * Only whole tracks part. A track's own segments (a GPX <trkseg>, a KML MultiGeometry's lines,
 * a GeoJSON MultiLineString's) are the pauses of one recording or the ways one trail is mapped
 * in, and stay joined, as they always were.
 *
 * Each reader below marks where a new track starts (`jump`) as it goes; this tidies what it
 * marked: a track of one fix is no line and is left out, and past MAX_ROUTE_PIECES the tracks
 * after are joined onto the last.
 */
function asPieces(points: TrackPoint[]): TrackPoint[] {
  if (!pieceStarts(points).length) return points;
  const pieces = routePieces(points).filter((piece) => piece.length > 1);
  return joinPieces([...pieces.slice(0, MAX_ROUTE_PIECES - 1), pieces.slice(MAX_ROUTE_PIECES - 1).flat()]);
}

/**
 * The element `el` sits in that is one of these (lower-cased local names), or null: which
 * track a point belongs to, so a reader knows where a new one starts.
 */
function ownerOf(el: Element, names: ReadonlySet<string>): Element | null {
  for (let at = el.parentElement; at; at = at.parentElement) if (names.has(at.localName.toLowerCase())) return at;
  return null;
}

/** Points pushed track by track: the first point pushed after the track changes starts a new
 *  piece (asPieces), whichever points of a track were refused before it. */
function trackWriter(out: TrackPoint[]) {
  let owner: unknown;
  let fresh = false;
  return {
    track(next: unknown) {
      if (next !== owner) fresh = out.length > 0;
      owner = next;
    },
    push(p: TrackPoint) {
      out.push(fresh ? { ...p, jump: true } : p);
      fresh = false;
    },
  };
}

export interface GpxStats {
  distanceM: number;
  ascentM: number;
  descentM: number;
  /** elevations sampled evenly BY DISTANCE — see resampleByDistance */
  profile: number[];
}

/** Refuse rather than block the main thread for seconds on a huge track. */
export const MAX_GPX_BYTES = 10_000_000;


/**
 * XML attributes and element text have a dangerous coercion edge: `Number(null)`
 * and `Number("")` are both 0. A missing coordinate is not a point on the Gulf of
 * Guinea, so blank text stays NaN and falls through the ordinary finite/range gate.
 */
function finiteTextNumber(raw: string | null | undefined): number {
  const text = raw?.trim();
  if (!text) return Number.NaN;
  const n = Number(text);
  return Number.isFinite(n) ? n : Number.NaN;
}

// The great-circle distance lives beside the route's flat one (shared/routeCodec), where the
// map's position readout reaches it without this file's readers; re-exported for the old way in.
export { haversineM };

/**
 * Track points out of a parsed GPX document, in file order.
 *
 * A `trk` if the file has one, and its `rte` only when it doesn't: a planned route is a `rte`
 * and a recorded one a `trk`, and someone dropping a file in has no reason to care which they
 * exported. But a file can hold both, the plan and the walk of it (a planner that also
 * records, a GPS that saves its route beside its track), and read together they were stitched
 * end to end: a 39.8-mile loop came out at 79.6. The track is the detailed one of the two.
 */
export function gpxPoints(doc: Document): TrackPoint[] {
  // The other XML dialects that carry the same thing under other names, then GPX itself.
  // A route is a route; which app exported it is not the walker's problem.
  const kml = kmlPoints(doc);
  if (kml.length) return kml;
  const tcx = tcxPoints(doc);
  if (tcx.length) return tcx;
  const track = byLocalName(doc, "trkpt");
  const nodes = track.length ? track : byLocalName(doc, "rtept");
  const out: TrackPoint[] = [];
  // each <trk> or <rte> its own piece (asPieces); a track's <trkseg>s join
  const tracks = trackWriter(out);
  const owners = new Set([track.length ? "trk" : "rte"]);
  const add = (n: Element) => {
    const lat = finiteTextNumber(n.getAttribute("lat"));
    const lon = finiteTextNumber(n.getAttribute("lon"));
    if (!validLatLon(lat, lon)) return;
    // A recorded track's heart rate rides in its extensions: Garmin's TrackPointExtension
    // (<gpxtpx:hr>, which Strava, Coros and most others write too), else an older exporter's
    // <heartrate>. Only on a track: a planned route has nobody's heart in it.
    const read = localTexts(n, track.length ? ["ele", "hr", "heartrate"] : ["ele"]);
    tracks.push(trackPoint(lat, lon, read.ele, read.hr ?? read.heartrate));
  };
  for (const n of nodes) {
    tracks.track(ownerOf(n, owners));
    add(n);
    // A route a Garmin planned (BaseCamp, Explore, a device's own routing) is a handful
    // of via points as <rtept>, with the path between each and the next, snapped to the
    // trail or road, as <gpxx:rpt> points inside its extensions. Read without them, a
    // 39.8-mile loop was 13 straight lines and 19.4 miles.
    if (!track.length) for (const rpt of n.getElementsByTagName("*")) if (rpt.localName.toLowerCase() === "rpt") add(rpt);
  }
  // GeoRSS LAST, and only when the file had no track of its own. It reads any element
  // named `line`, and a GPX file's style extension is one: <line><color>000000</color>
  // <opacity>0.7</opacity>…</line> holds a valid latitude and longitude as far as a
  // number pair goes, and read first it replaced the whole track with that one point.
  return out.length ? asPieces(out) : georssPoints(doc);
}

/** A pin the file already carried, before it is projected onto the route. */
export interface FilePin {
  lat: number;
  lon: number;
  name?: string;
  /** the exporter's own category — `<sym>` in GPX, the KML placemark's style id */
  sym?: string;
}

/**
 * What a pin's words mean, case-folded and matched loosely.
 *
 * Deliberately a SUBSTRING match, because there is no registry: `<sym>` is free text and
 * every exporter writes its own. Real values for one idea include "Water Source", "water",
 * "Drinking Water" and "spring", and matching whole strings would recognise almost none of
 * them.
 *
 * Order matters — first hit wins — and the specific sits above the general, or "trailhead
 * parking" lands on the parking rule when it should land on the trailhead one. Anything
 * unrecognised becomes a landmark rather than being dropped: the position is the part that
 * was hard to come by, and the kind is one tap to correct.
 */
const PIN_KINDS: [RegExp, WaypointKind][] = [
  [/trail\s*head/, "trailhead"],
  // `lodging`, NOT `lodge` — measured against the real Timberline export, where the route
  // starts at Timberline Lodge. A named lodge is a building you walk past or start from,
  // and calling it a campsite is a confident wrong answer where "landmark" is a quiet
  // right-enough one.
  [/camp|tent|shelter|hut|lodging|bivou?ac/, "camp"],
  [/water|spring|drink|well|creek|stream|faucet|spigot/, "water"],
  [/parking|car\s*park|trail\s*lot/, "trailhead"],
];

/**
 * Whether a `sym` is this pin's category or just a list of every category the exporter has.
 *
 * AllTrails' KML writes `styleUrl` as the WHOLE enumeration — a single string reading
 * `#generic,summit,valley,mountainpass,water,food,danger,firstaid,…` on every placemark,
 * identically. A substring match against that says "water" for every pin on the route,
 * confidently and wrongly, which is worse than saying nothing.
 *
 * So a value naming several categories at once is treated as naming none of them. The
 * numbers are loose on purpose: a genuine sym is one or two words ("Water Source",
 * "Campground"), and nothing legitimate needs four commas.
 */
const looksEnumerated = (s: string) => s.length > 40 || (s.match(/,/g)?.length ?? 0) >= 3;

/**
 * A pin's kind, from whatever the file gave us.
 *
 * `sym` first when it is a real per-pin value, then the NAME — and the name matters more
 * than it looks. The exporter people actually use writes no `<sym>` at all in GPX and an
 * enumeration in KML, so on real files the name is the only signal there is: "Good Camp
 * Area", "Elk Cove Camp" and "Cairn Basin Shelter" are all obviously camps to a reader and
 * would otherwise all arrive as landmarks.
 */
export function pinKind(pin: Pick<FilePin, "sym" | "name">): WaypointKind {
  const sym = (pin.sym ?? "").toLowerCase();
  if (sym && !looksEnumerated(sym)) {
    for (const [re, kind] of PIN_KINDS) if (re.test(sym)) return kind;
  }
  const name = (pin.name ?? "").toLowerCase();
  if (name) {
    for (const [re, kind] of PIN_KINDS) if (re.test(name)) return kind;
  }
  return "landmark";
}

/**
 * The pins a file carries, which are NOT the track.
 *
 * A `<wpt>` is a sibling of `<trk>`, not part of it — which is exactly why gpxPoints reads
 * `trkpt`/`rtept` and never `wpt`. Reading them into the route was a real bug earlier on
 * this branch: a KML export's twelve marker placemarks inflated a 39.8-mile trail to 58.5,
 * because a pin off in a car park is a coordinate but not a step anyone walks.
 *
 * So they come back separately, and the caller decides. They stay OFF by default because a
 * file can carry thousands: fifty pins is not glanceable, and undoing them is fifty taps.
 */
export function filePins(doc: Document): FilePin[] {
  const out: FilePin[] = [];
  for (const n of byLocalName(doc, "wpt")) {
    const lat = finiteTextNumber(n.getAttribute("lat"));
    const lon = finiteTextNumber(n.getAttribute("lon"));
    if (!validLatLon(lat, lon)) continue;
    out.push({
      lat,
      lon,
      name: localText(n, "name")?.trim() || undefined,
      sym: localText(n, "sym")?.trim() || undefined,
    });
  }
  if (out.length) return out;
  // KML says the same thing with a Placemark holding a Point. Only those — a Placemark
  // wrapping a LineString is the ROUTE, and picking it up here would put a pin on it.
  for (const pm of byLocalName(doc, "Placemark")) {
    const point = [...pm.getElementsByTagName("*")].find((el) => el.localName.toLowerCase() === "point");
    if (!point) continue;
    const raw = localText(point, "coordinates")?.trim();
    const [rawLon, rawLat] = (raw ?? "").split(",");
    const lon = finiteTextNumber(rawLon);
    const lat = finiteTextNumber(rawLat);
    if (!validLatLon(lat, lon)) continue;
    out.push({
      lat,
      lon,
      name: localText(pm, "name")?.trim() || undefined,
      sym: localText(pm, "styleUrl")?.trim() || undefined,
    });
  }
  return out;
}

/**
 * Elements by LOCAL name, ignoring any namespace prefix.
 *
 * `querySelectorAll("line")` does not match `<georss:line>` in an XML document — a CSS
 * type selector matches the qualified name, and a prefixed element doesn't have the one
 * you asked for. Plenty of real files prefix their elements (`kml:coordinates`,
 * `georss:line`), so every reader below goes through this rather than through a selector
 * that happens to work on whichever export you tried first.
 */
function byLocalName(doc: Document, name: string): Element[] {
  // One walk of the document, kept for as long as the document is: a file is read for
  // four dialects' worth of names in turn, and walking every element for each of them
  // was eight passes over a track that can run to hundreds of thousands of points. A
  // parsed file is never edited, so the index can't go stale.
  let index = elementsByName.get(doc);
  if (!index) {
    index = new Map();
    for (const el of doc.getElementsByTagName("*")) {
      const key = el.localName.toLowerCase();
      const found = index.get(key);
      if (found) found.push(el);
      else index.set(key, [el]);
    }
    elementsByName.set(doc, index);
  }
  return index.get(name.toLowerCase()) ?? [];
}
const elementsByName = new WeakMap<Document, Map<string, Element[]>>();

/** The text of the first descendant with this local name. */
function localText(el: Element, name: string): string | null {
  const want = name.toLowerCase();
  for (const child of el.getElementsByTagName("*")) {
    if (child.localName.toLowerCase() === want) return child.textContent;
  }
  return null;
}

/** The text of the first descendant of each name (lower-cased, local), in one walk of the
 *  element: a track point's readings (its height, its heart rate) are read together, not with
 *  a walk each. */
function localTexts(el: Element, names: readonly string[]): Record<string, string | null> {
  const want = new Set(names.map((n) => n.toLowerCase()));
  const found: Record<string, string | null> = {};
  for (const child of el.getElementsByTagName("*")) {
    const name = child.localName.toLowerCase();
    if (want.has(name) && !(name in found)) found[name] = child.textContent;
  }
  return found;
}

/** A point from its position and the text of its height and heart rate, each kept only when
 *  it is one: a blank height is no height, not sea level. */
function trackPoint(lat: number, lon: number, eleText: string | null | undefined, hrText: string | null | undefined): TrackPoint {
  const ele = finiteTextNumber(eleText);
  const point: TrackPoint = Number.isFinite(ele) ? { lat, lon, ele } : { lat, lon };
  const hr = bpmOf(finiteTextNumber(hrText));
  if (hr != null) point.hr = hr;
  return point;
}

/** One file out of a zip: its name as the archive spells it, and its bytes, inflated. */
export interface ZipMember {
  name: string;
  bytes: Uint8Array;
}

/** Inflate a deflate member without ever buffering more route data than we accept. */
async function inflateDeflateRaw(payload: Uint8Array<ArrayBuffer>, maxBytes: number): Promise<Uint8Array | null> {
  try {
    const reader = new Blob([payload]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const out = new Uint8Array(length);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * The first member of a zip whose name `want` accepts, unpacked. Null for anything that
 * isn't a zip, holds no such member, or packs it some way other than stored or deflate.
 *
 * Two files arrive this way: a KMZ, which is a KML in a zip and what Google Earth saves
 * by default, and the "Export Original" a Garmin Connect activity offers, which is the
 * watch's own FIT in a zip. Both are unzipped here rather than with a library:
 * `DecompressionStream` is built into the browser, so this costs no dependency and, more
 * to the point, keeps the promise the rest of this file makes. A zip library would be the
 * first thing in the read path that isn't a built-in, and "your file never leaves your
 * browser" is only worth saying while nothing in the chain could send it anywhere.
 *
 * Reads the CENTRAL DIRECTORY rather than the local headers. A local header is allowed to
 * carry zeroes for the sizes and defer them to a data descriptor after the payload, which
 * is exactly what streaming zip writers emit — parsing those first would work on files
 * made by one tool and fail on another. The central directory always has the real numbers.
 */
export async function zipMember(buffer: ArrayBuffer, want: (name: string) => boolean): Promise<ZipMember | null> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  if (buffer.byteLength > MAX_GPX_BYTES || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return null; // not "PK"
  // every offset and length here is a DataView read plus a small constant, so the one
  // question is whether the span ends inside the buffer
  const inBounds = (at: number, length: number) => at + length <= bytes.length;

  // End of central directory, scanned backwards — it sits at the end, after a comment
  // whose length nothing else tells us.
  let eocd = -1;
  // A comment is arbitrary bytes, the EOCD magic included, so the magic alone is not
  // proof. The record whose declared comment ends exactly at the end of the file is the
  // real one when there is such a record; when there is none — a writer that padded the
  // archive, a download that appended a byte — the last record whose comment at least
  // FITS is taken instead, which is the tolerance Info-ZIP and Python's zipfile extend
  // to trailing bytes, and what read these files before the exact rule existed.
  let fits = -1;
  // ZIP permits a 65,535-byte comment, so its EOCD can sit exactly 65,557 bytes
  // from the end (22-byte record + comment). Include that lower endpoint.
  const firstEocd = Math.max(0, buffer.byteLength - 65_557);
  for (let i = buffer.byteLength - 22; i >= firstEocd; i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;
    const end = i + 22 + view.getUint16(i + 20, true);
    if (end === buffer.byteLength) {
      eocd = i;
      break;
    }
    if (fits < 0 && end <= buffer.byteLength) fits = i;
  }
  if (eocd < 0) eocd = fits;
  if (eocd < 0) return null;

  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  for (let i = 0; i < count; i++) {
    if (!inBounds(at, 46)) return null; // fixed central-directory header
    if (view.getUint32(at, true) !== 0x02014b50) return null;
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const uncompressed = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const localAt = view.getUint32(at + 42, true);
    const entryLength = 46 + nameLen + extraLen + commentLen;
    if (!inBounds(at, entryLength)) return null;
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    at += entryLength;
    if (!want(name)) continue;

    // A KMZ can have huge previews or attachments beside its route. We never read
    // those members, so their declared size must not reject an otherwise sound KML.
    // The selected member still has both its compressed and inflated size bounded.
    if (compressed > MAX_GPX_BYTES || uncompressed > MAX_GPX_BYTES) return null;

    // the local header repeats the name and extra fields at its own lengths
    if (!inBounds(localAt, 30)) return null;
    if (view.getUint32(localAt, true) !== 0x04034b50) return null;
    const dataAt =
      localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
    if (!inBounds(dataAt, compressed)) return null;
    const payload = bytes.subarray(dataAt, dataAt + compressed);
    if (method === 0) return { name, bytes: payload }; // stored
    if (method !== 8) return null; // anything but deflate is beyond what these zips should be
    const inflated = await inflateDeflateRaw(payload, MAX_GPX_BYTES);
    return inflated ? { name, bytes: inflated } : null;
  }
  return null;
}

/**
 * GeoRSS, which wraps a track in a feed. Coordinates are a flat, space-separated
 * `lat lon lat lon …` run inside `<georss:line>` or `<georss:polygon>` — LAT first here,
 * the opposite of KML, which is the sort of detail that makes a silent mess of a route.
 */
function georssPoints(doc: Document): TrackPoint[] {
  const out: TrackPoint[] = [];
  for (const node of [...byLocalName(doc, "line"), ...byLocalName(doc, "polygon")]) {
    const tokens = (node.textContent ?? "").trim().split(/[\s,]+/);
    for (let i = 0; i + 1 < tokens.length; i += 2) {
      const lat = finiteTextNumber(tokens[i]);
      const lon = finiteTextNumber(tokens[i + 1]);
      if (!validLatLon(lat, lon)) continue;
      out.push({ lat, lon });
    }
  }
  return out;
}

/**
 * KML / Google Earth. Coordinates arrive as whitespace-separated `lon,lat[,ele]` triples
 * inside `<coordinates>`, which is the one thing about this format worth knowing: the
 * order is LON FIRST, the opposite of every other format here and of how anybody says it.
 *
 * Only the coordinates belonging to a LINE are read. A KML carries `<coordinates>` for
 * every placemark in the document, and a real export is full of them: AllTrails' Timberline
 * file has twelve blocks — the 3,483-point track, and eleven single-point markers for
 * trailheads and features. Concatenating all twelve stitched each marker into the route and
 * turned a 39.8-mile loop into 58.5, which is the kind of wrong that looks plausible.
 *
 * Several LineStrings in one placemark ARE joined, because a KML track is often split into
 * segments — the same concession gpxPoints makes for multi-segment tracks. Each placemark's
 * line is a track of its own, a piece of the route (asPieces). A `<Point>` never is read.
 */
function kmlPoints(doc: Document): TrackPoint[] {
  const lines = kmlLinePoints(doc);
  return asPieces(lines.length ? lines : kmlTrackPoints(doc));
}

/** what holds one KML track: its placemark */
const KML_TRACK = new Set(["placemark"]);

/**
 * A KML TRACK, as Google Earth, Google My Tracks, OsmAnd and Locus record one: a
 * `<gx:Track>` (several, inside a `<gx:MultiTrack>`) whose points are `<gx:coord>` elements,
 * each `lon lat ele` separated by SPACES, beside a `<when>` for each. KML 2.3 writes the same
 * without the gx: prefix, which reading by local name takes in. Read only when the file has
 * no line of its own, so a file carrying both a line and a track of one walk isn't read twice.
 */
function kmlTrackPoints(doc: Document): TrackPoint[] {
  const out: TrackPoint[] = [];
  const tracks = trackWriter(out);
  for (const coord of byLocalName(doc, "coord")) {
    if (coord.parentElement?.localName.toLowerCase() !== "track") continue;
    tracks.track(ownerOf(coord, KML_TRACK));
    const [lon, lat, ele] = (coord.textContent ?? "").trim().split(/\s+/).map(finiteTextNumber);
    if (!validLatLon(lat!, lon!)) continue;
    tracks.push(Number.isFinite(ele) ? { lat: lat!, lon: lon!, ele } : { lat: lat!, lon: lon! });
  }
  return out;
}

/** A KML's LINES: the `<coordinates>` of its LineStrings (see kmlPoints). */
function kmlLinePoints(doc: Document): TrackPoint[] {
  const out: TrackPoint[] = [];
  const tracks = trackWriter(out);
  const LINES = new Set(["linestring", "linearring", "track"]);
  for (const block of byLocalName(doc, "coordinates")) {
    // a marker's coordinates hang off <Point>; only a line's are route geometry
    if (!LINES.has(block.parentElement?.localName.toLowerCase() ?? "")) continue;
    tracks.track(ownerOf(block, KML_TRACK));
    // a space either side of a comma inside a tuple is against the spec and written anyway
    // (Google Earth reads it, so its makers never found out); closed up, the tuples still
    // split on the whitespace between them
    for (const triple of (block.textContent ?? "").replace(/\s*,\s*/g, ",").trim().split(/\s+/)) {
      if (!triple) continue;
      const [rawLon, rawLat, rawEle] = triple.split(",");
      const lon = finiteTextNumber(rawLon);
      const lat = finiteTextNumber(rawLat);
      const ele = finiteTextNumber(rawEle);
      if (!validLatLon(lat, lon)) continue;
      tracks.push(Number.isFinite(ele) ? { lat, lon, ele } : { lat, lon });
    }
  }
  return out;
}

/** what holds one TCX track: an activity, or a course */
const TCX_TRACK = new Set(["activity", "course"]);

/**
 * TCX / Garmin Training Center. Lat and lon are child ELEMENTS rather than attributes, and
 * elevation is `<AltitudeMeters>` — the same data as a GPX trackpoint wearing longer names.
 */
function tcxPoints(doc: Document): TrackPoint[] {
  const out: TrackPoint[] = [];
  const tracks = trackWriter(out);
  for (const n of byLocalName(doc, "Trackpoint")) {
    tracks.track(ownerOf(n, TCX_TRACK));
    const read = localTexts(n, ["LatitudeDegrees", "LongitudeDegrees", "AltitudeMeters", "HeartRateBpm"]);
    const lat = finiteTextNumber(read.latitudedegrees);
    const lon = finiteTextNumber(read.longitudedegrees);
    if (!validLatLon(lat, lon)) continue;
    // Number(null) is 0, so an absent altitude must be kept distinct from a
    // genuine sea-level reading (trackPoint does). Otherwise one incomplete TCX point invents
    // a descent to sea level and makes the whole profile look measured.
    // <HeartRateBpm><Value>142</Value></HeartRateBpm>: the element's text is its one value's
    tracks.push(trackPoint(lat, lon, read.altitudemeters, read.heartratebpm));
  }
  return asPieces(out);
}

/**
 * GeoJSON, which is JSON rather than XML and so never reaches a DOMParser.
 *
 * Reads LineString and MultiLineString, and the geometry inside a Feature or a
 * FeatureCollection — the four shapes a route is realistically exported as. Positions are
 * `[lon, lat, ele?]`, lon first again.
 *
 * Refuses rather than salvages, like everything else that takes a file here: a member that
 * isn't a pair of finite numbers is skipped, and a document with no recognisable geometry
 * yields nothing rather than a partial line.
 *
 * Each feature is a track of its own, a piece of the route (asPieces); a MultiLineString's
 * lines, or a bare geometry's, join.
 */
export function geoJsonPoints(raw: unknown): TrackPoint[] {
  const out: TrackPoint[] = [];
  const tracks = trackWriter(out);
  const addLine = (coords: unknown) => {
    if (!Array.isArray(coords)) return;
    for (const pos of coords) {
      if (!Array.isArray(pos)) continue;
      const [lon, lat, ele] = pos as number[];
      if (typeof lat !== "number" || typeof lon !== "number") continue;
      if (!validLatLon(lat, lon)) continue;
      tracks.push(typeof ele === "number" && Number.isFinite(ele) ? { lat, lon, ele } : { lat, lon });
    }
  };
  const walk = (node: unknown, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 6) return;
    const n = node as Record<string, unknown>;
    if (n.type === "Feature") tracks.track(n);
    if (n.type === "LineString") addLine(n.coordinates);
    else if (n.type === "MultiLineString" && Array.isArray(n.coordinates)) n.coordinates.forEach(addLine);
    if (n.geometry) walk(n.geometry, depth + 1);
    if (Array.isArray(n.features)) n.features.forEach((f) => walk(f, depth + 1));
    if (Array.isArray(n.geometries)) n.geometries.forEach((g) => walk(g, depth + 1));
  };
  walk(raw);
  return asPieces(out);
}

/**
 * A GeoJSON route's own name: the `name` (or `title`) in the properties of the feature that
 * holds the line, as geojson.io and CalTopo write it, or else the collection's own `name`, as
 * GDAL writes the layer's.
 */
export function geoJsonName(raw: unknown): string | undefined {
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const isLine = (g: unknown) => {
    const type = (g as { type?: unknown } | null)?.type;
    return type === "LineString" || type === "MultiLineString";
  };
  const fromProps = (f: unknown) => {
    const props = (f as { properties?: Record<string, unknown> } | null)?.properties;
    return props ? text(props.name) ?? text(props.title) : undefined;
  };
  if (!raw || typeof raw !== "object") return undefined;
  const top = raw as { type?: unknown; geometry?: unknown; features?: unknown; name?: unknown };
  if (top.type === "Feature" && isLine(top.geometry)) return fromProps(top);
  if (Array.isArray(top.features)) {
    const line = top.features.find((f) => isLine((f as { geometry?: unknown } | null)?.geometry));
    return fromProps(line) ?? text(top.name);
  }
  return undefined;
}

/**
 * The elevation every `stepM` along the track, interpolated between samples, ending on
 * the track's last reading so the final stretch counts. The measuring-grade cousin of
 * resampleByDistance (shared/profile): the same walk along the cumulative distances, but at a
 * spacing rather than a count, and unrounded, because this series is measured and never
 * stored.
 */
function resampleEvery(cumulative: number[], elevations: number[], stepM: number): number[] {
  const total = cumulative[cumulative.length - 1] ?? 0;
  const out: number[] = [];
  let j = 0;
  for (let target = 0; target < total; target += stepM) {
    const { i: k, f } = segmentAt(cumulative, target, j);
    j = k;
    out.push(elevations[j]! + (elevations[j + 1]! - elevations[j]!) * f);
  }
  out.push(elevations[elevations.length - 1]!);
  return out;
}

/**
 * Distance, climb and a profile from a track. Null when there isn't enough to say
 * anything — one point is a location, not a route.
 *
 * Distance is 2D. Slope-correcting it would inflate the figure against every trail sign
 * and every other tool, and on real terrain the difference is under 1%.
 */
export function gpxStats(points: readonly TrackPoint[]): GpxStats | null {
  if (points.length < 2 || points.some((p) => !validLatLon(p.lat, p.lon))) return null;

  // nothing is walked from one track to the next (asPieces): the step to a jump is no metres
  const cumulative: number[] = [0];
  let distanceM = 0;
  for (let i = 1; i < points.length; i++) {
    if (!points[i]!.jump) distanceM += haversineM(points[i - 1]!, points[i]!);
    cumulative.push(distanceM);
  }
  if (!(distanceM > 0)) return null;

  const withEle = filledElevations(points);

  let ascentM = 0;
  let descentM = 0;
  let profile: number[] = [];

  if (withEle.length) {
    // Smoothed and thresholded rather than summed — profile.ts owns that pairing and the
    // calibration behind it. Measured across the FULL track here, which is the whole
    // reason the figure is stored separately from the resampled profile below: the
    // resampling smooths away real undulation, so it draws well and measures badly.
    //
    // …on a series no denser than the filter was calibrated for (CLIMB_SAMPLE_M, and the
    // note there). A track sampled every second is resampled to that spacing first; a
    // sparser one is measured as it is, since interpolating it finer would only undo the
    // smoothing its exporter already did.
    //
    // TRACK BY TRACK, and summed: the step from one track's last height to the next one's
    // first is no climb anybody makes.
    const dense = distanceM / (withEle.length - 1) < CLIMB_SAMPLE_M;
    for (const [a, b] of cutAt(0, pieceStarts(points), points.length)) {
      const cum = cumulative.slice(a, b).map((m) => m - cumulative[a]!);
      const ele = withEle.slice(a, b);
      const climb = totalClimb(dense ? resampleEvery(cum, ele, CLIMB_SAMPLE_M) : ele);
      ascentM += climb.ascentM;
      descentM += climb.descentM;
    }
    profile = resampleByDistance(cumulative, withEle);
  }

  return {
    distanceM: Math.round(distanceM),
    ascentM: Math.round(ascentM),
    descentM: Math.round(descentM),
    profile,
  };
}

/** What a route file holds. The pins are the places it marked, read apart from the track. */
export interface RouteFile {
  points: TrackPoint[];
  pins: FilePin[];
  /** the name the file gives its route, when it gives one (a FIT or GeoJSON doesn't) */
  name?: string;
  /** its distance, climb and profile (gpxStats), which every reader of a file wants */
  stats: GpxStats;
}

/**
 * The route out of a file somebody picked, whatever kind of file it is: GPX, KML or KMZ,
 * TCX, GeoJSON, or a watch's FIT (bare or zipped), with its stats. "too-big" when it is over
 * the limit, said before a byte is read. Throws when there's no route to be had: a file that
 * is none of those, or one that is with no track in it.
 *
 * Two pages read route files, the Trip tab and /trail-spin, and they read them alike: every
 * dialect one page learns, the other gets.
 */
/**
 * A text file's characters, in the encoding it is in: a byte-order mark first (UTF-8, or
 * UTF-16 either way round, which some Windows tools write), then the encoding an XML
 * declaration names (an older exporter's ISO-8859-1 or windows-1252, whose accented names
 * came out as "Se\uFFFDal" read as UTF-8), then UTF-8. A declared name the browser doesn't
 * know falls back to UTF-8 too.
 */
function decodeText(bytes: Uint8Array): string {
  const label =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
          ? "utf-8"
          : (/^\s*<\?xml[^>]*\bencoding\s*=\s*["']([\w.:-]+)["']/.exec(new TextDecoder("latin1").decode(bytes.subarray(0, 256)))?.[1] ?? "utf-8");
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** The members of a zip worth opening: the route files readRouteFile reads bare. */
const ZIPPED_ROUTE = /\.(kml|fit|gpx|tcx|geojson|json)$/i;

/** A route file's text as an XML document, or null when it isn't one. The browser's own
 *  DOMParser by default; the server, which has none, passes its own (server/utils/xmlTree.ts). Every
 *  reader above keeps to what both give: getElementsByTagName("*"), localName, children,
 *  parentElement, textContent and getAttribute, and never a selector. */
export type ReadXml = (text: string) => Document | null;

const browserXml: ReadXml = (text) => {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  return doc.querySelector("parsererror") ? null : doc;
};

export async function readRouteFile(file: Blob, readXml: ReadXml = browserXml): Promise<RouteFile | "too-big"> {
  // Checked BEFORE reading. DOMParser on a 30 MB string blocks the main thread for
  // seconds; declining is cheaper than a worker, and honest.
  if (file.size > MAX_GPX_BYTES) return "too-big";
  // Sniffed by CONTENT, never by name: a file saved as .txt or renamed by a share sheet is
  // still the route it was. Twelve bytes are enough to tell the two binary shapes apart:
  // "PK" is a zip (a KMZ, or what Garmin Connect's "Export Original" hands out: the file
  // the activity came from, a FIT, a GPX or a TCX), ".FIT" at byte 8 is a watch's file as
  // it was written. Inside a zip the first route file is read, whichever kind it is.
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  let fit: Uint8Array | null = isFit(head) ? new Uint8Array(await file.arrayBuffer()) : null;
  let text = "";
  if (!fit && head[0] === 0x50 && head[1] === 0x4b) {
    const member = await zipMember(await file.arrayBuffer(), (name) => ZIPPED_ROUTE.test(name));
    if (member && isFit(member.bytes)) fit = member.bytes;
    else if (member) text = decodeText(member.bytes);
  } else if (!fit) {
    text = decodeText(new Uint8Array(await file.arrayBuffer()));
  }
  const read = parseRoute(fit, text, readXml);
  const stats = gpxStats(read.points);
  if (!stats) throw new Error("no track");
  return { ...read, stats };
}

function parseRoute(fit: Uint8Array | null, text: string, readXml: ReadXml): Omit<RouteFile, "stats"> {
  // binary end to end: no text, no DOM, and the course's placed points come out of the
  // same pass as its track
  if (fit) return fitRoute(fit);
  if (!text) throw new Error("empty");
  // JSON or XML, decided by the first non-space character, which tells us which family
  // the text belongs to more reliably than a name would
  const first = text.trimStart()[0];
  if (first === "{" || first === "[") {
    const json: unknown = JSON.parse(text);
    return { points: geoJsonPoints(json), pins: [], name: geoJsonName(json) };
  }
  const doc = readXml(text);
  if (!doc) throw new Error("not xml");
  // gpxPoints reads GPX, KML and TCX (same track, different dialects), and the pins are
  // read SEPARATELY: gpxPoints never touches <wpt>, and that separation is load-bearing,
  // since a KML's marker placemarks once inflated a 39.8-mile trail to 58.5.
  return { points: gpxPoints(doc), pins: filePins(doc), name: routeName(doc) };
}

/** A date, and a time of day after it if there is one, ending a file's name: "20261031034448",
 *  "2026-10-31_07-30", "20261031T073012". When the walk was, which a watch stamps on its files,
 *  not what it was called. */
const TRAILING_STAMP = /[\s_-]*\d{4}[-_]?\d{2}[-_]?\d{2}(?:[T\s_-]?\d{2}[-_:]?\d{2}(?:[-_:]?\d{2})?)?$/;

/**
 * A name for a route from its FILE's name, for a file that gives none of its own (a FIT, a
 * GeoJSON, a TCX activity, a GPX without one): the name less its extension and any date and
 * time stamped on its end, with underscores read as the spaces they stand for
 * ("Timberline_Trail_600.gpx" is "Timberline Trail 600"). A name written as one run of
 * capitalised words, as Coros writes them, is split into them:
 * "SanBernardinoCountyHike20261031034448.fit" is "San Bernardino County Hike", the name the GPX
 * of the same walk gives itself. Only at three words or more, so "McKenzie" stays whole.
 * Undefined when what's left has no letter in it: a watch names its files by number
 * ("17345678901.fit"), and a number isn't a name.
 */
export function fileRouteName(fileName: string): string | undefined {
  let name = fileName.replace(/\.[^.]+$/, "").replace(TRAILING_STAMP, "").replace(/[_\s]+/g, " ").trim();
  const joints = /(\p{Ll})(\p{Lu})/gu;
  if (!name.includes(" ") && (name.match(joints)?.length ?? 0) >= 2) name = name.replace(joints, "$1 $2");
  return /\p{L}/u.test(name) ? name : undefined;
}

/** The route's own name: a GPX's metadata, track or route; a KML's document; a TCX course. */
function routeName(doc: Document): string | undefined {
  for (const holder of ["metadata", "trk", "rte", "Document", "Course"]) {
    for (const el of byLocalName(doc, holder)) {
      const named = [...el.children].find((c) => c.localName.toLowerCase() === "name");
      const name = named?.textContent?.trim();
      if (name) return name;
    }
  }
  return undefined;
}
