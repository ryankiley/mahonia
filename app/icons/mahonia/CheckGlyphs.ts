import type { IconNode } from "../../utils/icon";

// The checkbox's three faces, round as a checklist's are: one circle, the size of the dashed
// "nothing set" ring (UnsetRingGlyph) so the two ends of a row agree. Ticked is a filled disc
// with the tick cut in it, which nothing else on a row is (the verified seal is an outline).
const ART: [number, number] = [2.9, 18.3];
const ring = { cx: "12", cy: "12", r: "8.25", stroke: "currentColor" };
const mark = { "stroke-linecap": "round", "stroke-linejoin": "round" };

export const CheckEmptyGlyph: IconNode = [["circle", ring, ART]];
export const CheckMixedGlyph: IconNode = [["circle", ring, ART], ["path", { d: "M9 12H15", stroke: "currentColor", ...mark }]];
export const CheckOnGlyph: IconNode = [
  ["circle", { ...ring, fill: "currentColor" }, ART],
  ["path", { d: "M15.5 9.2L11 14.8L8.6 12.6", stroke: "var(--background-primary)", ...mark }],
];
