// The list the list-header suites mount ListHead over: Timberline, with a share code
// and slug set, and whatever a suite is about layered through `over`.

import type { VueWrapper } from "@vue/test-utils";
import { expect, vi } from "vitest";
import LinkPanel from "../../app/components/LinkPanel.vue";
import type { ListSnapshot } from "../../shared/types";
import { snapshotFor } from "./list";

export const headSnapshot = (over: Partial<ListSnapshot> = {}): ListSnapshot => ({
  ...snapshotFor({ shareCode: "SNAPCODE0001", slug: "test-list-aaa111", title: "Timberline" }),
  ...over,
});

/** A ListHead whose page has gone idle, which is when it fetches the trail panel. */
export const headIdle = (head: VueWrapper) =>
  vi.waitFor(() => expect(head.findComponent(LinkPanel).exists()).toBe(true), { timeout: 5000, interval: 5 });
