// A route's stored profile, read and written: the reducer reads it (shared/ops.ts), so this
// is the one piece of profile.ts the editor's first load needs, and it lives here so the
// rest of profile.ts (the climbs and the grades, which only the trip planner and the
// charts run) stays off it. profile.ts re-exports both; the reducer imports from here.

/** The stored form: comma-joined integer metres, bounded. */
export function profileToString(profile: readonly number[]): string | undefined {
  if (!profile.length) return undefined;
  return profile.map((n) => Math.round(n)).join(",");
}

// 240 samples of up to 4 digits plus separators, with room to spare. Still nothing
// against a list's JSONB, and still a hard bound on what a hand-edited value can be.
const MAX_PROFILE_LEN = 2048;

/** A stored profile back into numbers, refusing anything that isn't one. */
export function parseProfile(raw: unknown): number[] {
  if (typeof raw !== "string" || !raw || raw.length > MAX_PROFILE_LEN) return [];
  const out: number[] = [];
  for (const part of raw.split(",")) {
    const n = Number(part);
    // A profile is elevations in metres. Below the Dead Sea or above the troposphere it
    // isn't one, and rendering junk as terrain is worse than rendering nothing.
    if (!Number.isFinite(n) || n < -500 || n > 9000) return [];
    out.push(Math.round(n));
  }
  return out.length >= 2 ? out : [];
}
