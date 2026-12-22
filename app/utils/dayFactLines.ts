import { IconDrop } from "../icons/central";
import { MountainGlyph, StairsGlyph } from "../icons/mahonia";
import type { IconNode } from "./icon";
import type { DayFacts } from "~~/shared/dayFacts";
import { formatHours } from "~~/shared/dayTimes";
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
 * in the words. The camp's height against the trailhead went with the sentences, and
 * later the temperature it carried (Ryan, 2026-12-06: "remove it"): a lapse-rate guess
 * against a trailhead days behind, under a forecast link that says the real thing.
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

/**
 * The ground under a day's hike, for the quiet second line of its row: the high point and
 * the steepest stretch. The longest climb and descent and where the steepest is went with
 * the row's redesign (Ryan, 2026-12-06: "two quiet lines"): the row has the day's own
 * climb and descent a line up, and the profile's pointer says where.
 */
export function factLinesFor(f: DayFacts, unit: DisplayDistanceUnit): FactLine[] {
  const lines: FactLine[] = [];
  if (f.highM - f.campM >= 10)
    lines.push({ key: "high", icon: MountainGlyph, parts: [{ t: "High point " }, fig(heightWithUnit(f.highM, unit))] });
  if (f.steepest) {
    const g = f.steepest.gradePct;
    lines.push({
      key: "steepest",
      icon: StairsGlyph,
      down: g < 0,
      parts: [{ t: "Steepest " }, fig(`${Math.abs(g)}%`), { t: ` ${g < 0 ? "down" : "up"}` }],
    });
  }
  return lines;
}

/** where a dry carry starts, in words: the trailhead, or the pin by name or by distance */
function carryFromLabel(carry: DryCarry, unit: DisplayDistanceUnit, fromM: number): string {
  const at = formatDistance(fromM, unit);
  if (carry.from.kind === "trailhead") return "the trailhead";
  return carry.from.label ? `${carry.from.label} at ${at}` : `water at ${at}`;
}

/** the longest stretch between water a day walks any part of, and how long it takes where that's
 *  known; `fromM`, how far into its hike it starts (shared/polyline intoPiece) */
export function carryLine(carry: DryCarry, hours: number | undefined, unit: DisplayDistanceUnit, fromM = carry.fromM): FactLine {
  return {
    key: "carry",
    icon: IconDrop,
    parts: [
      { t: "Longest carry " },
      fig(formatDistance(carry.toM - carry.fromM, unit)),
      ...(hours == null ? [] : [{ t: ", " }, fig(formatHours(hours))]),
      { t: `, from ${carryFromLabel(carry, unit, fromM)}` },
    ],
  };
}
