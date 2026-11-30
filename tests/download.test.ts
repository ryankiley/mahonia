import { afterEach, describe, expect, it, vi } from "vitest";
import { listFileBase, shareFile, sharesVideo } from "../app/utils/download";

describe("listFileBase", () => {
  it("takes the accents off rather than the letters under them", () => {
    expect(listFileBase("Haleakalā", "s")).toBe("haleakala");
    expect(listFileBase("Señal Peak", "s")).toBe("senal-peak");
    expect(listFileBase("Mt. Rainier — Wonderland", "s")).toBe("mt-rainier-wonderland");
  });

  it("drops an apostrophe or an ʻokina inside a word rather than splitting the word at it", () => {
    expect(listFileBase("Keoneheʻeheʻe Trail", "s")).toBe("keoneheehee-trail");
    expect(listFileBase("Arc’teryx kit", "s")).toBe("arcteryx-kit");
    expect(listFileBase("Ryan's list", "s")).toBe("ryans-list");
  });

  it("falls back to the slug when a title has no Latin letters to keep", () => {
    expect(listFileBase("富士山", "fuji-abc")).toBe("fuji-abc");
    expect(listFileBase("", null)).toBe("gear");
  });
});

describe("sharesVideo", () => {
  afterEach(() => vi.unstubAllGlobals());
  const device = (pointer: "coarse" | "fine", canShare?: (data: ShareData) => boolean) => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === `(pointer: ${pointer})` }));
    vi.stubGlobal("navigator", canShare ? { canShare } : {});
  };

  it("shares on a touch screen whose browser can share an MP4, asking with one", () => {
    const asked: File[] = [];
    device("coarse", (d) => (asked.push(...(d.files ?? [])), true));
    expect(sharesVideo()).toBe(true);
    expect(asked.map((f) => f.type)).toEqual(["video/mp4"]);
  });

  it("downloads on a desktop even where its browser could share the file", () => {
    device("fine", () => true);
    expect(sharesVideo()).toBe(false);
  });

  it("downloads where the browser can't share files, or says no to a video", () => {
    device("coarse");
    expect(sharesVideo()).toBe(false);
    device("coarse", () => false);
    expect(sharesVideo()).toBe(false);
  });
});

describe("shareFile", () => {
  afterEach(() => vi.unstubAllGlobals());
  const file = new File(["mp4"], "timberline-spin-vertical.mp4", { type: "video/mp4" });
  const sheet = (outcome: () => Promise<void>) => {
    const downloads: string[] = [];
    vi.stubGlobal("navigator", { share: vi.fn(outcome) });
    vi.stubGlobal("document", {
      createElement: () => {
        const a = { href: "", download: "", click: () => downloads.push(a.download) };
        return a;
      },
    });
    vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
    vi.stubGlobal("console", { ...console, warn: () => {} });
    return downloads;
  };
  const refused = (name: string) => () => Promise.reject(new DOMException("no", name));

  it("hands the file alone to the sheet", async () => {
    const downloads = sheet(() => Promise.resolve());
    await shareFile(file);
    expect(navigator.share).toHaveBeenCalledWith({ files: [file] });
    expect(downloads).toEqual([]);
  });

  it("takes a put-away sheet, or a second tap while one opens, as nothing to do", async () => {
    for (const name of ["AbortError", "InvalidStateError"]) {
      const downloads = sheet(refused(name));
      await shareFile(file);
      expect(downloads).toEqual([]);
    }
  });

  it("downloads the file under its own name when the sheet won't open", async () => {
    const downloads = sheet(refused("NotAllowedError"));
    await shareFile(file);
    expect(downloads).toEqual(["timberline-spin-vertical.mp4"]);
  });
});
