import { describe, expect, it } from "vitest";
import { cumulativeM, passesAlong, snapAlong, type LatLon } from "../shared/polyline";
import { pinsByDay } from "../shared/hikes";
import { stopOnHike, type HikeGround } from "../shared/stopOnHike";
import { DAY_WALK } from "../shared/types";

// Where a stop goes on a day's hike, which the Trip tab and the connector both ask: ten
// kilometres east along a line and back the same way, so every place but the far end is
// passed twice.
const KM = 1 / 111.195; // degrees, on the equator
const there: LatLon[] = Array.from({ length: 21 }, (_, i) => ({ lat: 0, lon: (i / 2) * KM }));
const points = [...there, ...there.slice(0, -1).reverse()];
const cum = cumulativeM(points);
const whole = { fromM: 0, toM: cum.at(-1)!, pins: [] };
const hike = (time?: string) => [{ id: "w", kind: DAY_WALK, label: "Hike", time }] as HikeGround["rows"];
const ground: HikeGround = { points, cum, scale: 1, hike: whole, rows: hike("08:00"), hours: [6] };
const at = (km: number, northKm = 0): LatLon => ({ lat: northKm * KM, lon: km * KM });
const km = (m: number | null) => (m == null ? null : Math.round(m / 100) / 10);

describe("where a stop goes on the hike", () => {
  it("goes at its mile, and nowhere when it's off the way or at an end", () => {
    expect(km(stopOnHike(at(4, 0.3), ground))).toBe(4);
    expect(stopOnHike(at(4, 2.5), ground)).toBeNull();
    expect(stopOnHike(at(0.3), ground)).toBeNull();
    // water counts toward the dry carry wherever it is
    expect(km(stopOnHike({ ...at(0.3), water: true }, ground))).toBe(0.3);
  });

  it("takes the pass nearest its time where the hike goes by twice, and the first with none", () => {
    expect(passesAlong(points, at(4), cum).map((p) => km(p.alongM))).toEqual([4, 16]);
    expect(km(snapAlong(points, at(4), cum)!.alongM)).toBe(4);
    expect(km(stopOnHike(at(4), ground))).toBe(4);
    expect(km(stopOnHike({ ...at(4), time: "09:15" }, ground))).toBe(4);
    expect(km(stopOnHike({ ...at(4), time: "13:00" }, ground))).toBe(16);
  });

  it("reads its time against the stops already on the hike", () => {
    // reached the far end late: noon is still on the way out
    const late = { ...ground, hike: { ...whole, pins: [{ id: "top", atM: 10_000, time: "14:00" }] } };
    expect(km(stopOnHike({ ...at(4), time: "12:00" }, late))).toBe(4);
    expect(km(stopOnHike({ ...at(4), time: "15:30" }, late))).toBe(16);
  });

  it("tells the way out from the way back on a line of two long legs", () => {
    // as a straight trail is stored, simplified to its ends
    const legs = [there[0]!, there.at(-1)!, there[0]!];
    expect(passesAlong(legs, at(4)).map((p) => km(p.alongM))).toEqual([4, 16]);
    // and the way back alone, from a break part way along the first leg
    expect(passesAlong(legs, at(4), undefined, 9_000).map((p) => km(p.alongM))).toEqual([16]);
  });

  it("keeps water at the end of a day on that day, and not the next morning", () => {
    const day = { fromM: 0, toM: 4_000, pins: [] };
    const alongM = stopOnHike({ ...at(4), water: true }, { ...ground, hike: day })!;
    const spring = { id: "s", kind: "water" as const, alongM };
    expect(pinsByDay([spring], [day, { fromM: 4_000, toM: 9_000 }], [4_000, 5_000], (m) => m).byDay).toEqual([[spring], []]);
  });

  it("keeps to the ground the day walks", () => {
    const back = { ...ground, hike: { fromM: 10_000, toM: 20_000, pins: [] } };
    expect(km(stopOnHike(at(4), back))).toBe(16);
    expect(stopOnHike(at(4), { ...ground, hike: { fromM: 0, toM: 0, pins: [] } })).toBeNull();
  });
});
