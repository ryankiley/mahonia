/**
 * A whole line onto the trails: the line a file holds, or one drawn by hand.
 *
 * A hidden Markov model, the standard way to match a GPS track to a map (Newson and Krumm,
 * 2009). Samples are taken along the line every few tens of metres; each sample's candidates
 * are the network's nodes within reach of it; and the most likely sequence of candidates is
 * found by Viterbi. A candidate is likely when it is near its sample and on a path rather than
 * a road; a step from one candidate to the next is likely when the way between them along the
 * network is about as long as the straight line between their samples. So the matched line
 * follows the trails the drawn one follows, and doesn't wander down side branches to save a
 * few metres of distance.
 *
 * It never invents a route. Where no trail is within reach of the line, or the trails there
 * don't connect, the line is kept exactly as drawn and marked off the trail.
 */
import { cumulativeM, type LatLon } from "../routeCodec";
import { segmentAt } from "../polyline";
import { metresPerUnit, toGlobal, unitsToM } from "./grid";
import { nodeAt, nodesNear, Searcher, type TrailNetwork } from "./network";
import { landing, wayLimit } from "./route";

export interface MatchPreset {
  /** how far a sample is expected to stray from its trail, in metres */
  sigmaM: number;
  /** how far the way along the trails between two samples may differ from the straight
   *  line between them before it is doubted, in metres */
  betaM: number;
  /** how far from a sample a trail is looked for */
  reachM: number;
  /** the spacing of the samples */
  stepM: number;
  /** A line drawn by hand: where the match leaves a gap, or stops short of the line's ends,
   *  the way along the trails is taken across it. Never for a recording, whose stretch off
   *  the trails is where somebody walked. */
  bridge?: boolean;
}

/** A recorded track or a planner's GPX: close to its trail, all the way along. Tuned on the
 *  TMB's AllTrails line (99 % on the trail after) and a simulated 5 m-wander recording. */
export const TRACK: MatchPreset = { sigmaM: 8, betaM: 15, reachM: 40, stepM: 20 };

/** A line drawn by hand: tens of metres off, and cutting corners. Tuned on pencil lines
 *  sketched over the same stage, 57–80 % on the trail before, 91–95 % after. */
export const SKETCH: MatchPreset = { sigmaM: 40, betaM: 80, reachM: 120, stepM: 25, bridge: true };

/** How far a line drawn by hand lands from the trail it means, in the map's pixels: a
 *  fingertip's width, and a mouse's wobble at speed. */
const DRAWN_OFF_PX = 24;
/** The pencil's reach at most: a line drawn zoomed far out is matched no wider than this. */
const MAX_SKETCH_REACH_M = 600;

/**
 * The pencil's preset for a line drawn where a pixel of the map is `mPerPx` metres. Its reach
 * is what the hand covers there, as SKETCH is for a line drawn close in, and its doubt
 * grows with it: drawn over a valley at zoom 13, a stroke runs a hundred and fifty metres
 * past the switchbacks it means, and a 120 m reach let it go as drawn.
 */
export function sketchAt(mPerPx?: number): MatchPreset {
  if (!mPerPx || !(mPerPx > 0)) return SKETCH;
  const reachM = Math.min(MAX_SKETCH_REACH_M, Math.max(SKETCH.reachM, DRAWN_OFF_PX * mPerPx));
  const k = reachM / SKETCH.reachM;
  return { ...SKETCH, sigmaM: SKETCH.sigmaM * k, betaM: SKETCH.betaM * k, reachM, stepM: SKETCH.stepM * k };
}

/** A stretch of the matched line: along the trails, or kept as drawn. */
export interface Stretch {
  points: LatLon[];
  onTrail: boolean;
}

export interface Matched {
  /** the whole line, the stretches end to end */
  points: LatLon[];
  stretches: Stretch[];
  /** the share of the line's length on the trails, 0..1 */
  coverage: number;
}

/** Candidates are thinned to one a cell this size, so two parallel trails both keep one. */
const THIN_M = 12;
const MAX_CANDIDATES = 24;
/** A run of matched samples shorter than this is left as drawn: a line crossing a trail
 *  shouldn't be dragged along it for a sample or two. */
const MIN_RUN = 3;

interface Sample {
  x: number;
  y: number;
  /** metres along the input */
  at: number;
}

interface Candidate {
  i: number;
  /** log-likelihood of the sample being at this node */
  e: number;
}

/** A run of samples the trails carry, `from` to `to`, and the nodes it goes along. */
interface Run {
  from: number;
  to: number;
  nodes: number[];
}

/** One match's working set, what each step of it reads. */
interface Matching {
  net: TrailNetwork;
  searcher: Searcher;
  preset: MatchPreset;
  S: Sample[];
  /** where the drawn line itself turns back (turnarounds) */
  turns: Sample[];
}

/** `searcher` is the network's own, for a caller that keeps one (the service). */
export function matchLine(net: TrailNetwork, points: readonly LatLon[], preset: MatchPreset, searcher = new Searcher(net)): Matched {
  const asDrawn = (): Matched => ({ points: [...points], stretches: [{ points: [...points], onTrail: false }], coverage: 0 });
  if (points.length < 2) return asDrawn();

  const gx: number[] = [];
  const gy: number[] = [];
  /** metres along the input, to each of its points */
  const cum: number[] = [0];
  for (const p of points) {
    const [x, y] = toGlobal(p);
    if (gx.length) cum.push(cum[cum.length - 1]! + unitsToM(gx[gx.length - 1]!, gy[gy.length - 1]!, x, y));
    gx.push(x);
    gy.push(y);
  }
  const S = sampleLine(gx, gy, cum, preset.stepM);
  const m: Matching = { net, searcher, preset, S, turns: turnarounds(S, preset) };

  const runs = matchedRuns(m);
  if (!runs.length) return asDrawn();
  if (preset.bridge) bridgeRuns(m, runs, points);

  const stretches = stretchesOf(net, points, cum, S, runs);
  let on = 0;
  let all = 0;
  const flat: LatLon[] = [];
  for (const s of stretches) {
    const len = cumulativeM(s.points).at(-1) ?? 0;
    all += len;
    if (s.onTrail) on += len;
    flat.push(...(flat.length ? s.points.slice(1) : s.points));
  }
  return { points: flat, stretches, coverage: all ? on / all : 0 };
}

/** The runs of samples the trails carry: each as far as Viterbi can take it, traced along the
 *  trails pick to pick, its spurs taken out. Samples between two runs are left to the caller. */
function matchedRuns({ net, searcher, preset, S, turns }: Matching): Run[] {
  const C = S.map((s) => candidates(net, s, preset));
  const runs: Run[] = [];
  for (let t = 0; t < S.length; ) {
    if (!C[t]!.length) {
      t++;
      continue;
    }
    const { end, picks } = viterbi(searcher, S, C, t, preset);
    if (end - t + 1 >= MIN_RUN) {
      const nodes = trace(searcher, S, picks, t, preset);
      runs.push({ from: t, to: end, nodes: dropSpurs(net, nodes, preset, turns) });
    }
    t = end + 1;
  }
  return runs;
}

/**
 * A line drawn by hand, carried along the trails across what the match left as drawn.
 *
 * A GAP BETWEEN TWO RUNS, samples with no trail in reach or none the next could be reached
 * from, is ridden along the trails when a way joins the two runs: the line left a trail and
 * came back to one, and meant the way between, however it winds (a straight stroke up a
 * slope means its switchbacks, five times as long). The bound is the one a dragged line's
 * legs take (route.ts wayLimit). Only where there is no such way does the gap stay as drawn.
 *
 * THE LINE'S TWO ENDS, where it starts before the first run or goes on past the last: on
 * along the trails to the trail its very end is drawn to, when there is one in reach and a
 * way there. A line ends where it means to, and that is most often on a trail.
 */
function bridgeRuns({ net, searcher, preset, S, turns }: Matching, runs: Run[], points: readonly LatLon[]): void {
  const way = (from: number, to: number, drawnM: number) => searcher.pathWithin(from, to, wayLimit(drawnM));
  /** stretches of nodes end to end, each starting on the last one's end, less the spurs the joins leave */
  const joined = (...parts: number[][]) =>
    dropSpurs(
      net,
      parts.flatMap((part, k) => (k ? part.slice(1) : part)),
      preset,
      turns,
    );

  for (let r = 0; r + 1 < runs.length; ) {
    const a = runs[r]!;
    const b = runs[r + 1]!;
    const path = way(a.nodes.at(-1)!, b.nodes[0]!, S[b.from]!.at - S[a.to]!.at);
    if (!path) {
      r++;
      continue;
    }
    a.nodes = joined(a.nodes, path, b.nodes);
    a.to = b.to;
    runs.splice(r + 1, 1);
  }

  const head = runs[0]!;
  const start = head.from > 0 ? landing(net, points[0]!, preset.reachM) : null;
  const lead = start === null ? null : way(start, head.nodes[0]!, S[head.from]!.at);
  if (lead) {
    head.nodes = joined(lead, head.nodes);
    head.from = 0;
  }
  const tail = runs.at(-1)!;
  const finish = tail.to < S.length - 1 ? landing(net, points.at(-1)!, preset.reachM) : null;
  const onward = finish === null ? null : way(tail.nodes.at(-1)!, finish, S.at(-1)!.at - S[tail.to]!.at);
  if (onward) {
    tail.nodes = joined(tail.nodes, onward);
    tail.to = S.length - 1;
  }
}

/** The matched line as stretches: each run along its trails and, before the first, between two
 *  and past the last, the line as it was drawn, joined to the runs' ends. */
function stretchesOf(net: TrailNetwork, points: readonly LatLon[], cum: readonly number[], S: Sample[], runs: Run[]): Stretch[] {
  /** the input's own vertices strictly between two distances along it */
  const drawn = (fromM: number, toM: number): LatLon[] => points.filter((_, k) => cum[k]! > fromM && cum[k]! < toM);
  const stretches: Stretch[] = [];
  const add = (pts: LatLon[], onTrail: boolean) => {
    if (pts.length >= 2) stretches.push({ points: pts, onTrail });
  };
  const head = runs[0]!;
  if (head.from > 0) add([points[0]!, ...drawn(0, S[head.from]!.at), nodeAt(net, head.nodes[0]!)], false);
  runs.forEach((run, r) => {
    add(
      run.nodes.map((i) => nodeAt(net, i)),
      true,
    );
    const next = runs[r + 1];
    const last = nodeAt(net, run.nodes.at(-1)!);
    if (next) add([last, ...drawn(S[run.to]!.at, S[next.from]!.at), nodeAt(net, next.nodes[0]!)], false);
    else if (run.to < S.length - 1) add([last, ...drawn(S[run.to]!.at, S.at(-1)!.at), points.at(-1)!], false);
  });
  return stretches;
}

/** Samples every `stepM` along the line, and its last point. */
function sampleLine(gx: number[], gy: number[], cum: number[], stepM: number): Sample[] {
  const out: Sample[] = [{ x: gx[0]!, y: gy[0]!, at: 0 }];
  const total = cum[cum.length - 1]!;
  let k = 0;
  for (let at = stepM; at < total; at += stepM) {
    const { i, f } = segmentAt(cum, at, k);
    k = i;
    out.push({ x: gx[i]! + (gx[i + 1]! - gx[i]!) * f, y: gy[i]! + (gy[i + 1]! - gy[i]!) * f, at });
  }
  out.push({ x: gx[gx.length - 1]!, y: gy[gy.length - 1]!, at: total });
  return out;
}

function candidates(net: TrailNetwork, s: Sample, preset: MatchPreset): Candidate[] {
  const cell = THIN_M / metresPerUnit(s.y);
  const best = new Map<number, { i: number; d: number }>();
  for (const c of nodesNear(net, s.x, s.y, preset.reachM)) {
    const k = Math.floor(net.x[c.i]! / cell) * 8_388_608 + Math.floor(net.y[c.i]! / cell);
    const b = best.get(k);
    if (!b || c.d < b.d) best.set(k, c);
  }
  return [...best.values()]
    .sort((a, b) => a.d - b.d)
    .slice(0, MAX_CANDIDATES)
    .map((c) => ({ i: c.i, e: -0.5 * (c.d / preset.sigmaM) ** 2 + Math.log(net.pref[c.i]!) }));
}

/** How far a search between two samples may go: three times the straight line, and the
 *  reach at both ends. */
const searchLimit = (gcM: number, preset: MatchPreset) => 3 * gcM + 2 * preset.reachM + 50;

const gap = (a: Sample, b: Sample) => unitsToM(a.x, a.y, b.x, b.y);

/**
 * The likeliest candidates from sample `from` on, for as long as every sample has candidates
 * and some way along the trails links each to the next. Returns the last sample matched and
 * the candidate picked at each.
 */
function viterbi(
  searcher: Searcher,
  S: Sample[],
  C: Candidate[][],
  from: number,
  preset: MatchPreset,
): { end: number; picks: number[] } {
  let score = C[from]!.map((c) => c.e);
  const back: Int32Array[] = [];
  let t = from + 1;
  for (; t < S.length; t++) {
    const prev = C[t - 1]!;
    const next = C[t]!;
    if (!next.length) break;
    const gc = gap(S[t - 1]!, S[t]!);
    const limit = searchLimit(gc, preset);
    const targets = next.map((c) => c.i);
    const nextScore = new Array<number>(next.length).fill(-Infinity);
    const bp = new Int32Array(next.length).fill(-1);
    for (let a = 0; a < prev.length; a++) {
      if (score[a] === -Infinity) continue;
      searcher.run(prev[a]!.i, limit, targets);
      for (let b = 0; b < next.length; b++) {
        const d = searcher.dist[next[b]!.i]!;
        if (d > limit) continue;
        const s = score[a]! - Math.abs(d - gc) / preset.betaM + next[b]!.e;
        if (s > nextScore[b]!) {
          nextScore[b] = s;
          bp[b] = a;
        }
      }
    }
    if (nextScore.every((s) => s === -Infinity)) break;
    score = nextScore;
    back.push(bp);
  }
  const end = t - 1;
  const picks = new Array<number>(end - from + 1);
  let b = score.indexOf(Math.max(...score));
  for (let k = end; k >= from; k--) {
    picks[k - from] = C[k]![b]!.i;
    if (k > from) b = back[k - from - 1]![b]!;
  }
  return { end, picks };
}

/** The nodes of a run, pick to pick along the trails. */
function trace(searcher: Searcher, S: Sample[], picks: number[], from: number, preset: MatchPreset): number[] {
  const out = [picks[0]!];
  for (let k = 1; k < picks.length; k++) {
    const a = picks[k - 1]!;
    const b = picks[k]!;
    if (a === b) continue;
    const path = searcher.pathWithin(a, b, searchLimit(gap(S[from + k - 1]!, S[from + k]!), preset));
    // Viterbi only links candidates a search this far reached, so a path is always there.
    if (path) out.push(...path.slice(1));
    else out.push(b);
  }
  return out.filter((v, k) => k === 0 || v !== out[k - 1]);
}

/**
 * Where the drawn line itself turns back: a sample with the line out and back again either
 * side of it, twice the reach each way. An out-and-back to a summit is one; a GPS fix
 * wandering about a rest stop, which goes nowhere, is not.
 */
function turnarounds(S: Sample[], preset: MatchPreset): Sample[] {
  const W = 2 * preset.reachM;
  const k = Math.ceil(W / preset.stepM);
  const out: Sample[] = [];
  for (let t = k; t + k < S.length; t++) {
    const a = S[t - k]!;
    const c = S[t]!;
    const b = S[t + k]!;
    if (gap(a, c) >= 0.6 * W && gap(c, b) >= 0.6 * W && gap(a, b) <= 0.5 * W) out.push(c);
  }
  return out;
}

/**
 * Take out the short excursions matching leaves: up a side branch and back, or a few metres
 * back along the trail and forward again, where one sample's candidate fell just past the
 * next one's, or a fix wandering about a rest stop. A stretch that comes back to a node it
 * left within twice the reach is cut back to that node, unless the drawn line turns back
 * there too.
 *
 * An excursion is measured by how deep it went, counting what was already cut from it, so
 * an out-and-back the line really makes isn't eaten away tip first, a few metres a time, and
 * loses no more than the reach at its far end (none where the line's turn is seen). A rest
 * stop's back and forth is as deep as its widest swing, however long the stop.
 */
function dropSpurs(net: TrailNetwork, nodes: number[], preset: MatchPreset, turns: Sample[]): number[] {
  const limit = 2 * preset.reachM;
  const out: number[] = [];
  /** metres along `out` */
  const along: number[] = [];
  /** how far past each node of `out` the excursions cut back to it went */
  const beyond: number[] = [];
  const where = new Map<number, number>();
  const step = (a: number, b: number) => unitsToM(net.x[a]!, net.y[a]!, net.x[b]!, net.y[b]!);
  const turnsNear = (j: number) => {
    let tip = out[j]!;
    let far = 0;
    for (let k = j + 1; k < out.length; k++) {
      const d = step(out[j]!, out[k]!);
      if (d > far) {
        far = d;
        tip = out[k]!;
      }
    }
    return turns.some((s) => unitsToM(s.x, s.y, net.x[tip]!, net.y[tip]!) <= preset.reachM);
  };
  for (const v of nodes) {
    const last = out.length - 1;
    const j = where.get(v);
    const round = j === undefined ? Infinity : along[last]! - along[j]! + step(out[last]!, v);
    // a loop longer than the limit round is no spur, however deep: on a walk out and back
    // every node of the way back is one, and measuring each one's depth was most of the match
    if (j !== undefined && round <= limit) {
      let deep = 0;
      for (let k = j + 1; k <= last; k++) deep = Math.max(deep, along[k]! - along[j]! + beyond[k]!);
      const loop = Math.max(round, 2 * deep);
      if (loop <= limit && !turnsNear(j)) {
        while (out.length > j + 1) {
          const gone = out.pop()!;
          along.pop();
          beyond.pop();
          if (where.get(gone) === out.length) where.delete(gone);
        }
        beyond[j] = Math.max(beyond[j]!, loop / 2);
        continue;
      }
    }
    where.set(v, out.length);
    along.push(last < 0 ? 0 : along[last]! + step(out[last]!, v));
    beyond.push(0);
    out.push(v);
  }
  return out;
}
