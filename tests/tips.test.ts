// The first-visit tips' rules (app/utils/tips.ts) and where a card sits
// (app/utils/tipPlace.ts). Written on the stance that any onboarding might be annoying,
// so what they promise a visitor is mostly what they WON'T get:
//   · the welcome only for someone new: a blank list, no lists here, no account;
//   · nothing at all for anyone who never got the welcome, so lists made before the
//     tips shipped never grow cards;
//   · two cards at most, Sign in and Sharing, one a day, the welcome's day included,
//     and never on a blank list;
//   · nothing once a second list is started, or a fortnight after the welcome;
//   · nothing while a pane, panel, menu or the "Your packs" hint is up;
//   · signing in or opening Sharing retires its card;
//   · the card stays on screen beside its control, at both edges of a phone.
import { describe, expect, it } from "vitest";
import {
  foundTips,
  isTipState,
  NO_TIPS,
  pickTip,
  SHARING_AT,
  TIPS_FOR_MS,
  tipsOver,
  type TipFacts,
  type TipKey,
  type TipState,
} from "../app/utils/tips";
import { placeTip } from "../app/utils/tipPlace";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// noon, local: an hour either side is the same day
const NOW = new Date(2026, 11, 8, 12).getTime();
const NEW: TipFacts = { firstRun: true, listsOnDevice: 0, presence: "signedOut", named: 0, busy: false };
// the welcome came three days ago, and the last tip ended yesterday
const started = (...done: TipKey[]): TipState => ({ started: NOW - 3 * DAY, last: NOW - DAY, done });
// the first list, underway: past the welcome, items named
const working = (named: number, more: Partial<TipFacts> = {}): TipFacts => ({ ...NEW, firstRun: false, listsOnDevice: 1, named, ...more });

describe("the welcome", () => {
  it("greets a new visitor on the blank list", () => {
    expect(pickTip(NO_TIPS, NEW, NOW)).toBe("welcome");
  });

  it.each<[string, Partial<TipFacts>]>([
    ["a list that has begun", { firstRun: false }],
    ["a browser holding lists", { listsOnDevice: 1 }],
    ["someone signed in", { presence: "signedIn" }],
    ["a browser that may be signed in", { presence: "presumed" }],
    ["a pane or menu open", { busy: true }],
  ])("doesn't greet %s", (_, f) => {
    expect(pickTip(NO_TIPS, { ...NEW, ...f }, NOW)).toBeNull();
  });

  it("comes back after a reload while the list is still blank", () => {
    expect(pickTip({ started: NOW, last: 0, done: [] }, NEW, NOW)).toBe("welcome");
  });

  it("is never shown twice", () => {
    expect(pickTip(started("welcome"), NEW, NOW)).toBeNull();
  });
});

describe("the cards", () => {
  it("show nothing to anyone who never got the welcome", () => {
    expect(pickTip(NO_TIPS, working(20), NOW)).toBeNull();
  });

  it("wait a day after the welcome", () => {
    const welcomed: TipState = { started: NOW - HOUR, last: NOW - HOUR, done: ["welcome"] };
    expect(pickTip(welcomed, working(1), NOW)).toBeNull();
    expect(pickTip(welcomed, working(1), NOW + DAY)).toBe("signin");
  });

  it("come one a day: Sign in, then Sharing", () => {
    expect(pickTip(started("welcome"), working(SHARING_AT), NOW)).toBe("signin");
    const today: TipState = { ...started("welcome", "signin"), last: NOW - HOUR };
    expect(pickTip(today, working(SHARING_AT), NOW)).toBeNull();
    expect(pickTip(today, working(SHARING_AT), NOW + DAY)).toBe("sharing");
  });

  it("never come on a blank list", () => {
    expect(pickTip(started("welcome"), NEW, NOW)).toBeNull();
  });

  it("keep Sharing for a list long enough to send", () => {
    expect(pickTip(started("welcome", "signin"), working(SHARING_AT - 1), NOW)).toBeNull();
    expect(pickTip(started("welcome", "signin"), working(SHARING_AT), NOW)).toBe("sharing");
  });

  it("skip Sign in for someone signed in", () => {
    expect(pickTip(started("welcome"), working(SHARING_AT, { presence: "signedIn" }), NOW)).toBe("sharing");
  });

  it("hold while something else is open", () => {
    expect(pickTip(started("welcome"), working(SHARING_AT, { busy: true }), NOW)).toBeNull();
  });

  it("have nothing left once both are done", () => {
    expect(pickTip(started("welcome", "signin", "sharing"), working(30), NOW)).toBeNull();
  });
});

describe("the end of the tips", () => {
  it("comes when a second list is started", () => {
    const second: TipFacts = { ...NEW, listsOnDevice: 1 };
    expect(tipsOver(started("welcome"), second, NOW)).toBe(true);
    expect(pickTip(started("welcome"), second, NOW)).toBeNull();
  });

  it("doesn't come while the first list is underway", () => {
    expect(tipsOver(started("welcome"), working(3), NOW)).toBe(false);
  });

  it("comes a fortnight after the welcome, shown or not", () => {
    const at = (ago: number): TipState => ({ started: NOW - ago, last: 0, done: ["welcome"] });
    expect(pickTip(at(TIPS_FOR_MS - DAY), working(3), NOW)).toBe("signin");
    expect(tipsOver(at(TIPS_FOR_MS + HOUR), working(3), NOW)).toBe(true);
    expect(pickTip(at(TIPS_FOR_MS + HOUR), working(3), NOW)).toBeNull();
  });

  it("never comes for anyone the tips didn't start for", () => {
    expect(tipsOver(NO_TIPS, { ...NEW, listsOnDevice: 3 }, NOW)).toBe(false);
  });
});

describe("a feature found by hand", () => {
  it("retires its card", () => {
    expect(foundTips({ shareOpen: false, signedIn: false })).toEqual([]);
    expect(foundTips({ shareOpen: true, signedIn: false })).toEqual(["sharing"]);
    expect(foundTips({ shareOpen: false, signedIn: true })).toEqual(["signin"]);
  });
});

describe("the stored state", () => {
  it("accepts what the editor writes and nothing else", () => {
    expect(isTipState({ started: NOW, last: NOW, done: ["welcome", "signin"] })).toBe(true);
    expect(isTipState(NO_TIPS)).toBe(true);
    expect(isTipState({ started: true, done: [] })).toBe(false);
    expect(isTipState({ started: NOW, last: 0, done: ["tour"] })).toBe(false);
    expect(isTipState(null)).toBe(false);
  });
});

describe("where a card sits", () => {
  const phone = { width: 375, height: 812 };
  const card = { width: 320, height: 120 };
  const o = { gutter: 16, gap: 8, corner: 24 };

  it("hangs below its control, centred on it", () => {
    const p = placeTip({ top: 100, left: 150, width: 80, height: 32 }, card, phone, o);
    expect(p.side).toBe("below");
    expect(p.top).toBe(140);
    // centred would be 30; it fits there
    expect(p.left).toBe(30);
    expect(p.originX).toBe(160);
  });

  it("goes above a control near the bottom of the screen", () => {
    const p = placeTip({ top: 720, left: 150, width: 80, height: 32 }, card, phone, o);
    expect(p.side).toBe("above");
    expect(p.top).toBe(720 - 8 - 120);
  });

  it("takes the roomier side when it fits neither", () => {
    const tall = { width: 320, height: 500 };
    expect(placeTip({ top: 300, left: 150, width: 80, height: 32 }, tall, phone, o).side).toBe("below");
    expect(placeTip({ top: 480, left: 150, width: 80, height: 32 }, tall, phone, o).side).toBe("above");
  });

  it("stays inside the gutters for a button at either end of the bar", () => {
    const right = placeTip({ top: 8, left: 335, width: 32, height: 32 }, card, phone, o);
    expect(right.left).toBe(375 - 16 - 320);
    // the origin still sits over the button, short of the rounded corner
    expect(right.originX).toBe(320 - 24);
    const left = placeTip({ top: 8, left: 8, width: 32, height: 32 }, card, phone, o);
    expect(left.left).toBe(16);
    expect(left.originX).toBe(24);
  });

  it("follows the anchor's centre when there's room", () => {
    const p = placeTip({ top: 8, left: 300, width: 32, height: 32 }, card, phone, o);
    expect(p.left + p.originX).toBe(316);
  });
});
