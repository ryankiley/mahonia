// A spring's duration, read back off the stylesheet. The token is written in
// milliseconds (`--spring-step-dur: 390ms`) and that is what a dev build serves, but a
// production build's minifier rewrites it to the shorter `.39s` — and a bare parseFloat
// then read 0.39 as milliseconds: truthy, so the fallback never fired and every
// JS-timed spring (a row's fold, the mode switch's row heights, the map's close) ran in
// under a millisecond. The reader has to honour the unit it is given.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cssDurationMs, springCss } from "../app/utils/spring";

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
    tokens["--spring-step-dur"] = ".4s";
    expect(springCss("step")).toEqual({ easing: "linear(0, 1)", duration: 400 });
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("reads a spring it has found no further times", () => {
    const asked = page({ "--spring-pop": "linear(0, 1.02, 1)", "--spring-pop-dur": "570ms" });
    const first = springCss("pop");
    expect(first).toEqual({ easing: "linear(0, 1.02, 1)", duration: 570 });
    expect(springCss("pop")).toEqual(first);
    expect(springCss("pop")).toEqual(first);
    expect(asked).toHaveBeenCalledTimes(1);
  });
});
