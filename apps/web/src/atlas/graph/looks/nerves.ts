// [Atlas] A35 : Nerves. Ce que lisent les agents (notes, documents, code, données) tapisse un cerveau ; la matière
// (images, fichiers de design) court dans les nerfs. Un dossier garde un même endroit : un morceau de cortex, un nerf.
// Le modèle : Z-Anatomy et BodyParts3D, voir `nerves.md`.
import type { GraphFamily } from "../families";
import type { FileFilters } from "../graph";
import { folderEdges, type GraphData } from "../links";
import modelUrl from "./nerves.bin?url";
import {
  chanceOf,
  clamp,
  createStrokes,
  mix,
  mixed,
  readPlots,
  rootName,
  scaled,
  shareOut,
  type Solid,
  type SpaceLook,
  type SpaceName,
  type Vec,
} from "./space";

/** Ce que les agents lisent ; le reste est de la matière. */
const READ: ReadonlyArray<GraphFamily> = ["notes", "documents", "code", "data"];
/** Unités du fichier par mètre. */
const PER_METER = 36_000;
/** Le milieu du cerveau, au-dessus du milieu du corps, en mètres. */
const HEAD: Vec = [0, 0.798, 0.01];
const HEAD_REACH = 0.108;
const BODY_REACH = 0.9;
const MOST_LINKS = 1500;

export interface NerveModel {
  readonly solid: Solid;
  /** Surface visible cumulée, triangle par triangle : cortex et cervelet seulement, voisins à la suite. */
  readonly areas: Float64Array;
  /** Chaque nerf, un brin après l'autre, rangés par région du corps. */
  readonly strands: ReadonlyArray<{ readonly points: ReadonlyArray<Vec>; readonly width: number }>;
}

const SMOOTH_STEPS = 3;
/** Une courbe qui passe par chaque point du nerf (spline de Catmull-Rom) : le fichier n'en garde que quelques-uns. */
const smoothed = (points: ReadonlyArray<Vec>) =>
  points.flatMap((point, index) => {
    const next = points[index + 1];
    if (!next) return [point];
    const [before, after] = [points[index - 1] ?? point, points[index + 2] ?? next];
    return Array.from({ length: SMOOTH_STEPS }, (_, step): Vec => {
      const t = step / SMOOTH_STEPS;
      const on = (axis: 0 | 1 | 2) => {
        const [a, b, c, d] = [before[axis], point[axis], next[axis], after[axis]];
        return b + (t / 2) * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
      };
      return [on(0), on(1), on(2)];
    });
  });

/** Le fichier : un en-tête de cinq nombres, puis les tableaux à la suite. */
export function readModel(buffer: ArrayBuffer): NerveModel {
  const [corners, faces, outer, strandCount, nervePoints] = new Uint32Array(buffer, 0, 5);
  let offset = 20;
  const take = <Data>(
    Kind: {
      new (buffer: ArrayBuffer, offset: number, length: number): Data;
      BYTES_PER_ELEMENT: number;
    },
    length: number,
  ) => {
    const data = new Kind(buffer, offset, length);
    offset += length * Kind.BYTES_PER_ELEMENT;
    return data;
  };
  const meters = (values: Int16Array) => Float32Array.from(values, (value) => value / PER_METER);
  const places = meters(take(Int16Array, corners! * 3));
  const indices = take(Uint16Array, faces! * 3);
  const nerves = meters(take(Int16Array, nervePoints! * 3));
  const lengths = take(Uint16Array, strandCount!);
  const normals = take(Int8Array, corners! * 3);
  const sky = take(Uint8Array, corners!);
  take(Uint8Array, strandCount!);
  const widths = take(Uint8Array, strandCount!);

  const cornerAt = (index: number): Vec => [
    places[index * 3]!,
    places[index * 3 + 1]!,
    places[index * 3 + 2]!,
  ];
  const areas = new Float64Array(outer!);
  let sum = 0;
  for (let face = 0; face < outer!; face += 1) {
    const [a, b, c] = [0, 1, 2].map((side) => indices[face * 3 + side]!) as [
      number,
      number,
      number,
    ];
    const [p, q, r] = [cornerAt(a), cornerAt(b), cornerAt(c)];
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]] as const;
    const v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]] as const;
    const area = Math.hypot(
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    );
    // Un fichier au fond d'un pli ne se verrait pas.
    const open = (sky[a]! + sky[b]! + sky[c]!) / 765;
    sum += area * clamp((open - 0.2) / 0.4, 0, 1);
    areas[face] = sum;
  }
  let start = 0;
  const strands = Array.from(lengths, (length, index) => {
    const from = start;
    start += length;
    const points = Array.from({ length }, (_, step): Vec => {
      const at = (from + step) * 3;
      return [nerves[at]!, nerves[at + 1]!, nerves[at + 2]!];
    });
    return { points: smoothed(points), width: widths[index]! / 10 };
  });
  return { solid: { corners: places, normals, sky, indices }, areas, strands };
}

let loaded: Promise<NerveModel | null> | null = null;
/** Une fois par fenêtre ; null si le modèle n'a pas pu être lu. */
export const loadNerves = () =>
  (loaded ??= fetch(modelUrl)
    .then((response) => response.arrayBuffer())
    .then(readModel, () => null));

const awayFromHead = (at: Vec): Vec => [at[0] - HEAD[0], at[1] - HEAD[1], at[2] - HEAD[2]];
const ARC_STEPS = 18;
const OUT_OF_HEAD = 0.13;
/** Un lien passe au-dessus du cortex. */
function arc(a: Vec, b: Vec) {
  const [fromHead, toHead] = [awayFromHead(a), awayFromHead(b)];
  const [near, far] = [Math.hypot(...fromHead), Math.hypot(...toHead)];
  if (Math.max(near, far) > OUT_OF_HEAD) return [a, b];
  const wide = Math.acos(
    clamp(
      (fromHead[0] * toHead[0] + fromHead[1] * toHead[1] + fromHead[2] * toHead[2]) / near / far,
      -1,
      1,
    ),
  );
  return Array.from({ length: ARC_STEPS + 1 }, (_, step): Vec => {
    const part = step / ARC_STEPS;
    const [x, y, z] = mixed(scaled(fromHead, 1 / near), scaled(toHead, 1 / far), part);
    const arch = Math.sin(part * Math.PI);
    // Un long lien passe par le sommet, pas sous le cerveau.
    const between: Vec = [x, y + arch * wide * 0.3, z];
    const height = mix(near, far, part) + arch * (0.004 + 0.007 * wide);
    const by = height / (Math.hypot(...between) || 1);
    return [HEAD[0] + between[0] * by, HEAD[1] + between[1] * by, HEAD[2] + between[2] * by];
  });
}

/** Le premier de `sums` qui dépasse `goal`. */
function reachIn(sums: Float64Array, goal: number) {
  let [from, to] = [0, sums.length - 1];
  while (from < to) {
    const middle = (from + to) >> 1;
    if (sums[middle]! < goal) from = middle + 1;
    else to = middle;
  }
  return from;
}

export function placeNerves(model: NerveModel, data: GraphData, view: FileFilters): SpaceLook {
  const { root, points, plots } = readPlots(data, view);
  const { solid, areas, strands } = model;
  const isRead = points.map(({ family }) => READ.includes(family ?? "other"));
  const readCount = isRead.filter(Boolean).length;
  const restCount = points.length - readCount;
  // Sans matière à montrer, on ne regarde que la tête : le corps continue hors de l'écran.
  const isHead = restCount === 0;

  const segments = strands.flatMap(({ points: way }) =>
    way.slice(1).map((to, index) => [way[index]!, to] as const),
  );
  let along = 0;
  const lengths = Float64Array.from(segments, ([a, b]) => {
    along += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    return along;
  });
  const corner = (values: Float32Array | Int8Array, index: number): Vec => [
    values[index * 3]!,
    values[index * 3 + 1]!,
    values[index * 3 + 2]!,
  ];

  const spots = new Float32Array(points.length * 3);
  const light = new Float32Array(points.length);
  const size = new Float32Array(points.length);
  let [readRank, restRank] = [0, 0];
  points.forEach(({ path, family }, index) => {
    const { next, around } = chanceOf(path);
    if (isRead[index]) {
      const goal = ((readRank++ + next()) / readCount) * areas.at(-1)!;
      const face = reachIn(areas, goal);
      const [a, b, c] = [0, 1, 2].map((side) => solid.indices[face * 3 + side]!) as [
        number,
        number,
        number,
      ];
      const [u, v] = [Math.sqrt(next()), next()];
      const parts = [1 - u, u * (1 - v), u * v] as const;
      // Un cheveu au-dessus de la surface, pour ne pas s'y enfoncer.
      const on = (axis: 0 | 1 | 2) =>
        [a, b, c].reduce(
          (sum, at, side) =>
            sum +
            (corner(solid.corners, at)[axis] + (corner(solid.normals, at)[axis] / 127) * 0.0009) *
              parts[side]!,
          0,
        );
      spots.set([on(0), on(1), on(2)], index * 3);
      light[index] = isHead ? 1.15 : clamp(6000 / readCount, 0.4, 1);
      size[index] = family === "notes" ? 1.2 : 0.8;
      return;
    }
    const goal = ((restRank++ + next()) / restCount) * along;
    const at = reachIn(lengths, goal);
    const [from, to] = segments[at]!;
    const before = lengths[at - 1] ?? 0;
    const part = (goal - before) / (lengths[at]! - before || 1);
    const loose = 0.0016;
    const [x, y, z] = mixed(from, to, clamp(part, 0, 1));
    spots.set([x + around() * loose, y + around() * loose, z + around() * loose], index * 3);
    light[index] = 0.95;
    size[index] = 0.85;
  });

  const { strokes, path: way } = createStrokes();
  for (const { points: strand, width } of strands)
    way(strand, "ink", 0.1 + width * 0.05, { width: 0.5 + width * 0.4 });
  const spotAt = (index: number): Vec => corner(spots, index);
  const edges = folderEdges(data, points, { ...view, direction: "both" });
  // Un lien vers une image part vers son nerf : il se montre au survol seulement.
  const inBrain = edges.filter(({ from, to }) => isRead[from] && isRead[to]);
  const alpha = clamp(4 / Math.sqrt(inBrain.length), 0.08, 0.3);
  for (const { from, to } of inBrain.slice(0, MOST_LINKS))
    way(arc(spotAt(from), spotAt(to)), "link", alpha, {
      born: Math.max(points[from]!.born ?? 0, points[to]!.born ?? 0),
    });

  const names: SpaceName[] = [];
  const nameAll = (isInBrain: boolean, most: number) => {
    for (const { node, text, spans } of shareOut(root, most)) {
      if (node === null || node.path === "") continue;
      const own = spans.flatMap(([from, count]) =>
        Array.from({ length: count }, (_, step) => from + step).filter(
          (index) => isRead[index] === isInBrain,
        ),
      );
      if (own.length < 2) continue;
      const spot = spotAt(own[own.length >> 1]!);
      const out = awayFromHead(spot);
      const at = scaled(out, 1 + 0.02 / (Math.hypot(...out) || 1));
      const side = spot[0] < 0 ? "left" : "right";
      names.push({
        node,
        at: isInBrain ? [HEAD[0] + at[0], HEAD[1] + at[1], HEAD[2] + at[2]] : spot,
        text,
        weight: own.length,
        isStrong: false,
        side: isInBrain ? "center" : side,
        // Vu en entier, le corps laisse au cerveau à peine la place d'un nom.
        zoom: isInBrain && !isHead ? 2.5 : 0,
      });
    }
  };
  if (readCount > 0) nameAll(true, 9);
  if (restCount > 0) nameAll(false, 16);
  names.push(rootName(root, isHead ? [0, HEAD[1] - 0.098, 0] : [0, -0.87, 0]));
  return {
    points,
    plots,
    spots,
    light,
    size,
    strokes,
    names,
    solid,
    edges,
    wayOf: arc,
    isByLinks: false,
    isFlat: false,
    home: {
      yaw: isHead ? 0.75 : 0.42,
      pitch: isHead ? 0.12 : 0.04,
      center: isHead ? HEAD : [0, 0, 0],
      reach: isHead ? HEAD_REACH : BODY_REACH,
    },
  };
}
