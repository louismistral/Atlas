// [Atlas] A39 : les styles de l'orbe. Barres est celui de Louis ; les deux autres, d'après ses GIF, restent en réserve.
import type { OrbLook } from "./painter";
import { evenPoints, rings, seeded, triangleBall } from "./shapes";

const bars: OrbLook = {
  id: "bars",
  name: "Bars",
  passes: () => {
    const random = seeded(5);
    const points = evenPoints(1500).map((point) => ({ point, seed: random() }));
    // Le spectre fait le tour : les graves en haut, les aigus en bas, pareil à gauche et à droite.
    const rise = `float height(vec3 q, float s) {
  float e = band(.12 + .8 * abs(atan(q.x, q.y)) / (TAU * .5));
  return .035 + e * (.45 + .55 * s) * (.62 * uSpeak - .5 * uListen) + .03 * uThink * sin(uTime * 4. + q.y * 7.);
}`;
    return [
      {
        draw: "lines",
        attributes: { p: 3, s: 1, end: 1 },
        data: new Float32Array(
          points.flatMap(({ point, seed }) => [...point, seed, 0, ...point, seed, 1]),
        ),
        vertex: `in vec3 p; in float s, end; ${rise}
void main() {
  vec3 q = turnX(.25) * turnY(uTime * .25) * p; float f = front(q);
  q *= .74 + end * height(q, s);
  vColor = vec4(voice(vec3(.8, .92, 1.)), mix(.12, .85, end) * (.08 + .92 * f * f) * light() * crowd() * crowd()); gl_Position = place(q);
}`,
      },
      {
        draw: "points",
        attributes: { p: 3, s: 1 },
        data: new Float32Array(points.flatMap(({ point, seed }) => [...point, seed])),
        vertex: `in vec3 p; in float s; ${rise}
void main() {
  vec3 q = turnX(.25) * turnY(uTime * .25) * p; float f = front(q);
  q *= .74 + height(q, s);
  vColor = vec4(voice(vec3(1.)), (.06 + .94 * f * f) * light() * crowd() * crowd());
  gl_Position = place(q); gl_PointSize = (1.2 + 1.5 * f) * uPx;
}`,
      },
    ];
  },
};

const nested: OrbLook = {
  id: "nested",
  name: "Nested spheres",
  passes: () => {
    const random = seeded(23);
    return [
      {
        draw: "lines",
        attributes: { a: 1, shell: 1, u: 1, w: 1 },
        data: rings(4 * 32, 96, (index) => [Math.floor(index / 32), random(), random()]),
        vertex: `in float a, shell, u, w;
void main() {
  float size = shell < .5 ? .15 : shell < 1.5 ? .34 : shell < 2.5 ? .62 : 1.;
  // Les graves au centre, les aigus dehors.
  float e = band(.13 + .22 * shell), shiver = band(.35 + .18 * shell) * sin(a * 12. + uTime * 7. + u * 30.);
  float way = mod(shell, 2.) < .5 ? 1. : -1.;
  vec3 p = vec3(cos(a), sin(a), 0.);
  vec3 q = turnY(way * uTime * (.5 - .09 * shell) + w * TAU) * turnX(acos(2. * u - 1.)) * p;
  q *= size * (1. + push() * (e * mix(.8, .2, shell / 3.) + .045 * shiver));
  vColor = vec4(voice(vec3(.95, .97, 1.)), mix(.4, .13, shell / 3.) * (.35 + .65 * front(q / size)) * light() * crowd() * (1. + 1.4 * e * (uSpeak + uListen)));
  gl_Position = place(q);
}`,
      },
    ];
  },
};

const shards: OrbLook = {
  id: "shards",
  name: "Shards",
  passes: () => {
    const random = seeded(7);
    const inner = triangleBall(3, 0.11, random);
    const outer = triangleBall(2, 0.26, random);
    const corners = (ball: typeof inner, share: number) => {
      const out: number[] = [];
      for (const face of ball.faces) {
        if (random() > share) continue;
        const three = face.map((index) => ball.points[index]!);
        const center = [0, 1, 2].map((axis) => three.reduce((sum, p) => sum + p[axis]!, 0) / 3);
        const seed = random();
        for (const point of three) out.push(...point, ...center, seed);
      }
      return new Float32Array(out);
    };
    const lines = (ball: typeof inner, share: number) =>
      new Float32Array(
        ball.edges
          .filter(() => random() < share)
          .flatMap((edge) => edge.flatMap((index) => [...ball.points[index]!])),
      );
    const turn = "turnX(.35) * turnY(uTime * .22)";
    const wide = "turnZ(.5) * turnY(-uTime * .13)";
    return [
      {
        draw: "lines",
        attributes: { p: 3 },
        data: lines(inner, 1),
        vertex: `in vec3 p;
void main() {
  vec3 q = ${turn} * p * (1. + push() * band(abs(p.y) * .9) * .14); float f = front(q);
  vColor = vec4(voice(vec3(.62, .86, .82)), (.05 + .24 * f * f) * light() * crowd()); gl_Position = place(q);
}`,
      },
      {
        draw: "points",
        attributes: { p: 3 },
        data: new Float32Array(inner.points.flat()),
        vertex: `in vec3 p;
void main() {
  vec3 q = ${turn} * p * (1. + push() * band(abs(p.y) * .9) * .14); float f = front(q);
  vColor = vec4(voice(vec3(.3, 1., .6)), (.12 + .8 * f) * light());
  gl_Position = place(q); gl_PointSize = (1.6 + 1.8 * f) * uPx;
}`,
      },
      {
        draw: "triangles",
        attributes: { p: 3, c: 3, s: 1 },
        data: corners(inner, 0.34),
        vertex: `in vec3 p, c; in float s;
void main() {
  float e = band(.1 + .8 * s); mat3 turned = ${turn}; vec3 n = normalize(turned * c);
  vec3 q = turned * (c * (1. + e * e * (.36 * uSpeak - .3 * uListen)) + (p - c) * (.9 + .35 * e));
  float rim = 1. - abs(n.z);
  vColor = vec4(voice(vec3(.16, .95, 1.)), min(1., .03 + .85 * pow(rim, 2.4) * (.35 + .65 * s) + e * e * (.12 + .7 * rim) * (uSpeak + uListen)) * light() * crowd());
  gl_Position = place(q);
}`,
      },
      {
        draw: "lines",
        attributes: { p: 3 },
        data: lines(outer, 0.4),
        vertex: `in vec3 p;
void main() {
  vec3 q = ${wide} * p * (1.22 + .12 * uLevel * push()); float rim = 1. - abs(q.z) / 1.22;
  vColor = vec4(voice(vec3(.85, .55, .92)), (.06 + .5 * rim * rim) * light() * crowd()); gl_Position = place(q);
}`,
      },
      {
        draw: "triangles",
        attributes: { p: 3, c: 3, s: 1 },
        data: corners(outer, 0.16),
        vertex: `in vec3 p, c; in float s;
void main() {
  vec3 q = ${wide} * (c * (1.22 + .12 * uLevel * push()) + (p - c) * (.55 + .5 * band(s)));
  float rim = 1. - abs(q.z) / 1.22;
  vColor = vec4(voice(vec3(.8, .5, .88)), (.02 + .5 * rim * rim) * light()); gl_Position = place(q);
}`,
      },
    ];
  },
};

/** Le premier est celui de départ. */
export const ORB_LOOKS = [bars, nested, shards] as const;
