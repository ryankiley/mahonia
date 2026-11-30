// Trigger a client-side download of something in memory (a Blob + a synthetic <a> click).
// downloadFile is for text: the list exporters (CSV / JSON) in the editor and the read-only
// share views. downloadBlob is for bytes already in a Blob: /trail-spin's Save video. Nuxt
// auto-imports app/utils, so callers use downloadFile(...) / listFileBase(...) bare.
export function downloadFile(filename: string, text: string, type: string): void {
  // A CSV leads with a byte-order mark. Excel opens a CSV without one as Windows-1252,
  // so every curly apostrophe tidyText writes ("Arc’teryx", "Men’s") came out as
  // "Arcâ€™teryx" there; Numbers and Sheets read either. Our own importer reads past
  // the mark (a header cell is trimmed, and trim() takes U+FEFF).
  const csv = type === "text/csv";
  downloadBlob(filename, new Blob([csv ? `\uFEFF${text}` : text], { type: csv ? "text/csv;charset=utf-8" : type }));
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  // Revoke off the click task — WebKit (iOS Safari) can race a synchronous
  // revoke against the download fetch and save an empty file. The blob is
  // already in memory, so holding it a beat costs nothing.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Whether a made video goes to the device's share sheet rather than to its downloads: a phone
 *  or tablet (a coarse pointer) whose browser can share a video file. On an iPhone a download
 *  lands in Files and never reaches Photos; the sheet's first line is Save Video, beside AirDrop
 *  and the apps a video gets posted to. A desktop's sheet has no way to keep the file where it
 *  is, so a desktop downloads. Asked with an empty file of the type the encoder writes. */
export function sharesVideo(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.canShare !== "function") return false;
  if (!matchMedia("(pointer: coarse)").matches) return false;
  try {
    return navigator.canShare({ files: [new File([], "video.mp4", { type: "video/mp4" })] });
  } catch {
    return false;
  }
}

/** Hand a file to the share sheet, from a tap: the sheet opens only while one is fresh, so a
 *  file that took longer to make than that waits for a tap of its own. Putting the sheet away
 *  is no failure, and a second tap while one is already opening is ignored. A sheet that won't
 *  open for any other reason downloads the file instead, so it's never lost. */
export async function shareFile(file: File): Promise<void> {
  try {
    await navigator.share({ files: [file] });
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === "AbortError" || name === "InvalidStateError") return;
    console.warn("Share failed; downloading instead.", e);
    downloadBlob(file.name, file);
  }
}

// A filesystem-friendly base name for an exported list, named after the list's NAME
// (what the user typed) — e.g. "Summer JMT" → "summer-jmt.json" — so the saved file
// is recognisable. Falls back to the URL slug, then "gear" (an unnamed draft has
// neither a title nor a slug yet).
export function listFileBase(title?: string | null, slug?: string | null): string {
  const fromTitle = (title || "")
    .trim()
    // accents come off rather than taking their letter with them: "Haleakalā" is
    // haleakala.csv, not haleakal.csv, and "Señal Peak" is senal-peak, not se-al-peak
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    // and an apostrophe or ʻokina belongs to its word: "Keoneheʻeheʻe" is keoneheehee, not
    // keonehe-ehe-e, and "Arc’teryx" arcteryx
    .replace(/['’ʻʼ`]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return fromTitle || slug || "gear";
}
