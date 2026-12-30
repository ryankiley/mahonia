// What an iPhone is told about zooming (plugins/fieldZoom.client). The page's own viewport
// tag belongs to the head manager, which put back a value written straight onto it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { useNuxtApp } from "#imports";
import plugin from "~/plugins/fieldZoom.client";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36";

const set = vi.hoisted(() => vi.fn());
vi.mock("#app/composables/head", async (original) => ({ ...(await original<object>()), useHead: set }));

function run(userAgent: string, maxTouchPoints: number) {
  document.head.innerHTML = '<meta name="viewport" content="width=device-width, initial-scale=1">';
  vi.stubGlobal("navigator", { userAgent, maxTouchPoints });
  const app = useNuxtApp();
  void app.runWithContext(() => (plugin as unknown as (a: typeof app) => void)(app));
}

afterEach(() => {
  vi.unstubAllGlobals();
  set.mockReset();
});

describe("a small field on an iPhone", () => {
  const capped = { meta: [{ name: "viewport", content: "width=device-width, initial-scale=1, maximum-scale=1" }] };

  it("doesn't zoom the page, on an iPhone or an iPad", () => {
    run(IPHONE, 5);
    expect(set).toHaveBeenLastCalledWith(capped);
    set.mockReset();
    run(MAC, 5); // an iPad says it's a Mac
    expect(set).toHaveBeenLastCalledWith(capped);
  });

  it("leaves pinching alone everywhere else", () => {
    run(MAC, 0);
    run(ANDROID, 5);
    expect(set).not.toHaveBeenCalled();
  });
});
