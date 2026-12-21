import { safeUrl } from "~~/shared/trailLink";
import { phoneParts, type NotePart } from "./phoneLinks";

// The web addresses in a trip's notes, made tappable beside its phone numbers
// (app/utils/phoneLinks): a hut's booking page, the bus timetable, a trip report. As a
// number does, an address lives in the note it was typed into, with no field of its own,
// so this only reads: it splits a note into its plain runs, its addresses and its numbers,
// and an address's part carries the http(s) link that opens it. The note is stored and
// shown as typed.
//
// A note is prose typed fast on a phone, and a wrong link is worse than none (the rule
// shared/trailLink keeps for the trail's), so an address has to look like one:
//   - written with its scheme, "https://..." or "http://...", any host;
//   - starting www., "www.refuges.info";
//   - bare, "refugedumiage.com/en", only on a lowercase ending an address uses: a
//     country's two letters or one of the common generic ones. An ending that is also a
//     word or a unit ("lunch.at 2pm", a sentence run into the next one's "it") counts
//     only with a path after it, so "alpenverein.at/huts" links and "lunch.at" is text.
// A mail address, "info@refuge.fr", is not a page, so it stays text. The punctuation a
// sentence sets after an address, its full stop or the bracket closing around it, is left
// out of the link; a bracket the address opened itself is kept ("..._(trail)").
// Addresses are found before numbers, so the digits in one ("/trail/0612345678") are
// never read as a number to call.

export interface NoteLinkPart extends NotePart {
  /** the page it opens, on an address's part only: always http(s), safe to bind */
  href?: string;
  /** the site to name it by, "refuges.info", on an address's part only */
  host?: string;
}

/** what an address runs on with: anything but a space, the marks HTML quotes it in, and
 *  CJK punctuation and full-width forms, so an address in Japanese prose ends where the
 *  prose's own punctuation starts */
const BODY = String.raw`[^\s<>"\u3000-\u303F\uFF00-\uFFEF]`;
/** one label of a host name: Latin letters (accents too) and digits, hyphens inside */
const LABEL = String.raw`[\p{Script=Latin}0-9](?:[\p{Script=Latin}0-9-]*[\p{Script=Latin}0-9])?`;
/** a schemed or www. address (group 1), or a bare host's labels, its ending (group 2)
 *  and any path after it (group 3). Case is read by hand, not by the i flag, because a
 *  bare host's ending must be lowercase: "camp.Then" is a sentence run on, not a site. */
const ADDRESS = new RegExp(
  String.raw`((?:[hH][tT][tT][pP][sS]?:\/\/|[wW]{3}\.)${BODY}+)|(?:${LABEL}\.)+([a-z]{2,})([/?#]${BODY}*)?`,
  "gu",
);
/** the generic endings a bare address may close on */
const GENERIC = new Set(["com", "org", "net", "edu", "gov", "info", "io", "app", "travel"]);
/** two-letter endings that are also words or units: a bare address on one needs a path */
const WORDLIKE = new Set([
  "am", "an", "as", "at", "be", "by", "do", "go", "he", "hi", "if", "in", "is", "it", "me", "my",
  "no", "of", "oh", "ok", "on", "or", "so", "to", "up", "us", "we",
  "cm", "ft", "hr", "kg", "km", "lb", "mi", "mm", "oz", "pm", "rd", "st", "yd",
]);
/** a character a bare or www. address can't follow, or a bare one be followed by: part
 *  of a longer word, a mail address or a path */
const TOUCHES = /[\p{Script=Latin}0-9@._\-/\\]/u;
/** the marks a sentence sets after an address, never its last character */
const TRAILING = /[.,;:!?'"\u2018\u2019\u201C\u201D\u2026*]$/u;
const OPENS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

const count = (s: string, c: string) => s.split(c).length - 1;

/** The address without what the sentence around it put after it. */
function trimTail(s: string): string {
  for (;;) {
    const last = s.at(-1) ?? "";
    const open = OPENS[last];
    if (TRAILING.test(s) || (open && count(s, last) > count(s, open))) s = s.slice(0, -1);
    else return s;
  }
}

/** The site an address names, as it was typed: no scheme, no www., no path. */
function hostOf(typed: string): string {
  return typed
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/^www\./i, "")
    .split(/[/?#:]/)[0]!
    .toLowerCase();
}

/** A note's plain runs and its web addresses, in order; "" is no parts. */
export function webParts(text: string): NoteLinkPart[] {
  const parts: NoteLinkPart[] = [];
  let at = 0;
  for (const m of text.matchAll(ADDRESS)) {
    const start = m.index!;
    const [whole, schemed, ending, path] = m;
    const before = text[start - 1];
    if (schemed) {
      // a scheme run into a word ("xhttps://") is not one
      if (before && /[\p{L}\p{N}]/u.test(before)) continue;
    } else {
      if (before && TOUCHES.test(before)) continue;
      // a bare host's ending, with nothing after it that makes it a longer word
      const after = text[start + whole.length];
      if (!path && after && TOUCHES.test(after) && !TRAILING.test(after)) continue;
      if (!GENERIC.has(ending!) && ending!.length !== 2) continue;
      if (WORDLIKE.has(ending!) && !path) continue;
    }
    const typed = trimTail(whole);
    const url = safeUrl(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
    // a www. or bare address names a host with a lettered ending past its www.
    // ("www.refuges" doesn't)
    if (!url || (!/^https?:\/\//i.test(typed) && !/\.\p{L}{2,}$/u.test(url.hostname.replace(/^www\./, "")))) continue;
    if (start > at) parts.push({ text: text.slice(at, start) });
    parts.push({ text: typed, href: url.href, host: hostOf(typed) });
    at = start + typed.length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/** A note as its plain runs, its web addresses and its phone numbers, in order; "" is no
 *  parts. */
export function noteParts(text: string): NoteLinkPart[] {
  return webParts(text).flatMap((p): NoteLinkPart[] => (p.href ? [p] : phoneParts(p.text)));
}
