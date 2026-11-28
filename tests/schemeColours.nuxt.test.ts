import { afterEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick } from "vue";
import { useSchemeColours } from "~/composables/useSchemeColours";

// The device's dark-mode setting, as a MediaQueryList the test can flip.
function deviceMode(dark: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: dark,
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  };
  vi.spyOn(window, "matchMedia").mockReturnValue(query as unknown as MediaQueryList);
  return {
    set(next: boolean) {
      query.matches = next;
      for (const f of listeners) f();
    },
    listening: () => listeners.size,
  };
}

const LOOK = { dark: { ink: "#ffffff", ground: "#000000" }, light: { ink: "#000000", ground: "#ffffff" } };
// the theme's colours as the page's tokens would resolve them, for the mode the device is in
const theme = () => (window.matchMedia("(prefers-color-scheme: dark)").matches ? LOOK.dark : LOOK.light);

describe("useSchemeColours", () => {
  afterEach(() => vi.restoreAllMocks());

  it("follows the device's mode, and changes with it, until a colour is picked", async () => {
    const device = deviceMode(false);
    const scope = effectScope();
    const c = scope.run(() => useSchemeColours(theme))!;
    expect([c.ink.value, c.ground.value, c.picked.value]).toEqual(["#000000", "#ffffff", false]);
    device.set(true);
    await nextTick();
    expect([c.ink.value, c.ground.value]).toEqual(["#ffffff", "#000000"]);
    scope.stop();
  });

  it("fixes both colours at the first pick, and ignores the device from then on", async () => {
    const device = deviceMode(true);
    const scope = effectScope();
    const c = scope.run(() => useSchemeColours(theme))!;
    c.pick("ink", "#ff3b30");
    expect([c.ink.value, c.ground.value, c.picked.value]).toEqual(["#ff3b30", "#000000", true]);
    device.set(false); // the phone turns light at sunrise
    await nextTick();
    expect([c.ink.value, c.ground.value]).toEqual(["#ff3b30", "#000000"]);
    c.pick("ground", "#123456");
    expect([c.ink.value, c.ground.value]).toEqual(["#ff3b30", "#123456"]);
    scope.stop();
  });

  it("stops listening to the device when the page goes away", () => {
    const device = deviceMode(true);
    const scope = effectScope();
    scope.run(() => useSchemeColours(theme));
    expect(device.listening()).toBe(1);
    scope.stop();
    expect(device.listening()).toBe(0);
  });
});
