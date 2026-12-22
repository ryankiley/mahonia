// Mounting the route map for a suite: a short walk to draw, the ResizeObserver happy-dom
// lacks, and the wait for the map. draw() is async (a nextTick, then the kit, then the style,
// then the route's layers once the style loads), so nothing is on the map when mount returns.
//
// A suite that mounts it mocks the kit, since there is no WebGL here (fakeMapKit.ts):
//   vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));

import type { EditDays } from "~~/shared/routeDaysEdit";
import { expect, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import RouteMap from "~/components/RouteMap.client.vue";
import { encodePolyline } from "~~/shared/polyline";
import type { MapPlace } from "~~/shared/places";
import type { SaveRoute } from "~~/shared/routeEdit";
import type { Here } from "~/composables/useHere";
import { mapIn } from "./fakeMapKit";

type Point = { lat: number; lon: number };

/** A walk north-east, about 1.5 km, so a day can cover part of it. */
export const WALK: Point[] = [
  { lat: 45.3736, lon: -121.696 },
  { lat: 45.378, lon: -121.69 },
  { lat: 45.382, lon: -121.684 },
  { lat: 45.386, lon: -121.678 },
];

type MapProps = {
  dayDistancesM?: number[];
  waypoints?: { id: string; kind: string; alongM: number; label?: string }[];
  places?: MapPlace[];
  focusDay?: number | null;
  here?: Here | null;
  saveRoute?: SaveRoute;
  segmentDays?: () => EditDays;
  distanceUnit?: "mi" | "km";
  trailName?: string | null;
  file?: { busy: boolean; snapping: boolean };
};

/**
 * Mount the map over `points` (the walk unless a suite needs its own), then wait until
 * `ready` finds what the suite is about: by default the first line drawn.
 */
export async function mountRouteMap(
  props: MapProps = {},
  {
    points = WALK,
    ready = (root: HTMLElement) => mapIn(root)?.getLayer("route-ground") != null,
  }: { points?: Point[]; ready?: (root: HTMLElement) => boolean } = {},
): Promise<{ wrapper: VueWrapper; root: HTMLElement }> {
  // draw() watches the host's box; happy-dom has no ResizeObserver to hand it
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const wrapper: VueWrapper = mount(RouteMap, {
    props: { geometry: encodePolyline(points), dayDistancesM: [], ...props },
    attachTo: document.body,
  });
  const root = wrapper.element as HTMLElement;
  await vi.waitFor(() => expect(ready(root)).toBe(true), { interval: 25 });
  return { wrapper, root };
}
