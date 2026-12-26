// The account panel offline, its assistant access, and the end of deleting the account.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import AccountView from "~/components/AccountView.vue";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import type { AccessTokenSummary } from "~~/shared/types";
import { readBody } from "h3";
import AccountModal from "~/components/AccountModal.vue";

enableAutoUnmount(afterEach);

// what the server holds, what it says it deleted, and what it was asked to
let tokens: AccessTokenSummary[] = [];
let listsDeleted = 0;
let asked: { deleteLists?: boolean }[] = [];
registerEndpoint("/api/account/tokens", () => ({ tokens }));
registerEndpoint("/api/account/delete", {
  method: "POST",
  handler: async (event) => {
    asked.push(await readBody(event));
    return { ok: true, listsDeleted };
  },
});
beforeEach(() => {
  tokens = [];
  listsDeleted = 0;
  asked = [];
});

const signedIn = () => {
  useState("session").value = {
    state: "signedIn",
    user: { owner: "1", email: "a@example.com", displayName: null, sweep: true, account: "a" },
  };
};
type Mounted = ReturnType<typeof mount>;

// The account panel offline. With the signed-in hint and no network, /api/auth/me never
// answers, so the session stays unresolved and the panel drew neither the sign-in form
// nor the account: "Loading…" for good, on /account (which now opens offline) and in
// the account dialog alike.
describe("the account panel offline", () => {
  const setCookie = (name: string, value: string | null) =>
    (document.cookie = value === null ? `${name}=; Max-Age=0; path=/` : `${name}=${value}; path=/`);

  beforeEach(() => {
    setCookie("mh_signed_in", "1");
    useState("session").value = { state: "unresolved" };
  });
  afterEach(() => setCookie("mh_signed_in", null));

  async function open() {
    const wrapper = mount(AccountView);
    await flushPromises();
    await nextTick();
    return wrapper;
  }

  it("says it's offline once the ask has failed, rather than loading for good", async () => {
    useState("session-pending").value = false;
    const view = await open();
    expect(view.text()).toContain("You’re offline. Your account opens once you’re back online.");
    expect(view.text()).not.toContain("Loading…");
  });

  it("still says Loading while the ask is out", async () => {
    useState("session-pending").value = true;
    const view = await open();
    expect(view.text()).toContain("Loading…");
    expect(view.text()).not.toContain("You’re offline");
  });
});

// Assistant access is folded under Connect: the client buttons and the token form wait
// until asked for, but what is already connected stays listed, since reviewing and
// disconnecting it is what most people come to the section for.
describe("assistant access", () => {
  const claude: AccessTokenSummary = {
    id: 1,
    kind: "app",
    label: "Claude",
    scope: "write",
    createdAt: "2026-11-01T00:00:00Z",
    lastUsedAt: null,
  };

  beforeEach(() => {
    signedIn();
    tokens = [claude];
  });

  const connect = (w: Mounted) => w.findAll("button").find((b) => b.text() === "Connect")!;
  const addToClaude = (w: Mounted) => w.findAll("a").find((a) => a.text() === "Add to Claude");
  /** mounted, with the connections read */
  async function mounted() {
    const view = mount(AccountView, { attachTo: document.body });
    await vi.waitFor(() => expect(view.find(".acct__item").exists()).toBe(true));
    return view;
  }

  it("starts folded, with what is connected still listed", async () => {
    const view = await mounted();

    expect(connect(view).attributes("aria-expanded")).toBe("false");
    expect(addToClaude(view)).toBeUndefined();
    expect(view.findAll("button").some((b) => b.text() === "Make an access token")).toBe(false);
    expect(view.get(".acct__item .acct__name").text()).toBe("Claude");
    expect(view.findAll("button").some((b) => b.text() === "Disconnect")).toBe(true);
  });

  it("opens the client buttons and the token link under Connect, and folds them again", async () => {
    const view = await mounted();

    await connect(view).trigger("click");
    expect(connect(view).attributes("aria-expanded")).toBe("true");
    expect(addToClaude(view)).toBeDefined();
    expect(view.findAll("button").some((b) => b.text() === "Make an access token")).toBe(true);
    // the button names what it opens, and only while it is there to name
    expect(document.getElementById(connect(view).attributes("aria-controls")!)).not.toBeNull();

    await connect(view).trigger("click");
    await flushPromises();
    expect(connect(view).attributes("aria-expanded")).toBe("false");
    expect(connect(view).attributes("aria-controls")).toBeUndefined();
    expect(view.get(".acct__item .acct__name").text()).toBe("Claude");
  });
});

// Deleting the account, as the person sees it end. The page flips to the sign-in screen
// once the session has gone, and that used to be the whole of it: the line saying the
// account was deleted was still built and timed, but the markup that drew it went when
// the account became a panel with two mounts (#174), so an irreversible thing finished
// with nothing on screen saying it had.
describe("deleting the account", () => {
  beforeEach(() => {
    // no hint cookie: the re-read after the delete settles signed out without a request,
    // as it does once the server has dropped the session's cookies
    document.cookie = "mh_signed_in=; Max-Age=0; path=/";
    signedIn();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    useAccountModal().close();
  });

  // the app's toast, inside a status region so it is announced
  const note = (w: Mounted) => w.find('[role="status"] .toast');

  /** Press Delete account and say yes to the dialog, with or without the lists. */
  async function deleteAccount(w: Mounted, alsoLists = false) {
    await w.get(".acct__danger").trigger("click");
    await nextTick();
    const { confirmState, settleConfirm } = useDialogs();
    confirmState.checked = alsoLists;
    settleConfirm(true);
    await vi.waitFor(() => expect(w.find(".acct__empty").exists()).toBe(true));
  }

  it("says the account was deleted, on the sign-in screen it lands on", async () => {
    const view = mount(AccountView, { attachTo: document.body });
    await flushPromises();
    await deleteAccount(view);

    expect(asked).toEqual([{ deleteLists: false }]);
    expect(view.get(".acct__empty button").text()).toBe("Continue");
    expect(note(view).exists()).toBe(true);
    expect(note(view).text()).toBe("Account deleted. Your lists are untouched.");
  });

  it("counts the lists that went with it", async () => {
    listsDeleted = 2;
    const view = mount(AccountView, { attachTo: document.body });
    await flushPromises();
    await deleteAccount(view, true);

    expect(asked).toEqual([{ deleteLists: true }]);
    expect(note(view).text()).toBe("Account deleted, along with 2 lists.");
  });

  it("says one list as one", async () => {
    listsDeleted = 1;
    const view = mount(AccountView, { attachTo: document.body });
    await flushPromises();
    await deleteAccount(view, true);
    expect(note(view).text()).toBe("Account deleted, along with 1 list.");
  });

  it("holds the line for eight seconds, then takes it down", async () => {
    const timers = vi.spyOn(globalThis, "setTimeout");
    const view = mount(AccountView, { attachTo: document.body });
    await flushPromises();
    await deleteAccount(view);
    expect(note(view).exists()).toBe(true);

    const held = timers.mock.calls.find(([, ms]) => ms === 8000);
    expect(held, "an 8 s timer behind the line").toBeDefined();
    (held![0] as () => void)();
    await nextTick();
    expect(note(view).exists()).toBe(false);
  });

  // The dialog mount: the panel is still there once the session has gone (the dialog
  // stays open, retitled), so the line is said inside it.
  it("says it in the account dialog too, which stays open as the sign-in card", async () => {
    useAccountModal().open();
    const dialog = mount(AccountModal, { attachTo: document.body });
    await flushPromises();
    await nextTick();
    await deleteAccount(dialog);

    // signed out it is the sign-in card, with its own title
    expect(dialog.get("h2").text()).toBe("Sign in or sign up");
    expect(dialog.get('[role="dialog"]').find('[role="status"] .toast').text()).toBe(
      "Account deleted. Your lists are untouched.",
    );
  });
});
