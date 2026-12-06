// The phone numbers in a trip's notes, made tappable (Ryan, 2026-12-06: "just
// tap-to-call"). A number lives in the note it was typed into, "Taxi +33 6 12 34 56 78,
// text don't call", with no field of its own: Mahonia weighs gear and plans the walking,
// and a contact field was judged a step toward a travel planner it isn't. So this only
// reads: it splits a note into its plain runs and its numbers, and a number's part carries
// the tel: link that dials it. The note is stored and shown as typed.
//
// Numbers are written differently in every country (Ryan: "make sure we handle multiple
// locale phone numbers"), and a trip's notes are full of figures that are not numbers to
// call (times, dates, climbs, coordinates, booking refs), so a number has to look like one:
//   - written the international way, a + and 8 to 15 digits: "+41 27 783 11 22",
//     "+44 (0)20 7946 0958", "+81 3-1234-5678"; or
//   - a national number written in groups of digits, split by spaces, dots, hyphens or a
//     slash, with the area code perhaps in brackets: three or more groups ("06 12 34 56
//     78", "(02) 9876 5432", "03-1234-5678", "138 0013 8000"), or two where the first
//     starts with the trunk 0 ("0165 869055", "030/12345678") or both are long ("98765
//     43210").
// An unbroken run of digits is a booking ref as often as a number, so it stays text.
// Digits in any script count (full-width from a Japanese keyboard, Devanagari, Arabic-
// Indic), and a number may touch the words around it in a script that doesn't space
// them (電話03-1234-5678まで); in one that does, a number run into a word is a code.

export interface NotePart {
  text: string;
  /** the link that dials it, on a number's part only */
  tel?: string;
}

// Each character a number can be written with that has a plain ASCII twin, folded to it
// ONE code unit for one, so a match's place in the folded copy is its place in the note:
// full-width forms and the ideographic space from CJK keyboards, the typographic hyphens
// and dashes, and the spaces that don't break.
const FOLDS: Record<string, string> = {
  // full-width plus, hyphen, full stop, slash, brackets; the ideographic space
  "\uFF0B": "+", "\uFF0D": "-", "\uFF0E": ".", "\uFF0F": "/", "\uFF08": "(", "\uFF09": ")", "\u3000": " ",
  // hyphen, non-breaking hyphen, figure dash, en dash, minus
  "\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2013": "-", "\u2212": "-",
  // no-break, thin and narrow no-break spaces
  "\u00A0": " ", "\u2009": " ", "\u202F": " ",
};
const FOLDABLE = /[\uFF0B\uFF0D\uFF0E\uFF0F\uFF08\uFF09\u3000\u2010-\u2013\u2212\u00A0\u2009\u202F]/g;
/** a decimal digit in another script, one code unit (BMP) */
const OTHER_DIGIT = /(?![0-9])\p{Nd}/u;
const OTHER_DIGITS = /(?![0-9])\p{Nd}/gu;

/** Its value: Unicode encodes every script's digits 0 to 9 in a run of their own, so a
 *  digit's value is how far it sits from where its run starts. */
function digitValue(c: string): string {
  const cp = c.codePointAt(0)!;
  let zero = cp;
  while (zero > 0 && OTHER_DIGIT.test(String.fromCodePoint(zero - 1))) zero--;
  return String((cp - zero) % 10);
}

/** The note as plain ASCII where a number could be written, the same length. */
function fold(text: string): string {
  // only digits of one code unit: an astral one (mathematical bold digits) would change
  // the length, and nobody writes a phone number in them
  return text
    .replace(FOLDABLE, (c) => FOLDS[c]!)
    .replace(OTHER_DIGITS, (c) => (c.length === 1 ? digitValue(c) : c));
}

// A run of digit groups, each split from the next by one space, dot or hyphen, a slash
// with or without spaces, or an area code in brackets. Separators are single, so a dash
// set between a number and a time ("06 12 34 56 78 - 8:00") ends the number.
const NUMBER = /\+?(?:\(\d+\)[ .-]?)?\d+(?:(?:[ .-]| ?\/ ?| ?\(\d+\)[ .-]?)\d+)*/g;
const DATE = /^(?:\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4})$/;
const DECIMAL = /^\d+\.\d+$/;
/** scripts written without spaces between words, where a number touches its words */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** a letter of a script that spaces its words, or a digit: a number run into one is a
 *  code ("BOK00115502"), not a number */
const binds = (c: string | undefined) => !!c && (/[\p{N}+]/u.test(c) || (/\p{L}/u.test(c) && !UNSPACED.test(c)));
/** a code's own joiner: "TMB-123-456-789" is a ref, its digits joined to its letters */
const JOINER = /[-./_]/;

/** The link that dials `run` (folded), or null when it doesn't read as a phone number. */
function telOf(run: string): string | null {
  const intl = run.startsWith("+");
  // "+44 (0)20": the (0) is dialled at home and dropped from abroad
  const digits = (intl ? run.replace(/\(0\)/g, "") : run).replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  if (intl) return `tel:+${digits}`;
  if (DATE.test(run) || DECIMAL.test(run)) return null;
  // the marks between groups, brackets aside; a number split by dots is split by dots
  // throughout ("555.123.4567"), where "45.80781 6.72663" is a pair of coordinates
  const seps: string[] = run.match(/[^\d()]+/g) ?? [];
  if (seps.includes(".") && seps.some((s) => s !== ".")) return null;
  const groups = run.split(/\D+/).filter(Boolean);
  if (groups.length >= 3) return `tel:${digits}`;
  if (groups.length !== 2) return null;
  const [a, b] = groups as [string, string];
  if (a.startsWith("0")) return `tel:${digits}`;
  // "98765 43210": two long groups, past the length of a year range ("2027-2028")
  return !seps.includes(".") && a.length >= 4 && b.length >= 4 && digits.length >= 9 ? `tel:${digits}` : null;
}

/** A note as its plain runs and its phone numbers, in order; "" is no parts. */
export function phoneParts(text: string): NotePart[] {
  const folded = fold(text);
  const parts: NotePart[] = [];
  let at = 0;
  for (const m of folded.matchAll(NUMBER)) {
    const start = m.index!;
    const end = start + m[0].length;
    const before = folded[start - 1];
    const after = folded[end];
    if (binds(before) || binds(after)) continue;
    // a code carries no +, so "Tel.+33 …" and "WhatsApp/+41 …" are still numbers
    if (!m[0].startsWith("+")) {
      if (before && JOINER.test(before) && binds(folded[start - 2])) continue;
      if (after && JOINER.test(after) && binds(folded[end + 1])) continue;
    }
    const tel = telOf(m[0]);
    if (!tel) continue;
    if (start > at) parts.push({ text: text.slice(at, start) });
    parts.push({ text: text.slice(start, end), tel });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}
