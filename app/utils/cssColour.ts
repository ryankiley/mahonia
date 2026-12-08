// A colour the stylesheet speaks, in a form WebGL can draw.
//
// The map's lines are drawn by MapLibre, which takes a colour as a string it parses itself: no
// `var()`, no `color-mix()`, no `light-dark()`, and not every space a browser's computed style
// may answer in (oklab, display-p3). The route has to wear the app's own tokens all the same,
// a day's hue and the ground's grey, in the device's scheme.
//
// So the value is resolved where the tokens are: on a probe inside `host`, whose scheme and
// custom properties are the map's. Then the browser paints it into one canvas pixel, and the
// pixel is read back as sRGB bytes, which every parser takes. Exact, whatever the value was
// written as, and cheap: a handful of colours per redraw.

let pixel: CanvasRenderingContext2D | null | undefined;

/** `css` as the browser resolves it inside `host`, as rgba(); the computed text if nothing can paint. */
export function resolveColour(host: Element, css: string): string {
  const probe = document.createElement("span");
  probe.style.cssText = "position: absolute; visibility: hidden; pointer-events: none";
  probe.style.color = css;
  host.append(probe);
  const computed = getComputedStyle(probe).color || css;
  probe.remove();
  pixel ??= document.createElement("canvas").getContext?.("2d", { willReadFrequently: true }) ?? null;
  if (!pixel) return computed;
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = computed;
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${Math.round((a! / 255) * 1000) / 1000})`;
}
