// What a pin's popup offers. A pin somebody placed can be named and removed from it. The
// route's own trailhead and finish can be named there and not removed: they came with the
// route, and only a new route would put one back. A list holding two of either (a copy
// made while duplicates doubled them) can remove the spare, down to the one the route has.
//
// Mounted because the popup is DOM that the map builds on a click of the marker, so the
// thing to press is a real marker on a (fake) map.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { mountRouteMap } from "./helpers/routeMap";
import { resetFake } from "./helpers/fakeMapKit";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);
afterEach(resetFake);

/** Mount a map holding one pin of each kind given (ids "pin0", "pin1", … all on one
 *  spot, as doubled ends are), press the first, and hand back its popup. */
async function openFirstPopup(...kinds: string[]) {
  const { wrapper, root } = await mountRouteMap(
    { waypoints: kinds.map((kind, i) => ({ id: `pin${i}`, kind, alongM: 400 })), distanceUnit: "km" },
    { ready: (map) => map.querySelectorAll(".routemap__pin").length === kinds.length },
  );
  root.querySelector(".routemap__pin")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await vi.waitFor(() => expect(root.querySelector(".routemap__wp")).not.toBeNull(), { interval: 25 });
  const popup = root.querySelector<HTMLElement>(".routemap__wp")!;
  return { wrapper, popup, remove: () => popup.querySelector<HTMLButtonElement>("button") };
}

describe("a pin's popup on the route map", () => {
  it("removes a pin somebody placed", async () => {
    const { wrapper, popup, remove } = await openFirstPopup("water");
    expect(popup.querySelector("input")).not.toBeNull();
    // the press was the pin's: the map under it placed nothing, and didn't close what it opened
    expect(wrapper.emitted("place")).toBeUndefined();
    expect(popup.isConnected).toBe(true);
    expect(remove()?.textContent).toBe("Remove");
    remove()!.click();
    expect(wrapper.emitted("remove")).toEqual([["pin0"]]);
  });

  // Ryan, 2026-12-08: "remove the lat long", and the card "might be inconsistent with other
  // popovers on map". It reads as a place's does: the name first, here a field, then what the
  // pin is and how far along.
  it("is the name, then what the pin is and how far along, and no coordinate", async () => {
    const { popup } = await openFirstPopup("water");
    const input = popup.querySelector("input")!;
    const fact = () => popup.querySelector(".routemap__wpfact")!.textContent;
    expect(popup.firstElementChild).toBe(input);
    // unnamed, the field says what it is, so the line under it says only where
    expect(input.placeholder).toBe("Name this water source");
    expect(fact()).toBe("400 m");
    input.value = "Spring by the hut";
    input.dispatchEvent(new Event("input"));
    expect(fact()).toBe("Water · 400 m");
    expect(popup.textContent).not.toMatch(/\d\.\d{4}/);
  });

  it.each(["trailhead", "end"])("offers a name and no Remove for the route's only %s", async (kind) => {
    // the other end and a placed pin beside it: only its own kind is counted
    const { wrapper, popup, remove } = await openFirstPopup(kind, kind === "end" ? "trailhead" : "end", "water");
    expect(popup.querySelector("input")).not.toBeNull();
    expect(remove()).toBeNull();
    expect(wrapper.emitted("remove")).toBeUndefined();
  });

  it.each(["trailhead", "end"])("removes a spare %s from a list holding two", async (kind) => {
    const { wrapper, remove } = await openFirstPopup(kind, kind);
    expect(remove()?.textContent).toBe("Remove");
    remove()!.click();
    expect(wrapper.emitted("remove")).toEqual([["pin0"]]);
  });
});
