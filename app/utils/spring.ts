// Springs in JS, as (nominal duration, bounce). The stylesheet keeps the motion
// (spring() in tokens.scss, each the cubic-bezier fitted to its spring); this file is for the one move CSS can't make — one
// caught in flight carrying on at the speed it has (springTiming, run as a Web
// Animation) — and for a Web Animation that must run on a token's own curve (springCss).
// Only `move` is run from this table, so only `move` must match its stylesheet curve; a
// retune of either changes both (tests/spring.test.ts holds the two tables together).
// The others give springCss a duration when the stylesheet's value can't be read.
export const SPRINGS = { fade: [200, 0], step: [260, 0], move: [420, 0], pop: [380, 0.2] } as const;
type SpringName = keyof typeof SPRINGS;

export interface Spring {
  stiffness: number;
  damping: number;
}

/** duration + bounce → stiffness/damping, mass 1. Exported for a spring that isn't one of the
 *  stylesheet's: /trail-spin's camera coming back to its height (RouteSpin). */
export function springOf(ms: number, bounce = 0): Spring {
  const d = ms / 1000;
  return { stiffness: (2 * Math.PI / d) ** 2, damping: (4 * Math.PI * (1 - bounce)) / d };
}
export const spring = (name: SpringName): Spring => springOf(SPRINGS[name][0], SPRINGS[name][1]);

/** Displacement at t seconds of a spring released from x0 at velocity v0 (per second). */
export function springAt(t: number, { stiffness, damping }: Spring, x0: number, v0: number): number {
  const w0 = Math.sqrt(stiffness);
  const zeta = damping / (2 * w0);
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return Math.exp(-zeta * w0 * t) * (x0 * Math.cos(wd * t) + ((v0 + zeta * w0 * x0) / wd) * Math.sin(wd * t));
  }
  return (x0 + (v0 + w0 * x0) * t) * Math.exp(-w0 * t);
}

/**
 * A spring from progress 0 to 1 that starts at velocity v (progress per ms), as a
 * linear() easing plus the duration it needs. A linear(), unlike the stylesheet's
 * beziers (tokens.scss, spring()): the curve depends on the speed it is caught at, so
 * no one bezier fits it. Its caller animates a padding, layout, which runs on the main
 * thread whatever the curve. px is the on-screen distance, so the
 * path ends when the motion is within half a pixel of landing and stays there. v is
 * capped toward the target at the spring's own natural speed, so a hard throw lands
 * instead of overshooting; away from it there is no cap, since that is precisely the
 * reversal this exists to carry. v0 is the speed it used (per second), so a caller can
 * ask springAt where the move is later.
 */
export function springTiming(sp: Spring, v = 0, px = 100): { duration: number; easing: string; v0: number } {
  const w = Math.sqrt(sp.stiffness);
  const v0 = Math.min(v * 1000, w);
  const path: number[] = [];
  for (let i = 0, still = 0; ; i++) {
    const p = 1 + springAt(i / 60, sp, -1, v0);
    path.push(p);
    still = Math.abs(1 - p) * px < 0.5 ? still + 1 : 0;
    if (still > 2 || i > 120) break;
  }
  path[path.length - 1] = 1;
  return { duration: ((path.length - 1) * 1000) / 60, easing: `linear(${path.map((p) => +p.toFixed(4)).join(", ")})`, v0 };
}

/**
 * A spring as the stylesheet runs it, for a Web Animation that must match a CSS
 * transition on the same beat: the token's easing (a bezier) and its duration,
 * read off :root. The fallback is the token's own value, for a read that fails.
 *
 * The duration is the *-len token, not the *-dur a rule writes: *-dur is zeroed on :root
 * while motion is off (the keyboard, reduced motion: atoms/modality.scss), and whether to
 * move at all is motionIsInstant()'s question, asked by the caller. This answers how
 * long the spring is.
 *
 * READ ONCE. The tokens are set on :root by the stylesheet and nothing rewrites them, and
 * the callers ask in the middle of a change: a mode switch asks six times (the beat's
 * length, the pin, the row folds, the headline's count) with the whole editor's style
 * dirty, and each getComputedStyle there made the browser restyle every element on the
 * page before it could answer. Only a read that found the token is kept, so one made
 * before the stylesheet has landed doesn't hold the fallback for good.
 */
const read = new Map<SpringName, { easing: string; duration: number }>();
export function springCss(name: SpringName): { easing: string; duration: number } {
  const known = read.get(name);
  if (known) return known;
  const cs = typeof document === "undefined" ? null : getComputedStyle(document.documentElement);
  const easing = cs?.getPropertyValue(`--spring-${name}`).trim();
  const duration = cssDurationMs(cs?.getPropertyValue(`--spring-${name}-len`), 0);
  const found = { easing: easing || "ease-out", duration: duration || SPRINGS[name][0] * 1.5 };
  if (easing && duration) read.set(name, found);
  return found;
}

/**
 * A CSS time as milliseconds, by its unit. The tokens are written in ms, but a
 * production build's minifier ships `390ms` as the shorter `.39s`, and a bare parseFloat
 * read that as 0.39 ms: every JS-timed spring ran in under a millisecond, on the live
 * site only. Anything that isn't a positive time with a unit (an empty read, a zero)
 * answers `fallback`.
 */
export function cssDurationMs(raw: string | null | undefined, fallback: number): number {
  const m = /^\s*(\d*\.?\d+)(ms|s)\s*$/i.exec(raw ?? "");
  if (!m) return fallback;
  const ms = parseFloat(m[1]!) * (m[2]!.toLowerCase() === "s" ? 1000 : 1);
  return ms || fallback;
}
