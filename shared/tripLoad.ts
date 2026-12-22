// The pack the planning view walks with.
//
// The burn model (shared/tripPlan.ts) estimates ONE walker: one body, one pack. A list
// that names several people holds several packs, and handing the model all of them made
// a three-person trip plan one hiker hauling 27 kg: slower days, a bigger burn and a
// "Carried" chip three times what anyone shoulders. So the planning view walks with the
// pack the person chips point at, the same chips and the same rule as the totals bar's
// food per day (shared/foodPlan.ts):
//
// - a person's chip: what that person carries, their own food burning down as they go;
// - Everyone, on a list naming two or more: the average pack, the whole list shared
//   evenly, which is all a figure for "a person" can honestly be without picking one;
// - Unassigned: nobody walks with only the unclaimed rows, so it plans as Everyone.
//
// A list with one person or none is one hiker's, as it always was.

import { foodHeadcount } from "./foodPlan";
import { filterItemsForPerson, UNASSIGNED, type PersonSelection } from "./people";
import { burnDownMg, hikesWalkingHours } from "./tripPlan";
import type { ListSnapshot } from "./types";
import { isWaterName } from "./water";
import { computeTotals, effectiveClassification, lineMg } from "./weights";

export interface WalkerLoad {
  /** base + consumable on this walker's back at the trailhead, mg */
  carriedMg: number;
  /** the part of it they eat along the way: consumables less water, which refills */
  burnableMg: number;
  /** how many people the list's packs are averaged across; 1 for one person's own */
  people: number;
  /** the food they carry, kcal, set beside the trip's burn: 0 for a person with none of
   *  the food a list logs, null where no row on the list says its calories */
  kcal: number | null;
}

export function walkerLoad(
  list: Pick<ListSnapshot, "items" | "folders" | "people">,
  selection: PersonSelection,
): WalkerLoad {
  const own = selection && selection !== UNASSIGNED ? selection : null;
  const items = own ? filterItemsForPerson(list.items, own) : list.items;
  const totals = computeTotals({ folders: list.folders, items });
  const waterMg = items
    .filter((item) => isWaterName(item.name))
    .filter((item) => effectiveClassification(item, list.folders) === "consumable")
    .reduce((sum, item) => sum + lineMg(item), 0);
  // never null: `own` is never Unassigned, which plans as Everyone
  const people = foodHeadcount(list.people, own) ?? 1;
  const logged = own ? computeTotals({ folders: list.folders, items: list.items }).hasKcal : totals.hasKcal;
  return {
    carriedMg: Math.round(totals.carriedMg / people),
    burnableMg: Math.round(Math.max(0, totals.consumableMg - waterMg) / people),
    people,
    kcal: logged ? Math.round(totals.kcalTotal / people) : null,
  };
}

/**
 * How long each day walks, from its hikes' readings, at the pace the pack allows: Everyone's
 * (walkerLoad), eaten down day by day. The share page and the connector read it here, so the
 * times each guesses from it are the same. It asks nothing of anybody's body weight, which is
 * the owner's (tests/bodyWeightPrivacy).
 */
export function walkingHoursByDay(
  list: Pick<ListSnapshot, "items" | "folders" | "people">,
  dayHikes: readonly Parameters<typeof hikesWalkingHours>[0][],
): (number | null)[] {
  const load = walkerLoad(list, null);
  const packMg = burnDownMg(load.carriedMg, load.burnableMg, dayHikes.length);
  return dayHikes.map((hikes, i) => hikesWalkingHours(hikes, (packMg[i] ?? 0) / 1e6));
}
