// Lossless WebPs encoded by Chrome (OffscreenCanvas.convertToBlob, quality 1), so what the
// server's decoder reads was never written by anything that shares its mistakes.

/** a WebP file round one of its chunks, any others given before it */
export function webpOf(chunk: string, before: Uint8Array = new Uint8Array()): Uint8Array {
  const body = Uint8Array.from(atob(chunk), (c) => c.charCodeAt(0));
  const text = (s: string) => new TextEncoder().encode(s);
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, 4 + before.length + body.length, true);
  return Uint8Array.from([...text("RIFF"), ...size, ...text("WEBP"), ...before, ...body]);
}

/** 512 × 512, an elevation tile's encoding of a slope: 1,000 m along its foot, a metre up a row */
export const SLOPE_TILE =
  `VlA4TDUBAAAv/8F/AA11IaL/wZqAiAg/QIJsm/qLHuMYEwgk7e8wq0AghY1xBIK2bWP+pAdi+xMTEGbTtlGSXtJpDw${"A".repeat(190)}Xvmf//kv/+W//Jf/8l/+y3/5L//lv/yX//Jf/ud//ud//ud//ud//ud//qdh/pvrf/Jf/ud//ud//ud//ud//ud//ud//ud//ud//ud//st/+S//5b/8l//yX/7Lf/kv/+X/3wHkv0CQ/wAA`;
/** 24 × 16: red 5x + y, green 6y, blue xy / 4 */
export const COLORS =
  "VlA4TLIAAAAvF8ADAM10IaL/AUVtG0l+lT/l1VwLAW3btknS8v+DtTBs2zaMJPf/g9sNCIVt2zZKpzPvMAAAAAAAAAAAAAAAQLoAgLdepIvwd6YL6SICfujpIqaHiIiIiIiIiIhY9EW73iCk9AjPsyDC9Iheg0NPl4iIKH1ERERERFWvw2pVg6k3WD/T9xqsZ8FY09NXDRY9XcYYY4wxxtLP2Byiwym91pyhwdnO9C8zFBzOoqd/zsAB";
/** 21 × 9 in four colours, the last from the eighth row on */
export const PALETTE =
  "VlA4TE4AAAAvFAACAB8gJCC67pL/j9wQEpAp2TpLCASIMXFKdMmZ/xhrCjyoqa0lA61BBEdrMH5BqEYJ/0YCfasRIvrfA6/pJWErrAMA9J+X46WQJDs=";
