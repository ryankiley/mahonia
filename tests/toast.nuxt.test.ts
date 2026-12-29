import { describe, expect, it } from "vitest";
import { readingMs } from "~/composables/useToast";

describe("how long a toast stays", () => {
  it("is two seconds for a few words, and longer with the line", () => {
    expect(readingMs("Edit link copied")).toBe(2000);
    expect(readingMs("Couldn’t delete that list. Check your connection and try again.")).toBeGreaterThan(3500);
  });
});
