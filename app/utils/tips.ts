// The first-visit tips: a welcome dialog on a new visitor's blank list, then two cards,
// each for something clicking around won't teach you until it's too late: that your
// lists open here without an account (Sign in), and that the address in your browser is
// the edit link (Sharing). Packing, Trip and My Gear get no card: they're named on
// screen, and trying them is the tour (Ryan, 2026-12-08).
//
// Written on the stance that any onboarding might be annoying, so every rule is a limit:
//   · nothing for anyone who didn't get the welcome, so whoever was here before the
//     tips shipped never sees one;
//   · one a day, the welcome included: no card on the day it comes, and the "Your
//     packs" hint takes its day too;
//   · only on a list underway, never a blank one;
//   · only on the first list: starting another ends them, because someone making a
//     second list is past being shown round;
//   · and for two weeks after the welcome; a card not shown by then never is.
// The most anyone gets is the welcome and two cards, on three different days, inside a
// fortnight, all on their first list.
//
// This file is the RULES, and it's on the editor's first load, so it stays small: the
// words and the placement ride the lazy chunks (WelcomeModal, TipCard).

import type { Presence } from "~/composables/useSession";

export type TipKey = "welcome" | "signin" | "sharing";
/** The tips that point at a control (TipCard): all but the welcome, which is a dialog. */
export type CardTip = Exclude<TipKey, "welcome">;
export const TIP_KEYS: readonly TipKey[] = ["welcome", "signin", "sharing"];

/** localStorage: when this browser got the welcome, when the last tip went, and which
 *  have ended. */
export const TIPS_KEY = "gear.tips.v1";

export interface TipState {
  /** When the welcome first came (ms), 0 if it never has. Nothing else shows without
   *  it, so lists made before the tips shipped never grow cards. */
  started: number;
  /** When the last tip (or the "Your packs" hint) went (ms), 0 for none: one a day. */
  last: number;
  /** Tips that have ended, by any route. An ending is for good. */
  done: TipKey[];
}

export const NO_TIPS: TipState = { started: 0, last: 0, done: [] };

export function isTipState(v: unknown): v is TipState {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.started === "number" &&
    typeof s.last === "number" &&
    Array.isArray(s.done) &&
    s.done.every((k) => TIP_KEYS.includes(k as TipKey))
  );
}

export interface TipFacts {
  /** An untouched draft: unsaved, no named item. */
  firstRun: boolean;
  /** Lists this browser holds. */
  listsOnDevice: number;
  presence: Presence;
  /** Named items on the open list. */
  named: number;
  /** A pane, panel or menu is open, or the "Your packs" hint is up. */
  busy: boolean;
}

// how far a list has to get before it's likely to be sent to someone
export const SHARING_AT = 6;
/** How long after the welcome a card may still come. */
export const TIPS_FOR_MS = 14 * 86_400_000;

/** Someone new to Mahonia, on the blank list it opens with: no lists in this browser
 *  and no account. The editor starts the tips the first time this holds. */
export function isNewVisitor(f: Pick<TipFacts, "firstRun" | "listsOnDevice" | "presence">): boolean {
  return f.firstRun && f.listsOnDevice === 0 && f.presence === "signedOut";
}

/** Over for good: a fortnight since the welcome, or a blank list in a browser that
 *  already holds one, which is someone starting their second. The editor marks every
 *  tip done the moment this holds. */
export function tipsOver(
  s: TipState,
  f: Pick<TipFacts, "firstRun" | "listsOnDevice">,
  now: number,
): boolean {
  return s.started > 0 && (now - s.started > TIPS_FOR_MS || (f.firstRun && f.listsOnDevice > 0));
}

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/** The tip to show now, or null. The caller holds a tip once shown, so this only
 *  decides what comes next. */
export function pickTip(s: TipState, f: TipFacts, now: number): TipKey | null {
  if (f.busy) return null;
  if (!s.started) return isNewVisitor(f) ? "welcome" : null;
  if (tipsOver(s, f, now)) return null;
  const open = (k: TipKey) => !s.done.includes(k);
  // a reload in the middle of the welcome brings it back while the list is still blank
  if (open("welcome")) return f.firstRun ? "welcome" : null;
  if (f.firstRun || (s.last && sameDay(s.last, now))) return null;
  // signing in first: losing a list is worse than oversharing one
  if (open("signin") && f.presence === "signedOut") return "signin";
  if (open("sharing") && f.named >= SHARING_AT) return "sharing";
  return null;
}

/** The cards a visitor no longer needs because they found the feature themselves. */
export function foundTips(f: { shareOpen: boolean; signedIn: boolean }): TipKey[] {
  const found: TipKey[] = [];
  if (f.signedIn) found.push("signin");
  if (f.shareOpen) found.push("sharing");
  return found;
}
