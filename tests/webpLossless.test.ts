// The server's own WebP decoder (server/utils/webpLossless), against what Chrome encoded.
import { describe, expect, it } from "vitest";
import { decodeWebpLossless } from "../server/utils/webpLossless";
import { COLORS, PALETTE, SLOPE_TILE, webpOf } from "./helpers/webp";

const read = (chunk: string, before?: Uint8Array) => decodeWebpLossless(webpOf(chunk, before).buffer as ArrayBuffer);
const pixels = (w: number, h: number, f: (x: number, y: number) => number[]) =>
  Array.from({ length: w * h }, (_, i) => [...f(i % w, Math.floor(i / w)).map((v) => v & 255), 255]).flat();

describe("a lossless WebP", () => {
  it("is the pixels it was made from, colours and slopes", () => {
    const img = read(COLORS);
    expect([img.width, img.height]).toEqual([24, 16]);
    expect(Array.from(img.data)).toEqual(pixels(24, 16, (x, y) => [x * 5 + y, y * 6, (x * y) >> 2]));
  });

  it("is them from a palette too, several to a byte", () => {
    const four = [[10, 20, 30], [200, 100, 50], [0, 255, 128], [90, 90, 90]];
    expect(Array.from(read(PALETTE).data)).toEqual(pixels(21, 9, (x, y) => four[((x * y + x) % 3) + (y > 6 ? 1 : 0)]!));
  });

  it("is a whole elevation tile, the chunks before its pixels passed over", () => {
    // a chunk of an odd length, padded to even
    const img = read(SLOPE_TILE, Uint8Array.from([..."ICCP"].map((c) => c.charCodeAt(0)).concat(3, 0, 0, 0, 1, 2, 3, 0)));
    const height = (row: number) => img.data[row * 512 * 4]! * 256 + img.data[row * 512 * 4 + 1]! - 32768;
    expect([height(0), height(300), height(511)]).toEqual([1511, 1211, 1000]);
  });

  it("is refused when it isn't one, or stops part-way", () => {
    const whole = webpOf(COLORS);
    expect(() => decodeWebpLossless(new TextEncoder().encode("<!doctype html><html></html>").buffer as ArrayBuffer)).toThrow();
    expect(() => decodeWebpLossless(whole.slice(0, 90).buffer as ArrayBuffer)).toThrow();
  });
});
