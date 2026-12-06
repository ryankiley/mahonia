import { describe, expect, it } from "vitest";
import { phoneParts } from "../app/utils/phoneLinks";

/** the numbers a note links, as [as typed, its href] */
const links = (text: string) => phoneParts(text).flatMap((p) => (p.tel ? [[p.text, p.tel]] : []));

describe("phoneParts", () => {
  it("links a number written the international way, dialling its digits", () => {
    expect(links("Taxi +33 6 12 34 56 78, text don't call")).toEqual([["+33 6 12 34 56 78", "tel:+33612345678"]]);
    expect(links("+41 27 783 11 22")).toEqual([["+41 27 783 11 22", "tel:+41277831122"]]);
    expect(links("Rifugio +39 0165 869055")).toEqual([["+39 0165 869055", "tel:+390165869055"]]);
    expect(links("+1 (555) 123-4567")).toEqual([["+1 (555) 123-4567", "tel:+15551234567"]]);
  });

  it("drops the (0) a number written for both home and abroad carries", () => {
    expect(links("+44 (0)20 7946 0958")).toEqual([["+44 (0)20 7946 0958", "tel:+442079460958"]]);
  });

  it("links a national number written in groups", () => {
    expect(links("06 12 34 56 78")).toEqual([["06 12 34 56 78", "tel:0612345678"]]);
    expect(links("06.12.34.56.78")).toEqual([["06.12.34.56.78", "tel:0612345678"]]);
    expect(links("(555) 123-4567")).toEqual([["(555) 123-4567", "tel:5551234567"]]);
    expect(links("555-123-4567")).toEqual([["555-123-4567", "tel:5551234567"]]);
    expect(links("0165 869055")).toEqual([["0165 869055", "tel:0165869055"]]);
  });

  it("keeps the text around a number as it was, line breaks and all", () => {
    expect(phoneParts("Shuttle 4:30 PM, won't wait\nCall 027 783 11 22.")).toEqual([
      { text: "Shuttle 4:30 PM, won't wait\nCall " },
      { text: "027 783 11 22", tel: "tel:0277831122" },
      { text: "." },
    ]);
    expect(phoneParts("Hotel (tel +33 4 50 54 40 06)").map((p) => p.text)).toEqual(["Hotel (tel ", "+33 4 50 54 40 06", ")"]);
  });

  it("links each of two numbers, and ends one at a line break or a dash", () => {
    expect(links("Desk +33 4 50 54 40 06 or mobile +33 6 12 34 56 78")).toEqual([
      ["+33 4 50 54 40 06", "tel:+33450544006"],
      ["+33 6 12 34 56 78", "tel:+33612345678"],
    ]);
    expect(links("+33 6 12 34 56 78\n06 12")).toEqual([["+33 6 12 34 56 78", "tel:+33612345678"]]);
    expect(links("Taxi 06 12 34 56 78 - 8:00 sharp")).toEqual([["06 12 34 56 78", "tel:0612345678"]]);
  });

  // how each place writes its own numbers, at home and from abroad
  it.each([
    ["US, toll-free", "1-800-555-0199", "tel:18005550199"],
    ["US, dotted", "555.123.4567", "tel:5551234567"],
    ["UK mobile", "07700 900123", "tel:07700900123"],
    ["UK mobile, abroad", "+44 7700 900123", "tel:+447700900123"],
    ["Germany", "030 12345678", "tel:03012345678"],
    ["Germany, slashed", "0170/1234567", "tel:01701234567"],
    ["Germany, slash spaced", "030 / 1234567", "tel:0301234567"],
    ["Germany, abroad with (0)", "+49 (0)30 12345678", "tel:+493012345678"],
    ["Austria", "0664 1234567", "tel:06641234567"],
    ["Spain", "912 345 678", "tel:912345678"],
    ["Netherlands mobile", "06-12345678", "tel:0612345678"],
    ["Switzerland, dialled from Europe", "0041 27 783 11 22", "tel:0041277831122"],
    ["Japan", "03-1234-5678", "tel:0312345678"],
    ["Japan, abroad", "+81 3-1234-5678", "tel:+81312345678"],
    ["Korea", "010-1234-5678", "tel:01012345678"],
    ["China mobile", "138 0013 8000", "tel:13800138000"],
    ["India mobile", "98765 43210", "tel:9876543210"],
    ["Australia", "(02) 9876 5432", "tel:0298765432"],
    ["Australia mobile", "0412 345 678", "tel:0412345678"],
    ["Brazil", "(11) 91234-5678", "tel:11912345678"],
    ["Nepal", "01-4123456", "tel:014123456"],
    ["Thailand", "02-123-4567", "tel:021234567"],
  ])("links a number as %s writes it", (_where, number, tel) => {
    expect(links(`Call ${number} on arrival`)).toEqual([[number, tel]]);
  });

  it("reads digits in other scripts, and keeps them as typed", () => {
    // full-width, from a Japanese keyboard
    expect(links("０３－１２３４－５６７８")).toEqual([["０３－１２３４－５６７８", "tel:0312345678"]]);
    // Devanagari, Nepal
    expect(links("होटल ०१-४१२३४५६")).toEqual([["०१-४१२३४५६", "tel:014123456"]]);
    // Arabic-Indic, abroad
    expect(links("+٩٧١ ٤ ١٢٣ ٤٥٦٧")).toEqual([["+٩٧١ ٤ ١٢٣ ٤٥٦٧", "tel:+97141234567"]]);
  });

  it("finds a number touching the words of a script that doesn't space them", () => {
    expect(links("電話03-1234-5678まで")).toEqual([["03-1234-5678", "tel:0312345678"]]);
    expect(links("โทร02-123-4567")).toEqual([["02-123-4567", "tel:021234567"]]);
    expect(links("전화010-1234-5678")).toEqual([["010-1234-5678", "tel:01012345678"]]);
  });

  it("links an international number right after a label's mark", () => {
    expect(links("Tel.+33 6 12 34 56 78")).toEqual([["+33 6 12 34 56 78", "tel:+33612345678"]]);
    expect(links("WhatsApp/+41 79 123 45 67")).toEqual([["+41 79 123 45 67", "tel:+41791234567"]]);
  });

  it("leaves a note with no number as one plain part", () => {
    expect(phoneParts("Bags out by 8:00 AM")).toEqual([{ text: "Bags out by 8:00 AM" }]);
    expect(phoneParts("")).toEqual([]);
  });

  // what a trip's notes are full of, and none of it a number to call
  it.each([
    "Shuttle at 16:30, taxi between 8:00 and 8:20",
    "Fenêtre d'Arpette: 15 km, +1,326 m",
    "Booking BOK00115502",
    "Booking 00115502",
    "4–15 July 2027",
    "Arrive 2027-07-04",
    "Arrive 04.07.2027",
    "Pin at 45.807812, 6.726631",
    "Pin at 45.80781 6.72663",
    "Arrive 04/07/2027",
    "The 2027–2028 season",
    "Ref TMB-123-456-789",
    "Between 1500 2200 m",
    "14.2 km, 1,871 m down, lunches €10 a day",
    "Between 1500-2200 m",
    "Room 12, 3 nights",
    "Ref 123 456",
  ])("links nothing in %j", (text) => {
    expect(links(text)).toEqual([]);
  });
});
