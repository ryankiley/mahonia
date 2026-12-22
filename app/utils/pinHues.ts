/**
 * The colours a map pin comes in: one FAMILY a kind of place, as a phone's own map colours
 * its points of interest (Ryan, 2026-12-07: "I think we're too basic in our scheme"). Somewhere
 * to sleep is purple whether it's a hotel or a hut; getting about is blue, by road, rail,
 * lift, sea or air; being outside is green. The kinds say which family they're in (waypointKinds,
 * placeKinds); the colours are the tokens', measured off that map at 3x, each a top and a foot
 * for the disc's gradient, by day and by night, and the colour its name is written in beside it.
 *
 * Written out rather than built from the family's name, so every token is named in the
 * source where the token check reads it.
 */
export const PIN_HUES = {
  lodging: { top: "var(--map-pin-lodging-top)", base: "var(--map-pin-lodging)", name: "var(--map-pin-lodging-name)" },
  food: { top: "var(--map-pin-food-top)", base: "var(--map-pin-food)", name: "var(--map-pin-food-name)" },
  shop: { top: "var(--map-pin-shop-top)", base: "var(--map-pin-shop)", name: "var(--map-pin-shop-name)" },
  outdoors: { top: "var(--map-pin-outdoors-top)", base: "var(--map-pin-outdoors)", name: "var(--map-pin-outdoors-name)" },
  water: { top: "var(--map-pin-water-top)", base: "var(--map-pin-water)", name: "var(--map-pin-water-name)" },
  transit: { top: "var(--map-pin-transit-top)", base: "var(--map-pin-transit)", name: "var(--map-pin-transit-name)" },
  landmark: { top: "var(--map-pin-landmark-top)", base: "var(--map-pin-landmark)", name: "var(--map-pin-landmark-name)" },
  service: { top: "var(--map-pin-service-top)", base: "var(--map-pin-service)", name: "var(--map-pin-service-name)" },
  /** the itinerary's own marks: the night camps and the route's two ends */
  ink: { top: "var(--map-pin-ink-top)", base: "var(--map-pin-ink)", name: "var(--map-pin-ink-name)" },
} as const;

export type PinHue = keyof typeof PIN_HUES;
