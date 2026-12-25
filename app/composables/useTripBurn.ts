import type { Ref } from "vue";
import { formatBodyWeight, type BodyWeightUnit } from "~~/shared/trailDistance";
import type { WalkerLoad } from "~~/shared/tripLoad";
import { estimateHikes, hikeHours, restingKcal } from "~~/shared/tripPlan";

export type DayHikes = readonly Parameters<typeof estimateHikes>[0][];
type Figures = Readonly<Ref<number>>;

/**
 * Each day's walking time and what the trip burns, for the owner: from their body weight,
 * which is theirs alone (useBodyWeight). The planning panel reads it, and their own list's
 * trip while it's being read (ReadingTrip). Nothing the share page loads may.
 *
 * Everything here is MODELLED, and the `~` in the templates says so on every figure. The
 * mark isn't decoration: it survives copy-paste and the text exporters, where a colour or
 * a tooltip would not, and a number that loses its mark gets quoted back as a fact.
 */
export function useTripBurn(o: {
  dayHikes: () => DayHikes;
  /** the pack on each day, as it's eaten down */
  packMg: Readonly<Ref<readonly number[]>>;
  bodyG: Figures;
  bodyUnit: Readonly<Ref<BodyWeightUnit>>;
  bodyIsDefault: Readonly<Ref<boolean>>;
}) {
  const bodyKg = () => o.bodyG.value / 1000;
  const loadKg = (i: number) => (o.packMg.value[i] ?? 0) / 1e6;
  // A day of several hikes walks each on its own ground and rests once (estimateHikes).
  const estimates = computed(() =>
    o.dayHikes().map((hs, i) => estimateHikes(hs, { bodyKg: bodyKg(), loadKg: loadKg(i) })),
  );
  // Rounded to the nearest 100. The model admits ±20%; a figure ending in 7 would claim a
  // precision it does not have.
  const round = (k: number) => Math.round(k / 100) * 100;
  return {
    estimates,
    /** how long each of a day's hikes walks, which its times are guessed by */
    hoursByHike: computed(() => o.dayHikes().map((hs, i) => hikeHours(hs, loadKg(i)))),
    /** what day `i` burns, walking and resting; null where nobody walks */
    dayKcal: (i: number) => {
      const e = estimates.value[i];
      return e ? round(e.totalKcal) : null;
    },
    /** the trip's burn: each day's walking and resting, and a day with no hike a day at rest */
    tripKcal: computed(() => round(estimates.value.reduce((s, e) => s + (e?.totalKcal ?? restingKcal(bodyKg(), 24)), 0))),
    // The tip on a day's calories. While the weight is the default it says where to
    // change it: the ⋯ menu's "Your weight…" (BodyWeightModal), and from a day's row nothing
    // else says it exists.
    burnTip: computed(() => {
      const at = formatBodyWeight(o.bodyG.value, o.bodyUnit.value);
      return `What walking and resting burn at ${at}${o.bodyIsDefault.value ? ", a guess until you set your weight in the ⋯ menu" : ""}. Could be 20% either way.`;
    }),
  };
}

/** What ReadonlyTrip shows only to the list's owner, worked out over the days it lays out. */
export type OwnTripFigures = { load: Readonly<Ref<WalkerLoad>> } & ReturnType<typeof useTripBurn>;
