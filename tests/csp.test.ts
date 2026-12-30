import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CSP, MAP_ELEVATION_ORIGIN, MAP_STYLE_ORIGIN, SECURITY_HEADERS } from "../config/security";
import { ROOT } from "./helpers/sources";

// The site talks to exactly two hosts that aren't itself, both for the map, and this file
// is the thing that keeps it that way.
//
// Until the basemap, every CSP directive was same-origin, which is what made "your GPX
// never leaves your browser" a fact rather than a promise. A map spends some of that: its
// style, tiles and elevation are fetched, so the map's two hosts sit in connect-src. The
// route itself is never sent anywhere; it is drawn over what comes back.
//
// The risk isn't those two tokens. It's the next person — reaching for a geocoder, a font,
// an analytics pixel, a CDN — finding third-party hosts already in the file and reading
// them as permission. So these assertions are deliberately about the SHAPE of the policy
// rather than its exact text: the map's two hosts, in connect-src, and nowhere else.

const nuxtConfig = readFileSync(`${ROOT}nuxt.config.ts`, "utf8");

/**
 * The directives, parsed from the REAL policy string.
 *
 * This used to regex them out of nuxt.config.ts's source — pulling the array
 * apart and interpolating the tile origin by hand, with an assertion that asked "did
 * the CSP block move?" when reformatting broke it. Now the values are imported,
 * so what is under test is the policy the build actually serves, and moving it is
 * a compile error rather than a silently weaker test.
 */
const directives = new Map(
  CSP.split(";").map((d) => {
    const [name, ...rest] = d.trim().split(/\s+/);
    return [name!, rest.join(" ")] as const;
  }),
);

const MAP_HOSTS = [MAP_STYLE_ORIGIN, MAP_ELEVATION_ORIGIN];

describe("the policy still says same-origin everywhere it matters", () => {
  it("is the policy the routes actually carry, not a second copy of one", () => {
    // The headers object and the CSP string are one constant feeding another, and
    // nuxt.config applies that object to "/**". Asserting the wiring here means the
    // directive tests below are about the served policy rather than a lookalike.
    expect(SECURITY_HEADERS["Content-Security-Policy"]).toBe(CSP);
    expect(nuxtConfig).toMatch(/"\/\*\*": \{ headers: SECURITY_HEADERS \}/);
  });

  it("connect-src is 'self' and the map's two hosts — no fetch reaches anywhere else", () => {
    // The load-bearing directive. This is what keeps an uploaded GPX from going anywhere,
    // and it is why place search has to be proxied through our own server instead of
    // being called from the browser.
    expect(directives.get("connect-src")).toBe(`'self' ${MAP_HOSTS.join(" ")}`);
  });

  it("script-src admits no host, because the edit token is readable from the page", () => {
    // A list's edit capability lives in the URL fragment. Any third-party script in the
    // page can read location.hash — so a CDN <script> is a capability leak, not a
    // preference. This is the assertion that says MapLibre must stay bundled.
    expect(directives.get("script-src")).toBe("'self' 'unsafe-inline'");
  });

  it("nothing else gained a host either", () => {
    for (const name of ["img-src", "font-src", "style-src", "worker-src", "manifest-src", "default-src", "form-action"]) {
      expect(directives.get(name), name).not.toMatch(/https?:/);
    }
  });
});

describe("the map costs exactly two tokens", () => {
  it("the whole policy names exactly the map's two hosts, in one directive", () => {
    const withHost = [...directives].filter(([, v]) => /https?:\/\//.test(v));
    expect(withHost.map(([k]) => k)).toEqual(["connect-src"]);
    expect(withHost[0]![1].match(/https?:\/\/\S+/g)).toEqual(MAP_HOSTS);
  });

  it("each map host is a bare origin — no path, no key, no query", () => {
    // A key in the URL would be a public key. Part of why these hosts were chosen is
    // that there is no key to put here in the first place.
    for (const host of MAP_HOSTS) {
      expect(host).toMatch(/^https:\/\/[a-z0-9.-]+$/);
      expect(host).not.toMatch(/[?=]/);
    }
  });

  it("the map's requests carry no referrer, so no tile says which list it was drawn for", () => {
    expect(SECURITY_HEADERS["Referrer-Policy"]).toBe("no-referrer");
  });

  it("switches off the device features no page uses, and keeps location for the page alone", () => {
    const policy = new Map(
      SECURITY_HEADERS["Permissions-Policy"].split(",").map((part) => {
        const [feature, allow] = part.trim().split("=");
        return [feature!, allow!] as const;
      }),
    );
    // the trip map's "show my location" (app/composables/useHere)
    expect(policy.get("geolocation")).toBe("(self)");
    for (const off of ["camera", "microphone", "payment", "usb", "serial", "bluetooth", "hid", "midi"]) {
      expect(policy.get(off), off).toBe("()");
    }
    expect(policy.size).toBe(9);
  });
});
