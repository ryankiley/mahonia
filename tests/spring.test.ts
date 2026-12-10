// A spring's duration, read back off the stylesheet. The token is written in
// milliseconds (`--spring-step-len: 390ms`) and that is what a dev build serves, but a
// production build's minifier rewrites it to the shorter `.39s` — and a bare parseFloat
// then read 0.39 as milliseconds: truthy, so the fallback never fired and every
// JS-timed spring (a row's fold, the mode switch's row heights, the map's close) ran in
// under a millisecond. The reader has to honour the unit it is given.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cssDurationMs, SPRINGS, springAt, springCss, springOf } from "../app/utils/spring";

describe("cssDurationMs — a CSS time, in milliseconds", () => {
  const FALLBACK = 123;

  it("reads milliseconds as written", () => {
    expect(cssDurationMs("390ms", FALLBACK)).toBe(390);
  });

  it("reads seconds, the form a minifier ships", () => {
    expect(cssDurationMs(".39s", FALLBACK)).toBe(390);
    expect(cssDurationMs("0.39s", FALLBACK)).toBe(390);
  });

  it("ignores the whitespace a custom property keeps", () => {
    expect(cssDurationMs(" 390ms ", FALLBACK)).toBe(390);
  });

  it("falls back on a value it can't read", () => {
    expect(cssDurationMs("", FALLBACK)).toBe(FALLBACK);
    expect(cssDurationMs("fast", FALLBACK)).toBe(FALLBACK);
    // a zero is no duration to wait on
    expect(cssDurationMs("0s", FALLBACK)).toBe(FALLBACK);
    expect(cssDurationMs("0ms", FALLBACK)).toBe(FALLBACK);
    expect(cssDurationMs(null, FALLBACK)).toBe(FALLBACK);
    // a bare number has no unit to say which it is
    expect(cssDurationMs("390", FALLBACK)).toBe(FALLBACK);
  });
});

// The tokens never change after the stylesheet lands, and the callers ask mid-change: a
// mode switch asked six times with the editor's style dirty, and every getComputedStyle
// there restyled the whole page before answering (Ryan, 2026-12-07: "I've noticed some
// lag" switching tabs). One read per spring; a read that finds nothing isn't kept.
describe("springCss — the stylesheet's spring, read once", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** a page whose :root answers with `tokens`, counting how often it is asked */
  function page(tokens: Record<string, string>) {
    const getComputedStyle = vi.fn(() => ({ getPropertyValue: (k: string) => tokens[k] ?? "" }));
    vi.stubGlobal("document", { documentElement: {} });
    vi.stubGlobal("getComputedStyle", getComputedStyle);
    return getComputedStyle;
  }

  it("answers the fallback, and asks again, until the stylesheet has the token", () => {
    const tokens: Record<string, string> = {};
    const asked = page(tokens);
    expect(springCss("step")).toEqual({ easing: "ease-out", duration: 390 });
    tokens["--spring-step"] = " linear(0, 1) ";
    tokens["--spring-step-len"] = ".4s";
    expect(springCss("step")).toEqual({ easing: "linear(0, 1)", duration: 400 });
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("reads a spring it has found no further times", () => {
    const asked = page({ "--spring-pop": "linear(0, 1.02, 1)", "--spring-pop-len": "570ms" });
    const first = springCss("pop");
    expect(first).toEqual({ easing: "linear(0, 1.02, 1)", duration: 570 });
    expect(springCss("pop")).toEqual(first);
    expect(springCss("pop")).toEqual(first);
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

// Each spring token is the cubic-bezier fitted to a spring (tokens.scss, spring()), not
// the spring itself sampled into a linear(): iOS Safari runs a linear()-eased move on the
// main thread, and every one froze while script ran. A fit is written by hand, so a
// retune of the spring would leave its bezier describing a spring that no longer exists.
// Each is read off the stylesheet and compared the way the spring runs: released a full
// travel short, at its launch speed, over 1.5x its nominal length, at 49 points. A spring
// that never overshoots mustn't get a bezier that does. A failure names the refit.
describe("spring tokens — each the bezier fitted to its spring", () => {
  const tokens = readFileSync(new URL("../app/assets/styles/foundations/tokens.scss", import.meta.url), "utf8");
  const springs = [
    ...tokens.matchAll(/--spring-(\w+):\s*#\{spring\((\d+),\s*([\d.]+),\s*([\d.]+),\s*cubic-bezier\(([^)]*)\)\)\}/g),
  ].map(([, name, ms, bounce, launch, curve]) => ({
    name: name!,
    ms: Number(ms),
    bounce: Number(bounce),
    launch: Number(launch),
    curve: curve!.split(",").map(Number),
  }));
  type Fit = (typeof springs)[number];

  /** the curve's x and y at parameter t */
  const at = ([x1, y1, x2, y2]: number[], t: number) => [
    3 * (1 - t) ** 2 * t * x1! + 3 * (1 - t) * t * t * x2! + t ** 3,
    3 * (1 - t) ** 2 * t * y1! + 3 * (1 - t) * t * t * y2! + t ** 3,
  ];
  /** y at x, by bisection on t */
  function bezier(curve: number[], x: number): number {
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 40; k++) {
      const t = (lo + hi) / 2;
      if (at(curve, t)[0]! < x) lo = t;
      else hi = t;
    }
    return at(curve, (lo + hi) / 2)[1]!;
  }
  function worst(curve: number[], { ms, bounce, launch }: Fit): number {
    const sp = springOf(ms, bounce);
    const v0 = launch * Math.sqrt(sp.stiffness);
    let gap = 0;
    for (let i = 0; i <= 48; i++) {
      const spring = 1 + springAt(((i / 48) * 1.5 * ms) / 1000, sp, -1, v0);
      gap = Math.max(gap, Math.abs(bezier(curve, i / 48) - spring));
    }
    return gap;
  }
  /** how far past the end the curve goes */
  const overshoot = (curve: number[]) => Math.max(...Array.from({ length: 201 }, (_, i) => at(curve, i / 200)[1]!)) - 1;

  /** the bezier closest to the spring: a seeded search, so a refit reads the same each run */
  function refit(f: Fit): string {
    let seed = 1;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    const score = (c: number[]) => worst(c, f) + (f.bounce === 0 ? Math.max(0, overshoot(c) - 0.0005) * 50 : 0);
    let best = [0.25, 0.5, 0.25, 1];
    let bestScore = score(best);
    for (let i = 0; i < 9000; i++) {
      const step = i < 3000 ? 1 : Math.max(0.1 * 0.999 ** (i - 3000), 0.001);
      const c = i < 3000 ? [rand(), rand() * 2 - 0.2, rand(), rand() * 0.8 + 0.5] : best.map((v) => v + (rand() * 2 - 1) * step);
      c[0] = clamp(c[0]!);
      c[2] = clamp(c[2]!);
      const s = score(c);
      if (s < bestScore) [best, bestScore] = [c, s];
    }
    return `cubic-bezier(${best.map((v) => +v.toFixed(3)).join(", ")}), ${(worst(best, f) * 100).toFixed(1)}% off`;
  }

  it("finds every spring the stylesheet runs", () => {
    expect(springs.map((f) => f.name).sort()).toEqual(["fade", "move", "pop", "step", "track"]);
  });

  for (const f of springs) {
    it(`--spring-${f.name} stays within 3% of spring(${f.ms}, ${f.bounce}, ${f.launch})`, () => {
      const gap = worst(f.curve, f);
      const over = f.bounce === 0 ? overshoot(f.curve) : 0;
      if (gap >= 0.03 || over > 0.001)
        expect.fail(`--spring-${f.name} is ${(gap * 100).toFixed(1)}% off its spring${over > 0.001 ? `, overshooting ${(over * 100).toFixed(1)}%` : ""}; refit: ${refit(f)}`);
    });
  }

  it("is the spring app/utils/spring.ts runs, for each it has", () => {
    for (const [name, [ms, bounce]] of Object.entries(SPRINGS)) {
      const f = springs.find((s) => s.name === name);
      expect(f && [f.ms, f.bounce], `--spring-${name}`).toEqual([ms, bounce]);
    }
  });
});
