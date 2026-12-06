// A product's model year as its variant states it (2026-12-05). A variant names a year only
// where the catalog holds two years of one product, a revision: "Men's Medium, 2025" beside
// "Men's Medium, 2026" (the year's meaning is on `year` in shared/catalogAxes.ts). Everything
// that orders or matches by year reads it here, from the variant, not from the attributes
// cell: a year changes behaviour only where it tells two rows apart, and the variant is
// what every caller already holds (the picker, the successor match, the seed). Pure, no
// imports, so the editor's bundle can take it.

/** A bare model year, as one comma part of a variant. 1990–2039; the validator then holds
 *  an attribute to next year at the latest. */
export const YEAR_TOKEN = /^((?:19[89]|20[0-3])\d)$/;

const parts = (variant: string | null | undefined) =>
  (variant ?? "")
    .split(/,\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

/** The year a variant states, or null. */
export function variantYear(variant: string | null | undefined): number | null {
  for (const p of parts(variant)) {
    const m = YEAR_TOKEN.exec(p);
    if (m) return Number(m[1]);
  }
  return null;
}

/** The variant with its year part taken out: "Men's Medium, 2025" → "Men's Medium",
 *  "2024" → "". Two rows whose variants read the same here are one product's years. */
export function withoutYear(variant: string | null | undefined): string {
  return parts(variant)
    .filter((p) => !YEAR_TOKEN.test(p))
    .join(", ");
}

/** True when `next` is `prev` with a year added and nothing else changed: the stamp a
 *  revision puts on the older row ("Medium" → "Medium, 2025"). */
export function isYearStamp(prev: string | null | undefined, next: string | null | undefined): boolean {
  return variantYear(prev) == null && variantYear(next) != null && withoutYear(prev) === withoutYear(next);
}
