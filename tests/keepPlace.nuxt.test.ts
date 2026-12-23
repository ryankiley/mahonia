// Edit and Done open and close lines between a list's rows, and swap a trip's days: what was
// at the top of the screen goes back to where it was (utils/keepPlace). The DOM here has no layout, so each
// element is told where it stands.
import { afterEach, describe, expect, it, vi } from "vitest";
import { holdPlace, keepPlace } from "~/utils/keepPlace";

let root: HTMLElement;
function draw(rows: { id: string; y: number }[]) {
  root.replaceChildren(
    ...rows.map(({ id, y }) => {
      const el = document.createElement("div");
      el.className = "item-wrap";
      el.dataset.itemId = id;
      el.getBoundingClientRect = () => ({ top: y, bottom: y + 40, height: 40 }) as DOMRect;
      return el;
    }),
  );
}
const at = (scrollY: number) => vi.spyOn(window, "scrollY", "get").mockReturnValue(scrollY);
const scrolled = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
afterEach(() => {
  at(0);
  scrolled.mockClear();
});

describe("your place, across Edit and Done", () => {
  it("puts the first row under the toolbar back where it was", () => {
    root = document.createElement("div");
    at(900);
    draw([{ id: "a", y: 20 }, { id: "b", y: 70 }]);
    const back = keepPlace(root, 60);
    draw([{ id: "a", y: 300 }, { id: "b", y: 400 }]);
    back();
    expect(scrolled).toHaveBeenCalledWith({ top: 330, behavior: "instant" });
  });

  it("takes the next row when that one is on one side only", () => {
    root = document.createElement("div");
    at(900);
    draw([{ id: "blank", y: 70 }, { id: "b", y: 120 }]);
    const back = keepPlace(root, 60);
    draw([{ id: "b", y: 100 }]);
    back();
    expect(scrolled).toHaveBeenCalledWith({ top: -20, behavior: "instant" });
  });

  it("asks only the row it holds where it is, each time after the first", () => {
    root = document.createElement("div");
    at(900);
    draw([{ id: "a", y: 70 }, { id: "b", y: 120 }, { id: "c", y: 170 }]);
    const back = keepPlace(root, 60);
    const asked = [...root.children].map((el) => vi.spyOn(el, "getBoundingClientRect"));
    back();
    back();
    expect(asked.map((ask) => ask.mock.calls.length)).toEqual([2, 0, 0]);
  });

  it("leaves the top of the page alone", () => {
    root = document.createElement("div");
    at(0);
    draw([{ id: "a", y: 70 }]);
    const back = keepPlace(root, 60);
    draw([{ id: "a", y: 300 }]);
    back();
    expect(scrolled).not.toHaveBeenCalled();
  });
});

describe("holding it while the page moves", () => {
  it("goes back every frame, and once more when the page is still", async () => {
    let left = 3;
    const back = vi.fn();
    await holdPlace(back, () => left-- > 0);
    expect(back).toHaveBeenCalledTimes(4);
  });

  it("lets go when you scroll", async () => {
    const back = vi.fn(() => void window.dispatchEvent(new Event("wheel")));
    await holdPlace(back, () => true);
    expect(back).toHaveBeenCalledTimes(1);
  });
});
