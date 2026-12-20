// The units a list starts in when nothing has chosen them yet.
//
// A list's units are its owner's to pick, and once picked they are saved on the list,
// so a share link reads the same for everyone. This is only the first guess, for a
// visitor with no list to take one from, and it comes from the browser's own language
// setting (en-US, en-GB, de-DE): where someone reads, not where they connect from. An
// address is wrong for anyone travelling or on a VPN, and reading it would be a new
// use of request data the legal page doesn't name. The browser's language is already
// what picks the 12- or 24-hour clock.
//
// Weight and distance are separate guesses because they don't travel together: the UK
// weighs gear in grams and walks in miles. Temperature has no guess of its own; a
// quilt's rating follows the weight unit (shared/catalogSpecs), so a list in ounces
// reads °F and one in grams reads °C, which is right in the US and the UK alike.

import type { DisplayDistanceUnit } from "./trailDistance";
import type { Unit } from "./types";

/** Where gear is weighed in ounces and pounds. */
const OUNCE_REGIONS = new Set(["US"]);
/** Where trails are signed in miles. */
const MILE_REGIONS = new Set(["US", "GB"]);

export interface StartingUnits {
  displayUnit: Unit;
  trailDistanceUnit: DisplayDistanceUnit;
}

/** What a browser gave no reading for (no language, or none that parses): the app's
 *  defaults from before there was a guess. */
const FALLBACK: StartingUnits = { displayUnit: "g", trailDistanceUnit: "mi" };

/**
 * The region a browser's language list points to: the first tag's, or the region its
 * language is most likely spoken in when it names none ("en" is the US, "de" Germany).
 * The FIRST tag only, because it is the one the person put first: a German reader who
 * also accepts en-US is still in Germany.
 */
export function regionOf(languages: readonly string[]): string | undefined {
  for (const tag of languages) {
    try {
      return new Intl.Locale(tag).maximize().region;
    } catch {
      // not a language tag; try the next
    }
  }
  return undefined;
}

/** The browser's languages, best first; empty on the server. */
function browserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : navigator.language ? [navigator.language] : [];
}

/**
 * The units a new list starts in. The weight unit of the list this person last opened
 * wins, since it's what they already work in; otherwise both come from the region.
 */
export function startingUnits(recentUnit?: Unit, languages: readonly string[] = browserLanguages()): StartingUnits {
  const region = regionOf(languages);
  const guess: StartingUnits = region
    ? {
        displayUnit: OUNCE_REGIONS.has(region) ? "oz" : "g",
        trailDistanceUnit: MILE_REGIONS.has(region) ? "mi" : "km",
      }
    : FALLBACK;
  return recentUnit ? { ...guess, displayUnit: recentUnit } : guess;
}
