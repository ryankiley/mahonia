// A route file's XML, read on the SERVER, which has no DOMParser: the connector's gpx_url
// (routeLink.ts) hands shared/gpx.ts's readers what this returns in place of a browser
// Document. It is not a DOM. It is the six things those readers touch
// (getElementsByTagName("*"), localName, children, parentElement, textContent,
// getAttribute; ReadXml in shared/gpx.ts names them), over a tree read in one pass.
//
// Written here rather than taken from a package for the reason gpx.ts gives for having no
// XML dependency, and fit.ts and zipMember for reading their binaries by hand: a route
// file is a small, plain dialect, and the whole of it fits in a page that can be read.
// gpx.test.ts reads every file it holds with this and with a real DOMParser and holds the
// readers to the same answer from both; tests/xmlTree.test.ts has the rest.
//
// What it refuses is what a browser refuses, near enough that a file one reads the other
// reads: a tag left open or closed out of turn, a second root, text outside the root, an
// attribute without its quotes. What it doesn't do is what a route file never needs: no
// namespace resolution (localName is the name after its prefix, which is all the readers
// ask), no DTD (a DOCTYPE is passed over, so no entity of the file's own is ever expanded),
// and no entities beyond XML's five and the numeric ones.

/** Deeper than any route file nests (a KML's folders inside folders run to a dozen), and
 *  shallow enough that the walks below can recurse without a stack to spare. */
const MAX_DEPTH = 256;

/** More elements than a route file of the size the import takes can hold: ten megabytes of
 *  track points, each with its height and its time, is some 250,000. The ceiling is on
 *  memory, which the byte limit alone doesn't bound: an element is several objects here
 *  whatever it holds, so ten megabytes of `<a/>` is two and a half million of them and
 *  over a gigabyte, in a function that has two. A file past it reads as no XML at all. */
export const MAX_ELEMENTS = 500_000;

/** The reading a tree allows (Meter), as multiples of its own size. gpx.test.ts's files,
 *  every dialect the import reads, come to under three walks an element and under one
 *  read a character. */
const WALKS_PER_ELEMENT = 12;
const READS_PER_CHARACTER = 4;

/**
 * How much reading a tree may be asked for, counted across every element of it: elements
 * walked by getElementsByTagName, and characters handed out as textContent. Both walk a
 * whole subtree per call, and the readers call them on an element and again on the elements
 * inside it wherever a file nests one of a kind in another (a <LineString> in a
 * <LineString>'s coordinates, a route point in a route point). No route file does; one
 * written to, 250 deep and under a kilobyte zipped, had the readers hand out the same text
 * 250 times over and took the process down. A real file's readers walk each element a few
 * times and read each run of text once, so the allowance is that several times over, and
 * a tree asked for more throws: the file reads as no route.
 */
interface Meter {
  walked: number;
  maxWalked: number;
  read: number;
  maxRead: number;
}
const spend = (meter: Meter, walked: number, read: number) => {
  meter.walked += walked;
  meter.read += read;
  if (meter.walked > meter.maxWalked || meter.read > meter.maxRead) throw new Error("xml: more reading than a route file takes");
};

class XmlElement {
  readonly children: XmlElement[] = [];
  /** text and elements in document order, for textContent */
  readonly nodes: (XmlElement | string)[] = [];

  constructor(
    readonly tagName: string,
    private readonly attrs: Map<string, string>,
    readonly parentElement: XmlElement | null,
    private readonly meter: Meter,
  ) {}

  get localName(): string {
    return this.tagName.slice(this.tagName.indexOf(":") + 1);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  get textContent(): string {
    const out = this.text();
    spend(this.meter, 0, out.length);
    return out;
  }

  private text(): string {
    let out = "";
    for (const n of this.nodes) out += typeof n === "string" ? n : n.text();
    return out;
  }

  /** every element below this one, in document order, or those with this tag name */
  getElementsByTagName(name: string): XmlElement[] {
    const out: XmlElement[] = [];
    let walked = 0;
    const walk = (el: XmlElement) => {
      // spent as it goes, a subtree at a time, so a walk that is over stops there
      if ((walked += el.children.length) > 10_000) {
        spend(this.meter, walked, 0);
        walked = 0;
      }
      for (const c of el.children) {
        if (name === "*" || c.tagName === name) out.push(c);
        walk(c);
      }
    };
    walk(this);
    spend(this.meter, walked, 0);
    return out;
  }
}

const ENTITY = /&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/g;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(ENTITY, (whole, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (name) return NAMED[name]!;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const isSpace = (c: string) => c === " " || c === "\n" || c === "\t" || c === "\r";
const ends = (c: string) => isSpace(c) || c === "/" || c === ">" || c === "=";

/**
 * A route file's text as a document the readers in shared/gpx.ts take, or null when it
 * isn't well-formed XML with one root. Linear in the text: every scan moves forward with
 * indexOf or a character at a time, and nothing backtracks.
 */
export function readXmlTree(text: string): Document | null {
  // unbounded while the tree is built, which reads nothing; set once its size is known
  const meter: Meter = { walked: 0, maxWalked: Infinity, read: 0, maxRead: Infinity };
  const doc = new XmlElement("#document", new Map(), null, meter);
  const open: XmlElement[] = [doc];
  let pos = 0;
  let made = 0;
  const n = text.length;
  while (pos < n) {
    const lt = text.indexOf("<", pos);
    const run = text.slice(pos, lt < 0 ? n : lt);
    if (run) {
      const at = open.at(-1)!;
      // outside the root, only space: a stray word there is a file a browser refuses
      if (at === doc) {
        if (run.trim()) return null;
      } else at.nodes.push(decode(run));
    }
    if (lt < 0) break;
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      if (end < 0) return null;
      pos = end + 3;
    } else if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt + 9);
      if (end < 0 || open.length < 2) return null;
      open.at(-1)!.nodes.push(text.slice(lt + 9, end));
      pos = end + 3;
    } else if (text.startsWith("<?", lt)) {
      const end = text.indexOf("?>", lt + 2);
      if (end < 0) return null;
      pos = end + 2;
    } else if (text.startsWith("<!", lt)) {
      // a DOCTYPE, passed over whole, internal subset and all
      if (open.length > 1 || doc.children.length) return null;
      const bracket = text.indexOf("[", lt);
      const close = text.indexOf(">", lt);
      if (close < 0) return null;
      const end = bracket >= 0 && bracket < close ? text.indexOf("]", bracket) : close;
      const gt = end < 0 ? -1 : text.indexOf(">", end);
      if (gt < 0) return null;
      pos = gt + 1;
    } else if (text[lt + 1] === "/") {
      const end = text.indexOf(">", lt + 2);
      if (end < 0) return null;
      const name = text.slice(lt + 2, end).trim();
      const at = open.at(-1)!;
      if (at === doc || at.tagName !== name) return null;
      open.pop();
      pos = end + 1;
    } else {
      const tag = startTag(text, lt + 1);
      if (!tag) return null;
      const parent = open.at(-1)!;
      // one root
      if (parent === doc && doc.children.length) return null;
      if (++made > MAX_ELEMENTS) return null;
      const el = new XmlElement(tag.name, tag.attrs, parent === doc ? null : parent, meter);
      parent.children.push(el);
      parent.nodes.push(el);
      if (!tag.closed) {
        if (open.length > MAX_DEPTH) return null;
        open.push(el);
      }
      pos = tag.end;
    }
  }
  if (open.length > 1 || !doc.children.length) return null;
  meter.maxWalked = WALKS_PER_ELEMENT * made + 100_000;
  meter.maxRead = READS_PER_CHARACTER * n + 100_000;
  return doc as unknown as Document;
}

/** a start tag from just after its `<`: its name, attributes, whether it closes itself,
 *  and where it ends; null when it isn't one */
function startTag(text: string, from: number): { name: string; attrs: Map<string, string>; closed: boolean; end: number } | null {
  let i = from;
  while (i < text.length && !ends(text[i]!)) i++;
  const name = text.slice(from, i);
  if (!name) return null;
  const attrs = new Map<string, string>();
  for (;;) {
    while (i < text.length && isSpace(text[i]!)) i++;
    if (i >= text.length) return null;
    if (text[i] === ">") return { name, attrs, closed: false, end: i + 1 };
    if (text.startsWith("/>", i)) return { name, attrs, closed: true, end: i + 2 };
    const at = i;
    while (i < text.length && !ends(text[i]!)) i++;
    const key = text.slice(at, i);
    while (i < text.length && isSpace(text[i]!)) i++;
    if (!key || text[i] !== "=") return null;
    i++;
    while (i < text.length && isSpace(text[i]!)) i++;
    const quote = text[i];
    if (quote !== '"' && quote !== "'") return null;
    const close = text.indexOf(quote, i + 1);
    if (close < 0) return null;
    // the first of a repeated attribute stands; a browser refuses the file, and nothing
    // a route reader asks for is ever written twice
    if (!attrs.has(key)) attrs.set(key, decode(text.slice(i + 1, close)));
    i = close + 1;
    // attributes are separated by space: `a="1"b="2"` is not a tag
    if (i < text.length && !isSpace(text[i]!) && text[i] !== ">" && text[i] !== "/") return null;
  }
}
