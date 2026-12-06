// A day's places on the route map (Ryan, 2026-12-06: "show located places on the map
// too"): the ones picked from the place search, which know where they are, standing at
// their own coordinate in a star. A press opens what it is, which day, where, and the way
// out to Google Maps the place's row has; it drops no pin on the route under it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { IconStar } from "~/icons/central";
import { mountRouteMap } from "./helpers/routeMap";

enableAutoUnmount(afterEach);

// beside the walk, off its line: a hotel down in the valley
const HOTEL = { id: "e1", label: "Hotel <b>Bouton</b> d'Or", lat: 45.38, lon: -121.7, day: 2 };

async function mountWithPlace(places = [HOTEL]) {
  return mountRouteMap({ places }, { ready: (map) => map.querySelectorAll(".routemap__pin--place").length === places.length });
}

describe("a day's located places on the route map", () => {
  it("stands each in a star of its own, pressed open to say what, which day and where", async () => {
    const { wrapper, root } = await mountWithPlace();
    const mark = root.querySelector<HTMLElement>(".routemap__pin--place")!;
    expect(mark.querySelector("path")!.getAttribute("d")).toBe((IconStar[0]![1] as { d: string }).d);

    mark.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() => expect(root.querySelector(".routemap__wp")).not.toBeNull(), { interval: 25 });
    const popup = root.querySelector<HTMLElement>(".routemap__wp")!;
    expect(popup.querySelector(".routemap__wphead")!.textContent).toBe("Day 2 · 45.38000, -121.70000");
    // a name somebody typed is text, never markup
    expect(popup.querySelector(".routemap__wpread")!.textContent).toBe("Hotel <b>Bouton</b> d'Or");
    expect(popup.querySelector("b")).toBeNull();
    const out = popup.querySelector<HTMLAnchorElement>("a")!;
    expect(out.textContent).toBe("Open in Google Maps");
    expect(out.href).toBe("https://www.google.com/maps/search/Hotel+%3Cb%3EBouton%3C%2Fb%3E+d'Or/@45.38000,-121.70000,17z");
    expect(out.target).toBe("_blank");
    // a press on a place is about the place: nothing is dropped on the route
    expect(wrapper.emitted("place")).toBeUndefined();
  });

  it("follows the day's places as they're added and removed", async () => {
    const { wrapper, root } = await mountWithPlace();
    await wrapper.setProps({ places: [HOTEL, { id: "e2", label: "Bus stop", lat: 45.376, lon: -121.69, day: 1 }] });
    await vi.waitFor(() => expect(root.querySelectorAll(".routemap__pin--place")).toHaveLength(2), { interval: 25 });
    await wrapper.setProps({ places: [] });
    await vi.waitFor(() => expect(root.querySelectorAll(".routemap__pin--place")).toHaveLength(0), { interval: 25 });
  });
});
