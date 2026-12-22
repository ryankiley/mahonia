import { defineComponent, type Slot } from "vue";

/**
 * A piece of a component's own template, written once and drawn in several places in it:
 * `<Define v-slot="{ w }">…</Define>` once, then `<Use :w="w" />` wherever it goes. For markup
 * that needs its component's state and scoped styles, which a component of its own wouldn't
 * have. Define draws nothing where it stands, and has to come before the first Use.
 */
export function reusableTemplate<Props extends object>() {
  let slot: Slot | undefined;
  const Define = defineComponent((_, { slots }) => () => {
    slot = slots.default;
    return null;
  });
  const Use = defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => slot?.(attrs) });
  return [Define, Use] as unknown as readonly [new () => { $slots: { default(props: Props): unknown } }, new () => { $props: Props }];
}
