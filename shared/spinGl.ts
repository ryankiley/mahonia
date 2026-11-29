// The route's line, drawn by the GPU (WebGL2): the stage's and the saved video's alike. Every
// segment is its own capsule, its colour blended from one end's to the other's, so a heart rate
// reads as one continuous run of colour. Canvas2D drew it before, a stroke a colour and so its
// colour in steps, and at many times the work: drawing a 4,700-point route at 2384 x 1880 took
// it about 2.4 ms a frame against 0.17 here, and its page thread 0.09 ms against 0.002
// (2026-11-29, each frame waited out on the GPU). There's no Canvas2D fallback: a browser
// without WebGL2 draws no line (Ryan, 2026-11-29: "web gl is the better option", "I don't think
// we need 2D fallback").
//
// Each segment is a quad round it, and the fragment shader keeps what lies within half the
// line's width of the segment, so its ends are round and so are the joins two of them make
// (sharp joins spiked on a GPS track's jitter), and its edge is antialiased by that distance.
// The vertex shader projects each end the way projectSpin does and colours it; the fragment
// shader only measures and blends. The segments go up to the GPU once a line, and a frame is a
// few numbers (the turn, the camera's height, where the line sits, how much of it is drawn and
// in what) and one draw call, or three for a line in its heart rate, where which stretch is in
// front shows (draw).
//
// Self-contained (no imports), so the portfolio's hikes tile keeps a copy of this file as it is
// and its drift check compares the two.

type Rgb = readonly [number, number, number];

/** A line as routeSpin's model has it: east, north and up in units of the route's radius, 1
 *  where it starts again (no segment joins a start to the point before it), when the pen
 *  reaches each point (0 to 1), and how hard the heart was working at each (0 to 1, NaN for
 *  no reading), when it carries a heart rate. */
export interface GlLine {
  e: ArrayLike<number>;
  n: ArrayLike<number>;
  u: ArrayLike<number>;
  starts: ArrayLike<number>;
  along: ArrayLike<number>;
  heat?: ArrayLike<number>;
}

/** Where a frame puts the line, in the canvas's device pixels (routeSpin's spinView). */
export interface GlView {
  width: number;
  height: number;
  /** the turn about the vertical, and the camera's height above the horizon, in radians */
  angle: number;
  pitch: number;
  /** device pixels to the route's radius, and where its middle falls */
  scale: number;
  cx: number;
  cy: number;
  lineWidth: number;
  /** how far it has drawn itself on, on the line's along: 0 to 1 */
  drawn: number;
}

/** What a frame is drawn in: its colours red, green and blue, 0 to 255. */
export interface GlLook {
  /** the line where it has no heart rate, or isn't drawn in one: sRGB, as the page's colours
   *  are, and shown the same on a P3 canvas (p3FromSrgb) */
  ink: Rgb;
  /** painted behind it first, sRGB as the ink; left out, the canvas is cleared to transparent
   *  and whatever is behind it shows */
  ground?: Rgb;
  /** the heart rate's ramp, coolest first, blended through continuously: two to eight colours,
   *  in the canvas's own colour space (SpinGl's colorSpace), so a P3 ramp can be more vivid
   *  than sRGB holds. Left out, the line is the ink. */
  stops?: readonly Rgb[];
  /** how far the line has faded from the ink into its heart rate, 0 to 1: 1 when left out */
  heat?: number;
}

export interface SpinGl {
  /** what the canvas draws in: Display P3 where the screen shows it and the browser can */
  readonly colorSpace: PredefinedColorSpace;
  draw(line: GlLine, view: GlView, look: GlLook): void;
  /** Lets the context go now rather than when the page is collected: browsers keep only a
   *  handful of WebGL contexts live at once. */
  dispose(): void;
}

const MAX_STOPS = 8;
/** A route's depth (within about 1.4 of its middle) as the GPU's, which runs −1 to 1. */
const DEPTH_OF_UNIT = 0.5;

/** An sRGB colour (0 to 255) as Display P3's red, green and blue (0 to 1): the same colour, so
 *  the ink and the ground look as they do on the page. Both use sRGB's transfer curve; between
 *  them, linear sRGB to linear P3. */
export function p3FromSrgb(c: Rgb): [number, number, number] {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const enc = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  const [r, g, b] = c.map((v) => lin(v / 255)) as [number, number, number];
  return [enc(0.822462 * r + 0.177538 * g), enc(0.033194 * r + 0.966806 * g), enc(0.017083 * r + 0.072397 * g + 0.91052 * b)];
}
/** A segment's numbers: its two ends' east, north and up, the pen's along at each, and the
 *  heat at each (−1 for none). */
export const GL_SEGMENT = 10;

/** The line's segments, GL_SEGMENT numbers each, in walking order: one for each point but a
 *  start, from the point before it. */
export function glSegments(line: GlLine): Float32Array {
  const heatAt = (i: number) => {
    const h = line.heat?.[i];
    return h === undefined || Number.isNaN(h) ? -1 : h;
  };
  const out: number[] = [];
  for (let i = 1; i < line.e.length; i++) {
    if (line.starts[i]) continue;
    out.push(line.e[i - 1]!, line.n[i - 1]!, line.u[i - 1]!, line.e[i]!, line.n[i]!, line.u[i]!, line.along[i - 1]!, line.along[i]!, heatAt(i - 1), heatAt(i));
  }
  return new Float32Array(out);
}

const VERTEX = `#version 300 es
in vec2 aCorner;
in vec3 aFrom;
in vec3 aTo;
in vec2 aAlong;
in vec2 aHeat;
uniform vec2 uSize;
uniform vec4 uTurn;
uniform vec3 uPlace;
uniform float uHalf;
uniform float uDrawn;
uniform vec3 uInk;
uniform vec3 uStops[${MAX_STOPS}];
uniform int uStopCount;
uniform float uHeat;
uniform float uBias;
out vec2 vP;
flat out vec2 vA;
flat out vec2 vB;
flat out vec3 vColourA;
flat out vec3 vColourB;
vec2 project(vec3 p) {
  float x = p.x * uTurn.x + p.y * uTurn.y;
  float y = p.z * uTurn.z + (p.y * uTurn.x - p.x * uTurn.y) * uTurn.w;
  return vec2(uPlace.y + x * uPlace.x, uPlace.z - y * uPlace.x);
}
// how far from the camera, in the route's own units: along the way it looks
float away(vec3 p) {
  return (p.y * uTurn.x - p.x * uTurn.y) * uTurn.z - p.z * uTurn.w;
}
vec3 colourAt(float heat) {
  if (heat < 0.0 || uStopCount < 2) return uInk;
  float x = clamp(heat, 0.0, 1.0) * float(uStopCount - 1);
  int i = min(int(x), uStopCount - 2);
  return mix(uInk, mix(uStops[i], uStops[i + 1], x - float(i)), uHeat);
}
void main() {
  float to = clamp((uDrawn - aAlong.x) / max(aAlong.y - aAlong.x, 1e-9), 0.0, 1.0);
  if (to <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 a = project(aFrom);
  vec2 b = mix(a, project(aTo), to);
  vec2 t = distance(a, b) > 1e-6 ? normalize(b - a) : vec2(1.0, 0.0);
  float r = uHalf + 1.0;
  vec2 p = (aCorner.x < 0.0 ? a - t * r : b + t * r) + vec2(-t.y, t.x) * aCorner.y * r;
  vP = p;
  vA = a;
  vB = b;
  vColourA = colourAt(aHeat.x);
  vColourB = mix(vColourA, colourAt(aHeat.y), to);
  float za = away(aFrom);
  float z = aCorner.x < 0.0 ? za : mix(za, away(aTo), to);
  gl_Position = vec4(p / uSize * vec2(2.0, -2.0) + vec2(-1.0, 1.0), z * ${DEPTH_OF_UNIT.toFixed(2)} - uBias, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vP;
flat in vec2 vA;
flat in vec2 vB;
flat in vec3 vColourA;
flat in vec3 vColourB;
uniform float uHalf;
uniform bool uDepthOnly;
out vec4 colour;
void main() {
  vec2 ab = vB - vA;
  float t = clamp(dot(vP - vA, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0);
  float cover = clamp(uHalf + 0.5 - distance(vP, vA + ab * t), 0.0, 1.0);
  if (uDepthOnly && cover <= 0.0) discard;
  colour = vec4(mix(vColourA, vColourB, t) * cover, cover);
}`;

const UNIFORMS = ["uSize", "uTurn", "uPlace", "uHalf", "uDrawn", "uInk", "uStops", "uStopCount", "uHeat", "uBias", "uDepthOnly"] as const;

/**
 * The GPU's drawing on `canvas`, or null where there's no WebGL2. `keep` to read the canvas back
 * after it's drawn (a video encoder takes its frames from it). It draws in Display P3 where the
 * screen shows it and the browser can (a frame taken from it is then P3, and a video tagged so),
 * and says so in colorSpace, for the stops to be given in.
 */
export function spinGl(canvas: HTMLCanvasElement, { keep = false } = {}): SpinGl | null {
  const gl = canvas.getContext("webgl2", { antialias: false, depth: true, stencil: false, preserveDrawingBuffer: keep }) as WebGL2RenderingContext | null;
  if (!gl) return null;
  const colorSpace: PredefinedColorSpace =
    "drawingBufferColorSpace" in gl && matchMedia("(color-gamut: p3)").matches ? "display-p3" : "srgb";
  const inSpace = (c: Rgb): [number, number, number] =>
    colorSpace === "display-p3" ? p3FromSrgb(c) : [c[0] / 255, c[1] / 255, c[2] / 255];
  const setUpInSpace = () => {
    gl.drawingBufferColorSpace = colorSpace;
    return setUp(gl);
  };
  let parts = setUpInSpace();
  if (!parts) return null;
  let shown: GlLine | null = null;
  let segments = 0;
  let last: Parameters<SpinGl["draw"]> | null = null;
  // a context the browser takes back (a GPU reset, a phone short of memory) is given back
  // empty: set up again, and the last frame drawn again, for a stage that isn't animating
  const onLost = (e: Event) => {
    e.preventDefault();
    parts = null;
  };
  const onRestored = () => {
    parts = setUpInSpace();
    shown = null;
    if (last) draw(...last);
  };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  const stops = new Float32Array(MAX_STOPS * 3);

  const draw = (line: GlLine, view: GlView, look: GlLook) => {
    last = [line, view, look];
    if (!parts) return;
    const { instances, at } = parts;
    // the whole drawing buffer, which a browser may make smaller than the canvas (each caps
    // it): positions are in the view's pixels (uSize), so they land in whatever it gave
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    const ground = look.ground ? inSpace(look.ground) : null;
    gl.clearColor(...(ground ?? ([0, 0, 0] as const)), ground ? 1 : 0);
    const ramp = look.stops ?? [];
    const count = Math.min(ramp.length, MAX_STOPS);
    // Which stretch is in front only shows where two of them differ in colour, and a line with
    // no ramp is the ink everywhere (the shader's own test, fewer than two stops): it is drawn
    // once, in walking order, and its depth is neither cleared nor written.
    const inOneInk = count < 2;
    gl.colorMask(true, true, true, true);
    gl.depthMask(!inOneInk);
    gl.clear(inOneInk ? gl.COLOR_BUFFER_BIT : gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (view.drawn <= 0) return;
    if (line !== shown) {
      const data = glSegments(line);
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      segments = data.length / GL_SEGMENT;
      shown = line;
    }
    for (let s = 0; s < count; s++) for (let k = 0; k < 3; k++) stops[s * 3 + k] = ramp[s]![k]! / 255;
    gl.uniform2f(at.uSize, view.width, view.height);
    gl.uniform4f(at.uTurn, Math.cos(view.angle), Math.sin(view.angle), Math.cos(view.pitch), Math.sin(view.pitch));
    gl.uniform3f(at.uPlace, view.scale, view.cx, view.cy);
    gl.uniform1f(at.uHalf, view.lineWidth / 2);
    gl.uniform1f(at.uDrawn, view.drawn);
    gl.uniform3fv(at.uInk, inSpace(look.ink));
    gl.uniform3fv(at.uStops, stops);
    gl.uniform1i(at.uStopCount, count);
    gl.uniform1f(at.uHeat, look.heat ?? 1);
    if (inOneInk) {
      gl.depthFunc(gl.ALWAYS);
      gl.uniform1i(at.uDepthOnly, 0);
      gl.uniform1f(at.uBias, 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, segments);
      return;
    }
    // Three times, so a stretch nearer the camera is drawn over one farther off, whichever was
    // walked first: once for depth alone, the nearest stretch at each pixel, soft edge and all;
    // then in colour whatever lies behind that, and last the nearest itself, so its soft edge
    // blends over what's behind it. Nearer means by more than two of the line's widths, so a
    // stretch's own joins, and a strand running beside itself, keep walking order.
    gl.colorMask(false, false, false, false);
    gl.depthFunc(gl.LESS);
    gl.uniform1i(at.uDepthOnly, 1);
    gl.uniform1f(at.uBias, 0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, segments);
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    gl.uniform1i(at.uDepthOnly, 0);
    gl.uniform1f(at.uBias, ((2 * view.lineWidth) / view.scale) * DEPTH_OF_UNIT);
    gl.depthFunc(gl.GREATER);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, segments);
    gl.depthFunc(gl.LEQUAL);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, segments);
  };

  return {
    colorSpace,
    draw,
    dispose() {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      parts = null;
      last = null;
    },
  };
}

/** The program, its quad and its segments' buffer, wired up and bound (the context draws nothing
 *  else); null if it won't link, and why on the console, since then there's no line at all. */
function setUp(gl: WebGL2RenderingContext) {
  const program = gl.createProgram()!;
  const shaders = [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ].map(([type, source]) => {
    const shader = gl.createShader(type as number)!;
    gl.shaderSource(shader, source as string);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  gl.linkProgram(program);
  for (const shader of shaders) gl.deleteShader(shader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("The route's line won't draw:", gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  gl.bindVertexArray(gl.createVertexArray());
  // the quad: x −1 at a segment's start and +1 at its end, y −1 and +1 either side of it
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "aCorner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const instances = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, instances);
  for (const [name, size, offset] of [
    ["aFrom", 3, 0],
    ["aTo", 3, 3],
    ["aAlong", 2, 6],
    ["aHeat", 2, 8],
  ] as const) {
    const loc = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, GL_SEGMENT * 4, offset * 4);
    gl.vertexAttribDivisor(loc, 1);
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.enable(gl.DEPTH_TEST);
  const at = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])) as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  return { instances, at };
}
