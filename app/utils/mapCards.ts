// What a press on the trip map opens over it: a place's card, and a pin's, to read or to edit.
// The card's content only; the popup it stands in, and which pin is raised under it, are the
// map's (RouteMap's openPopup).

import { IconArrowUpRight } from "~/icons/central";
import { MAX_LABEL_LEN } from "~~/shared/ops";
import { mapsHref, type MapStop } from "~~/shared/places";
import { iconSvg } from "~/utils/mapPins";
import { waypointKindMeta } from "~/utils/waypointKinds";

/** a line of a popup's text, set as text: every one of them can hold what somebody typed */
function popupLine(cls: string, text: string): HTMLParagraphElement {
  const p = document.createElement("p");
  p.className = cls;
  p.textContent = text;
  return p;
}
/**
 * A place's card: its name, then every visit to it a line a day ("Day 9 · Check in,
 * Luggage return"), a visit to a differently named place at the same spot saying where
 * ("Dinner at BC7"), then the way out to Google Maps that its row has. No coordinate (Ryan,
 * 2026-12-08: "remove lat long"): the way out is where a place's position is wanted.
 */
export function placeCard(s: MapStop): HTMLElement {
  const root = document.createElement("div");
  root.className = "routemap__wp routemap__wp--read";
  const text = document.createElement("div");
  text.className = "routemap__wptext";
  text.append(popupLine("routemap__wptitle", s.label));
  const days = new Map<number, string[]>();
  for (const v of s.visits) {
    const what = v.label === s.label ? (v.what === s.label ? "" : v.what) : `${v.what} at ${v.label}`;
    days.set(v.day, [...(days.get(v.day) ?? []), ...(what ? [what] : [])]);
  }
  for (const [day, whats] of days) text.append(popupLine("routemap__wpfact", [`Day ${day}`, whats.join(", ")].filter(Boolean).join(" · ")));
  const out = document.createElement("a");
  out.className = "link routemap__wplink";
  out.href = mapsHref(s);
  out.target = "_blank";
  out.rel = "noopener noreferrer";
  out.textContent = "Open in Google Maps";
  // the arrow every link out wears; ours, not typed by anyone
  out.insertAdjacentHTML("beforeend", iconSvg(IconArrowUpRight));
  root.append(text, out);
  return root;
}

/** What an editor's card can do to its pin. */
interface PinEdits {
  rename: (label: string) => void;
  /** absent on a pin that can't go: the route's only trailhead or finish */
  remove?: () => void;
  /** the card shut, by Enter, Escape or the pin going */
  close: () => void;
}

/**
 * One pin's own controls, for when the rows are out of reach.
 *
 * Which is most of the time that matters: the map fills the window for placing, and the
 * day rows are behind it. Even on the page, going from a pin you can see to the row that
 * describes it means finding the right day first. Clicking the thing itself is the shorter
 * question, and it is the one everybody tries.
 *
 * Built as DOM rather than markup because a waypoint's name is text somebody typed —
 * `textContent` and `input.value` can't be anything but text, where a template string is
 * one missed escape from being markup on a page anyone with the link can open.
 */
export function pinCard(w: { kind: string; label?: string }, along: string, edit?: PinEdits): HTMLElement {
  const meta = waypointKindMeta(w.kind);
  const root = document.createElement("div");
  root.className = "routemap__wp";

  // A reader's card is a place's: the pin's name (its kind's, unnamed), then what it is and
  // how far along. No coordinate, as a place's card has none (placeCard).
  if (!edit) {
    root.classList.add("routemap__wp--read");
    const text = document.createElement("div");
    text.className = "routemap__wptext";
    text.append(popupLine("routemap__wptitle", w.label || meta.label));
    const fact = [w.label ? meta.label : "", along].filter(Boolean).join(" · ");
    if (fact) text.append(popupLine("routemap__wpfact", fact));
    root.append(text);
    return root;
  }

  // An editor's card is the reader's with its title made a field: the name (unnamed, asked
  // for by its kind: "End" alone read as a name already given), then what it is and how far along, said as the reader's says it. It had
  // a field label's line over the field, small and bold, with the coordinate on it (Ryan,
  // 2026-12-08: "remove the lat long", and the card "might be inconsistent with other popovers
  // on map").
  const input = document.createElement("input");
  // .well and .well--compact are the app's typing well (atoms/controls.scss): its ground,
  // placeholder, focus and box
  input.className = "well well--compact routemap__wpname";
  input.type = "text";
  input.maxLength = MAX_LABEL_LEN;
  input.value = w.label ?? "";
  input.placeholder = meta.prompt;
  input.setAttribute("aria-label", `Name for the ${meta.label.toLowerCase()}`);
  const text = document.createElement("div");
  text.className = "routemap__wptext";
  const fact = popupLine("routemap__wpfact", "");
  text.append(fact);
  // the kind is said once: by the empty field, or under a name as it is typed
  const say = () => {
    fact.textContent = [input.value.trim() ? meta.label : "", along].filter(Boolean).join(" · ");
    text.hidden = !fact.textContent;
  };
  say();
  input.addEventListener("input", say);
  // on change, like every other name field in the app — never per keystroke, so a
  // half-typed word is not an op
  input.addEventListener("change", () => edit.rename(input.value.trim()));
  // The map treats keys as shortcuts; typing must not reach it, or a name containing "-"
  // starts zooming out. Stopping them stops every other key's meaning too, so both ways out
  // are answered here: with no close button they are the keyboard's only ones.
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" || e.key === "Escape") edit.close();
  });

  root.append(input, text);
  // The route's only trailhead or finish has no Remove: it comes with the route and only
  // a new route seeds it again, so a removed end would be gone for good. It still moves,
  // by the hold every pin answers to.
  const { remove } = edit;
  if (!remove) return root;

  const del = document.createElement("button");
  del.type = "button";
  del.className = "routemap__wpdel";
  del.textContent = "Remove";
  del.addEventListener("click", () => {
    edit.close();
    remove();
  });
  root.append(del);
  return root;
}
