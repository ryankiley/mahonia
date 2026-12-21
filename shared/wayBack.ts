// WHERE A WALK GOES BACK THE WAY IT CAME, for the map's arrows to say so (app/utils/routeArrows).
//
// Trail Spin finds the same thing for its own drawing (shared/routeSpin's retraces), generously: a
// recorded way back wanders, and laps the same way round count too. Here a wrong answer is a wrong
// statement, arrows both ways on ground walked one way, and there are no heights to tell the legs of
// a switchback apart by. So a way back has to lie close on its way out, go the other way, and move
// steadily back along it. A recorded line that wanders wider gets its arrows one at a time, each
// still pointing the right way.

import { cumulativeM, M_PER_DEG, type LatLon } from "./routeCodec";

/** How near its way out a way back lies, how long it has to run, and how far it can stray, or skip
 *  along the way out, and still be the one way back. */
const ACROSS_M = 8;
const MIN_M = 80;
const BRIDGE_M = 40;
/** The walk is matched in steps no longer than this, so each has only its neighbours to look at. */
const STEP_M = 20;
const CELL_M = STEP_M + ACROSS_M;

/** A stretch of a route, in metres along it. */
export interface Span {
  fromM: number;
  toM: number;
}

/** What is left of a route between these stretches, in order: as far as `toM`, or on past its end. */
export function between(taken: readonly Span[], toM = Infinity): Span[] {
  const out: Span[] = [];
  let at = 0;
  for (const t of [...taken].sort((a, b) => a.fromM - b.fromM)) {
    if (t.fromM > at) out.push({ fromM: at, toM: t.fromM });
    at = Math.max(at, t.toM);
  }
  if (toM > at) out.push({ fromM: at, toM });
  return out;
}

/** A short straight piece of the walk: its middle and its run, in metres east and north. */
interface Step extends Span {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

function stepsOf(points: readonly LatLon[], cum: readonly number[]): Step[] {
  // flat enough over a walk to tell what lies on what
  const east = M_PER_DEG * Math.cos((points[0]!.lat * Math.PI) / 180);
  return points.slice(1).flatMap((b, i) => {
    const [a, fromM, m] = [points[i]!, cum[i]!, cum[i + 1]! - cum[i]!];
    const n = Math.ceil(m / STEP_M);
    const [dx, dy] = [((b.lon - a.lon) * east) / n, ((b.lat - a.lat) * M_PER_DEG) / n];
    return Array.from({ length: n }, (_, k) => ({
      x: a.lon * east + dx * (k + 0.5),
      y: a.lat * M_PER_DEG + dy * (k + 0.5),
      dx,
      dy,
      fromM: fromM + (m * k) / n,
      toM: fromM + (m * (k + 1)) / n,
    }));
  });
}

/** Whether step s goes back over step o: the other way, with its middle beside it. */
function goesBackOver(s: Step, o: Step): boolean {
  if (s.dx * o.dx + s.dy * o.dy >= 0) return false;
  const [x, y] = [s.x - o.x, s.y - o.y];
  const t = Math.max(-0.5, Math.min(0.5, (x * o.dx + y * o.dy) / (o.dx ** 2 + o.dy ** 2)));
  return Math.hypot(x - t * o.dx, y - t * o.dy) <= ACROSS_M;
}

const spanOf = ({ fromM, toM }: Step): Span => ({ fromM, toM });
const latest = (steps: readonly Step[]) => steps.reduce((a, b) => (b.fromM > a.fromM ? b : a));

/** Each way back, and the way out it goes back over. */
function waysBack(points: readonly LatLon[], cum: readonly number[]): { back: Span; out: Span }[] {
  const ways: { back: Span; out: Span }[] = [];
  /** the steps walked so far, by the square their middle is in */
  const grid = new Map<number, Step[]>();
  const cellAt = (cx: number, cy: number) => cx * 1_000_003 + cy;
  for (const s of stepsOf(points, cum)) {
    const [cx, cy] = [Math.floor(s.x / CELL_M), Math.floor(s.y / CELL_M)];
    const under: Step[] = [];
    for (const x of [cx - 1, cx, cx + 1])
      for (const y of [cy - 1, cy, cy + 1]) for (const o of grid.get(cellAt(x, y)) ?? []) if (goesBackOver(s, o)) under.push(o);
    const cell = grid.get(cellAt(cx, cy));
    if (cell) cell.push(s);
    else grid.set(cellAt(cx, cy), [s]);
    if (!under.length) continue;
    // further along the way back it is on, or the start of another, over the latest walk here
    const way = ways.at(-1);
    const onward = way && s.fromM - way.back.toM <= BRIDGE_M ? under.filter((o) => Math.abs(o.toM - way.out.fromM) <= BRIDGE_M) : [];
    if (way && onward.length) [way.back.toM, way.out.fromM] = [s.toM, latest(onward).fromM];
    else ways.push({ back: spanOf(s), out: spanOf(latest(under)) });
  }
  return ways.filter(({ back }) => back.toM - back.fromM >= MIN_M);
}

/**
 * The stretches of a route that carry arrows: each way back, whose arrows point both ways, and all
 * that is walked once. The way out under a way back is neither, since the way back speaks for both.
 */
export function arrowSpans(points: readonly LatLon[], cum: readonly number[] = cumulativeM(points)): (Span & { both: boolean })[] {
  if (points.length < 2) return [];
  const ways = waysBack(points, cum);
  // the ends of a way out are only known to a step, and what that leaves over is no stretch
  const once = between(ways.flatMap(({ back, out }) => [back, out]), cum.at(-1)).filter((s) => s.toM - s.fromM > STEP_M);
  return [...ways.map(({ back }) => ({ ...back, both: true })), ...once.map((s) => ({ ...s, both: false }))];
}
