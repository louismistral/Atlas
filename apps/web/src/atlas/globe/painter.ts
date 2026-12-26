// [Atlas] A36 : le dessin du globe sur la carte graphique (WebGL2), sans bibliothèque. Trois petits programmes :
// la boule, les pays, et un trait à bouts ronds pour tout le reste (contours, commandes, points, anneaux).
import { FACES, GRID } from "./cells";
import type { Vec, World } from "./world";

export type Rgb = readonly [number, number, number];
/** Une commande en direct : une onde rouge part d'elle et traverse le globe. */
export interface Wave {
  readonly from: Vec;
  /** Où en est l'onde, en radians depuis la commande. */
  readonly reach: number;
  readonly strength: number;
}
export interface Scene {
  readonly width: number;
  readonly height: number;
  /** Colonne par colonne. */
  readonly rotation: ReadonlyArray<number>;
  /** De la caméra au centre de la Terre, en rayons. */
  readonly distance: number;
  readonly focal: number;
  /** Décalage du centre vers le bas, en pixels. */
  readonly shift: number;
  readonly light: number;
  readonly ink: Rgb;
  /** Hexagones : le découpage ; null, des zones entières. */
  readonly cells: number | null;
  /** Côtes, frontières, limites de régions : épaisseur et opacité. */
  readonly borders: ReadonlyArray<readonly [width: number, alpha: number]>;
  readonly isNear: boolean;
  readonly marks: ReadonlyArray<number>;
  readonly wave: Wave | null;
}
export interface Texture {
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
  /** Couleurs déjà multipliées par leur opacité. */
  readonly data: Uint8Array;
}
/** Nombres par trait dans `Scene.marks` : a, b (points), couleur en a, couleur en b, épaisseur. */
const MARK = 15;
/** Zones par ligne dans la texture des zones. */
const ZONES = 64;
export const RED: Rgb = [1, 0.23, 0.19];

const HEAD = `#version 300 es
precision highp float; precision highp int;
uniform mat3 uTurn; uniform float uDistance, uFocal, uLight, uWaveStrength;
uniform vec2 uSize, uCenter, uDepth; uniform vec4 uWave;
const vec3 RED = vec3(${RED.join(",")});
vec4 place(vec3 p) {
  vec3 q = uTurn * p; float w = uDistance - q.z;
  return vec4(q.xy * uFocal * 2. / uSize + uCenter * w, uDepth.x * w + uDepth.y, w);
}
float facing(vec3 p) { vec3 q = uTurn * p; return dot(normalize(q), normalize(vec3(0., 0., uDistance) - q)); }
float wave(vec3 p) {
  if (uWaveStrength <= 0.) return 0.;
  float behind = (uWave.w - acos(clamp(dot(normalize(p), uWave.xyz), -1., 1.))) / .5;
  // Derrière le front, tout reste allumé jusqu'à ce que l'onde ait fait le tour.
  return uWaveStrength * (behind < 0. ? exp(-behind * behind * 40.) : .5 + .5 * exp(-behind * behind * 1.5));
}
`;
const SHADERS = {
  // La boule est invisible : elle cache les traits de l'autre côté et porte le reflet du bord.
  ball: [
    `in vec2 corner; out vec2 v;
void main() { v = corner * uSize; gl_Position = vec4(corner * 2. + uCenter, 0., 1.); }`,
    `in vec2 v; out vec4 color; uniform vec3 uInk;
void main() {
  float radius = uFocal / sqrt(uDistance * uDistance - 1.), r = length(v);
  vec3 ray = normalize(vec3(v, -uFocal));
  float b = uDistance * ray.z, h = b * b - uDistance * uDistance + 1.;
  gl_FragDepth = 1.;
  float halo = exp(-abs(r - radius) / (r > radius ? 16. + 30. * uWaveStrength : radius * .1));
  float rim = 1. - smoothstep(.4, 1.6, abs(r - radius));
  if (h > 0.) gl_FragDepth = (uDepth.x + uDepth.y / (uDistance - (uDistance + ray.z * (-b - sqrt(h))))) * .5 + .5;
  color = vec4(mix(uInk, RED, uWaveStrength), 1.) * min(1., halo * (.1 + .5 * uWaveStrength) + rim * (.34 + .5 * uWaveStrength)) * uLight;
}`,
  ],
  land: [
    `in vec4 point; out vec3 v; out vec4 zone; uniform sampler2D uZones;
void main() {
  int i = int(point.w + .5); zone = texelFetch(uZones, ivec2(i % ${ZONES}, i / ${ZONES}), 0);
  v = point.xyz; gl_Position = place(point.xyz * 1.0008);
}`,
    `in vec3 v; in vec4 zone; out vec4 color;
uniform sampler2D uCells; uniform mat3 uFaces[${FACES.length}]; uniform float uN, uPixel; uniform vec3 uInk;
void main() {
  vec3 p = normalize(v); float front = facing(p); if (front <= 0.) discard;
  vec4 fill = zone;
  if (uN > 0.) {
    vec3 b = vec3(0.); int face = 0;
    for (int i = 0; i < ${FACES.length}; i++) {
      vec3 c = p * uFaces[i];
      if (min(c.x, min(c.y, c.z)) >= -1e-6) { face = i; b = c; break; }
    }
    b *= uN / max(b.x + b.y + b.z, 1e-6);
    vec3 r = floor(b + .5), gap = abs(r - b); float over = r.x + r.y + r.z - uN;
    if (over != 0.) { if (gap.x >= gap.y && gap.x >= gap.z) r.x -= over; else if (gap.y >= gap.z) r.y -= over; else r.z -= over; }
    vec3 d = b - r;
    float edge = (1. - max(abs(d.x - d.y), max(abs(d.y - d.z), abs(d.z - d.x)))) * .5;
    fill = texelFetch(uCells, ivec2(face % 5, face / 5) * ${GRID} + ivec2(r.xy), 0);
    float line = .16 * (1. - smoothstep(0., 1.1, edge / uPixel)) * smoothstep(0., .35, front) * (1. - fill.a * .6);
    fill += vec4(uInk, 1.) * line;
  }
  float hit = wave(p) * .3;
  color = (fill * (1. - hit) + vec4(RED, 1.) * hit) * uLight;
}`,
  ],
  line: [
    `in vec2 corner; in vec3 a, b; in vec4 colorA, colorB; in float width;
out vec2 v; flat out float len, radius; out vec4 k; uniform float uIsBorder;
void main() {
  // Un contour sur la face arrière ne se dessine pas : c'est la moitié du travail.
  if (uIsBorder > 0. && facing(a) < 0. && facing(b) < 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float lift = uIsBorder > 0. ? 1.001 : 1.;
  vec4 A = place(a * lift), B = place(b * lift); vec2 half_ = uSize * .5, from = A.xy / A.w * half_, to = B.xy / B.w * half_, along = to - from;
  len = length(along); along = len > 1e-3 ? along / len : vec2(1., 0.);
  vec3 here = mix(a, b, corner.x); float hit = uIsBorder > 0. ? wave(here) : 0.;
  radius = (width + hit * 1.2) * .5;
  float reach = radius + 1.; vec2 at = mix(from, to, corner.x) + along * (corner.x * 2. - 1.) * reach + vec2(-along.y, along.x) * corner.y * reach;
  vec4 P = mix(A, B, corner.x);
  v = vec2(corner.x * len + (corner.x * 2. - 1.) * reach, corner.y * reach);
  k = mix(colorA, colorB, corner.x);
  if (uIsBorder > 0.) k = mix(k, vec4(RED, 1.), hit) * smoothstep(0., .1, facing(here));
  gl_Position = vec4(at / half_ * P.w, P.z - .0006 * P.w * (1. - uIsBorder), P.w);
}`,
    `in vec2 v; flat in float len, radius; in vec4 k; out vec4 color;
void main() {
  float d = length(vec2(max(max(-v.x, v.x - len), 0.), v.y));
  color = k * clamp(radius + .5 - d, 0., 1.) * uLight;
}`,
  ],
} as const;

export interface Painter {
  readonly zones: Texture;
  readonly cells: Texture;
  readonly upload: (texture: Texture) => void;
  readonly draw: (scene: Scene) => void;
  readonly dispose: () => void;
}

/** Null si la carte graphique ne sait pas faire. */
export function createPainter(canvas: HTMLCanvasElement, world: World): Painter | null {
  const context = canvas.getContext("webgl2", { antialias: true, powerPreference: "low-power" });
  if (context === null) return null;
  const gl = context;

  const build = ([vertex, fragment]: readonly [string, string]) => {
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, HEAD + source);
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
  const ball = build(SHADERS.ball);
  const land = build(SHADERS.land);
  const line = build(SHADERS.line);
  if (![ball, land, line].every(({ program }) => gl.getProgramParameter(program, gl.LINK_STATUS)))
    return null;

  const buffer = (data: Float32Array) => {
    const made = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, made);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return made;
  };
  const layout = (fill: () => void) => {
    const made = gl.createVertexArray();
    gl.bindVertexArray(made);
    fill();
    gl.bindVertexArray(null);
    return made;
  };
  /** Un attribut lu dans le tampon ouvert ; `each` : 1, une valeur par trait et non par coin. */
  const read = (place: number, size: number, stride: number, offset: number, each: 0 | 1) => {
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, size, gl.FLOAT, false, stride * 4, offset * 4);
    gl.vertexAttribDivisor(place, each);
  };
  const square = buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
  const ends = buffer(new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]));
  const ballLayout = layout(() => {
    gl.bindBuffer(gl.ARRAY_BUFFER, square);
    read(ball.attribute("corner"), 2, 2, 0, 0);
  });
  const landLayout = layout(() => {
    buffer(world.fill);
    read(land.attribute("point"), 4, 4, 0, 0);
  });
  const readEnds = () => {
    gl.bindBuffer(gl.ARRAY_BUFFER, ends);
    read(line.attribute("corner"), 2, 2, 0, 0);
  };
  const contours = world.contours.map((kinds) =>
    kinds.map((data) => ({
      count: data.length / 6,
      layout: layout(() => {
        readEnds();
        buffer(data);
        read(line.attribute("a"), 3, 6, 0, 1);
        read(line.attribute("b"), 3, 6, 3, 1);
      }),
    })),
  );
  const marks = gl.createBuffer();
  const marksLayout = layout(() => {
    readEnds();
    gl.bindBuffer(gl.ARRAY_BUFFER, marks);
    read(line.attribute("a"), 3, MARK, 0, 1);
    read(line.attribute("b"), 3, MARK, 3, 1);
    read(line.attribute("colorA"), 4, MARK, 6, 1);
    read(line.attribute("colorB"), 4, MARK, 10, 1);
    read(line.attribute("width"), 1, MARK, 14, 1);
  });
  const texture = (width: number, height: number): Texture => {
    const made = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return { texture: made, width, height, data: new Uint8Array(width * height * 4) };
  };
  const zones = texture(ZONES, Math.ceil(world.regions.length / ZONES));
  const cells = texture(GRID * 5, GRID * 4);
  const faces = new Float32Array(FACES.flatMap(({ rows }) => rows.flat()));

  const draw = (scene: Scene) => {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const [width, height] = [Math.round(scene.width * ratio), Math.round(scene.height * ratio)];
    if (canvas.width !== width || canvas.height !== height)
      Object.assign(canvas, { width, height });
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const { distance, ink, wave } = scene;
    const [near, far] = [(distance - 1) * 0.3, distance + 0.3];
    const use = ({ program, uniform }: typeof ball) => {
      gl.useProgram(program);
      gl.uniformMatrix3fv(uniform("uTurn"), false, scene.rotation);
      gl.uniform1f(uniform("uDistance"), distance);
      gl.uniform1f(uniform("uFocal"), scene.focal);
      gl.uniform2f(uniform("uSize"), scene.width, scene.height);
      gl.uniform2f(uniform("uCenter"), 0, (-2 * scene.shift) / scene.height);
      gl.uniform2f(
        uniform("uDepth"),
        (far + near) / (far - near),
        (-2 * far * near) / (far - near),
      );
      gl.uniform1f(uniform("uLight"), scene.light);
      gl.uniform4f(uniform("uWave"), ...(wave?.from ?? ([0, 0, 1] as const)), wave?.reach ?? 0);
      gl.uniform1f(uniform("uWaveStrength"), wave?.strength ?? 0);
      return uniform;
    };

    let uniform = use(ball);
    gl.uniform3f(uniform("uInk"), ...ink);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.ALWAYS);
    gl.bindVertexArray(ballLayout);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // La face arrière des pays et des contours se cache par le calcul : le test de profondeur, fait par pixel pour
    // la boule et par sous-pixel pour eux, les mitait près du bord.
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);
    uniform = use(land);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, cells.texture);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, zones.texture);
    gl.uniform1i(uniform("uZones"), 0);
    gl.uniform1i(uniform("uCells"), 1);
    gl.uniformMatrix3fv(uniform("uFaces"), false, faces);
    gl.uniform3f(uniform("uInk"), ...ink);
    gl.uniform1f(uniform("uN"), scene.cells ?? 0);
    gl.uniform1f(uniform("uPixel"), ((scene.cells ?? 0) / 1.107) * ((distance - 1) / scene.focal));
    gl.bindVertexArray(landLayout);
    gl.drawArrays(gl.TRIANGLES, 0, world.fill.length / 4);

    uniform = use(line);
    gl.uniform1f(uniform("uIsBorder"), 1);
    contours[scene.isNear ? 1 : 0]!.forEach(({ count, layout: kind }, index) => {
      const [thickness, alpha] = scene.borders[index]!;
      gl.bindVertexArray(kind);
      for (const name of ["colorA", "colorB"])
        gl.vertexAttrib4f(
          line.attribute(name),
          ink[0] * alpha,
          ink[1] * alpha,
          ink[2] * alpha,
          alpha,
        );
      gl.vertexAttrib1f(line.attribute("width"), thickness);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    });
    if (scene.marks.length > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.uniform1f(uniform("uIsBorder"), 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, marks);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(scene.marks), gl.DYNAMIC_DRAW);
      gl.bindVertexArray(marksLayout);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, scene.marks.length / MARK);
    }
    gl.bindVertexArray(null);
  };
  return {
    zones,
    cells,
    draw,
    upload: ({ texture: target, width, height, data }) => {
      gl.bindTexture(gl.TEXTURE_2D, target);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    },
    dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}
