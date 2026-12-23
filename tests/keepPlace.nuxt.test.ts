// Edit and Done swap a list's reading rows for its editing rows: what was at the top of the
// screen goes back to where it was (utils/keepPlace). The DOM here has no layout, so each
// element is told where it stands.
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepPlace } from "~/utils/keepPlace";

let root: HTMLElement;
function draw(rows: { attr: string; id: string; y: number }[]) {
  root.replaceChildren(
    ...rows.map(({ attr, id, y }) => {
      const el = document.createElement("div");
      el.className = "item-wrap";
      el.setAttribute(attr, id);
      el.getBoundingClientRect = () => ({ top: y, bottom: y + 40, height: 40 }) as DOMRect;
      el.getClientRects = () => [1] as unknown as DOMRectList;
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
    draw([{ attr: "data-read-item", id: "a", y: 20 }, { attr: "data-read-item", id: "b", y: 70 }]);
    const back = keepPlace(root, 60);
    draw([{ attr: "data-item-id", id: "a", y: 300 }, { attr: "data-item-id", id: "b", y: 400 }]);
    back();
    expect(scrolled).toHaveBeenCalledWith({ top: 330, behavior: "instant" });
  });

  it("takes the next row when that one is on one side only", () => {
    root = document.createElement("div");
    at(900);
    draw([{ attr: "data-item-id", id: "blank", y: 70 }, { attr: "data-item-id", id: "b", y: 120 }]);
    const back = keepPlace(root, 60);
    draw([{ attr: "data-read-item", id: "b", y: 100 }]);
    back();
    expect(scrolled).toHaveBeenCalledWith({ top: -20, behavior: "instant" });
  });

  it("leaves the top of the page alone", () => {
    root = document.createElement("div");
    at(0);
    draw([{ attr: "data-read-item", id: "a", y: 70 }]);
    const back = keepPlace(root, 60);
    draw([{ attr: "data-item-id", id: "a", y: 300 }]);
    back();
    expect(scrolled).not.toHaveBeenCalled();
  });
});
