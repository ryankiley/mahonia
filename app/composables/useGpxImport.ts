import { ref, watch, type Ref } from "vue";
import { profileToString } from "~~/shared/profile";
import { cumulativeM, decodePolyline, joinPieces, nearestAlongM, routeGeometryFromPoints, routePieces } from "~~/shared/polyline";
import type { FilePin } from "~~/shared/gpx";
import type { LatLon } from "~~/shared/routeCodec";
import { MAX_WAYPOINTS, type Op } from "~~/shared/ops";
import type { ListSnapshot, Waypoint, WaypointKind } from "~~/shared/types";
import { carryPinsByPlace } from "~~/shared/routeEdit";
import { differsFromTyped, ownTrailM } from "~~/shared/trailDistance";
import { routeHeights } from "~/utils/routeHeights";
import { snapToMapTrails } from "~/utils/trails";
import { MIN_COVERAGE, TOO_LONG } from "~~/shared/trails/limits";

/**
 * Reading a route out of a file the person picked.
 *
 * Read HERE, in the browser, and never uploaded: nothing sends the file anywhere. What
 * does leave is what the map asks for anyway, the map's own trail tiles around the route
 * (`connect-src` names their host, config/security.ts), fetched to put the line on the
 * trails they draw. A tile is asked for by its place, as the map asks for it to draw the
 * ground; the file's line itself goes nowhere.
 *
 * ON THE TRAILS BY DEFAULT (Ryan, 2026-12-08: "snapping seems like it should be the
 * default"). A recorded track wanders a few metres either side of its path and a planner's
 * line is only as good as the map it was drawn on, while the map under it draws the paths
 * from OpenStreetMap at a metre or two. So the line is matched onto the map's own trails
 * (shared/trails) and that is what's kept, with the file's own line one tap away
 * (`snapped`, below). Where the map has no trail, a glacier or a pathless pass, the file's
 * line is kept as it is: snapping never invents a way.
 *
 * A FILE OF SEVERAL TRACKS is a route in as many pieces (shared/routeCodec's PIECES), each
 * matched on its own: matched as one, the trails would be asked for a way from the end of one
 * area to the start of the next. A piece the trails can't take keeps the file's line for it,
 * and the others are snapped all the same.
 *
 * It FILLS IN the route's distance and shape; it does not take them over. The
 * distance stays an editable field afterwards, so a mangled track can't quietly
 * rewrite a number somebody typed — the same conservatism trailLink.ts applies to
 * deriving names. And when it does write over one somebody typed, it says so and
 * holds the old figure for one tap (`replaced`, below).
 */

/** How close two pins have to be before the second one is just the first one again. */
const PIN_DEDUP_M = 60;

/** The slice of the editor this needs. Narrow on purpose: everything it can reach is
 *  everything it could break, and a route import has no business anywhere else.
 *
 *  `setMeta` takes the REDUCER's own patch type rather than a loose bag. Typing it
 *  `Record<string, unknown>` compiled — a weak all-optional target accepts it — but
 *  it turned off excess-property checking at the one call site that matters: a
 *  mistyped key (`trailAscentMeters`) would have built green, failed the reducer's
 *  `typeof` guard, and dropped the climb off an imported route with no error
 *  anywhere. Inline in ListHead that was a compile error, and it is again. */
interface GpxTarget {
  /** The controller's list lifetime (useGearList's epoch): a file is read
   *  asynchronously through a SINGLETON, so a parse that finishes after the editor
   *  has moved on must not write its route into the list opened next. Optional —
   *  a focused caller without a controller has nothing to outlive. A ref, because
   *  the held pin offer has to react to it, not only compare it. */
  readonly epochRef?: Readonly<Ref<number>>;
  snapshot: Ref<ListSnapshot | null>;
  addWaypoint: (alongM: number, kind: WaypointKind, label?: string) => void;
  setMeta: (patch: Extract<Op, { t: "setMeta" }>["patch"]) => void;
  /** a new line for the same walk, its pins carried onto it (useGearListEdits) */
  reshapeRoute: (patch: Extract<Op, { t: "setMeta" }>["patch"] & { routeGeometry: string }, pins: readonly Waypoint[]) => void;
}

/** What happened to the file's line on its way in, while the line is still that one. */
export type SnapNotice =
  /** put on the map's trails; the file's own line is held for one tap */
  | { kind: "snapped"; geometry: string; file: { geometry: string; distanceM: number }; epoch: number | undefined }
  /** kept as the file drew it: the trails couldn't be had, there were too few of them along
   *  it, or it was too long to fetch them for */
  | { kind: "unreached" | "sparse" | "long"; geometry: string; epoch: number | undefined };

/** `trailOrigin`: the map's tile host, which the trails are read from (the runtime config's
 *  mapStyleOrigin); absent, a file is kept as it is. `elevationOrigin`: the host of the
 *  map's elevation tiles (mapElevationOrigin), which a file with no heights takes its
 *  climb from; absent, it has none. */
export function useGpxImport(c: GpxTarget, opts: { trailOrigin?: string; elevationOrigin?: string } = {}) {
  const gpxError = ref("");
  const gpxBusy = ref(false);
  /** what the busy label says: the read, or the match onto the trails after it */
  const gpxStage = ref<"reading" | "snapping">("reading");
  // Which read owns the outcome: a second file chosen while the first is still
  // parsing supersedes it, and so does the list changing underneath (see GpxTarget).
  let reads = 0;
  const targetEpoch = () => c.epochRef?.value;

  /**
   * Pins the file offered, held until someone says yes.
   *
   * `kindOf` rides along rather than being re-imported: it comes out of the same lazy
   * chunk the file was read with, and by the time this is confirmed that chunk is
   * already loaded.
   */
  const pending = ref<{
    geometry: string;
    pins: FilePin[];
    kindOf: (p: Pick<FilePin, "sym" | "name">) => WaypointKind;
    /** the list the offer was made for — a yes given to another list is no answer */
    epoch: number | undefined;
  } | null>(null);

  /**
   * A typed distance the file's own just took the place of, held until it is answered.
   *
   * A list with no route yet can still have a distance: the one read off a sign or a
   * trip report and typed in. Importing a file wrote its measurement over that without a
   * word (18 mi became 8.2), and the only way to notice was to remember the old number.
   * So the swap is SAID, with the old figure one tap away. Only for a distance nobody's
   * file put there: replacing one file with another changes the distance as a matter of
   * course. And only when the two differ by more than a track's own noise, so a typed
   * "8.2" beside a measured 8.23 says nothing.
   */
  const replaced = ref<{ wasM: number; nowM: number; epoch: number | undefined } | null>(null);
  function keepTyped() {
    const r = replaced.value;
    replaced.value = null;
    if (!r || r.epoch !== targetEpoch()) return;
    c.setMeta({ trailDistanceM: r.wasM });
  }
  // The notice is about the figure the file wrote. Once the distance is anything else
  // (typed over, cleared, or changed by someone else on the list) it has nothing to say.
  watch(
    () => c.snapshot.value?.trailDistanceM,
    (d) => {
      if (replaced.value && d !== replaced.value.nowM) replaced.value = null;
    },
  );

  const snapped = ref<SnapNotice | null>(null);
  // about the line the import left; once the route is any other line, it has nothing to say
  watch(
    () => c.snapshot.value?.routeGeometry,
    (g) => {
      if (snapped.value && g !== snapped.value.geometry) snapped.value = null;
    },
  );
  /** The file's own line back in place of the snapped one, any pins placed since carried
   *  onto it, and the pin offer re-pointed at it. */
  function keepFileLine() {
    const s = snapped.value;
    snapped.value = null;
    if (s?.kind !== "snapped" || s.epoch !== targetEpoch()) return;
    const now = c.snapshot.value;
    if (!now || now.routeGeometry !== s.geometry) return;
    const pins = carryPinsByPlace(
      decodePolyline(s.geometry),
      decodePolyline(s.file.geometry),
      (now.waypoints ?? []).filter((w) => !w.routeId),
    );
    c.reshapeRoute({ routeGeometry: s.file.geometry, trailDistanceM: s.file.distanceM }, pins);
    if (pending.value?.geometry === s.geometry) pending.value = { ...pending.value, geometry: s.file.geometry };
  }

  /** everything said about the last file goes: its pin offer, its notices, its error */
  function clearSaid() {
    pending.value = null;
    replaced.value = null;
    snapped.value = null;
    gpxError.value = "";
  }

  async function confirmPins() {
    const p = pending.value;
    pending.value = null;
    if (!p || p.epoch !== targetEpoch()) return;
    // polyline is a static import (this file already had it at the top for the
    // geometry); it's shared/gpx.ts that stays a lazy chunk, see onGpx
    const line = decodePolyline(p.geometry);
    if (line.length < 2) return;
    // the spine once, for every pin's projection — see the walkers in shared/polyline.ts
    const cum = cumulativeM(line);
    const total = cum.at(-1) ?? 0;
    // Every pin PROJECTS onto the line, because a waypoint is a distance along the route
    // and not a coordinate. A water source 200 m off-trail is recorded where you'd leave
    // the trail for it, which is the useful place to be told about it.
    const taken = (c.snapshot.value?.waypoints ?? []).map((w) => w.alongM);
    // The room left is re-read HERE, not only when the offer was made: it can sit open
    // for minutes while a collaborator fills the list, and the reducer drops any pin
    // past its cap without a word — so stop where it would, rather than queue ops it
    // will refuse.
    let room = Math.max(0, MAX_WAYPOINTS - taken.length);
    for (const pin of p.pins) {
      if (!room) break;
      const alongM = nearestAlongM(line, pin, cum);
      if (alongM < 0 || alongM > total) continue;
      // Don't re-place the ends the reducer seeded with the route, and don't stack two
      // pins a person would read as one. Checked against what's ALREADY there, so it
      // holds for a second import onto an existing set too.
      if (taken.some((t) => Math.abs(t - alongM) < PIN_DEDUP_M)) continue;
      taken.push(alongM);
      // named in the same op, the reducer trimming the name to a label's length
      c.addWaypoint(alongM, p.kindOf(pin), pin.name || undefined);
      room--;
    }
  }

  /** `into`: where the line goes instead of taking the route's place, as one day's own beside
   *  the others' (useRouteSave addForDay). */
  async function onGpx(e: Event, into?: (line: LatLon[]) => Promise<void>) {
    const file = pickedFile(e);
    if (file) await openFile(file, into);
  }
  /** the same for a file already in hand, one dropped on the map */
  async function openFile(file: File, into?: (line: LatLon[]) => Promise<void>) {
    const mine = ++reads;
    const epoch = targetEpoch();
    // still the read that matters, and still the list it was chosen for
    const current = () => mine === reads && epoch === targetEpoch();
    clearSaid();
    gpxBusy.value = true;
    gpxStage.value = "reading";
    try {
      // The reader arrives HERE, on the one interaction that needs it — several hundred
      // lines of XML dialects, a zip decoder and GeoJSON that would otherwise ride the
      // first load of every packing list. `gpxBusy` is already true, so the fetch shows
      // as "Reading…" like the parse it precedes.
      const { pinKind, readRouteFile } = await import("~~/shared/gpx");
      if (!current()) return;
      const read = await readRouteFile(file);
      // the reads inside are where a navigation slips in; everything past here is sync
      if (!current()) return;
      if (read === "too-big") {
        gpxError.value = ROUTE_FILE_TOO_BIG;
        return;
      }
      // The pins the file carried are offered, not applied: see confirmPins.
      const { points, pins, stats } = read;
      const fileGeometry = routeGeometryFromPoints(points) ?? "";
      // Onto the map's trails, when they can be had (see the note at the top). The distance
      // is the snapped line's own, measured whole before it is thinned to fit its budget: a
      // recording's length counts every wander of its fix, and the trail's is the walk. The
      // heights stay the file's, its profile spread along the snapped line by distance.
      let geometry = fileGeometry;
      let line: LatLon[] = points;
      let distanceM = stats.distanceM;
      let notice: SnapNotice | null = null;
      if (opts.trailOrigin && fileGeometry) {
        gpxStage.value = "snapping";
        try {
          const drawn = routePieces(points).map((piece) => piece.map((p) => ({ lat: p.lat, lon: p.lon })));
          const answers = await Promise.allSettled(drawn.map((piece) => snapToMapTrails(opts.trailOrigin!, piece, "track")));
          if (!current()) return;
          const onTrails = answers.map((a) => (a.status === "fulfilled" && a.value.coverage >= MIN_COVERAGE ? a.value.points : null));
          const failed = answers.find((a) => a.status === "rejected");
          // none of it on the trails, and some of it never answered: that is what to say
          if (failed && !onTrails.some(Boolean)) throw failed.reason;
          const matched: LatLon[] = joinPieces(drawn.map((piece, i) => onTrails[i] ?? piece));
          const snappedGeometry = onTrails.some(Boolean) ? routeGeometryFromPoints(matched) : undefined;
          if (snappedGeometry) {
            geometry = snappedGeometry;
            line = matched;
            distanceM = Math.round(cumulativeM(matched).at(-1) ?? distanceM);
            notice = { kind: "snapped", geometry, file: { geometry: fileGeometry, distanceM: stats.distanceM }, epoch };
          } else notice = { kind: "sparse", geometry, epoch };
        } catch (err) {
          if (!current()) return;
          notice = { kind: err instanceof Error && err.message === TOO_LONG ? "long" : "unreached", geometry, epoch };
        }
      }
      if (into) {
        await into(line);
        if (!current()) return;
        // what's said is about the route it's now part of. Not that it was moved onto the trails:
        // the way back from that is the file's line as the whole route
        const whole = c.snapshot.value?.routeGeometry ?? "";
        const room = Math.max(0, MAX_WAYPOINTS - (c.snapshot.value?.waypoints?.length ?? 0));
        const offered = pins.slice(0, room);
        pending.value = whole && offered.length ? { geometry: whole, pins: offered, kindOf: pinKind, epoch } : null;
        snapped.value = notice && notice.kind !== "snapped" ? { ...notice, geometry: whole } : null;
        return;
      }
      // A FILE WITH NO HEIGHTS takes them from the ground under its line, the map's own
      // elevation tiles (shared/trails/terrain.ts): a planner's export of a line drawn on a map
      // often has none, and its climb was stored as nothing at all. Kept as it was if the
      // tiles can't be had.
      let heights = { profile: stats.profile, ascentM: stats.ascentM, descentM: stats.descentM };
      if (!stats.profile.length && opts.elevationOrigin && geometry) {
        heights = await routeHeights(opts.elevationOrigin, line, distanceM).catch(() => heights);
        if (!current()) return;
      }
      // read before the write below: a distance with no file behind it is one somebody typed
      // (and one several trails set aside is no figure this replaces: ownTrailM)
      const before = c.snapshot.value;
      const typedM = before && !before.trailProfile && !before.routeGeometry ? ownTrailM(before) : undefined;
      c.setMeta({
        trailDistanceM: distanceM,
        trailProfile: profileToString(heights.profile) ?? "",
        // the route's SHAPE, simplified to fit its budget — see shared/polyline.ts
        routeGeometry: geometry,
        // measured across the FULL track, not the stored profile — see trailAscentM
        trailAscentM: heights.ascentM,
        trailDescentM: heights.descentM,
      });
      // The ends come with the route, and NOTHING HERE PLACES THEM. The reducer's setMeta
      // reseeds them from the geometry whenever it changes (see seedRouteEnds), and it is
      // the only thing that does: an addWaypoint here would mint a second trailhead and a
      // second finish on the same two metres, in the plan's list and on the map, and
      // another pair on every re-import of the same file.
      // Everything else the file offered is an OFFER. A track can carry thousands of pins;
      // fifty is not glanceable and undoing them is fifty taps, so it waits for a yes.
      // Offered only as many as the list can still hold — after the ends the setMeta
      // above just seeded — so the question is answerable as asked: "add 98" is what
      // will happen, where "add 400" was 98 added and the rest dropped in silence.
      const room = Math.max(0, MAX_WAYPOINTS - (c.snapshot.value?.waypoints?.length ?? 0));
      const offered = pins.slice(0, room);
      pending.value = geometry && offered.length ? { geometry, pins: offered, kindOf: pinKind, epoch } : null;
      snapped.value = notice;
      // what the list holds now, which is the reducer's clamped figure and not ours
      const nowM = c.snapshot.value?.trailDistanceM;
      if (typedM && nowM && differsFromTyped(typedM, nowM))
        replaced.value = { wasM: typedM, nowM, epoch };
    } catch {
      if (current()) gpxError.value = ROUTE_FILE_UNREADABLE;
    } finally {
      if (mine === reads) gpxBusy.value = false;
    }
  }

  // The offer, the error and the busy label are all about ONE list. The controller
  // is a singleton, and `dispose(); startDraft()` swaps its list in a single tick
  // without unmounting the head that shows them — so they clear on the epoch, not
  // on a remount that may never come.
  if (c.epochRef) {
    watch(c.epochRef, () => {
      reads++;
      clearSaid();
      gpxBusy.value = false;
    });
  }

  return { gpxError, gpxBusy, gpxStage, pending, confirmPins, replaced, keepTyped, snapped, keepFileLine, onGpx, openFile };
}
