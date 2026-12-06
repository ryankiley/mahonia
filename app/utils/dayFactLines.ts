import { MountainGlyph, StairsGlyph } from "../icons/mahonia";
import type { IconNode } from "./icon";
import { coolerByC, type Climb, type DayFacts } from "~~/shared/dayFacts";
import type { DryCarry } from "~~/shared/dryCarry";
import { formatDistance, heightWithUnit, type DisplayDistanceUnit } from "~~/shared/trailDistance";

/**
 * What a day is like, as LINES: one fact each, short enough to stand on one line of a
 * phone, a glyph for its subject, its figures a step forward of its words.
 *
 * They were two sentences ("Camp at 2,080 ft, 1,390 ft below the trailhead and about 5 °F
 * warmer. High point 8,280 ft." and "Longest climb … Steepest stretch …"): seven figures
 * in four wrapped lines of one grey, under three rows of figures in the same grey, and
 * the block read as a paragraph to get through (Ryan, 2026-11-27: "gets kinda heavy").
 * There is one type size and no quieter ink to send them back to, so the lightening is
 * in the words. Two figures went with the sentences: the camp's height against the
 * trailhead, which was there to carry the temperature and is the difference of two
 * numbers on the page, and where the longest climb starts, which the profile's pointer
 * says.
 *
 * Here and not in the editor's panel because the share page's Trip view reads them too,
 * and the two must say a day the same way.
 */
export interface FactLine {
  key: string;
  icon: IconNode;
  /** the staircase, descending */
  down?: boolean;
  parts: { t: string; fig?: boolean }[];
}

const fig = (t: string) => ({ t, fig: true });

/** the lapse-rate rule of thumb, in the degrees the list's unit system speaks: how many,
 *  and which way against the trailhead, or null when it rounds to nothing */
function coolerBy(aboveM: number, unit: DisplayDistanceUnit): { degrees: string; way: "cooler" | "warmer" } | null {
  const c = coolerByC(aboveM);
  const v = unit === "mi" ? c * 1.8 : c;
  const n = Math.round(Math.abs(v));
  if (n < 1) return null;
  return { degrees: `${n} °${unit === "mi" ? "F" : "C"}`, way: v > 0 ? "cooler" : "warmer" };
}

/**
 * Where the night is, high or low: its height, and what that does to the air against the
 * start, as a caption for the night's own row, which already names the place and wears
 * its kind ("5,130 ft, ~7 °F cooler than the start"). It was the first of the day's fact
 * lines, a block away from the row it described (Ryan, 2026-12-06: "perhaps this info
 * goes with the camp row").
 */
export function campReading(f: DayFacts, unit: DisplayDistanceUnit): FactLine["parts"] {
  const parts: FactLine["parts"] = [fig(heightWithUnit(f.campM, unit))];
  const cooler = Math.abs(Math.round(f.aboveTrailheadM)) >= 10 ? coolerBy(f.aboveTrailheadM, unit) : null;
  // "than the start", because the figure is a difference and not a temperature: the
  // list knows no weather, only that air cools with height. The `~` is the panel's mark
  // for a single worked-out figure (the calories wear it).
  if (cooler) parts.push({ t: ", " }, fig(`~${cooler.degrees}`), { t: ` ${cooler.way} than the start` });
  return parts;
}

/** A day's longest climb or descent, after the word that names it: "2,590 ft over 3.9 mi". */
export function runParts(run: Climb, unit: DisplayDistanceUnit): FactLine["parts"] {
  return [fig(heightWithUnit(run.gainM, unit)), { t: " over " }, fig(formatDistance(run.lengthM, unit))];
}

/**
 * The longest climb or descent said after the day's own total: ", longest 2,590 ft over
 * 3.9 mi". When it IS the total, as written, the day is one long climb (or descent), and
 * "2,230 ft, longest 2,230 ft" says it twice: then only how far it runs, " over 4.7 mi".
 */
export function runAside(run: Climb, totalM: number | undefined, unit: DisplayDistanceUnit): FactLine["parts"] {
  const [gain, ...rest] = runParts(run, unit);
  if (totalM != null && heightWithUnit(totalM, unit) === gain!.t) return rest;
  return [{ t: ", longest " }, gain!, ...rest];
}

/**
 * `runs: false` leaves out the longest climb and descent, for a view that says each
 * beside its own total (the editor's day: "⟋ 3,930 ft, longest 2,590 ft over 3.9 mi").
 */
export function factLinesFor(f: DayFacts, opts: { unit: DisplayDistanceUnit; runs?: boolean }): FactLine[] {
  const { unit, runs = true } = opts;
  const height = (m: number) => heightWithUnit(m, unit);
  const lines: FactLine[] = [];
  if (f.highM - f.campM >= 10)
    lines.push({ key: "high", icon: MountainGlyph, parts: [{ t: "High point " }, fig(height(f.highM))] });
  if (runs && f.climb) lines.push({ key: "climb", icon: StairsGlyph, parts: [{ t: "Longest climb " }, ...runParts(f.climb, unit)] });
  if (runs && f.descent)
    lines.push({ key: "descent", icon: StairsGlyph, down: true, parts: [{ t: "Longest descent " }, ...runParts(f.descent, unit)] });
  if (f.steepest) {
    const g = f.steepest.gradePct;
    lines.push({
      key: "steepest",
      icon: StairsGlyph,
      down: g < 0,
      parts: [
        { t: "Steepest " },
        fig(`${Math.abs(g)}%`),
        { t: ` ${g < 0 ? "down" : "up"} at ` },
        fig(formatDistance(f.steepest.atM, unit)),
      ],
    });
  }
  return lines;
}

/** where a dry carry starts, in words: the trailhead, or the pin by name or by distance */
export function carryFromLabel(carry: DryCarry, unit: DisplayDistanceUnit): string {
  const at = formatDistance(carry.fromM, unit);
  if (carry.from.kind === "trailhead") return "the trailhead";
  return carry.from.label ? `${carry.from.label} at ${at}` : `water at ${at}`;
}
