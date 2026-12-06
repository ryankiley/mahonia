import { IconRacingFlag } from "../icons/central";
import { MountainGlyph, StairsGlyph } from "../icons/mahonia";
import type { IconNode } from "./icon";
import { nightKindMeta } from "./nightKinds";
import { coolerByC, type DayFacts } from "~~/shared/dayFacts";
import type { DryCarry } from "~~/shared/dryCarry";
import { formatDistance, heightWithUnit, type DisplayDistanceUnit } from "~~/shared/trailDistance";
import type { NightKind } from "~~/shared/types";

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

export function factLinesFor(
  f: DayFacts,
  opts: { finish: boolean; night: NightKind | undefined; unit: DisplayDistanceUnit },
): FactLine[] {
  const { finish, unit } = opts;
  const height = (m: number) => heightWithUnit(m, unit);
  const lines: FactLine[] = [];
  // the night in its own kind's glyph and word, as its row names it: "Hut 7,050 ft"
  const night = nightKindMeta(opts.night);
  const camp: FactLine = {
    key: "camp",
    icon: finish ? IconRacingFlag : night.icon,
    parts: [{ t: finish ? "Finish " : `${night.label} ` }, fig(height(f.campM))],
  };
  const cooler = Math.abs(Math.round(f.aboveTrailheadM)) >= 10 ? coolerBy(f.aboveTrailheadM, unit) : null;
  // "than the start", because the figure is a difference and not a temperature: the
  // list knows no weather, only that air cools with height. The `~` is the panel's mark
  // for a single worked-out figure (the calories wear it), and keeps the line to one
  // line of a phone where "about" did not once the comparison was spelled out.
  if (cooler) camp.parts.push({ t: ", " }, fig(`~${cooler.degrees}`), { t: ` ${cooler.way} than the start` });
  lines.push(camp);
  if (f.highM - f.campM >= 10)
    lines.push({ key: "high", icon: MountainGlyph, parts: [{ t: "High point " }, fig(height(f.highM))] });
  if (f.climb)
    lines.push({
      key: "climb",
      icon: StairsGlyph,
      parts: [
        { t: "Longest climb " },
        fig(height(f.climb.gainM)),
        { t: " over " },
        fig(formatDistance(f.climb.lengthM, unit)),
      ],
    });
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
