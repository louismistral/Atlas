// [Atlas] A36 : le dessin du globe sur la carte graphique (WebGL2), sans bibliothèque. Trois petits programmes :
// la boule, les pays, et un trait à bouts ronds pour tout le reste (contours, commandes, points, anneaux).
import { FACES, SIDE, TRIES } from "./cells";
import { dot, type Vec, type World } from "./world";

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
  /** Le même tableau d'une image à l'autre tant que rien n'y change. */
  readonly marks: Float32Array;
  /** La carte s'efface vers le haut : invisible au-dessus du premier, entière sous le second, en pixels. */
  readonly fade: readonly [from: number, to: number];
  readonly wave: Wave | null;
  /** Le petit globe : une lueur plus courte, ronde, qui s'éteint avant le bord de sa place. */
  readonly isMini: boolean;
}
export interface Texture<Data extends Uint8Array | Uint32Array> {
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
  readonly data: Data;
}
/** Nombres par trait dans `Scene.marks` : a, b (points), couleur en a, couleur en b, épaisseur en a, en b. */
const MARK = 16;
/** Points par ligne dans la texture des contours. */
const POINTS = 1024;
/** Zones par ligne dans la texture des zones. */
const ZONES = 64;
export const RED: Rgb = [1, 0.23, 0.19];
/** L'opacité d'une zone sans commande. */
export const EMPTY = 0.045;

const HEAD = `#version 300 es
precision highp float; precision highp int;
uniform mat3 uTurn; uniform float uDistance, uFocal, uLight, uWaveStrength;
uniform vec2 uSize, uCenter; uniform vec4 uWave;
const vec3 RED = vec3(${RED.join(",")});
vec4 place(vec3 p) {
  vec3 q = uTurn * p; float w = uDistance - q.z;
  return vec4(q.xy * uFocal * 2. / uSize + uCenter * w, 0., w);
}
/** D'un point déjà tourné, sur la sphère. */
float facing(vec3 q) { return (uDistance * q.z - 1.) * inversesqrt(uDistance * uDistance + 1. - 2. * uDistance * q.z); }
float wave(vec3 p) {
  if (uWaveStrength <= 0.) return 0.;
  float behind = (uWave.w - acos(clamp(dot(normalize(p), uWave.xyz), -1., 1.))) / .5;
  // Derrière le front, tout reste allumé jusqu'à ce que l'onde ait fait le tour.
  return uWaveStrength * (behind < 0. ? exp(-behind * behind * 40.) : .5 + .5 * exp(-behind * behind * 1.5));
}
`;
/** Un trait à bouts ronds, adouci d'un demi-pixel de chaque côté ; `radius` : ses rayons aux deux bouts. */
const stroke = (
  hide: string,
) => `in vec2 v; flat in float len; flat in vec2 radius; in vec4 k; out vec4 color;
uniform float uRatio;
void main() {
  ${hide}
  // Le calcul est fait en pixels de l'écran : la perspective de la carte graphique tordrait un trait large.
  vec2 q = v * gl_FragCoord.w; float along = clamp(q.x, 0., len);
  color = k * clamp(mix(radius.x, radius.y, along / max(len, 1e-3)) + .5 - length(q - vec2(along, 0.)), 0., 1.) * uLight;
}`;
/** Derrière la Terre : plus loin que le point où le regard touche la boule. */
const HIDDEN = `vec2 at = (gl_FragCoord.xy / uRatio - uSize * .5 * (1. + uCenter)) / uFocal;
  float far = 1. + dot(at, at), inside = 1. - (far - 1.) * (uDistance * uDistance - 1.);
  // Un peu de marge, pour que le point posé au sol reste entier.
  if (inside > 0. && far / (uDistance - sqrt(inside)) - gl_FragCoord.w > .001 / (uDistance - 1.) - .0003 / (uDistance + .3)) discard;`;
const SHADERS = {
  // La boule est invisible : elle cache les traits de l'autre côté et porte le reflet du bord.
  ball: [
    `in vec2 corner; out vec2 v;
void main() { v = corner * uSize; gl_Position = vec4(corner * 2. + uCenter, 0., 1.); }`,
    `in vec2 v; out vec4 color; uniform vec3 uInk; uniform float uMini;
void main() {
  float radius = uFocal / sqrt(uDistance * uDistance - 1.), r = length(v);
  float halo = exp(-abs(r - radius) / (r > radius ? (16. + 30. * uWaveStrength) * (1. - .5 * uMini) : radius * .1));
  halo *= 1. - uMini * smoothstep(radius, min(uSize.x, uSize.y) * .5, r);
  float rim = 1. - smoothstep(.4, 1.6, abs(r - radius));
  color = vec4(mix(uInk, RED, uWaveStrength), 1.) * min(1., halo * (.1 + .5 * uWaveStrength) + rim * (.34 + .5 * uWaveStrength)) * uLight;
}`,
  ],
  land: [
    `in vec3 point; in uint region; out vec3 v; flat out vec4 zone; flat out int near;
uniform sampler2D uZones; uniform mat3 uFaces[${FACES.length}]; uniform float uN;
void main() {
  int i = int(region); zone = texelFetch(uZones, ivec2(i % ${ZONES}, i / ${ZONES}), 0);
  v = point; gl_Position = place(point * 1.0008);
  // La face de l'icosaèdre où tombe ce coin : le plus souvent celle de tout le triangle.
  near = 0; float best = -1.;
  if (uN > 0.) for (int i = 0; i < ${FACES.length}; i++) {
    vec3 c = point * uFaces[i]; float inner = min(c.x, min(c.y, c.z));
    if (inner > best) { best = inner; near = i; }
  }
}`,
    `in vec3 v; flat in vec4 zone; flat in int near; out vec4 color;
uniform highp usampler2D uCells; uniform mat3 uFaces[${FACES.length}]; uniform float uN, uPixel; uniform vec3 uInk;
void main() {
  vec3 p = normalize(v); float front = facing(uTurn * p); if (front <= 0.) discard;
  vec4 fill = zone;
  if (uN > 0.) {
    int face = near; vec3 b = p * uFaces[face];
    if (min(b.x, min(b.y, b.z)) < -1e-6) for (int i = 0; i < ${FACES.length}; i++) {
      vec3 c = p * uFaces[i];
      if (min(c.x, min(c.y, c.z)) >= -1e-6) { face = i; b = c; break; }
    }
    b *= uN / max(b.x + b.y + b.z, 1e-6);
    vec3 r = floor(b + .5), gap = abs(r - b); float over = r.x + r.y + r.z - uN;
    if (over != 0.) { if (gap.x >= gap.y && gap.x >= gap.z) r.x -= over; else if (gap.y >= gap.z) r.y -= over; else r.z -= over; }
    vec3 d = b - r;
    float edge = (1. - max(abs(d.x - d.y), max(abs(d.y - d.z), abs(d.z - d.x)))) * .5;
    // La table de putCell, dans cells.ts.
    uint key = uint((face * 1024 + int(r.x)) * 1024 + int(r.y) + 1), slot = key * 0x9e3779b9u >> 18;
    fill = vec4(uInk, 1.) * ${EMPTY};
    for (int i = 0; i < ${TRIES}; i++) {
      uvec2 found = texelFetch(uCells, ivec2(slot % ${SIDE}u, slot / ${SIDE}u), 0).rg;
      if (found.x == key) fill = vec4(uvec4(found.y, found.y >> 8, found.y >> 16, found.y >> 24) & 255u) / 255.;
      if (found.x == key || found.x == 0u) break;
      slot = (slot + 1u) % ${SIDE * SIDE}u;
    }
    float line = .16 * (1. - smoothstep(0., 1.1, edge / uPixel)) * smoothstep(0., .35, front) * (1. - fill.a * .6);
    fill += vec4(uInk, 1.) * line;
  }
  float hit = wave(p) * .3;
  color = (fill * (1. - hit) + vec4(RED, 1.) * hit) * uLight;
}`,
  ],
  // Un contour : quatre coins par segment, calculés à partir de ses deux bouts lus dans une texture. Bien plus léger
  // pour la carte graphique qu'un petit objet répété par segment, comme les traits ci-dessous.
  border: [
    `uniform sampler2D uPoints; uniform vec4 uColor; uniform float uWidth;
out vec2 v; flat out float len; flat out vec2 radius; out vec4 k;
void main() {
  int i = gl_VertexID / 4; vec2 corner = vec2(gl_VertexID & 1, float(gl_VertexID & 2) - 1.);
  vec3 a = texelFetch(uPoints, ivec2(i % ${POINTS}, i / ${POINTS}), 0).xyz; i += 1;
  vec3 b = texelFetch(uPoints, ivec2(i % ${POINTS}, i / ${POINTS}), 0).xyz;
  vec3 qa = uTurn * a, qb = uTurn * b;
  // Un contour sur la face arrière ne se dessine pas : c'est la moitié du travail.
  if (max(qa.z, qb.z) * uDistance < 1.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 A = vec3(qa.xy * uFocal, uDistance - qa.z * 1.001), B = vec3(qb.xy * uFocal, uDistance - qb.z * 1.001);
  vec2 from = A.xy * 1.001 / A.z, to = B.xy * 1.001 / B.z, along = to - from;
  len = length(along); along = len > 1e-3 ? along / len : vec2(1., 0.);
  vec3 q = mix(qa, qb, corner.x); float hit = wave(mix(a, b, corner.x));
  radius = vec2((uWidth + hit * 1.2) * .5);
  float reach = radius.x + .5; vec2 at = mix(from, to, corner.x) + along * (corner.x * 2. - 1.) * reach + vec2(-along.y, along.x) * corner.y * reach;
  float w = mix(A.z, B.z, corner.x);
  v = vec2(corner.x * len + (corner.x * 2. - 1.) * reach, corner.y * reach) * w;
  k = mix(uColor, vec4(RED, 1.), hit) * smoothstep(0., .1, facing(q));
  gl_Position = vec4((at * 2. / uSize + uCenter) * w, 0., w);
}`,
    stroke(""),
  ],
  // Ne dessine rien : multiplie ce qui est déjà là. Un masque de la page le ferait refaire à chaque image.
  fade: [
    `uniform vec2 uFade; out float y;
void main() {
  y = gl_VertexID < 2 ? 0. : uFade.y;
  gl_Position = vec4(float(gl_VertexID & 1) * 2. - 1., 1. - y * 2. / uSize.y, 0., 1.);
}`,
    `in float y; uniform vec2 uFade; out vec4 color;
void main() { color = vec4(clamp((y - uFade.x) / (uFade.y - uFade.x), 0., 1.)); }`,
  ],
  line: [
    `in vec2 corner; in vec3 a, b; in vec4 colorA, colorB; in vec2 widths;
out vec2 v; flat out float len; flat out vec2 radius; out vec4 k;
void main() {
  vec4 A = place(a), B = place(b); vec2 half_ = uSize * .5, from = A.xy / A.w * half_, to = B.xy / B.w * half_, along = to - from;
  len = length(along); along = len > 1e-3 ? along / len : vec2(1., 0.);
  radius = widths * .5;
  float reach = max(radius.x, radius.y) + 1.; vec2 at = mix(from, to, corner.x) + along * (corner.x * 2. - 1.) * reach + vec2(-along.y, along.x) * corner.y * reach;
  vec4 P = mix(A, B, corner.x);
  v = vec2(corner.x * len + (corner.x * 2. - 1.) * reach, corner.y * reach) * P.w;
  k = mix(colorA, colorB, corner.x);
  gl_Position = vec4(at / half_ * P.w, 0., P.w);
}`,
    stroke(HIDDEN),
  ],
} as const;

export interface Painter {
  /** Une couleur par région, déjà multipliée par son opacité. */
  readonly zones: Texture<Uint8Array>;
  /** Remplie par `putCell`. */
  readonly cells: Texture<Uint32Array>;
  readonly upload: (texture: Texture<Uint8Array | Uint32Array>) => void;
  readonly draw: (scene: Scene) => void;
  readonly dispose: () => void;
}

/** Null si la carte graphique ne sait pas faire. */
export function createPainter(canvas: HTMLCanvasElement, world: World): Painter | null {
  const context = canvas.getContext("webgl2", {
    antialias: false,
    depth: false,
    powerPreference: "low-power",
  });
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
  const border = build(SHADERS.border);
  const line = build(SHADERS.line);
  const fade = build(SHADERS.fade);
  if (
    ![ball, land, border, line, fade].every(({ program }) =>
      gl.getProgramParameter(program, gl.LINK_STATUS),
    )
  )
    return null;

  const buffer = (data: Float32Array | Int16Array) => {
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
  const triangles = (indices: Uint32Array) => {
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  };
  const lands = world.fill.map(({ corners, indices, patches }) => ({
    patches,
    size: 1,
    layout: layout(() => {
      buffer(corners);
      const [point, region] = [land.attribute("point"), land.attribute("region")];
      gl.enableVertexAttribArray(point);
      gl.vertexAttribPointer(point, 3, gl.SHORT, true, 8, 0);
      gl.enableVertexAttribArray(region);
      gl.vertexAttribIPointer(region, 1, gl.UNSIGNED_SHORT, 8, 6);
      triangles(indices);
    }),
  }));
  const readEnds = () => {
    gl.bindBuffer(gl.ARRAY_BUFFER, ends);
    read(line.attribute("corner"), 2, 2, 0, 0);
  };
  const points = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, points);
  const rows = Math.ceil(world.points.length / 3 / POINTS);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB32F, POINTS, rows);
  const padded = new Float32Array(POINTS * rows * 3);
  padded.set(world.points);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, POINTS, rows, gl.RGB, gl.FLOAT, padded);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  /** Deux triangles par segment ; les quatre coins du point n portent les numéros 4n à 4n + 3. */
  const contours = world.contours.map((kinds) =>
    kinds.map(({ indices, patches }) => {
      const corners = new Uint32Array(indices.length * 6);
      indices.forEach((start, index) => {
        const first = start * 4;
        corners.set([first, first + 1, first + 2, first + 2, first + 1, first + 3], index * 6);
      });
      return { patches, size: 6, layout: layout(() => triangles(corners)) };
    }),
  );
  const marks = gl.createBuffer();
  let sent: Float32Array | null = null;
  const marksLayout = layout(() => {
    readEnds();
    gl.bindBuffer(gl.ARRAY_BUFFER, marks);
    read(line.attribute("a"), 3, MARK, 0, 1);
    read(line.attribute("b"), 3, MARK, 3, 1);
    read(line.attribute("colorA"), 4, MARK, 6, 1);
    read(line.attribute("colorB"), 4, MARK, 10, 1);
    read(line.attribute("widths"), 2, MARK, 14, 1);
  });
  const texture = <Data extends Uint8Array | Uint32Array>(
    width: number,
    height: number,
    data: Data,
  ): Texture<Data> => {
    const made = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, made);
    const kind = data instanceof Uint8Array ? gl.RGBA8 : gl.RG32UI;
    gl.texStorage2D(gl.TEXTURE_2D, 1, kind, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return { texture: made, width, height, data };
  };
  const zoneRows = Math.ceil(world.regions.length / ZONES);
  const zones = texture(ZONES, zoneRows, new Uint8Array(ZONES * zoneRows * 4));
  const cells = texture(SIDE, SIDE, new Uint32Array(SIDE * SIDE * 2));
  const faces = new Float32Array(FACES.flatMap(({ rows }) => rows.flat()));

  // Seul le bord des pays a besoin de l'antialiasing de la carte graphique : tout le reste est déjà adouci par le
  // calcul, et des milliers de contours qui se recouvrent y coûtent cinq fois plus cher.
  const smooth = gl.createFramebuffer();
  const samples = gl.createRenderbuffer();
  let isSized = false;

  /** Dessine les morceaux de Terre à moins de `sight` radians du milieu de l'écran, les voisins d'un seul coup. */
  const drawPatches = (
    { patches, size, layout: kind }: (typeof lands)[number],
    front: Vec,
    sight: number,
  ) => {
    gl.bindVertexArray(kind);
    let [from, count] = [0, 0];
    const flush = () => {
      if (count > 0) gl.drawElements(gl.TRIANGLES, count * size, gl.UNSIGNED_INT, from * size * 4);
    };
    for (const patch of patches) {
      if (dot(patch.center, front) < Math.cos(Math.min(Math.PI, sight + patch.reach))) continue;
      if (patch.from !== from + count) {
        flush();
        [from, count] = [patch.from, 0];
      }
      count += patch.count;
    }
    flush();
  };

  const draw = (scene: Scene) => {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const [width, height] = [Math.round(scene.width * ratio), Math.round(scene.height * ratio)];
    if (canvas.width !== width || canvas.height !== height || !isSized) {
      isSized = true;
      Object.assign(canvas, { width, height });
      gl.bindRenderbuffer(gl.RENDERBUFFER, samples);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA8, width, height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, smooth);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, samples);
    }
    gl.viewport(0, 0, width, height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const { distance, ink, wave, rotation, focal, shift } = scene;
    const front: Vec = [rotation[2]!, rotation[5]!, rotation[8]!];
    // Du milieu de l'écran à l'horizon, ou au coin le plus loin quand la Terre déborde.
    const corner = Math.hypot(scene.width / 2, scene.height / 2 + Math.abs(shift)) + 4;
    const reach = (distance * corner) / Math.hypot(corner, focal);
    const sight =
      reach < 1 ? Math.asin(reach) - Math.atan(corner / focal) : Math.acos(1 / distance);
    const use = ({ program, uniform }: typeof ball) => {
      gl.useProgram(program);
      gl.uniformMatrix3fv(uniform("uTurn"), false, rotation);
      gl.uniform1f(uniform("uDistance"), distance);
      gl.uniform1f(uniform("uFocal"), focal);
      gl.uniform2f(uniform("uSize"), scene.width, scene.height);
      gl.uniform2f(uniform("uCenter"), 0, (-2 * shift) / scene.height);
      gl.uniform1f(uniform("uLight"), scene.light);
      gl.uniform4f(uniform("uWave"), ...(wave?.from ?? ([0, 0, 1] as const)), wave?.reach ?? 0);
      gl.uniform1f(uniform("uWaveStrength"), wave?.strength ?? 0);
      return uniform;
    };

    gl.bindFramebuffer(gl.FRAMEBUFFER, smooth);
    gl.clear(gl.COLOR_BUFFER_BIT);
    let uniform = use(land);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, cells.texture);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, zones.texture);
    gl.uniform1i(uniform("uZones"), 0);
    gl.uniform1i(uniform("uCells"), 1);
    gl.uniformMatrix3fv(uniform("uFaces"), false, faces);
    gl.uniform3f(uniform("uInk"), ...ink);
    gl.uniform1f(uniform("uN"), scene.cells ?? 0);
    gl.uniform1f(uniform("uPixel"), ((scene.cells ?? 0) / 1.107) * ((distance - 1) / focal));
    gl.enable(gl.CULL_FACE);
    drawPatches(lands[scene.isNear ? 1 : 0]!, front, sight);
    gl.disable(gl.CULL_FACE);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // La boule passe sous les pays.
    uniform = use(ball);
    gl.uniform3f(uniform("uInk"), ...ink);
    gl.uniform1f(uniform("uMini"), scene.isMini ? 1 : 0);
    gl.blendFunc(gl.ONE_MINUS_DST_ALPHA, gl.ONE);
    gl.bindVertexArray(ballLayout);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    uniform = use(border);
    gl.bindTexture(gl.TEXTURE_2D, points);
    gl.uniform1i(uniform("uPoints"), 0);
    contours[scene.isNear ? 1 : 0]!.forEach((kind, index) => {
      const [thickness, alpha] = scene.borders[index]!;
      gl.uniform4f(uniform("uColor"), ink[0] * alpha, ink[1] * alpha, ink[2] * alpha, alpha);
      gl.uniform1f(uniform("uWidth"), thickness);
      drawPatches(kind, front, sight);
    });
    if (scene.marks.length > 0) {
      gl.uniform1f(use(line)("uRatio"), ratio);
      if (scene.marks !== sent) {
        sent = scene.marks;
        gl.bindBuffer(gl.ARRAY_BUFFER, marks);
        gl.bufferData(gl.ARRAY_BUFFER, sent, gl.DYNAMIC_DRAW);
      }
      gl.bindVertexArray(marksLayout);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, scene.marks.length / MARK);
    }
    gl.bindVertexArray(null);
    gl.uniform2f(use(fade)("uFade"), ...scene.fade);
    gl.blendFunc(gl.ZERO, gl.SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  return {
    zones,
    cells,
    draw,
    upload: ({ texture: target, width, height, data }) => {
      gl.bindTexture(gl.TEXTURE_2D, target);
      const [format, type] =
        data instanceof Uint8Array ? [gl.RGBA, gl.UNSIGNED_BYTE] : [gl.RG_INTEGER, gl.UNSIGNED_INT];
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, format, type, data);
    },
    dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}
