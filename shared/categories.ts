// Canonical category color keys (map to `--category-*` tokens in SCSS) and the
// starter folder set a brand-new list begins with. Folders are user-named and
// fully editable — these are just sensible defaults.

import type { Classification } from "./types";

interface FolderPreset {
  name: string;
  colorKey: CategoryKey;
  defaultClassification: Classification;
}

// A calm, minimal starter set — just the Big 3 so a new list isn't empty but
// isn't a wall of folders either. Everything's user-named + editable; "+ Add
// folder" covers the rest (On Body → worn, Food & Fuel → consumable, etc.).
export const STARTER_FOLDERS: FolderPreset[] = [
  { name: "Shelter", colorKey: "shelter", defaultClassification: "base" },
  { name: "Sleep", colorKey: "sleep", defaultClassification: "base" },
  { name: "Pack", colorKey: "pack", defaultClassification: "base" },
];

// The hue angle (OKLCH) behind each named token — used both to space out the
// procedural overflow colours and to render them. Keep in sync with the
// `--category-*` tokens in tokens.scss. ORDERED: the assignable hues come first, in the
// order they are handed out, so consecutive picks sit far apart on the colour wheel
// (green→pink→blue→orange→…) and adjacent folders read as clearly distinct.
const CATEGORY_HUE = {
  shelter: 132, // green
  sleep: 350, // pink
  water: 225, // blue
  pack: 50, // orange
  clothing: 291, // violet
  consumable: 167, // teal
  firstaid: 22, // red
  electronics: 257, // indigo
  worn: 95, // yellow
  kitchen: 318, // magenta
  other: 250,
};

/** A named colour key: exactly the keys CATEGORY_HUE gives a hue. */
type CategoryKey = keyof typeof CATEGORY_HUE;

// The assignable hues, in CATEGORY_HUE's order. Grey "other" is the neutral fallback,
// never auto-assigned. Exported for the People manager's swatch row, which offers
// exactly these ten (people share the folder vocabulary so one token set serves both).
export const FOLDER_PALETTE: readonly CategoryKey[] = (Object.keys(CATEGORY_HUE) as CategoryKey[]).filter(
  (key) => key !== "other",
);

// Common folder names → their canonical category colour. So a folder literally
// named "Clothing" gets the violet clothing token instead of whatever the next
// creation-order palette slot happened to be. Names are matched normalised
// (lowercased, whitespace-collapsed); synonyms map to the nearest canonical hue.
const NAME_TO_KEY: Record<string, CategoryKey> = {
  shelter: "shelter", tent: "shelter", tarp: "shelter",
  sleep: "sleep", sleeping: "sleep", "sleep system": "sleep", bag: "sleep", quilt: "sleep",
  pack: "pack", backpack: "pack", "pack & bags": "pack", carry: "pack",
  kitchen: "kitchen", cook: "kitchen", cooking: "kitchen", stove: "kitchen", "cook system": "kitchen",
  water: "water", hydration: "water", "water treatment": "water",
  clothing: "clothing", clothes: "clothing", apparel: "clothing", layers: "clothing", wardrobe: "clothing",
  electronics: "electronics", electronic: "electronics", tech: "electronics", camera: "electronics", power: "electronics",
  firstaid: "firstaid", "first aid": "firstaid", "first-aid": "firstaid", medical: "firstaid", meds: "firstaid", "health & hygiene": "firstaid",
  worn: "worn", "worn weight": "worn", "on body": "worn", wearing: "worn",
  consumable: "consumable", consumables: "consumable", food: "consumable", fuel: "consumable", "food & fuel": "consumable",
  other: "other", misc: "other", miscellaneous: "other", toiletries: "other", extras: "other",
};

// A procedural overflow key looks like "h247" — a bare OKLCH hue angle. These are
// minted once the curated palette is exhausted, so a list can hold any number of
// folders and still get a distinct colour for each.
const HUE_KEY = /^h(\d{1,3})$/;

function hueOf(colorKey: string): number | null {
  if (colorKey in CATEGORY_HUE) return CATEGORY_HUE[colorKey as CategoryKey];
  const m = HUE_KEY.exec(colorKey);
  return m ? Number(m[1]) % 360 : null;
}

// Pick a colour for a NEWLY NAMED folder: if its name matches a canonical category
// (and that hue isn't already taken), use that hue so the colour reads as meaningful;
// otherwise fall back to the creation-order palette walk. Grey "other" may repeat —
// it's the neutral bucket — but a coloured hue never doubles up.
/** The hues a set of rows already wears, as the palette helpers below take them —
 *  with "other" standing in for a row that never got one (a JSON import recolours
 *  exactly that sentinel). Folders and people both answer it; seven call sites had
 *  spelled the map and its fallback themselves. */
export function usedColorKeys(rows: readonly { colorKey?: string | null }[]): string[] {
  return rows.map((r) => r.colorKey ?? "other");
}

/** The canonical category a folder's NAME stands for ("Cook system" → kitchen, "Food"
 *  → consumable), or null for a name it doesn't recognise. By name, not by the colour
 *  the folder wears: an unrecognised "Misc" can be handed the water hue by the palette
 *  walk, and is still not where a water filter goes. */
export function categoryOfName(name: string): string | null {
  return NAME_TO_KEY[name.trim().toLowerCase().replace(/\s+/g, " ")] ?? null;
}

export function colorKeyForName(name: string, used: readonly string[]): string {
  const key = categoryOfName(name);
  if (key) {
    if (key === "other") return "other";
    if (!used.includes(key)) return key;
  }
  return nextFolderColor(used);
}

// Pick a colour for a new folder that contrasts with the ones already in the list:
// the first curated hue not yet used, or — once all ten are taken — a fresh hue
// dropped into the widest empty arc of the colour wheel, so colours stay distinct
// no matter how many folders the list grows to (never repeating, never going grey).
export function nextFolderColor(used: readonly string[]): string {
  const unused = FOLDER_PALETTE.find((k) => !used.includes(k));
  if (unused) return unused;
  const hues = used
    .map(hueOf)
    .filter((h): h is number => h !== null)
    .sort((a, b) => a - b);
  if (!hues.length) return FOLDER_PALETTE[0]!;
  // find the largest gap between consecutive used hues (wrapping past 360) and
  // place the new hue at its midpoint
  let bestGap = -1;
  let bestHue = (hues[0]! + 180) % 360;
  for (let i = 0; i < hues.length; i++) {
    const a = hues[i]!;
    const b = i + 1 < hues.length ? hues[i + 1]! : hues[0]! + 360;
    const gap = b - a;
    if (gap > bestGap) {
      bestGap = gap;
      bestHue = (a + gap / 2) % 360;
    }
  }
  return `h${Math.round(bestHue)}`;
}

// Resolve a folder's stored colorKey to a CSS colour for the data-viz. Named keys
// use their curated, theme-aware token; procedural "h<deg>" overflow keys render a
// generated OKLCH hue (light/dark tuned to match the token palette's feel);
// anything unrecognised falls back to the neutral grey.
export function categoryColor(colorKey: string): string {
  const m = HUE_KEY.exec(colorKey);
  if (m) {
    const h = Number(m[1]) % 360;
    return `light-dark(oklch(0.6 0.19 ${h}), oklch(0.74 0.21 ${h}))`;
  }
  // Anything else is interpolated into a CSS value, so gate it to a safe charset:
  // an unrestricted key (e.g. `x,url(//evil)`) would smuggle a real CSS token
  // (an outbound `url()` fetch = a viewer-tracking beacon) into a shared list.
  // Belt-and-suspenders with the colorKey clamp in shared/ops — this also guards
  // any value already persisted before that clamp existed.
  return /^[a-z0-9-]+$/.test(colorKey) ? `var(--category-${colorKey}, var(--category-other))` : "var(--category-other)";
}

/**
 * GREEN IS NOT A DAY COLOUR.
 *
 * The folder palette opens on volt green, which is right there — a folder is read against
 * background. A day is read against a topographic map, and that map is mostly forest,
 * drawn in green. Day 1 was landing on the one hue its background already owns, and no
 * amount of casing fixes a line that is the colour of the thing behind it.
 *
 * Spent here rather than only on the map, because the day colours are the one language the
 * elevation profile and the route line both speak. Dropping green in one place and not the
 * other would mean day 1 is green on the chart and pink on the map, which is worse than
 * either colour being wrong.
 */
const NOT_A_DAY_COLOUR: readonly string[] = ["shelter"];

/**
 * The colours a trip's days are drawn in — day 1 first, in the palette's own order.
 *
 * Shared rather than restated because two different marks claim to speak the same
 * language: the elevation profile's ridge and the map's route line. "Day 1 is that pink"
 * only holds if both derive it the same way, and a copied four-line loop is exactly the
 * kind of thing that survives one refactor and not the second.
 *
 * Seeds the exclusion as already-used rather than filtering the palette, so the days keep
 * nextFolderColor's own rule that consecutive picks sit far apart in hue — including once
 * a long trip runs past the named colours into generated ones.
 */
export function dayColorSequence(count: number): string[] {
  const used: string[] = [...NOT_A_DAY_COLOUR];
  return Array.from({ length: Math.max(0, count) }, () => {
    const key = nextFolderColor(used);
    used.push(key);
    return categoryColor(key);
  });
}
