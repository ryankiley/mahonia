import type { ComputedRef } from "vue";

// One-at-a-time overflow menu for item rows. A singleton (like useItemDnd) so the
// whole list shares ONE open-menu id and ONE set of dismiss listeners — opening a
// row's ⋯ menu closes any other, and the listeners are bound once for the list rather
// than once per row. Editor-only (ItemRow renders client-side under GearEditor.client).

let singleton: ReturnType<typeof create> | undefined;

function create() {
  const openId = ref<string | null>(null);
  // the open menu's root element, which a press, a drag or focus is inside or outside
  // of (only one is ever open)
  const root = shallowRef<HTMLElement | null>(null);

  function close() {
    openId.value = null;
    root.value = null;
  }
  function toggle(id: string, el: HTMLElement | null) {
    if (openId.value === id) close();
    else {
      openId.value = id;
      root.value = el;
    }
  }

  // How it closes is useMenuDismiss's, the one every other menu uses: an outside click,
  // a touch drag past it, and Escape, which closes the popover and nothing around it.
  // These listeners were once written out here, and their Escape never marked the key
  // handled, so with My Gear open beside the list it closed the pane as well.
  //
  // In a DETACHED scope, for the reason useEditorMode has one: the first caller is
  // whichever row mounts first, and that row unmounting must not take the whole list's
  // dismissal with it.
  const open = computed(() => openId.value !== null);
  effectScope(true).run(() => useMenuDismiss(open, root, close));

  return { openId, toggle, close };
}

export function useItemMenu() {
  return (singleton ??= create());
}

/**
 * When a menu's <Transition> should come into being: the first time the menu opens,
 * rather than with the component that holds it.
 *
 * A closed menu still mounted its Transition, and a Transition is a component of its
 * own (BaseTransition) with its state, its hooks and its placeholder. Every editor row
 * holds three or four menus (its unit, its class, its nesting or carrier, and the name
 * field's suggestions), so a 220-row list built 837 of them at open for popovers nobody
 * had opened (measured 2026-12-09: 2,097 BaseTransitions in all at that size, 1,260
 * without them).
 *
 * The template puts `v-if="firstOpen.on"` on the Transition and `:appear="firstOpen.appear"`
 * beside it. The first open then mounts the Transition and its card together, which a
 * Transition only animates when told to `appear`, and appear plays the enter's own
 * classes (Vue defaults every appear class and hook to the enter one), so that first open
 * looks exactly as it did when the Transition was waiting for it: the same classes in the
 * same frames, and the same transitionrun and transitionstart, checked in Chromium for
 * each of these menus at desktop and phone widths. Every later open and
 * close goes through a Transition that already exists, as before.
 *
 * `appear` is false for a menu that is ALREADY open when its component mounts (a row
 * rebuilt for a width change with its menu open): a Transition that existed from the
 * start played nothing for a card it mounted with, and neither does this. Once on, the
 * answer stops reading `isOpen` at all, so it never changes again.
 */
export function useFirstOpen(isOpen: () => boolean): ComputedRef<{ on: boolean; appear: boolean }> {
  let mounted = false;
  onMounted(() => {
    mounted = true;
  });
  let latched: { on: true; appear: boolean } | undefined;
  return computed(() => latched ?? (isOpen() ? (latched = { on: true, appear: mounted }) : NOT_YET));
}
const NOT_YET = { on: false, appear: false } as const;
