// A list never puts gear in My Gear on its own. A list can be a wishlist, a trip with
// borrowed gear, or a friend's list, so My Gear changes only on a press: a row's Save
// to My Gear, or the ⋯ menu's "Add to My Gear…" with the rows you leave ticked.
//
// The real editor, controller, session and capture run here. The server is the only
// double, and it answers for whoever its session says is signed in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { createError, getHeader, readBody, type H3Event } from "h3";
import { folder, gear, snapshotFor } from "./helpers/list";
import { stubLocalStorage } from "./helpers/storage";
import { LIST_CODE_HEADER } from "~~/shared/links";
import { vaultNormKey, type VaultCapture } from "~~/shared/vault";
import type { ListSnapshot } from "~~/shared/types";
import { _setFlushDebounce } from "~/composables/useGearList";
import GearEditor from "~/components/GearEditor.client.vue";

const storage = stubLocalStorage();

const CODE = "TESTC0DE0001";
const TOKEN = "an-edit-token-held-here";
const TENT = gear();
const STOVE = gear({ id: "i2", brand: "MSR", name: "PocketRocket 2", unitWeightMg: 73_000, sortOrder: 1 });
const keyOf = (i: { brand?: string; name: string; variant?: string }) => vaultNormKey(i.brand, i.name, i.variant);
const fresh = (): ListSnapshot =>
  snapshotFor({ shareCode: CODE, slug: "alpine-loop-aaa111", title: "Alpine Loop", folders: [folder()], items: [TENT, STOVE] });

// ---- the server: one list, one account that holds it, and its My Gear ----------------
let signedInAs: { owner: string; account: string; sweep: boolean } | null = null;
let serverList = fresh();
/** What My Gear holds, by key: what /api/vault/among answers with. */
let held = new Map<string, number>();
/** Every write to My Gear: the keys it carried, and whether it was a row's own Save. */
let captured: { keys: string[]; byHand: boolean }[] = [];
function allow(event: H3Event) {
  if (getHeader(event, "authorization") === `Bearer ${TOKEN}`) return;
  if (getHeader(event, LIST_CODE_HEADER) === CODE && signedInAs) return;
  throw createError({ statusCode: 401, statusMessage: "Missing edit capability" });
}
registerEndpoint("/api/auth/me", () => ({
  user: signedInAs && { ...signedInAs, email: "a@example.com", displayName: null },
}));
registerEndpoint("/api/auth/signout", { method: "POST", handler: () => ((signedInAs = null), {}) });
registerEndpoint("/api/lists/claimed", () => ({ lists: [] }));
registerEndpoint("/api/lists/claim", { method: "POST", handler: () => ({ claimed: 0, lists: [] }) });
registerEndpoint("/api/lists/create", {
  method: "POST",
  handler: () => ({ editToken: TOKEN, snapshot: serverList }),
});
registerEndpoint("/api/edit/list", (event) => (allow(event), { snapshot: serverList }));
registerEndpoint("/api/edit/mutate", {
  method: "POST",
  handler: (event) => {
    allow(event);
    serverList = { ...serverList, version: serverList.version + 1 };
    return { snapshot: serverList };
  },
});
registerEndpoint("/api/edit/changes", (event) => (allow(event), { version: serverList.version }));
registerEndpoint("/api/catalog/use", () => ({}));
registerEndpoint("/api/vault/among", {
  method: "POST",
  handler: async (event) => {
    const body = await readBody<{ normKeys: string[] }>(event);
    return { keys: body.normKeys.filter((k) => held.has(k)).map((k) => [k, held.get(k)]) };
  },
});
registerEndpoint("/api/vault/capture", {
  method: "POST",
  handler: async (event) => {
    const body = await readBody<{ items: VaultCapture[]; overwriteWeight?: boolean }>(event);
    const keys = body.items.map((c) => c.normKey);
    captured.push({ keys, byHand: body.overwriteWeight === true });
    for (const c of body.items) held.set(c.normKey, c.weightMg);
    return { keys: body.items.map((c) => [c.normKey, c.weightMg]) };
  },
});

// ---- the browser ---------------------------------------------------------------------
async function signIn() {
  signedInAs = { owner: "1", account: "aaaa", sweep: true };
  document.cookie = "mh_signed_in=1; path=/";
  document.cookie = "mh_session_owner=1; path=/";
  await useSession().refresh(true);
  expect(useSession().user.value?.account).toBe("aaaa");
}
const HELD = `/e/${CODE}#${TOKEN}`;
/** Long enough for the list's own saves and asks to have gone out and landed. */
const settle = () => new Promise((r) => setTimeout(r, 250));

let wrapper: VueWrapper | undefined;
async function openEditor(route: string) {
  wrapper = await mountSuspended(GearEditor, { route });
  const c = useGearList();
  await vi.waitFor(() => expect(c.status.value).toBe("synced"));
  await vi.waitFor(() => expect(c.vaultGearSettled.value).toBe(true));
  return c;
}

const beacon = vi.fn(() => true);
beforeEach(() => {
  _setFlushDebounce(20);
  vi.stubGlobal("indexedDB", undefined); // nothing here is about the copy on the device
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  beacon.mockClear();
  storage.clear();
  serverList = fresh();
  held = new Map();
  captured = [];
  signedInAs = null;
  window.dispatchEvent(new Event("online"));
});
afterEach(async () => {
  wrapper?.unmount();
  wrapper = undefined;
  useGearList().dispose();
  signedInAs = null;
  await useSession().signOut();
  await flushPromises();
  _setFlushDebounce();
});

describe("a list keeps its gear to itself", () => {
  it("sends nothing to My Gear as a list held here is edited, nor as the page is left", async () => {
    // the "yes, this list's gear is mine" a device kept before 2026-12; it means nothing now
    storage.set(`gear.vault.answer.${CODE}`, "yes");
    await signIn();
    const c = await openEditor(HELD);
    c.updateItem(TENT.id, { unitWeightMg: 545_000 });
    c.setMeta({ title: "Renamed" });
    await settle();
    window.dispatchEvent(new Event("pagehide"));
    expect(captured).toEqual([]);
    expect(beacon).not.toHaveBeenCalled();
  });

  it("nor for a list opened through the account", async () => {
    await signIn();
    const c = await openEditor(`/e/${CODE}`);
    c.setMeta({ title: "Renamed" });
    await settle();
    expect(captured).toEqual([]);
  });

  it("nor for a draft that becomes a list", async () => {
    await signIn();
    const c = useGearList();
    c.startDraft();
    const id = c.addBlankItem(null);
    c.updateItem(id, { name: "Duplex", brand: "Zpacks", unitWeightMg: 539_000 });
    await vi.waitFor(() => expect(c.editToken).toBe(TOKEN));
    await settle();
    expect(captured).toEqual([]);
  });

  it("nor when the person signs in with the list open", async () => {
    const c = await openEditor(HELD);
    await signIn();
    c.setMeta({ title: "Renamed" });
    await settle();
    expect(captured).toEqual([]);
  });
});

describe("a row's own Save", () => {
  it("sends that row, and only it, as the deliberate save it is", async () => {
    await signIn();
    const c = await openEditor(HELD);
    expect(await c.saveItemToVault(TENT.id)).toBe("saved");
    expect(captured).toEqual([{ keys: [keyOf(TENT)], byHand: true }]);
    expect(c.vaultGear.value.has(keyOf(TENT))).toBe(true);
  });
});

describe("the ⋯ menu's Add to My Gear…", () => {
  it("offers the list's gear that My Gear doesn't hold, every row ticked", async () => {
    held.set(keyOf(TENT), TENT.unitWeightMg);
    await signIn();
    const c = await openEditor(HELD);
    expect(c.hasGearToAdd.value).toBe(true);
    c.openVaultPicker();
    expect(c.vaultPicker.value?.map((r) => r.normKey)).toEqual([keyOf(STOVE)]);
  });

  it("sends only the rows left ticked, and those rows stop offering their Save", async () => {
    await signIn();
    const c = await openEditor(HELD);
    c.openVaultPicker();
    expect(c.vaultPicker.value).toHaveLength(2);
    const res = await c.confirmVaultPicker([keyOf(STOVE)]);
    expect(res).toMatchObject({ missed: 0, failed: false });
    expect(res?.landed.map(([k]) => k)).toEqual([keyOf(STOVE)]);
    expect(captured).toEqual([{ keys: [keyOf(STOVE)], byHand: false }]);
    expect(c.vaultPicker.value).toBeNull();
    expect(c.vaultGear.value.has(keyOf(STOVE))).toBe(true);
    expect(c.vaultGear.value.has(keyOf(TENT))).toBe(false);
  });

  it("has nothing to offer once My Gear holds all of it", async () => {
    held.set(keyOf(TENT), TENT.unitWeightMg).set(keyOf(STOVE), STOVE.unitWeightMg);
    await signIn();
    const c = await openEditor(HELD);
    expect(c.hasGearToAdd.value).toBe(false);
    c.openVaultPicker();
    expect(c.vaultPicker.value).toBeNull();
  });

  it("has nothing to offer signed out, where there is no My Gear to add to", async () => {
    const c = await openEditor(HELD);
    expect(c.hasGearToAdd.value).toBe(false);
  });

  it("sends nothing when the chooser is closed without adding", async () => {
    await signIn();
    const c = await openEditor(HELD);
    c.openVaultPicker();
    c.cancelVaultPicker();
    await settle();
    expect(c.vaultPicker.value).toBeNull();
    expect(captured).toEqual([]);
  });
});
