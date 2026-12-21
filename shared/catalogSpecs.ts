// A piece of gear's SPECS, as one short line: "20°F · 900 fill" under a quilt, "R 4.5"
// under a pad, "2P", "40 L", "10,000 mAh". Read from its catalog row's typed axes (the
// CSV's `attributes` cell, carried into catalog_items.attributes), so My Gear shows what
// the catalog knows about a linked piece without anyone typing it.
//
// Only the axes that describe the gear, not the ones that pick a size: fit, size, torso,
// length and width are what the piece's own variant already says ("Women's Medium",
// "Regular Wide"), and a spec that the name or variant states in the maker's own words
// ("20F, 950FP, Regular", "Arc Haul Ultra 40L") is left out too, so nothing reads twice
// on the row.

import type { AttributeKey } from "./catalogAxes";
import type { Unit } from "./types";
import { formatVolume } from "./water";
import { unitSystem } from "./weights";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** a figure at the start of a number, never the tail of a longer one ("0F" in "20F") */
const NUM = "(^|[^\\d])";

interface Spec {
  /** how the catalog's variants spell the value, as a pattern: `v` is the value, escaped */
  said: (v: string, n: number) => string;
  /** the value as the spec line writes it; `n` is a finite number on every axis but `fuel` */
  show: (n: number, unit: Unit, value: string) => string | null;
}

/** The axes a spec line shows, in the order it shows them. */
const SPECS = {
  temp_f: {
    said: (v) => `${NUM}${v}\\s?°?F\\b`,
    show: (n, unit) => (unitSystem(unit) === "metric" ? `${Math.round(((n - 32) * 5) / 9)}°C` : `${n}°F`),
  },
  fill_power: { said: (v) => `${NUM}${v}\\+?\\s?FP\\b`, show: (n) => `${n} fill` },
  insulation_gsm: { said: (v) => `${NUM}${v}\\s?gsm\\b|\\bAPEX\\s?${v}\\b`, show: (n) => `${n} gsm` },
  r_value: { said: (v) => `\\bR-?\\s?${v}\\b`, show: (n) => `R ${n}` },
  persons: { said: (v) => `${NUM}${v}\\s?P\\b`, show: (n) => `${n}P` },
  volume_l: {
    said: (v, n) => `(^|[^\\d.])${v}\\s?L\\b|${NUM}${Math.round(n * 1000)}\\s?ml\\b`,
    // the water row's own spelling ("220 mL", "1.5 L"), so a volume reads one way
    show: (n) => (n > 0 ? formatVolume(n * 1000) : null),
  },
  capacity_mah: { said: (v) => `${NUM}${v}\\s?mAh\\b`, show: (n) => `${n.toLocaleString("en-US")} mAh` },
  lumens: { said: (v) => `${NUM}${v}\\s?(?:lumens?|lm)\\b`, show: (n) => `${n.toLocaleString("en-US")} lumens` },
  fuel_g: { said: (v) => `${NUM}${v}\\s?g\\b`, show: (n) => `${n} g of fuel` },
  fuel: { said: (v) => `\\b${v}\\b`, show: (_n, _unit, value) => value },
} satisfies Partial<Record<AttributeKey, Spec>>;
// Every axis but the five that pick a size, and the model year, is a spec, so one added to
// shared/catalogAxes.ts and not here fails the typecheck instead of never showing on My
// Gear. The year is left off on purpose: a row's year is the spec on today's page, and a
// piece bought years before would read "2026 model". Where a year tells two models apart
// the variant already says it.
true satisfies [Exclude<AttributeKey, "fit" | "size" | "torso" | "length" | "width" | "year" | keyof typeof SPECS>] extends [never] ? true : never;

/** "length=Regular; temp_f=20" as a map. Lenient: the cell is written by the build, which
 *  holds it to one form, so a part that doesn't parse is skipped rather than an error. */
export function parseAttributeCell(cell: string | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (cell ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return out;
}

/**
 * The spec line's parts for a piece: its catalog row's attributes, minus what its own
 * name and variant already say (`said`: the text the row already shows), each in the
 * reader's units (a rating in °C for someone who reads in grams and kilograms, since that
 * is the scale the rest of their page is in).
 */
export function specParts(cell: string | null | undefined, said: string | null | undefined, unit: Unit): string[] {
  const attrs = parseAttributeCell(cell);
  const out: string[] = [];
  for (const [key, spec] of Object.entries<Spec>(SPECS)) {
    const value = attrs.get(key);
    if (!value) continue;
    const n = Number(value);
    if (key !== "fuel" && !Number.isFinite(n)) continue;
    // already stated, in the catalog's own spelling of it
    if (new RegExp(spec.said(esc(value), n), "i").test(said ?? "")) continue;
    const text = spec.show(n, unit, value);
    if (text) out.push(text);
  }
  return out;
}
