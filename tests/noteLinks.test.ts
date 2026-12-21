import { describe, expect, it } from "vitest";
import { noteParts, webParts } from "../app/utils/noteLinks";

/** the addresses a note links, as [as typed, its href] */
const links = (text: string) => webParts(text).flatMap((p) => (p.href ? [[p.text, p.href]] : []));

describe("webParts", () => {
  it("links an address written with its scheme", () => {
    expect(links("Book at https://www.refugedumiage.com/en")).toEqual([
      ["https://www.refugedumiage.com/en", "https://www.refugedumiage.com/en"],
    ]);
    expect(links("Timetable http://bus.example.ch/line-2?day=sat#times")).toEqual([
      ["http://bus.example.ch/line-2?day=sat#times", "http://bus.example.ch/line-2?day=sat#times"],
    ]);
    // a phone's keyboard capitalises the first letter
    expect(links("Https://refuges.info")).toEqual([["Https://refuges.info", "https://refuges.info/"]]);
  });

  it("links an address starting www., opening it over https", () => {
    expect(links("www.refuges.info has the huts")).toEqual([["www.refuges.info", "https://www.refuges.info/"]]);
    expect(links("Www.wta.org")).toEqual([["Www.wta.org", "https://www.wta.org/"]]);
  });

  it("links a bare address on a country's or a common ending", () => {
    expect(links("Booked on refugedumiage.com, pay at the hut")).toEqual([["refugedumiage.com", "https://refugedumiage.com/"]]);
    expect(links("sac-cas.ch/en/huts")).toEqual([["sac-cas.ch/en/huts", "https://sac-cas.ch/en/huts"]]);
    expect(links("Permit: recreation.gov")).toEqual([["recreation.gov", "https://recreation.gov/"]]);
    expect(links("doc.govt.nz")).toEqual([["doc.govt.nz", "https://doc.govt.nz/"]]);
    expect(links("bergfex.de and komoot.de")).toEqual([
      ["bergfex.de", "https://bergfex.de/"],
      ["komoot.de", "https://komoot.de/"],
    ]);
  });

  it("keeps the text around an address as it was", () => {
    expect(webParts("Shuttle 8:00\nTimes at www.sma.ch.")).toEqual([
      { text: "Shuttle 8:00\nTimes at " },
      { text: "www.sma.ch", href: "https://www.sma.ch/", host: "sma.ch" },
      { text: "." },
    ]);
    expect(webParts("")).toEqual([]);
    expect(webParts("No link here")).toEqual([{ text: "No link here" }]);
  });

  it("leaves the punctuation after an address out of it, but keeps a bracket it opened", () => {
    expect(links("(see https://wta.org/go-hiking)")).toEqual([["https://wta.org/go-hiking", "https://wta.org/go-hiking"]]);
    expect(links("Report: https://example.com/trip!")).toEqual([["https://example.com/trip", "https://example.com/trip"]]);
    expect(links("\"www.wta.org\",")).toEqual([["www.wta.org", "https://www.wta.org/"]]);
    expect(links("https://en.wikipedia.org/wiki/Tour_du_Mont_Blanc_(trail).")).toEqual([
      ["https://en.wikipedia.org/wiki/Tour_du_Mont_Blanc_(trail)", "https://en.wikipedia.org/wiki/Tour_du_Mont_Blanc_(trail)"],
    ]);
  });

  it("names an address by its site", () => {
    const host = (text: string) => webParts(text).find((p) => p.href)?.host;
    expect(host("https://www.refugedumiage.com/en/booking")).toBe("refugedumiage.com");
    expect(host("Www.WTA.org/go")).toBe("wta.org");
    expect(host("sac-cas.ch/en")).toBe("sac-cas.ch");
  });

  it("ends an address at CJK punctuation and links one touching CJK words", () => {
    expect(links("予約はrefuge.frで。")).toEqual([["refuge.fr", "https://refuge.fr/"]]);
    expect(links("詳細：https://example.jp/huts、電話も")).toEqual([["https://example.jp/huts", "https://example.jp/huts"]]);
  });

  it("leaves a sentence run into the next one as text", () => {
    expect(links("Long day.Then lunch")).toEqual([]);
    expect(links("Long day.then lunch")).toEqual([]);
    expect(links("Meet at the hut.it closes at 6")).toEqual([]);
    expect(links("lunch.at 2pm")).toEqual([]);
  });

  it("links a bare address on a word-like ending only with a path after it", () => {
    expect(links("alpenverein.at")).toEqual([]);
    expect(links("alpenverein.at/huts")).toEqual([["alpenverein.at/huts", "https://alpenverein.at/huts"]]);
    expect(links("www.alpenverein.at")).toEqual([["www.alpenverein.at", "https://www.alpenverein.at/"]]);
  });

  it("leaves figures, abbreviations and units as text", () => {
    for (const text of ["3.5km to camp", "Leave 10.30am", "e.g. the long way", "i.e. skip it", "U.S. side", "approx.2km", "v2.0 of the map"]) {
      expect(links(text), text).toEqual([]);
    }
  });

  it("leaves a mail address as text", () => {
    expect(links("info@refuge.fr")).toEqual([]);
    expect(links("Write to john.doe@gmail.com")).toEqual([]);
  });

  it("leaves an address run into a longer word as text", () => {
    expect(links("xhttps://example.com")).toEqual([]);
    expect(links("refuge.fr2")).toEqual([]);
    expect(links("some_site.com")).toEqual([]);
  });

  it("never links a scheme other than http or https", () => {
    expect(links("javascript:alert(1)")).toEqual([]);
    expect(links("data:text/html,hi")).toEqual([]);
    expect(links("ftp://files.example.com")).toEqual([]);
  });

  it("leaves www. with no lettered ending as text", () => {
    expect(links("www.refuges")).toEqual([]);
  });
});

describe("noteParts", () => {
  it("finds the addresses and the phone numbers, in order", () => {
    expect(noteParts("Refuge +33 4 50 93 22 91, book at refugedumiage.com")).toEqual([
      { text: "Refuge " },
      { text: "+33 4 50 93 22 91", tel: "tel:+33450932291" },
      { text: ", book at " },
      { text: "refugedumiage.com", href: "https://refugedumiage.com/", host: "refugedumiage.com" },
    ]);
  });

  it("never reads the digits in an address as a number to call", () => {
    expect(noteParts("https://example.com/trail 06 12 34 56 78").filter((p) => p.tel)).toEqual([
      { text: "06 12 34 56 78", tel: "tel:0612345678" },
    ]);
    expect(noteParts("https://example.com/call/0612345678/06-12-34-56-78").filter((p) => p.tel)).toEqual([]);
  });

  it("is the note as typed, end to end", () => {
    const note = "Taxi +41 27 783 11 22 (text first)\nTimes: www.sma.ch, or ask at the desk.";
    expect(noteParts(note).map((p) => p.text).join("")).toBe(note);
  });
});
