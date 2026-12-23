import type { Ref } from "vue";
import { isoDate } from "~~/shared/calendar";
import { placeOf } from "~~/shared/places";
import { cumulativeM, lineToTrail, type LatLon } from "~~/shared/polyline";
import { dayClimbsForRanges } from "~~/shared/profile";
import type { DisplayDistanceUnit } from "~~/shared/trailDistance";
import { dayStay, walkOf, type TripDayRange } from "~~/shared/tripDay";
import type { ListMeta, TripDay } from "~~/shared/types";
import { dayOfTrip, hereLine, whereOnRoute, type RouteFix } from "~/utils/whereOnRoute";

/**
 * "Show my location" on a trip's map: where the phone is, and where that puts you in the
 * plan (app/utils/whereOnRoute). The editor's Trip tab and the share page's each hold one,
 * as they each hold the day picked under the map.
 *
 * THE POSITION NEVER LEAVES THE DEVICE, and the privacy page says so (legal.vue). It is
 * asked for only when the button is pressed, held in this composable's own state while the
 * map is open, and dropped when the button is pressed again or the map goes away. Nothing
 * here writes it to the list, to storage or to the server; tests/useHere.nuxt.test.ts
 * watches for any of the three.
 *
 * Off is the only state a visit starts in, and nothing remembers a press: a phone that
 * opened the map yesterday and found you shouldn't ask again because you once said yes.
 *
 * A refusal or a failure is said for a while (SAID_MS) and then it is off again too: the line
 * under the map is for what's happening, and the button is there to ask again.
 */
export type HereState = "off" | "asking" | "on" | "denied" | "unavailable";

export interface HereFix extends RouteFix {
  lat: number;
  lon: number;
  /** the phone's own radius of doubt, in metres */
  accuracyM: number;
  /** the line under the map: "Day 2 · 6.2 km done · 4.8 km and 350 m up to Refuge Bonatti" */
  line: string;
}

/** What the map is handed: the state the button wears, the fix, and what to say. */
export interface Here {
  state: HereState;
  fix: HereFix | null;
  /** the readout: the fix's line, or why there isn't one */
  message: string | null;
}

interface HereInput {
  snapshot: Readonly<Ref<Pick<ListMeta, "trailDistanceM" | "trailAscentM" | "startDate">>>;
  days: Readonly<Ref<readonly (TripDay | null | undefined)[]>>;
  routePoints: Readonly<Ref<LatLon[]>>;
  ranges: Readonly<Ref<TripDayRange[]>>;
  profile: Readonly<Ref<number[]>>;
  /** the length the profile is sampled over (useTrailPlanRoute profileM) */
  profileM: Readonly<Ref<number>>;
  /** where a route in pieces breaks, in the same metres (useTrailPlanRoute jumpsM) */
  jumpsM: Readonly<Ref<readonly number[]>>;
  unit: Readonly<Ref<DisplayDistanceUnit>>;
  /** the day picked under the map: the day you're expected on, and the day a first fix
   *  on the route puts the map on */
  focusDay: Ref<number | null>;
}

const MESSAGES: Partial<Record<HereState, string>> = {
  asking: "Finding you…",
  denied: "Location isn’t allowed for this site, so the map can’t show you.",
  unavailable: "Your location couldn’t be found.",
};

/** How long the line saying why there's no fix stays under the map (Ryan, 2026-12-08: "this
 *  message should time out after a while"): time to read it twice. */
const SAID_MS = 6000;

/** A fix fresh enough to draw, and how long to wait for one before saying so. A walker's
 *  position from a quarter of a minute ago is still where they are. */
const WATCH: PositionOptions = { enableHighAccuracy: true, maximumAge: 15_000, timeout: 30_000 };

export function useHere({ snapshot, days, routePoints, ranges, profile, profileM, jumpsM, unit, focusDay }: HereInput) {
  const state = ref<HereState>("off");
  const position = shallowRef<{ lat: number; lon: number; accuracyM: number } | null>(null);
  let watchId: number | null = null;
  /** whether a fix since the button was pressed has put the map on your day yet */
  let placed = false;
  /** the end of a line saying why there's no fix */
  let said: ReturnType<typeof setTimeout> | undefined;

  function stop(next: HereState = "off") {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    position.value = null;
    state.value = next;
    clearTimeout(said);
    if (next !== "off") said = setTimeout(() => (state.value = "off"), SAID_MS);
  }

  function start() {
    // a press while the last one's failure is still being said starts over
    clearTimeout(said);
    if (typeof navigator === "undefined" || !navigator.geolocation) return stop("unavailable");
    placed = false;
    state.value = "asking";
    watchId = navigator.geolocation.watchPosition(
      (p) => {
        position.value = { lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy };
        state.value = "on";
      },
      (e) => {
        // A refusal is final until the person changes it in the browser. A fix that
        // couldn't be had is final only if there's none to show: a walker who loses the
        // sky under trees keeps the last one rather than a message.
        if (e.code === 1 /* PERMISSION_DENIED */) stop("denied");
        else if (!position.value) stop("unavailable");
      },
      WATCH,
    );
  }

  /** the button: on, or off again; a refusal or a failure is pressed again to retry */
  function toggle() {
    if (state.value === "asking" || state.value === "on") stop();
    else start();
  }

  onScopeDispose(() => stop());

  const cum = computed(() => cumulativeM(routePoints.value));
  const scale = computed(() => lineToTrail(cum.value.at(-1) ?? 0, snapshot.value.trailDistanceM));

  /** where day `i` ends, by name: the walk's trail end, else the bed booked for the night
   *  ("Hotel Saint Antoine"), else the night row's own ("Refuge de Miage") */
  const endName = (i: number) => {
    const d = days.value[i];
    const stay = dayStay(d);
    return walkOf(d)?.to?.label || (stay && placeOf(stay)?.label) || d?.label || null;
  };
  /** the climb left between two points, read off the profile as the day rows read theirs */
  const climb = (fromM: number, toM: number) =>
    dayClimbsForRanges(profile.value, [{ fromM, toM }], profileM.value, snapshot.value.trailAscentM, jumpsM.value)[0]?.ascentM ?? 0;

  const fix = computed<HereFix | null>(() => {
    const p = position.value;
    if (!p) return null;
    // the picked day first, as the person's own word for where they are; else today's
    const hint = focusDay.value ?? dayOfTrip(snapshot.value.startDate, isoDate(new Date()), days.value.length);
    const f = whereOnRoute(routePoints.value, p, { cum: cum.value, scale: scale.value, ranges: ranges.value, hint });
    if (!f) return null;
    const line = hereLine(f, { unit: unit.value, ranges: ranges.value, endName, climb, picked: focusDay.value });
    return { ...f, lat: p.lat, lon: p.lon, accuracyM: p.accuracyM, line };
  });

  // The first fix on the route puts the map and the profile on your day, as a press of its
  // chip would: what the button asks is "where am I in this", and the day is the answer.
  // Only the first: once you've picked another day to look ahead at, walking on doesn't
  // take it back. A far one doesn't count: a phone's first answer is often a rough one,
  // from the network, and the next, from the sky, is the one that's there.
  watch(fix, (f) => {
    if (!f || placed || f.kind === "far") return;
    placed = true;
    if (f.kind === "on" && f.day != null) focusDay.value = f.day;
  });

  const here = computed<Here>(() => ({
    state: state.value,
    fix: fix.value,
    message: fix.value?.line ?? MESSAGES[state.value] ?? null,
  }));

  return { here, toggle };
}
