// A spring's duration, read back off the stylesheet. The token is written in
// milliseconds (`--spring-step-len: 390ms`) and that is what a dev build serves, but a
// production build's minifier rewrites it to the shorter `.39s` — and a bare parseFloat
// then read 0.39 as milliseconds: truthy, so the fallback never fired and every
// JS-timed spring (a row's fold, the mode switch's row heights, the map's close) ran in
// under a millisecond. The reader has to honour the unit it is given.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cssDurationMs, springAt, springCss, springOf } from "../app/utils/spring";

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

// --spring-pop-gpu is --spring-pop as a cubic-bezier, the form Safari runs off the main
// thread (tokens.scss has the measurements). It is a fit, written by hand, so a retune of
// the pop spring would leave it describing a spring that no longer exists. Both curves
// are read off the stylesheet and compared the way spring-curve() samples the spring:
// released from a full travel short, at rest, over 1.5x its nominal length.
describe("--spring-pop-gpu — the pop spring as a bezier", () => {
  const tokens = readFileSync(new URL("../app/assets/styles/foundations/tokens.scss", import.meta.url), "utf8");
  const pop = tokens.match(/--spring-pop:\s*#\{spring-curve\((\d+),\s*([\d.]+)\)\}/);
  const gpu = tokens.match(/--spring-pop-gpu:\s*cubic-bezier\(([^)]*)\)/);

  /** y at x of cubic-bezier(x1, y1, x2, y2), by bisection on x */
  function bezier([x1, y1, x2, y2]: number[], x: number): number {
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 40; k++) {
      const t = (lo + hi) / 2;
      const xt = 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3;
      if (xt < x) lo = t;
      else hi = t;
    }
    const t = (lo + hi) / 2;
    return 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t * t * y2 + t ** 3;
  }

  it("stays within 3% of the spring it stands for", () => {
    expect(pop, "--spring-pop as spring-curve(ms, bounce)").not.toBeNull();
    expect(gpu, "--spring-pop-gpu as cubic-bezier()").not.toBeNull();
    const ms = Number(pop![1]);
    const sp = springOf(ms, Number(pop![2]));
    const curve = gpu![1].split(",").map(Number);
    let worst = 0;
    for (let i = 0; i <= 48; i++) {
      const x = i / 48;
      const spring = 1 + springAt((x * 1.5 * ms) / 1000, sp, -1, 0);
      worst = Math.max(worst, Math.abs(bezier(curve, x) - spring));
    }
    expect(worst).toBeLessThan(0.03);
  });
});
