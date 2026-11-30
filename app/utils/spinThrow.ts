// The turn thrown by hand: let go while it's moving and it coasts on the way it was thrown,
// then settles back into the stage's own spin. Thrown against the spin, it slows through a
// stop and picks its own way up again, so the stage goes back to turning as the saved video
// does. The portfolio's hikes line has the same arithmetic (its app/utils/spinThrow.ts), so
// the two answer a hand alike.

/** How much of the end of a drag its throw is read from, in ms. */
const THROW_WINDOW_MS = 100;
/** Still this long before letting go, the hand had stopped: nothing is thrown. */
const STILL_MS = 80;
/** A throw slower than this share of the stage's own speed is no throw: it turns on its own
 *  way at once. */
const LEAST_THROW = 0.2;
/** The fastest a throw sends it, in turns a second, however hard the flick. */
const MOST_TURNS_A_SECOND = 3;
/** How quickly a throw settles into the stage's own spin: the difference falls to about a
 *  third in this many ms. A brisk flick with the spin carries it most of a turn further than
 *  it would have gone, the hardest about a turn and a half; a brisk one against it coasts back
 *  about two thirds of a turn, stops about a second and a half after letting go, and has
 *  settled into its own spin a second and a half after that. */
export const COAST_MS = 500;

/** Within this share of the stage's own speed a throw has settled: it turns as it always
 *  does. */
const SETTLED_SHARE = 0.05;

/** Whether a throw has settled into the stage's own spin. Until it has, the stage waits as it
 *  does while held: the line goes on drawing itself on but doesn't start again (or, on the
 *  portfolio, the hike doesn't leave), and the grace after a hold starts once it has. */
export const settled = (speed: number, own: number): boolean =>
  Math.abs(speed - own) <= SETTLED_SHARE * own;

export interface Sample {
  /** when, in ms (performance.now) */
  t: number;
  /** the turn the hand had it at, in radians */
  angle: number;
  /** where the hand was, in CSS pixels */
  x: number;
  y: number;
}

/** Keeps a drag's samples to the stretch a throw is read from. */
export function sampled(samples: Sample[], s: Sample): Sample[] {
  const kept = samples.filter((x) => s.t - x.t <= THROW_WINDOW_MS);
  kept.push(s);
  return kept;
}

/**
 * Let go at `upAt` after a drag sampled as `samples`, the turn's speed, in radians a ms: the
 * throw's, or with the spin at least the stage's own (`own`, radians a ms) so it carries on at
 * once. Not thrown, its own speed: it turns on its own way at once. A hand that had stopped
 * throws nothing, and nor does one flicking up or down (tilting): the little it drifts across
 * on the way isn't a throw.
 */
export function letGo(samples: Sample[], upAt: number, own: number): number {
  const first = samples[0];
  const last = samples.at(-1);
  let speed = 0;
  if (
    first &&
    last &&
    last.t > first.t &&
    upAt - last.t <= STILL_MS &&
    Math.abs(last.x - first.x) >= Math.abs(last.y - first.y)
  ) {
    speed = (last.angle - first.angle) / (last.t - first.t);
  }
  const most = (MOST_TURNS_A_SECOND * 2 * Math.PI) / 1000;
  if (Math.abs(speed) < LEAST_THROW * own) return own;
  return speed > 0 ? Math.min(most, Math.max(own, speed)) : Math.max(-most, speed);
}

/**
 * The turn `ms` on, coasting: how far it turned and its speed after, the speed easing from
 * `speed` to the stage's own (`own`). Exact over any step, so a slow frame turns it as far as
 * several quick ones.
 */
export function coast(speed: number, own: number, ms: number): { turned: number; speed: number } {
  const left = Math.exp(-ms / COAST_MS);
  return {
    turned: own * ms + (speed - own) * COAST_MS * (1 - left),
    speed: own + (speed - own) * left,
  };
}
