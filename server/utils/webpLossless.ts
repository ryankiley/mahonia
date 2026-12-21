/**
 * A lossless WebP's pixels (VP8L, the format Mapterhorn's elevation tiles are in), decoded here
 * because the server has no image decoder: the browser's worker uses its own, and resvg reads
 * no WebP. Follows the "WebP Lossless Bitstream Specification" (RFC 9649 §3): Huffman-coded
 * pixels with back references and a colour cache, then up to four transforms undone in reverse.
 *
 * Bounded by the image: a corrupt file throws or comes out wrong, and never reads or writes past
 * the pixels its header names, themselves capped at MAX_PIXELS.
 */
import type { Rgba } from "../../shared/trails/terrain";

const MAX_PIXELS = 1024 * 1024;
const BAD = "not a lossless WebP";
const BLACK = 0xff000000 | 0;
const LENGTH_ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/** The 120 shortest back references by place: up to 7 rows up, 7 right to 8 left, nearest first. */
const NEAR = Array.from({ length: 128 }, (_, i) => ({ x: (i % 16) - 7, y: i >> 4 }))
  .filter(({ x, y }) => y > 0 || x > 0)
  .sort((a, b) => a.x ** 2 + a.y ** 2 - b.x ** 2 - b.y ** 2 || b.y - a.y || b.x - a.x);

class Bits {
  private at = 0;
  constructor(private readonly bytes: Uint8Array) {}
  bit(): number {
    const byte = this.bytes[this.at >> 3];
    if (byte === undefined) throw new Error(BAD);
    return (byte >> (this.at++ & 7)) & 1;
  }
  read(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) v |= this.bit() << i;
    return v;
  }
}

/** A canonical Huffman code: how many symbols have each length, and the symbols in code order. */
class Code {
  private readonly counts = new Uint16Array(16);
  private readonly symbols: Uint16Array;
  constructor(lengths: Uint8Array) {
    for (const l of lengths) this.counts[l]!++;
    this.counts[0] = 0;
    const next = new Uint16Array(17);
    for (let l = 1; l < 16; l++) next[l + 1] = next[l]! + this.counts[l]!;
    this.symbols = new Uint16Array(next[16]!);
    lengths.forEach((l, s) => l && (this.symbols[next[l]!++] = s));
    if (!this.symbols.length) this.symbols = new Uint16Array(1);
  }
  next(bits: Bits): number {
    // a code of one symbol takes no bits
    if (this.symbols.length === 1) return this.symbols[0]!;
    let code = 0;
    let first = 0;
    let index = 0;
    for (let l = 1; l < 16; l++) {
      code |= bits.bit();
      const n = this.counts[l]!;
      if (code - first < n) return this.symbols[index + code - first]!;
      index += n;
      first = (first + n) << 1;
      code <<= 1;
    }
    throw new Error(BAD);
  }
}

function readCode(bits: Bits, size: number): Code {
  const lengths = new Uint8Array(size);
  if (bits.bit()) {
    const two = bits.bit();
    const wide = bits.bit();
    lengths[bits.read(wide ? 8 : 1)] = 1;
    if (two) lengths[bits.read(8)] = 1;
    return new Code(lengths);
  }
  const lengthLengths = new Uint8Array(19);
  const n = bits.read(4) + 4;
  for (let i = 0; i < n; i++) lengthLengths[LENGTH_ORDER[i]!] = bits.read(3);
  const lengthCode = new Code(lengthLengths);
  let left = bits.bit() ? 2 + bits.read(2 + 2 * bits.read(3)) : size;
  let last = 8;
  for (let s = 0; s < size && left-- > 0; ) {
    const l = lengthCode.next(bits);
    if (l < 16) {
      lengths[s++] = l;
      if (l) last = l;
      continue;
    }
    const run = l === 16 ? bits.read(2) + 3 : l === 17 ? bits.read(3) + 3 : bits.read(7) + 11;
    if (l === 16) lengths.fill(last, s, s + run);
    s += run;
  }
  return new Code(lengths);
}

/** A back reference's length or distance, from its prefix symbol and the bits after it. */
function extended(bits: Bits, symbol: number): number {
  if (symbol < 4) return symbol + 1;
  const extra = (symbol - 2) >> 1;
  return ((2 + (symbol & 1)) << extra) + bits.read(extra) + 1;
}

/** how many blocks of 2^b pixels cover n of them */
const blocks = (n: number, b: number) => (n + (1 << b) - 1) >> b;
/** which block the i-th pixel of a picture `w` wide is in, `across` of them to a row */
const blockAt = (i: number, w: number, b: number, across: number) => (Math.floor(i / w) >> b) * across + ((i % w) >> b);

/** One entropy-coded image, ARGB: the picture itself (`whole`), or a transform's own data. */
function readImage(bits: Bits, w: number, h: number, whole = false): Int32Array {
  const cacheBits = bits.bit() ? bits.read(4) : 0;
  if (cacheBits > 11) throw new Error(BAD);
  const cache = new Int32Array(cacheBits ? 1 << cacheBits : 0);
  // which of the codes each block of the picture is written in
  let block = 0;
  let which: Int32Array | null = null;
  if (whole && bits.bit()) {
    block = bits.read(3) + 2;
    which = readImage(bits, blocks(w, block), blocks(h, block)).map((p) => (p >> 8) & 0xffff);
  }
  const across = blocks(w, block);
  const groups = Array.from({ length: (which?.reduce((a, b) => Math.max(a, b), 0) ?? 0) + 1 }, () => [256 + 24 + cache.length, 256, 256, 256, 40].map((size) => readCode(bits, size)));
  const out = new Int32Array(w * h);
  const put = (i: number, argb: number) => {
    out[i] = argb;
    if (cacheBits) cache[Math.imul(0x1e35a7bd, argb) >>> (32 - cacheBits)] = argb;
  };
  for (let i = 0; i < out.length; ) {
    const [green, red, blue, alpha, distance] = groups[which ? which[blockAt(i, w, block, across)]! : 0]! as [Code, Code, Code, Code, Code];
    const g = green.next(bits);
    if (g < 256) {
      const r = red.next(bits);
      const b = blue.next(bits);
      put(i++, (alpha.next(bits) << 24) | (r << 16) | (g << 8) | b);
    } else if (g < 280) {
      const length = extended(bits, g - 256);
      const code = extended(bits, distance.next(bits));
      const near = NEAR[code - 1];
      const back = near ? Math.max(1, near.y * w + near.x) : code - 120;
      if (back > i) throw new Error(BAD);
      for (const end = Math.min(out.length, i + length); i < end; i++) put(i, out[i - back]!);
    } else put(i++, cache[g - 280]!);
  }
  return out;
}

/** two pixels added, channel by channel */
const add = (a: number, b: number) => (((a & 0xff00ff00) + (b & 0xff00ff00)) & 0xff00ff00) | (((a & 0x00ff00ff) + (b & 0x00ff00ff)) & 0x00ff00ff);
const average = (a: number, b: number) => (((a ^ b) & 0xfefefefe) >>> 1) + (a & b);
/** a pixel worked out a channel at a time, each held to a byte */
const each = (f: (shift: number) => number) => [24, 16, 8, 0].reduce((p, s) => p | (Math.max(0, Math.min(255, f(s))) << s), 0);
const ch = (p: number, shift: number) => (p >>> shift) & 0xff;
const apart = (a: number, b: number) => [24, 16, 8, 0].reduce((m, s) => m + Math.abs(ch(a, s) - ch(b, s)), 0);

/** What the pixel at `i` was predicted from: those left of it, above, above left, above right. */
function predicted(mode: number, px: Int32Array, i: number, w: number): number {
  const l = px[i - 1]!;
  const t = px[i - w]!;
  const tl = px[i - w - 1]!;
  const tr = px[i - w + 1]!;
  switch (mode) {
    case 1: return l;
    case 2: return t;
    case 3: return tr;
    case 4: return tl;
    case 5: return average(average(l, tr), t);
    case 6: return average(l, tl);
    case 7: return average(l, t);
    case 8: return average(tl, t);
    case 9: return average(t, tr);
    case 10: return average(average(l, tl), average(t, tr));
    case 11: return apart(t, tl) < apart(l, tl) ? l : t;
    case 12: return each((s) => ch(l, s) + ch(t, s) - ch(tl, s));
    case 13: {
      const a = average(l, t);
      return each((s) => ch(a, s) + Math.trunc((ch(a, s) - ch(tl, s)) / 2));
    }
    default: return BLACK;
  }
}
/** a colour transform's shift: two signed bytes, multiplied */
const shifted = (t: number, c: number) => (((t << 24) >> 24) * ((c << 24) >> 24)) >> 5;

export function decodeWebpLossless(file: ArrayBuffer): Rgba {
  const all = new Uint8Array(file);
  const view = new DataView(file);
  const tag = (at: number) => String.fromCharCode(...all.subarray(at, at + 4));
  if (all.length < 20 || tag(0) !== "RIFF" || tag(8) !== "WEBP") throw new Error(BAD);
  let at = 12;
  while (at + 8 <= all.length && tag(at) !== "VP8L") {
    const size = view.getUint32(at + 4, true);
    at += 8 + size + (size & 1);
  }
  if (all[at + 8] !== 0x2f) throw new Error(BAD);
  const bits = new Bits(all.subarray(at + 9));
  const width = bits.read(14) + 1;
  const height = bits.read(14) + 1;
  // whether there's alpha, a hint only, and a version that is always 0
  bits.read(1);
  if (bits.read(3) || width * height > MAX_PIXELS) throw new Error(BAD);

  // each transform undoes itself on the pixels; read in the order they were done
  const undo: ((px: Int32Array) => Int32Array)[] = [];
  let w = width;
  while (bits.bit()) {
    if (undo.length === 4) throw new Error(BAD);
    const kind = bits.read(2);
    if (kind === 2) {
      undo.push((px) => px.map((p) => add(p, (ch(p, 8) << 16) | ch(p, 8))));
    } else if (kind === 3) {
      const colors = readImage(bits, bits.read(8) + 1, 1);
      for (let i = 1; i < colors.length; i++) colors[i] = add(colors[i]!, colors[i - 1]!);
      // a small palette's pixels are packed several to one, in its green
      const pack = colors.length <= 2 ? 3 : colors.length <= 4 ? 2 : colors.length <= 16 ? 1 : 0;
      const wide = w;
      const packed = (w = blocks(w, pack));
      const depth = 8 >> pack;
      undo.push((px) =>
        new Int32Array(wide * height).map((_, i) => {
          const x = i % wide;
          const p = ch(px[Math.floor(i / wide) * packed + (x >> pack)]!, 8);
          return colors[(p >> ((x & ((1 << pack) - 1)) * depth)) & ((1 << depth) - 1)] ?? 0;
        }),
      );
    } else {
      const block = bits.read(3) + 2;
      const across = blocks(w, block);
      const wide = w;
      const data = readImage(bits, across, blocks(height, block));
      const of = (i: number) => data[blockAt(i, wide, block, across)]!;
      undo.push((px) => {
        for (let i = 0; i < px.length; i++) {
          const p = px[i]!;
          if (kind === 0) {
            const from = i === 0 ? BLACK : i < wide ? px[i - 1]! : i % wide === 0 ? px[i - wide]! : predicted((of(i) >> 8) & 15, px, i, wide);
            px[i] = add(p, from);
          } else {
            const t = of(i);
            const g = ch(p, 8);
            const r = (ch(p, 16) + shifted(t, g)) & 0xff;
            const b = (ch(p, 0) + shifted(t >> 8, g) + shifted(t >> 16, r)) & 0xff;
            px[i] = (p & 0xff00ff00) | (r << 16) | b;
          }
        }
        return px;
      });
    }
  }
  const px = undo.reduceRight((p, f) => f(p), readImage(bits, w, height, true));
  const data = new Uint8ClampedArray(px.length * 4);
  px.forEach((p, i) => {
    data[i * 4] = ch(p, 16);
    data[i * 4 + 1] = ch(p, 8);
    data[i * 4 + 2] = ch(p, 0);
    data[i * 4 + 3] = ch(p, 24);
  });
  return { width, height, data };
}
