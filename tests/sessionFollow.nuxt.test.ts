// A session changed in another tab. Signing in or out there changes the cookies under
// this tab, which went on with the answer it had until a reload. It now compares the
// cookies with what it knows when it comes back into view or takes focus, and asks
// only when they differ. These cases count what that costs.
//
// The app's own session plugin is what listens here; nothing is mounted. The server is
// the only double.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { stubLocalStorage } from "./helpers/storage";
import { useSessionReask } from "~/composables/useSession";

stubLocalStorage();
enableAutoUnmount(afterEach);

let signedInAs: { owner: string; account: string } | null = null;
let asks = 0; // requests to /api/auth/me
registerEndpoint("/api/auth/me", () => {
  asks++;
  return { user: signedInAs && { ...signedInAs, email: "a@example.com", displayName: null, sweep: false } };
});
registerEndpoint("/api/auth/signout", { method: "POST", handler: () => ((signedInAs = null), {}) });
registerEndpoint("/api/lists/claimed", () => ({ lists: [] }));

/** The cookies a sign-in leaves, in whichever tab it finished. */
function cookiesFor(owner: string, account: string) {
  signedInAs = { owner, account };
  document.cookie = "mh_signed_in=1; path=/";
  document.cookie = `mh_session_owner=${owner}; path=/`;
}
/** A sign-out in another tab: its cookies go. */
function signedOutElsewhere() {
  signedInAs = null;
  document.cookie = "mh_signed_in=; Max-Age=0; path=/";
  document.cookie = "mh_session_owner=; Max-Age=0; path=/";
}
/** Signed in here, and this tab knows it. */
async function signIn(owner: string, account: string) {
  cookiesFor(owner, account);
  await useSession().refresh(true);
  expect(useSession().user.value?.account).toBe(account);
  asks = 0;
}
const intoView = () => document.dispatchEvent(new Event("visibilitychange"));
const takeFocus = () => window.dispatchEvent(new Event("focus"));
/** Long enough for anything that was going to be asked to have been. */
const settle = async () => {
  await flushPromises();
  await new Promise((r) => setTimeout(r, 50));
};

beforeEach(() => {
  asks = 0;
});
afterEach(async () => {
  Reflect.deleteProperty(document, "visibilityState");
  signedInAs = null;
  await useSession().signOut();
  await settle();
});

describe("a tab coming back to a session another tab changed", () => {
  it("asks nothing when the cookies still name the session it knows", async () => {
    await signIn("1", "aaaa");
    intoView();
    takeFocus();
    await settle();
    expect(asks).toBe(0);
    expect(useSession().user.value?.account).toBe("aaaa");
  });

  it("asks once when another account has signed in, however many ways it came back", async () => {
    await signIn("1", "aaaa");
    cookiesFor("2", "bbbb");
    intoView();
    takeFocus();
    await vi.waitFor(() => expect(useSession().user.value?.account).toBe("bbbb"));
    await settle();
    expect(asks).toBe(1);
  });

  it("learns of a sign-out with no request at all", async () => {
    await signIn("1", "aaaa");
    signedOutElsewhere();
    intoView();
    await vi.waitFor(() => expect(useSession().presence.value).toBe("signedOut"));
    await settle();
    expect(asks).toBe(0);
  });

  it("asks once when it was signed out and a sign-in has happened, on taking focus alone", async () => {
    await useSession().refresh(true); // no cookies: signed out, and known to be
    expect(useSession().presence.value).toBe("signedOut");
    cookiesFor("1", "aaaa");
    takeFocus();
    await vi.waitFor(() => expect(useSession().user.value?.account).toBe("aaaa"));
    await settle();
    expect(asks).toBe(1);
  });

  it("asks nothing while it is not in view", async () => {
    await signIn("1", "aaaa");
    cookiesFor("2", "bbbb");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    takeFocus();
    intoView();
    await settle();
    expect(asks).toBe(0);
    expect(useSession().user.value?.account).toBe("aaaa");
  });
});

// The session asked again after an offline launch. With the signed-in hint and no
// network, /api/auth/me fails and the session stays "presumed"; nothing asked again
// until a reload, so My Gear, the account page and the switcher's account rows all
// stayed on their offline answers after the signal came back.
describe("asking for the session again", () => {
  const Harness = defineComponent({ setup: () => useSessionReask(), render: () => null });

  beforeEach(() => {
    signedInAs = { owner: "1", account: "aaaa" };
    document.cookie = "mh_signed_in=1; path=/";
    // as an offline launch leaves it: asked, and the ask failed
    useState("session").value = { state: "unresolved" };
    useState("session-pending").value = false;
    useState("session-ask-failed").value = true;
  });
  afterEach(() => {
    document.cookie = "mh_signed_in=; Max-Age=0; path=/";
    document.cookie = "mh_session_owner=; Max-Age=0; path=/";
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("asks when the tab comes back into view, with no online event", async () => {
    mount(Harness);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(useSession().presence.value).toBe("signedIn"));
  });

  it("asks on the online event too", async () => {
    mount(Harness);
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(useSession().presence.value).toBe("signedIn"));
  });

  // Unresolved because nothing has asked yet is not offline: the plugin's own first ask
  // is on its way.
  it("doesn't ask before an ask has failed", async () => {
    useState("session-ask-failed").value = false;
    mount(Harness);
    window.dispatchEvent(new Event("online"));
    await flushPromises();
    await new Promise((r) => setTimeout(r, 50));
    expect(useSession().presence.value).toBe("presumed");
  });

  it("doesn't ask from a hidden tab", async () => {
    mount(Harness);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    window.dispatchEvent(new Event("online"));
    await flushPromises();
    await new Promise((r) => setTimeout(r, 50));
    expect(useSession().pending.value).toBe(false);
    expect(useSession().presence.value).toBe("presumed");
  });
});
