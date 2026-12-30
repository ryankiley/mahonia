import { describe, expect, it } from "vitest";
import { mergeSwitcherRows, resumeTarget } from "../shared/switcher";

// The list switcher's merge: this browser's registry + the account's claimed
// lists, ONE ROW PER LIST. The rule under test is identity — a device row and a
// claimed row for the same list must collapse, and the device row must be the
// one left standing (its edit link works signed out and offline).

const device = (editToken: string, shareCode: string, slug: string, title: string) => ({
  editToken,
  shareCode,
  slug,
  title,
});
const claimed = (shareCode: string, slug: string, title: string) => ({ shareCode, slug, title });

describe("mergeSwitcherRows", () => {
  it("keeps device rows as edit links and claimed-only rows as code paths", () => {
    const rows = mergeSwitcherRows(
      [device("tok-a", "AAAA0000AAAA", "alpha-a1", "Alpha")],
      [claimed("BBBB0000BBBB", "beta-b1", "Beta")],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ key: "tok-a", to: "/e/AAAA0000AAAA#tok-a", shareCode: "AAAA0000AAAA" });
    expect(rows[1]).toMatchObject({ key: "code:BBBB0000BBBB", to: "/e/BBBB0000BBBB", title: "Beta" });
  });

  it("collapses the same list to its device row — the link this browser holds wins", () => {
    const rows = mergeSwitcherRows(
      [device("tok-a", "AAAA0000AAAA", "alpha-a1", "Alpha")],
      [claimed("AAAA0000AAAA", "alpha-a1", "Alpha")],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.key).toBe("tok-a");
    expect(rows[0]!.to).toContain("#tok-a");
  });

  it("never lets two codeless legacy rows shadow distinct claimed lists", () => {
    // "" shareCodes must not enter the held set — "" === "" would swallow every
    // claimed row at once
    const rows = mergeSwitcherRows(
      [device("tok-1", "", "one-aaa111", "One"), device("tok-2", "", "two-bbb222", "Two")],
      [claimed("DDDD0000DDDD", "three-ccc333", "Three")],
    );
    expect(rows.map((r) => r.key)).toEqual(["tok-1", "tok-2", "code:DDDD0000DDDD"]);
  });

  it("returns unsorted input order — display order belongs to the switcher", () => {
    const rows = mergeSwitcherRows(
      [device("tok-z", "ZZZZ0000ZZZZ", "zulu-z1", "Zulu"), device("tok-a", "AAAA0000AAAA", "alpha-a1", "Alpha")],
      [],
    );
    expect(rows.map((r) => r.key)).toEqual(["tok-z", "tok-a"]);
  });
});

describe("resumeTarget — where the bare address lands", () => {
  const row = (editToken: string, shareCode: string, lastOpened: number) => ({ editToken, shareCode, lastOpened });
  const open = (shareCode: string, lastOpened: number) => ({ shareCode, lastOpened });

  it("picks the list opened most recently, as its edit link", () => {
    const t = resumeTarget([row("tokA", "AAAA", 100), row("tokB", "BBBB", 300), row("tokC", "CCCC", 200)]);
    expect(t).toEqual({ to: "/e/BBBB#tokB", shareCode: "BBBB" });
  });

  it("is null with no lists, and skips a row that carries no edit token", () => {
    expect(resumeTarget([])).toBeNull();
    expect(resumeTarget([row("", "AAAA", 900)])).toBeNull();
  });

  it("keeps registry order on a tie, so an entry from before the field still resolves", () => {
    const t = resumeTarget([row("tokA", "AAAA", 0), { editToken: "tokB", shareCode: "BBBB", lastOpened: undefined as unknown as number }]);
    expect(t?.shareCode).toBe("AAAA");
  });

  // The bug this half exists for: a list made on another device reaches this one as
  // a CLAIMED row, and opening it leaves no registry entry — so the bare address,
  // which is the installed app's start_url and therefore every offline launch, used
  // to hand back whatever older list happened to hold a token here.
  it("resumes a claimed open that is newer than every list this browser holds", () => {
    const t = resumeTarget([row("tokA", "AAAA", 100), row("tokB", "BBBB", 200)], [open("CCCC", 300)]);
    expect(t).toEqual({ to: "/e/CCCC", shareCode: "CCCC" });
  });

  it("still prefers a token when the token is the more recent open", () => {
    const t = resumeTarget([row("tokA", "AAAA", 400)], [open("CCCC", 300)]);
    expect(t).toEqual({ to: "/e/AAAA#tokA", shareCode: "AAAA" });
  });

  it("takes the edit link for a list that is in both, whichever side is newer", () => {
    // the token works signed out and offline, so it is the better way into the same
    // list — and the registry row's own lastOpened already covers those opens
    expect(resumeTarget([row("tokA", "AAAA", 100)], [open("AAAA", 900)])).toEqual({
      to: "/e/AAAA#tokA",
      shareCode: "AAAA",
    });
  });

  it("resumes a claimed open with nothing in the registry at all", () => {
    expect(resumeTarget([], [open("CCCC", 5)])).toEqual({ to: "/e/CCCC", shareCode: "CCCC" });
  });

  it("lets a token win a dead heat with a claimed open", () => {
    const t = resumeTarget([row("tokA", "AAAA", 300)], [open("CCCC", 300)]);
    expect(t?.shareCode).toBe("AAAA");
  });

  it("ignores a claimed entry with no share code", () => {
    expect(resumeTarget([], [open("", 900)])).toBeNull();
  });

  // A signed-in /e/{code} with no fragment takes the claimed path even when this
  // browser holds the token, and stamps only the ledger — so the row's own time can
  // be older than the list's last open. One list, ranked by its later open.
  it("ranks a list that is in both by its later open, reached through the edit link", () => {
    const t = resumeTarget([row("tokA", "AAAA", 100), row("tokB", "BBBB", 200)], [open("AAAA", 300)]);
    expect(t).toEqual({ to: "/e/AAAA#tokA", shareCode: "AAAA" });
  });

  // An edit link to a blank list, opened once, used to be the next launch: the list
  // looks like a fresh draft, and whatever is built there the sender can read.
  describe("a list only opened from someone's edit link", () => {
    const opened = (editToken: string, shareCode: string, lastOpened: number, changedHere?: boolean) => ({
      ...row(editToken, shareCode, lastOpened),
      origin: "opened" as const,
      changedHere,
    });

    it("is not resumed while this browser has never changed it", () => {
      expect(resumeTarget([opened("theirs", "THEIRS", 900)])).toBeNull();
      // a row from before the field existed counts as not changed
      const legacy = { ...row("theirs", "THEIRS", 900), origin: "opened" as const };
      expect(resumeTarget([legacy])).toBeNull();
    });

    it("gives way to an older list of this browser's own", () => {
      const t = resumeTarget([
        { ...row("mine", "MINE", 100), origin: "created" as const },
        opened("theirs", "THEIRS", 900),
      ]);
      expect(t).toEqual({ to: "/e/MINE#mine", shareCode: "MINE" });
    });

    it("is resumed once this browser has changed it, so a collaborator comes back to it", () => {
      const t = resumeTarget([row("mine", "MINE", 100), opened("theirs", "THEIRS", 900, true)]);
      expect(t).toEqual({ to: "/e/THEIRS#theirs", shareCode: "THEIRS" });
    });

    it("ranks made, legacy and claimed rows as before", () => {
      const made = { ...row("made", "MADE", 300), origin: "created" as const };
      expect(resumeTarget([made, row("legacy", "LEGACY", 200)])?.shareCode).toBe("MADE");
      expect(resumeTarget([row("legacy", "LEGACY", 200)])?.shareCode).toBe("LEGACY");
      expect(resumeTarget([opened("theirs", "THEIRS", 900)], [open("CCCC", 5)])?.shareCode).toBe("CCCC");
    });

    it("still resumes one opened through the account as well, on that open's own stamp", () => {
      const t = resumeTarget(
        [opened("theirs", "THEIRS", 900), row("mine", "MINE", 500)],
        [open("THEIRS", 700)],
      );
      expect(t).toEqual({ to: "/e/THEIRS", shareCode: "THEIRS" });
      // the unchanged row's own, later stamp counts for nothing
      expect(resumeTarget([opened("theirs", "THEIRS", 900), row("mine", "MINE", 800)], [open("THEIRS", 700)])?.shareCode).toBe("MINE");
    });

    it("leaves the switcher's own rows as they were", () => {
      const theirs = { ...opened("theirs", "THEIRS", 900), title: "Theirs" };
      expect(mergeSwitcherRows([theirs], []).map((r) => r.to)).toEqual(["/e/THEIRS#theirs"]);
    });
  });

  it("never lets a NaN stamp sit at the top", () => {
    const t = resumeTarget([], [open("AAAA", Number.NaN), open("BBBB", 900)]);
    expect(t?.shareCode).toBe("BBBB");
    expect(resumeTarget([row("tokA", "AAAA", Number.NaN), row("tokB", "BBBB", 1)])?.shareCode).toBe("BBBB");
  });
});
