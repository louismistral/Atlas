// [Atlas] A35 : le dessin des styles de l'espace sur la carte graphique (WebGL2), sans bibliothèque : les points, les
// traits, et le cerveau. Un point sait d'où il vient, où il va et quand il est né : changer de style, de date ou de
// couleur ne lui fait rien recalculer.
import { GRAPH_FAMILIES } from "../families";
import { AGE_STOPS, AGES, type Rgb } from "../colors";
import { type Solid, STROKE } from "./space";

/** La distance de l'œil au milieu, en unités du graphe : 400 du milieu au bord. */
const EYE = 1680;
export interface SpaceColors {
  readonly paper: Rgb;
  /** Dans l'ordre de `TONES`. */
  readonly tones: ReadonlyArray<Rgb>;
  readonly families: ReadonlyArray<Rgb>;
  readonly ages: ReadonlyArray<Rgb>;
  readonly isDark: boolean;
}
export interface SpaceFrame {
  readonly width: number;
  readonly height: number;
  /** Pixels par unité, et où tombe le milieu depuis celui du panneau. */
  readonly scale: number;
  readonly middle: readonly [x: number, y: number];
  /** Colonne par colonne. */
  readonly turn: ReadonlyArray<number>;
  readonly isFlat: boolean;
  readonly colors: SpaceColors;
  /** Où en est le voyage des points vers leur place, de 0 à 1. */
  readonly part: number;
  /** Taille d'un point, en pixels. */
  readonly dot: number;
  readonly day: number;
  /** Une date passée : les fichiers du jour brillent. */
  readonly isPast: boolean;
  readonly isByAge: boolean;
  /** La lumière de ce qui n'est pas mis en avant, et de ce qui l'est. */
  readonly focus: readonly [others: number, lit: number];
}

const VIEW = `#version 300 es
precision highp float; precision highp int;
uniform mat3 uTurn; uniform vec2 uSize, uMiddle; uniform float uScale, uEye, uDay;
/** Le point à l'écran, en pixels depuis le milieu, et sa profondeur vers l'œil. */
vec3 see(vec3 p) {
  vec3 q = uTurn * p; float k = uEye > 0. ? uEye / (uEye - q.z) : 1.;
  return vec3(q.xy * k * uScale + vec2(uMiddle.x, -uMiddle.y), q.z);
}
vec4 clip(vec3 at, float lift) { return vec4(at.xy * 2. / uSize, clamp(-(at.z + lift) / 1600., -1., 1.), 1.); }
uniform vec3 uAges[${AGES.length}]; uniform float uStops[${AGES.length}], uIsByAge;
vec3 ageColor(float days) {
  float old = log2(1. + max(days, 0.)); vec3 tint = uAges[${AGES.length - 1}];
  for (int i = ${AGES.length - 2}; i >= 0; i--) if (old < uStops[i + 1]) tint = mix(uAges[i], uAges[i + 1], clamp((old - uStops[i]) / (uStops[i + 1] - uStops[i]), 0., 1.));
  return tint;
}
float mist(float z) { return uEye > 0. ? clamp(1. + z * .00105, .35, 1.5) : 1.; }
`;
const FAMILIES = GRAPH_FAMILIES.length;
const POINT = [
  `${VIEW}
in vec4 a, b, kind; in float lit; out vec4 color; flat out float radius;
uniform float uPart, uDot, uIsPast, uRatio, uIsDark;
uniform vec2 uFocus; uniform vec3 uFamilies[${FAMILIES}];
void main() {
  // kind : taille, naissance, famille, retard au départ.
  float t = clamp(uPart * 1.35 - kind.w * .35, 0., 1.); t = 1. - pow(1. - t, 3.);
  vec4 p = mix(a, b, t); float age = uDay - kind.y;
  if (age < 0. || p.w <= .001) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 at = see(p.xyz); float near = mist(at.z), fresh = uIsPast * exp(-age * 1.3);
  vec3 tint = uIsByAge > .5 ? ageColor(age) : uFamilies[int(kind.z)];
  float on = mix(uFocus.x, uFocus.y, lit);
  radius = max(1.2, kind.x * uDot * (1. + fresh * 1.5) * (.55 + .45 * near)) * uRatio * .5; gl_PointSize = radius * 2. + 1.;
  color = vec4(mix(tint, vec3(uIsDark), fresh * .35), p.w * near * on * (1. + fresh * 1.6));
  gl_Position = clip(at, 6.);
}`,
  `in vec4 color; flat in float radius; out vec4 o;
void main() {
  float d = length(gl_PointCoord - .5) * (radius * 2. + 1.);
  float a = clamp(color.a * clamp(radius + .5 - d, 0., 1.), 0., 1.); o = vec4(color.rgb * a, a);
}`,
] as const;
const LINE = [
  `${VIEW}
in vec2 corner; in vec3 a, b; in vec4 look; in float born; out vec4 color; out vec2 v; flat out float len, radius, square;
uniform vec3 uTones[4]; uniform float uAlpha;
void main() {
  if (born > uDay) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 A = see(a), B = see(b); vec2 along = B.xy - A.xy; len = length(along); along = len > 1e-3 ? along / len : vec2(1., 0.);
  square = step(look.w, 0.); float width = look.w < 0. ? -look.w * uScale : look.w; radius = max(width, .75) * .5; float reach = radius + 1.;
  vec3 at = mix(A, B, corner.x); at.xy += along * (corner.x * 2. - 1.) * reach + vec2(-along.y, along.x) * corner.y * reach;
  v = vec2(corner.x * len + (corner.x * 2. - 1.) * reach, corner.y * reach);
  vec3 tone = look.x < 3.5 ? uTones[int(look.x)] : uIsByAge > .5 ? ageColor(uDay - born) : uTones[0];
  color = vec4(tone, mix(look.y, look.z, corner.x) * uAlpha * mist(at.z) * min(1., width / .75));
  gl_Position = clip(at, 0.);
}`,
  `in vec4 color; in vec2 v; flat in float len, radius, square; out vec4 o;
void main() {
  float past = max(-v.x, v.x - len), d = length(vec2(max(past, 0.), v.y));
  float inside = square > .5 ? clamp(radius + .5 - abs(v.y), 0., 1.) * clamp(.5 - past, 0., 1.) : clamp(radius + .5 - d, 0., 1.);
  float a = clamp(color.a * inside, 0., 1.); o = vec4(color.rgb * a, a);
}`,
] as const;
const SOLID = [
  `${VIEW}
in vec3 corner, normal; in float sky; out vec3 n; out float open; uniform vec4 uPlace;
void main() { n = uTurn * normal; open = sky; gl_Position = clip(see((corner - uPlace.xyz) * uPlace.w), 0.); }`,
  `in vec3 n; in float open; out vec4 o; uniform vec3 uInk, uPaper; uniform float uIsDark, uAlpha;
void main() {
  vec3 m = normalize(n); float rim = pow(1. - abs(m.z), 2.4);
  float dark = .035 + .27 * open * (.3 + .7 * clamp(m.y * .55 + m.z * .5 - m.x * .2, 0., 1.)) + .42 * rim * (.2 + .8 * open);
  float light = .05 + .3 * (1. - open) + .1 * (1. - clamp(m.y * .6 + m.z * .6, 0., 1.)) + .3 * rim;
  o = vec4(mix(uPaper, uInk, (uIsDark > .5 ? dark : light) * uAlpha), 1.);
}`,
] as const;

/** Nombres par point dans `kind` : taille, naissance, famille, retard. */
export const KIND = 4;
/** Les naissances sont comptées d'ici : la carte graphique arrondit les grands nombres. */
export const EPOCH = 20_000;

/** Null si la carte graphique ne sait pas faire. */
export function createSpacePainter(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("webgl2", {
    alpha: false,
    antialias: true,
    powerPreference: "low-power",
  });
  if (context === null) return null;
  const gl = context;
  const build = ([vertex, fragment]: readonly [string, string]) => {
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float;\n${fragment}`],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    const places = new Map<string, WebGLUniformLocation | null>();
    const uniform = (name: string) => {
      if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
      return places.get(name)!;
    };
    return { program, uniform, attribute: (name: string) => gl.getAttribLocation(program, name) };
  };
  const [point, line, solid] = [build(POINT), build(LINE), build(SOLID)];
  if (![point, line, solid].every(({ program }) => gl.getProgramParameter(program, gl.LINK_STATUS)))
    return null;

  const names = ["from", "to", "kind", "lit", "strokes", "hot"] as const;
  const buffers = Object.fromEntries(names.map((name) => [name, gl.createBuffer()])) as Record<
    (typeof names)[number],
    WebGLBuffer
  >;
  const read = (place: number, size: number, stride: number, offset: number, each: 0 | 1) => {
    if (place === -1) return;
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, size, gl.FLOAT, false, stride * 4, offset * 4);
    gl.vertexAttribDivisor(place, each);
  };
  const layout = (fill: () => void) => {
    const made = gl.createVertexArray();
    gl.bindVertexArray(made);
    fill();
    gl.bindVertexArray(null);
    return made;
  };
  const points = layout(() => {
    for (const [name, buffer] of [
      ["a", buffers.from],
      ["b", buffers.to],
      ["kind", buffers.kind],
    ] as const) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      read(point.attribute(name), 4, 4, 0, 0);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.lit);
    const lit = point.attribute("lit");
    gl.enableVertexAttribArray(lit);
    gl.vertexAttribPointer(lit, 1, gl.UNSIGNED_BYTE, true, 0, 0);
  });
  const ends = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, ends);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const linesOf = (buffer: WebGLBuffer) =>
    layout(() => {
      gl.bindBuffer(gl.ARRAY_BUFFER, ends);
      read(line.attribute("corner"), 2, 2, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      read(line.attribute("a"), 3, STROKE, 0, 1);
      read(line.attribute("b"), 3, STROKE, 3, 1);
      read(line.attribute("look"), 4, STROKE, 6, 1);
      read(line.attribute("born"), 1, STROKE, 10, 1);
    });
  const lines = { strokes: linesOf(buffers.strokes), hot: linesOf(buffers.hot) };
  const counts = { points: 0, strokes: 0, hot: 0 };

  let body: {
    readonly source: Solid;
    readonly layout: WebGLVertexArrayObject;
    readonly count: number;
  } | null = null;
  let bodyPlace: ReadonlyArray<number> = [0, 0, 0, 1];
  const loadBody = (source: Solid) => {
    const made = layout(() => {
      const fill = (
        name: string,
        data: Float32Array | Int8Array | Uint8Array,
        size: number,
        type: number,
      ) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, data as BufferSource, gl.STATIC_DRAW);
        const place = solid.attribute(name);
        gl.enableVertexAttribArray(place);
        gl.vertexAttribPointer(place, size, type, type !== gl.FLOAT, 0, 0);
      };
      fill("corner", source.corners, 3, gl.FLOAT);
      fill("normal", source.normals, 3, gl.BYTE);
      fill("sky", source.sky, 1, gl.UNSIGNED_BYTE);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, source.indices as BufferSource, gl.STATIC_DRAW);
    });
    return { source, layout: made, count: source.indices.length };
  };

  const draw = (frame: SpaceFrame) => {
    const { width, height, colors, part, isFlat, focus } = frame;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const [wide, tall] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== wide) canvas.width = wide;
    if (canvas.height !== tall) canvas.height = tall;
    gl.viewport(0, 0, wide, tall);
    gl.clearColor(...colors.paper, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const use = ({ program, uniform }: typeof point) => {
      gl.useProgram(program);
      gl.uniformMatrix3fv(uniform("uTurn"), false, frame.turn);
      gl.uniform2f(uniform("uSize"), width, height);
      gl.uniform2f(uniform("uMiddle"), ...frame.middle);
      gl.uniform1f(uniform("uScale"), frame.scale);
      gl.uniform1f(uniform("uEye"), isFlat ? 0 : EYE);
      gl.uniform1f(uniform("uDay"), frame.day - EPOCH);
      gl.uniform1f(uniform("uIsDark"), colors.isDark ? 1 : 0);
      gl.uniform1f(uniform("uIsByAge"), frame.isByAge ? 1 : 0);
      gl.uniform3fv(uniform("uAges"), colors.ages.flat());
      gl.uniform1fv(uniform("uStops"), AGE_STOPS);
      return uniform;
    };
    // Les traits et la surface arrivent quand les points sont presque en place.
    const settled = Math.max(0, Math.min(1, part * 2.2 - 1.2));
    if (body !== null) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      const uniform = use(solid);
      gl.uniform4f(uniform("uPlace"), ...(bodyPlace as [number, number, number, number]));
      gl.uniform3f(uniform("uInk"), ...colors.tones[0]!);
      gl.uniform3f(uniform("uPaper"), ...colors.paper);
      gl.uniform1f(uniform("uAlpha"), settled);
      gl.bindVertexArray(body.layout);
      gl.drawElements(gl.TRIANGLES, body.count, gl.UNSIGNED_SHORT, 0);
      gl.depthMask(false);
    } else gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    // Sur fond sombre, ce qui se superpose s'éclaire ; sur fond clair, ça se couvre.
    if (colors.isDark) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const drawLines = (which: "strokes" | "hot", alpha: number) => {
      if (counts[which] === 0 || alpha === 0) return;
      const uniform = use(line);
      gl.uniform3fv(uniform("uTones"), colors.tones.flat());
      gl.uniform1f(uniform("uAlpha"), alpha);
      gl.bindVertexArray(lines[which]);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, counts[which]);
    };
    drawLines("strokes", settled * focus[0]);
    if (counts.points > 0) {
      const uniform = use(point);
      gl.uniform1f(uniform("uPart"), part);
      gl.uniform1f(uniform("uDot"), frame.dot);
      gl.uniform1f(uniform("uRatio"), ratio);
      gl.uniform1f(uniform("uIsPast"), frame.isPast ? 1 : 0);
      gl.uniform2f(uniform("uFocus"), ...focus);
      gl.uniform3fv(uniform("uFamilies"), colors.families.flat());
      gl.bindVertexArray(points);
      gl.drawArrays(gl.POINTS, 0, counts.points);
    }
    drawLines("hot", 1);
    gl.bindVertexArray(null);
  };

  const send = (name: (typeof names)[number], data: Float32Array | Uint8Array) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[name]);
    gl.bufferData(gl.ARRAY_BUFFER, data as BufferSource, gl.DYNAMIC_DRAW);
  };
  return {
    draw,
    send: (name: "from" | "to" | "kind" | "lit", data: Float32Array | Uint8Array) => {
      send(name, data);
      if (name === "to") counts.points = data.length / 4;
    },
    sendStrokes: (name: "strokes" | "hot", data: Float32Array) => {
      send(name, data);
      counts[name] = data.length / STROKE;
    },
    /** `place` : ce qui se met au milieu, puis l'échelle. */
    setSolid: (source: Solid | undefined, place: ReadonlyArray<number>) => {
      bodyPlace = place;
      if (body?.source !== source) body = source ? loadBody(source) : null;
    },
    dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}
export type SpacePainter = NonNullable<ReturnType<typeof createSpacePainter>>;
/** Où un point de l'espace tombe, en unités du graphe depuis le milieu ; `z` : vers l'œil. Le même calcul que `see`. */
export function project(
  turn: ReadonlyArray<number>,
  isFlat: boolean,
  x: number,
  y: number,
  z: number,
) {
  const depth = turn[2]! * x + turn[5]! * y + turn[8]! * z;
  const near = isFlat ? 1 : EYE / (EYE - depth);
  return {
    x: (turn[0]! * x + turn[3]! * y + turn[6]! * z) * near,
    y: -(turn[1]! * x + turn[4]! * y + turn[7]! * z) * near,
    z: depth,
  };
}
/** Colonne par colonne. */
export function turnOf(yaw: number, pitch: number) {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  return [cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy];
}
