// [Atlas] A39 : l'orbe, dessinée par la carte graphique (WebGL2), sans bibliothèque. Les points ne sont envoyés
// qu'une fois : tout le mouvement est calculé par les programmes ci-dessous, à partir du son.

/** Ce que l'orbe montre à un instant. Les quatre états vont de 0 à 1 et se fondent l'un dans l'autre. */
export interface OrbFrame {
  readonly time: number;
  /** Le volume, de 0 à 1. */
  readonly level: number;
  /** Le son des graves aux aigus, comme les barres d'un égaliseur, de 0 à 1. */
  readonly bands: Float32Array;
  readonly listen: number;
  readonly think: number;
  readonly speak: number;
  /** Sur un thème clair, l'orbe se dessine à l'encre au lieu de s'allumer. */
  readonly ink: boolean;
}
export const BANDS = 32;

export interface OrbPass {
  readonly draw: "points" | "lines" | "triangles";
  /** Le programme des points : écrit `gl_Position` et `vColor`. */
  readonly vertex: string;
  /** Nombres par point, pour chaque attribut, dans l'ordre de `data`. */
  readonly attributes: Readonly<Record<string, number>>;
  readonly data: Float32Array;
}
export interface OrbLook {
  readonly id: "bars" | "nested" | "shards";
  readonly name: string;
  readonly passes: () => ReadonlyArray<OrbPass>;
}

const HEAD = `#version 300 es
precision highp float; precision highp int;
uniform float uTime, uLevel, uListen, uThink, uSpeak, uInk, uPx, uBands[${BANDS}];
uniform vec2 uSize;
const float TAU = 6.28318530718;
/** Le son à une hauteur : 0, les graves ; 1, les aigus. */
float band(float x) {
  float f = clamp(x, 0., 1.) * ${BANDS - 1}.; int i = int(f);
  return mix(uBands[i], uBands[min(i + 1, ${BANDS - 1})], fract(f));
}
mat3 turnX(float a) { float s = sin(a), c = cos(a); return mat3(1., 0., 0., 0., c, s, 0., -s, c); }
mat3 turnY(float a) { float s = sin(a), c = cos(a); return mat3(c, 0., -s, 0., 1., 0., s, 0., c); }
mat3 turnZ(float a) { float s = sin(a), c = cos(a); return mat3(c, s, 0., -s, c, 0., 0., 0., 1.); }
float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
/** Vers dehors quand Claude parle, vers dedans quand c'est Louis. */
float push() { return uSpeak - .6 * uListen; }
/** La lumière d'ensemble : basse au repos, elle respire pendant la réflexion. */
float light() {
  float rest = .5 + .06 * sin(uTime * 1.3);
  float thinking = .62 + .2 * sin(uTime * 3.2);
  return rest * (1. - uListen - uThink - uSpeak) + thinking * uThink + (.72 + .5 * uLevel) * (uListen + uSpeak);
}
/** En petit, les traits se tassent : chacun s'éclaircit pour que l'orbe reste lisible. */
float crowd() { return pow(clamp(min(uSize.x, uSize.y) / uPx / 300., .1, 1.), .6); }
/** La couleur de Claude, ou ambre quand c'est Louis qui parle. */
vec3 voice(vec3 claude) {
  float white = dot(claude, vec3(.3, .5, .2));
  vec3 color = mix(claude, vec3(1., .56, .2) * (white * .9 + .16), uListen);
  // À l'encre, la même teinte avec la clarté inverse : le blanc devient noir.
  float flip = 1. - max(color.r, max(color.g, color.b)) - min(color.r, min(color.g, color.b));
  return clamp(color + uInk * flip, 0., 1.);
}
`;
const VERTEX = `out vec4 vColor;
vec4 place(vec3 p) { return vec4(p.xy * (4.4 / (4.4 - p.z)) * .7 * min(uSize.x, uSize.y) / uSize, 0., 1.); }
/** De 0, tout au fond, à 1, tout devant. */
float front(vec3 p) { return clamp(p.z * .5 + .5, 0., 1.); }
`;
const FLAT = `in vec4 vColor; out vec4 color;
void main() { float a = min(1., vColor.a); color = vec4(vColor.rgb * a, a); }`;
const ROUND = `in vec4 vColor; out vec4 color;
void main() {
  float a = min(1., vColor.a) * (1. - smoothstep(.3, .5, length(gl_PointCoord - .5)));
  color = vec4(vColor.rgb * a, a);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost())
    throw new Error(gl.getShaderInfoLog(shader) ?? "The orb could not be drawn.");
  return shader;
}

/** Prépare une orbe sur ce contexte ; `draw` la dessine dans tout le canevas, sur fond transparent. */
export function createOrbPainter(gl: WebGL2RenderingContext, look: OrbLook) {
  const passes = look.passes().map((pass) => {
    const program = gl.createProgram()!;
    const shaders = [
      compile(gl, gl.VERTEX_SHADER, HEAD + VERTEX + pass.vertex),
      compile(gl, gl.FRAGMENT_SHADER, HEAD + (pass.draw === "points" ? ROUND : FLAT)),
    ];
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
    for (const shader of shaders) gl.deleteShader(shader);
    const array = gl.createVertexArray()!;
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, pass.data, gl.STATIC_DRAW);
    const stride = Object.values(pass.attributes).reduce((sum, size) => sum + size, 0);
    let offset = 0;
    for (const [name, size] of Object.entries(pass.attributes)) {
      const at = gl.getAttribLocation(program, name);
      if (at >= 0) {
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride * 4, offset * 4);
      }
      offset += size;
    }
    const mode = { points: gl.POINTS, lines: gl.LINES, triangles: gl.TRIANGLES }[pass.draw];
    const at = (name: string) => gl.getUniformLocation(program, name);
    return {
      program,
      array,
      mode,
      count: pass.data.length / stride,
      uniforms: {
        time: at("uTime"),
        level: at("uLevel"),
        listen: at("uListen"),
        think: at("uThink"),
        speak: at("uSpeak"),
        ink: at("uInk"),
        px: at("uPx"),
        bands: at("uBands"),
        size: at("uSize"),
      },
    };
  });
  gl.bindVertexArray(null);
  return {
    /** `ratio` : pixels de l'écran par pixel de la page, pour garder la taille des points. */
    draw: (frame: OrbFrame, width: number, height: number, ratio: number) => {
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, frame.ink ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
      for (const { program, array, mode, count, uniforms } of passes) {
        gl.useProgram(program);
        gl.uniform1f(uniforms.time, frame.time);
        gl.uniform1f(uniforms.level, frame.level);
        gl.uniform1f(uniforms.listen, frame.listen);
        gl.uniform1f(uniforms.think, frame.think);
        gl.uniform1f(uniforms.speak, frame.speak);
        gl.uniform1f(uniforms.ink, frame.ink ? 1 : 0);
        gl.uniform1f(uniforms.px, ratio);
        gl.uniform1fv(uniforms.bands, frame.bands);
        gl.uniform2f(uniforms.size, width, height);
        gl.bindVertexArray(array);
        gl.drawArrays(mode, 0, count);
      }
      gl.bindVertexArray(null);
    },
    // Rend le contexte tout de suite : le navigateur en limite le nombre, et le graphe et le globe ont le leur.
    dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}
