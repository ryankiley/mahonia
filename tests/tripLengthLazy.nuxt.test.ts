import { describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, shallowRef } from "vue";
import { encodePolyline } from "../shared/polyline";
import { typedLengthM } from "../shared/trailDistance";
import { tripLengthM } from "../shared/tripLength";
import type { ListSnapshot } from "../shared/types";

// The editor fetches the measuring once a list has days: until then, and on a list with none,
// the headline is what's typed.
const points = [{ lat: 45, lon: -122 }, { lat: 45.05, lon: -122 }, { lat: 45.1, lon: -122 }];
const placed = {
  trailDistanceM: 11_120,
  routeGeometry: encodePolyline(points),
  days: [
    { id: "d1", sortOrder: 0, entries: [{ id: "w1", label: "Hike", kind: "walk", from: points[0], to: points[1] }] },
    { id: "d2", sortOrder: 1, distanceM: 8500 },
  ],
} as unknown as ListSnapshot;

describe("how far the open trip goes", () => {
  it("comes to the measured answer once the list has days", async () => {
    const list = shallowRef<ListSnapshot | null>(null);
    const scope = effectScope();
    const length = scope.run(() => useTripLength(() => list.value))!;
    expect(length.value).toBe(0);

    list.value = { trailDistanceM: 5000 } as unknown as ListSnapshot;
    expect(length.value).toBe(5000);

    // a day placed on the route and one typed past it: only the measured answer has both
    expect(tripLengthM(placed)).toBeGreaterThan(typedLengthM(placed));
    list.value = placed;
    expect(length.value).toBe(typedLengthM(placed));
    await nextTick();
    await vi.waitFor(() => expect(length.value).toBe(tripLengthM(placed)));
    scope.stop();
  });
});
