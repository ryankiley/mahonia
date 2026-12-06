// What the template type check (strictTemplates, nuxt.config.ts) accepts beyond each
// element's and component's declared props. Strict mode reports a prop a component
// doesn't declare and an event it doesn't emit, which is the point: a prop or emit
// renamed on one side and not the other stops failing silently. These are the
// attributes that legitimately pass through instead.
export {};

declare module "@vue/runtime-dom" {
  interface HTMLAttributes {
    // `data-*` hooks on elements (selectors, the mode-switch pin's [data-view])
    [key: `data-${string}`]: unknown;
  }
}

declare module "vue" {
  interface AllowedComponentProps {
    // the same hooks on a component, landing on its root by fallthrough; the type check
    // sees them camelized (`data-view` as `dataView`)
    [key: `data${Capitalize<string>}`]: unknown;
    // a role on a component whose root the check can't see through (a TransitionGroup's
    // tag, MenuList's `tag` prop)
    role?: string;
  }
}
