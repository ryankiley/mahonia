// Trail link — the optional pointer from a packing list to the route it was packed
// for. An AllTrails page, a WTA hike, a CalTopo map, a ranger-district page, a blog
// trip report: ANY http(s) URL. There is no host allowlist anywhere in here.
//
// Two jobs, both pure:
//
//   1. Decide whether a stored URL is safe to render. Vue does NOT sanitize attribute
//      bindings, so a `javascript:`/`data:` value bound to :href executes on click.
//      The retired /changes page carried this guard first; it lives here so every
//      render site shares it.
//
//   2. Derive a readable NAME from the URL. The obvious alternative — fetch the page
//      and read its <title>/og:title — does not work: alltrails.com answers a
//      server-side GET with 403 whatever user-agent you send, and its robots.txt
//      disallows crawlers wholesale. Its SLUGS, happily, are more descriptive than
//      most og:titles, and reading them costs no network at all.
//
// The governing rule for the derivation is BE CONSERVATIVE, because the fallback is
// never bad: a bare hostname is honest and useful, and the owner can always type their
// own label. Every heuristic below therefore prefers to decline rather than to invent
// a title — a wrong name is worse than no name.

import { shownDays } from "./calendar";
import { DAY_WALK, type ListData, type ListMeta, type TripDay } from "./types";
import { tidyText } from "./tidyText";

/** A stored trail URL resolved into the three pieces a view renders. */
export interface TrailLink {
  /** normalized, guaranteed http(s) — safe to bind to :href */
  href: string;
  /** hostname without a leading www. — the last-resort `name` when a URL is opaque */
  host: string;
  /** the owner's label, else a name derived from the path, else `host` */
  name: string;
}

// A derived name longer than this is truncated on a word boundary; longer than the
// hard limit it's discarded for the hostname. A 240-character path segment is not a
// trail name, it's junk (or an encoded blob), and truncating junk just yields shorter
// junk. Real names sit well under 72 — the longest in testing was 48.
const MAX_NAME_LEN = 72;
const ABSURD_NAME_LEN = MAX_NAME_LEN * 2;

// Lowercased mid-name, matching AllTrails' own casing ("… East Peak via Verna Dunshee
// Trail"). English-only by nature; a German or Japanese slug simply doesn't match, which
// leaves it title-cased — honest, not wrong.
const SMALL_WORDS = new Set([
  "a", "and", "at", "for", "in", "of", "on", "the", "to", "up", "via",
]);

// Path furniture, not names. A segment made only of these is skipped so the walk keeps
// looking (…/trail/7002176/mount-si-trail must not resolve to "Trail").
const GENERIC_SEGMENTS = new Set([
  "detail", "details", "en", "hike", "hikes", "home", "index", "map", "maps",
  "page", "route", "routes", "summary", "tour", "tours", "trail", "trails",
  "us", "view", "www",
]);

const FILE_EXT = /\.(?:html?|php|aspx?|jsp|cfm)$/i;
// AllTrails appends --2, --3 … to disambiguate same-named trails. Inert elsewhere:
// a real name doesn't end in a double-hyphenated integer.
const DISAMBIGUATION_SUFFIX = /--\d+$/;
const ASCII_TOKEN = /^[a-z0-9]+$/i;

/**
 * Any string → an http(s) URL, or null. The ONLY place a scheme is vetted; everything
 * that renders a user-supplied link goes through here.
 */
export function safeUrl(raw: string | null | undefined): URL | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** The hostname a viewer should see: no leading www. */
export function displayHost(url: URL): string {
  return url.hostname.replace(/^www\./, "");
}

/**
 * The URL as a human reads it — scheme and `www.` dropped, trailing slash gone.
 *
 * The card that shows this has one line and, on a phone, not many characters; the
 * eleven the scheme and `www.` take are the eleven that carry no information, and
 * they're at the FRONT, so an ellipsis eats the part that identifies the trail.
 * Same trimming the browser's own address bar does, and for the same reason.
 */
export function displayUrl(url: URL): string {
  return (displayHost(url) + url.pathname + url.search).replace(/\/$/, "");
}

// The stored bounds. They live here, applied INSIDE the normalizers, because the DB
// columns are bare `text` — these are the only limit there is, and a caller that
// remembered to normalize but forgot to clamp would be an unbounded write.
/** The longest link a list or My Gear stores: a trail's, an item's product page. */
export const MAX_URL_LEN = 2000;
export const MAX_TRAIL_URL_LEN = MAX_URL_LEN;
export const MAX_TRAIL_LABEL_LEN = 120;

// A web address typed or pasted without its scheme: dotted host names ending in a
// lettered TLD, then an optional path, query or fragment. Nothing before the first
// slash may be a colon, an @ or a space, so a value carrying a scheme of its own
// (javascript:, data:), a port or a userinfo can't match and is judged as it always was.
const BARE_WEB_ADDRESS = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}(?:[/?#]\S*)?$/u;

/**
 * A raw trail URL → its canonical stored form, or null if it isn't a safe http(s) URL.
 * Every write path stores THIS rather than the typed string, so what's persisted is
 * already clamped, already normalized and already known-renderable (client and server
 * agree, and a hostile client can't smuggle a `javascript:` value into a shared list).
 *
 * A bare web address ("alltrails.com/trail/…", what a phone's address bar hands to a
 * copy) is read as https. Here rather than in safeUrl, which also vets citations,
 * origins and product links that are stored as typed, and rather than in the field, so
 * the reducer on the server reads the same value the same way.
 */
export function normalizeTrailUrl(raw: unknown): string | null {
  // `unknown`, like every other meta normalizer: a create body or a hand-edited backup
  // can put anything here, and the callers used to each guard the type themselves
  if (typeof raw !== "string") return null;
  const value = raw.slice(0, MAX_TRAIL_URL_LEN);
  const url = safeUrl(value) ?? (BARE_WEB_ADDRESS.test(value.trim()) ? safeUrl(`https://${value.trim()}`) : null);
  // the encoded form is what is kept and read again, and can be several times the typed one:
  // past the cap it would be cut on a later write, to a link that goes nowhere
  return url && url.href.length <= MAX_TRAIL_URL_LEN ? url.href : null;
}

/**
 * Everything that describes the route a link pointed AT, as the setMeta patch that
 * clears it. A label with no link is unreachable state, and so is a profile, a climb or
 * a line with no route to be the shape of. One object, because two copies of this list
 * is how the next field added here gets cleared on one path and left behind on the
 * other; ListHead spreads it when the link is emptied and the MCP edit_list tool does
 * the same.
 * NOT the distance. It's the trip's length, typed whether or not there's a link (Ryan,
 * 2026-11-10: "we shouldn't hide distance entry behind needing a link"), so removing a
 * link leaves it, and it's cleared by emptying its own field.
 */
export const CLEARS_WITH_LINK = {
  trailLabel: "",
  trailProfile: "",
  trailAscentM: "",
  trailDescentM: "",
  routeGeometry: "",
} as const;

/** A raw trail label → its stored form, or undefined when it's blank. */
export function normalizeTrailLabel(raw: unknown): string | undefined {
  // tidyText rather than a bare trim: this is a typed name like any other ("Ryan's
  // loop"), and it renders beside the list title, which gets the same pass.
  const label = tidyText(typeof raw === "string" ? raw.slice(0, MAX_TRAIL_LABEL_LEN) : "");
  return label || undefined;
}

// Shape heuristics for "this token is an id, not a word".
function looksLikeId(token: string): boolean {
  if (/^\d+$/.test(token)) return true;
  // Everything below is tuned on the Latin alphabet, so gate it to ASCII. Ungated, a
  // "no vowels ⇒ probably a hash" test reads 富士山, Ελλάδα and Крым as ids, and every
  // non-Latin trail name in the world silently collapses to a bare hostname.
  if (!ASCII_TOKEN.test(token)) return false;
  if (token.length >= 8 && !/[aeiou]/i.test(token)) return true;
  const digits = token.replace(/\D/g, "").length;
  return token.length >= 6 && digits > 0 && digits / token.length > 0.3;
}

function titleCase(token: string, index: number): string {
  const lower = token.toLowerCase();
  // Not a no-op only for Latin text; toLowerCase/toUpperCase leave CJK untouched.
  if (index > 0 && SMALL_WORDS.has(lower)) return lower;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function clampName(name: string): string | null {
  if (name.length <= MAX_NAME_LEN) return name;
  if (name.length > ABSURD_NAME_LEN) return null; // junk — the hostname is better
  const cut = name.slice(0, MAX_NAME_LEN);
  const boundary = cut.lastIndexOf(" ");
  return `${(boundary > 0 ? cut.slice(0, boundary) : cut).trimEnd()}…`;
}

/** One path segment → a display name, or null if it doesn't read like one. */
function nameFromSegment(rawSegment: string): string | null {
  let segment: string;
  try {
    segment = decodeURIComponent(rawSegment);
  } catch {
    // A malformed escape (%E0%A4%A) would otherwise survive as literal text and land
    // in the name. Skip the segment; the walk continues, and the hostname backstops.
    return null;
  }
  segment = segment.replace(FILE_EXT, "").replace(DISAMBIGUATION_SUFFIX, "");
  const tokens = segment.split(/[-_+\s]+/).filter(Boolean);
  const words = tokens.filter((t) => !looksLikeId(t));
  // One word is too thin to trust: /planyourvisit/mistrail.htm would become
  // "Mistrail", a misreading of "Mist Trail". Two is the floor that still admits
  // wta.org/go-hiking/hikes/rattlesnake-ledge.
  if (words.length < 2) return null;
  if (words.every((w) => GENERIC_SEGMENTS.has(w.toLowerCase()))) return null;
  return clampName(words.map(titleCase).join(" "));
}

/**
 * A URL's path → a trail name, or null. Reads `pathname` only, so AllTrails' `?u=i`
 * tracking params and a `#reviews` fragment cost nothing.
 */
function deriveName(url: URL): string | null {
  const segments = url.pathname.split("/").filter(Boolean);
  // Walk from the END. The last segment is usually the name, but plenty of sites append
  // an opaque id (summitpost.org/mount-si/150340), so falling back through the path is
  // what recovers "Mount Si" instead of giving up at "150340".
  for (let i = segments.length - 1; i >= 0; i--) {
    const name = nameFromSegment(segments[i]!);
    if (name) return name;
  }
  return null;
}

/**
 * A stored trail URL (+ the owner's optional label) → the pieces a view renders, or
 * null when the URL isn't safe to render at all. `fallback` names a site whose address
 * holds no name.
 */
export function parseTrailLink(
  rawUrl: string | null | undefined,
  rawLabel?: string | null,
  fallback: (host: string) => string = (host) => host,
): TrailLink | null {
  const url = safeUrl(rawUrl);
  if (!url) return null;
  const host = displayHost(url);
  const label = (rawLabel ?? "").trim();
  return { href: url.href, host, name: label || deriveName(url) || fallback(host) };
}

/** The trail sites people link most, as each writes its own name; any other goes by its host. */
const SITE_NAMES: Record<string, string> = {
  "alltrails.com": "AllTrails",
  "caltopo.com": "CalTopo",
  "gaiagps.com": "Gaia GPS",
  "komoot.com": "Komoot",
  "strava.com": "Strava",
  "wikiloc.com": "Wikiloc",
};

/**
 * A hike's own trail link as its row reads it: named as the list's is, by its owner or off
 * its address (Ryan, 2026-12-22: "extract a name for the link like we do in the header",
 * after a day of the site's name alone), and by its site where the address holds no name.
 */
export function parseHikeLink(rawUrl: string | null | undefined, rawLabel?: string | null): TrailLink | null {
  return parseTrailLink(rawUrl, rawLabel, (host) => SITE_NAMES[host] ?? host);
}

// ---- a trip's hikes, each with a page of its own ----
// Here and not beside the day's other readers (tripDay.ts): the list's head asks, on the
// editor's first load, and that module brings the whole of the trip's arithmetic with it.

/** Whether a day's hike has a trail page of its own (DayEntry.trailUrl): a day that names
 *  the trail it walks is a day that walks, before it has a distance; a rest day isn't. */
export const linksTrail = (d: Pick<TripDay, "entries" | "rest"> | null | undefined): boolean =>
  !d?.rest && !!d?.entries?.some((e) => e.kind === DAY_WALK && e.trailUrl);

/** What two links to one page share. An AllTrails share adds who sent it to the address
 *  ("?u=i&sh=…"), which is no part of the page; elsewhere a query can be what names it. */
function trailPage(href: string): string {
  const url = safeUrl(href);
  if (!url) return href;
  const host = displayHost(url);
  return (host + url.pathname).replace(/\/$/, "") + (host === "alltrails.com" ? "" : url.search + url.hash);
}

/** How many trails the hikes of the days a trip shows link to, two days on one page counted once. From two
 *  up, the list's head says how many rather than naming one link as if it were the trip
 *  (Ryan, 2026-12-21: "the truth of a multi-day trip changes with multiple links"). */
export const trailCount = (list: Partial<Pick<ListMeta, "startDate" | "endDate"> & Pick<ListData, "days">>): number =>
  new Set(shownDays(list).filter(linksTrail).flatMap((d) => d.entries!.flatMap((e) => (e.kind === DAY_WALK && e.trailUrl ? trailPage(e.trailUrl) : [])))).size;
