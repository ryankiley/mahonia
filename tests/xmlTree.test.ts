import { describe, expect, it } from "vitest";
import { readRouteFile } from "../shared/gpx";
import { MAX_ELEMENTS, readXmlTree } from "../server/utils/xmlTree";

// The server's reader for a route file's XML (the connector's gpx_url). gpx.test.ts reads
// every one of its files with this and with a real DOMParser and holds the two to the same
// track and pins; this is the rest: what real exports carry that those files don't, and
// what has to be refused.

const read = async (text: string) => {
  const out = await readRouteFile(new Blob([text]), readXmlTree);
  if (out === "too-big") throw new Error("read as too big");
  return out;
};
const TRACK = `<trk><trkseg><trkpt lat="45.80" lon="6.8"><ele>1000</ele></trkpt><trkpt lat="45.81" lon="6.8"><ele>1100</ele></trkpt></trkseg></trk>`;
const gpx = (head: string) => `<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1">${head}${TRACK}</gpx>`;

describe("readXmlTree", () => {
  it("reads a name in CDATA, as AllTrails writes one, and the entities XML has", async () => {
    expect((await read(gpx("<metadata><name><![CDATA[Tour du Mont Blanc <TMB>]]></name></metadata>"))).name).toBe("Tour du Mont Blanc <TMB>");
    expect((await read(gpx("<metadata><name>Col de la Seigne &amp; Elisabetta &#8211; Rifugio &#xE9;</name></metadata>"))).name).toBe("Col de la Seigne & Elisabetta – Rifugio é");
  });

  it("passes over a declaration, comments, a processing instruction and a DOCTYPE", async () => {
    const file = `﻿<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE gpx [ <!ENTITY big "lots"> ]>
<!-- exported by something -->
<?xml-stylesheet href="x.xsl"?>
${gpx("<metadata><name>Plain</name></metadata>")}
<!-- trailing comment -->`;
    const out = await read(file);
    expect(out.points).toHaveLength(2);
    expect(out.name).toBe("Plain");
  });

  it("reads attributes in either quote and with space around the equals sign", async () => {
    const tree = readXmlTree(`<gpx><trk><trkseg><trkpt lat = '45.8' lon="6.8"/><trkpt lat="45.81"  lon='6.8' /></trkseg></trk></gpx>`)!;
    const points = [...tree.getElementsByTagName("*")].filter((e) => e.localName === "trkpt");
    expect(points.map((p) => [p.getAttribute("lat"), p.getAttribute("lon")])).toEqual([["45.8", "6.8"], ["45.81", "6.8"]]);
  });

  it("names an element by what follows its prefix, and knows its parent and its children", () => {
    const tree = readXmlTree(`<kml xmlns:gx="http://www.google.com/kml/ext/2.2"><gx:Track><gx:coord>6.8 45.8 1000</gx:coord><when>x</when></gx:Track></kml>`)!;
    const [root, track, coord] = [...tree.getElementsByTagName("*")];
    expect([root!.localName, track!.localName, coord!.localName]).toEqual(["kml", "Track", "coord"]);
    expect(coord!.parentElement).toBe(track);
    expect([...track!.children].map((c) => c.localName)).toEqual(["coord", "when"]);
    expect(root!.parentElement).toBeNull();
    expect(track!.textContent).toBe("6.8 45.8 1000x");
  });

  it.each([
    ["text that isn't XML", "lat,lon\n45.8,6.8"],
    ["an HTML page with a tag left open", "<!doctype html><html><body><p>Download<br></p></body></html>"],
    ["a tag closed out of turn", "<gpx><trk></gpx></trk>"],
    ["a tag never closed", "<gpx><trk>"],
    ["two roots", "<gpx/><gpx/>"],
    ["text after the root", "<gpx/>trailing"],
    ["an attribute without quotes", "<gpx><trkpt lat=45.8 lon=6.8/></gpx>"],
    ["attributes run together", `<gpx><trkpt lat="45.8"lon="6.8"/></gpx>`],
    ["a CDATA section never closed", "<gpx><name><![CDATA[x</name></gpx>"],
    ["a comment never closed", "<gpx><!-- x</gpx>"],
    ["nothing", ""],
  ])("refuses %s", (_, text) => {
    expect(readXmlTree(text)).toBeNull();
  });

  it("refuses nesting no route file has, rather than walk it", () => {
    expect(readXmlTree(`${"<a>".repeat(300)}${"</a>".repeat(300)}`)).toBeNull();
    expect(readXmlTree(`${"<a>".repeat(100)}${"</a>".repeat(100)}`)).not.toBeNull();
  });

  // an element is several objects whatever it holds, so the byte limit alone lets ten
  // megabytes of empty tags through as over a gigabyte of tree
  it("refuses more elements than a route file of the import's size can hold", () => {
    const filled = (n: number) => `<gpx>${"<a/>".repeat(n - 1)}</gpx>`;
    expect(readXmlTree(filled(MAX_ELEMENTS))).not.toBeNull();
    expect(readXmlTree(filled(MAX_ELEMENTS + 1))).toBeNull();
  });

  // The readers ask an element for its text or its descendants, and again for each element
  // of the same kind inside it. No route file nests one in another; a file written to,
  // 250 deep and under a kilobyte zipped, had the same text read 250 times over and took
  // the process down.
  it.each([
    ["GeoRSS lines", (fill: string) => `<feed>${"<line>".repeat(250)}${fill}${"</line>".repeat(250)}</feed>`, "1 2 "],
    ["KML line strings", (fill: string) => `<kml>${"<LineString><coordinates>".repeat(120)}${fill}${"</coordinates></LineString>".repeat(120)}</kml>`, "1,1 "],
    ["GPX route points", (fill: string) => `<gpx><rte>${'<rtept lat="1" lon="1">'.repeat(250)}${fill}${"</rtept>".repeat(250)}</rte></gpx>`, '<rpt lat="1" lon="1"/>'],
    ["GPX track points over empty tags", (fill: string) => `<gpx><trk>${'<trkpt lat="1" lon="1">'.repeat(250)}${fill}${"</trkpt>".repeat(250)}</trk></gpx>`, "<a/>"],
  ])("refuses %s nested in each other, without reading them once for each", async (_, wrap, unit) => {
    const started = performance.now();
    await expect(read(wrap(unit.repeat(Math.floor(400_000 / unit.length))))).rejects.toThrow();
    // generous, for a loaded machine: read once for each, these take seconds to minutes
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("refuses a file that reads as more points than a file its size can hold", async () => {
    // three lines inside each other is within what a tree lets be read, and three times
    // 750,000 points is past what any file's bytes could hold
    const file = `<kml>${"<LineString><coordinates>".repeat(3)}${"1,1 ".repeat(750_000)}${"</coordinates></LineString>".repeat(3)}</kml>`;
    await expect(read(file)).rejects.toThrow(/more points/);
  });

  it("reads a long track in one pass", async () => {
    const points = Array.from({ length: 100_000 }, (_, i) => `<trkpt lat="${(45 + i * 1e-5).toFixed(5)}" lon="6.8"><ele>${1000 + (i % 50)}</ele><time>2026-07-04T08:00:00Z</time></trkpt>`).join("\n");
    const file = `<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${points}</trkseg></trk></gpx>`;
    const started = performance.now();
    const out = await read(file);
    expect(out.points).toHaveLength(100_000);
    // generous, for a loaded machine: a backtracking scan would take minutes
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
