// [Atlas] A35 : Galaxy. Un fichier, une étoile : les derniers nés au centre, les plus anciens au bord, un bras par
// gros dossier. Quand la date avance, chaque nouvelle étoile naît au centre et pousse les autres.
import type { FileFilters } from "../graph";
import type { GraphData } from "../links";
import { countUntil } from "../time";
import {
  chanceOf,
  createStrokes,
  readPlots,
  rootName,
  shareOfPoints,
  shareOut,
  type SpaceLook,
  type SpaceName,
  TAU,
} from "./space";

const MOST_ARMS = 5;
const REACH = 1.12;
/** De combien un bras s'enroule à cette distance du centre. */
const turnAt = (radius: number) => 3.4 * Math.log(1 + radius * 4);

export function placeGalaxy(data: GraphData, view: FileFilters): SpaceLook {
  const { root, points, plots } = readPlots(data, view);
  const shares = shareOut(root, MOST_ARMS);
  const owner = shareOfPoints(shares, points.length);
  const byBirth = Uint32Array.from(points.keys()).sort(
    (a, b) => points[a]!.born! - points[b]!.born! || a - b,
  );
  const births = Array.from(byBirth, (index) => points[index]!.born!);
  const drawn = points.map(({ path }) => {
    const { next, around } = chanceOf(path);
    return {
      free: next(),
      angle: next() * TAU,
      away: around(),
      aside: around(),
      height: around(),
      isBig: next() < 0.02,
    };
  });
  const spots = new Float32Array(points.length * 3);
  const placeAt = (day: number) => {
    const count = countUntil(births, day);
    byBirth.forEach((index, rank) => {
      const { free, angle, away, aside, height } = drawn[index]!;
      // Une étoile à naître attend au centre.
      const age = Math.max(0, count - 1 - rank) / Math.max(1, points.length - 1);
      const radius = Math.abs(0.02 + age ** 0.8 * REACH + away * 0.035);
      const isFree = free < 0.2 + 0.8 * Math.exp(-radius * 14);
      const arm = (owner[index]! / Math.max(1, shares.length)) * TAU + turnAt(radius);
      const heading = isFree ? angle : arm + aside * 0.42 * (1.5 - radius * 0.5);
      const thick = 0.012 + 0.16 * Math.exp(-radius * 5.5);
      spots.set(
        [Math.cos(heading) * radius, height * thick, Math.sin(heading) * radius],
        index * 3,
      );
    });
  };
  placeAt(Infinity);

  const { strokes, path } = createStrokes();
  for (const radius of [0.4, 0.8, 1.22]) {
    const ring = Array.from({ length: 121 }, (_, step) => {
      const angle = (step / 120) * TAU;
      return [Math.cos(angle) * radius, 0, Math.sin(angle) * radius] as const;
    });
    path(ring, "muted", 0.18);
  }
  shares.forEach((_, index) => {
    const arm = Array.from({ length: 41 }, (_, step) => {
      const radius = 0.08 + (step / 40) * 0.94;
      const angle = (index / shares.length) * TAU + turnAt(radius);
      return [Math.cos(angle) * radius, 0, Math.sin(angle) * radius] as const;
    });
    path(arm, "ink", 0.12);
  });
  const names = shares.map(({ node, text }, index): SpaceName => {
    const radius = 1.04;
    const angle = (index / shares.length) * TAU + turnAt(radius);
    return {
      node: node?.path === "" ? null : node,
      at: [Math.cos(angle) * radius, 0.06, Math.sin(angle) * radius],
      text,
      weight: 1e6 - index,
      isStrong: true,
      side: "center",
    };
  });
  names.push(
    { node: null, at: [0, 0.16, 0], text: "Newest", weight: 1e5, isStrong: false, side: "center" },
    { node: null, at: [0, 0, 1.28], text: "Oldest", weight: 1e5, isStrong: false, side: "center" },
    rootName(root, [0, -0.62, 0]),
  );
  return {
    points,
    plots,
    spots,
    light: new Float32Array(points.length).fill(0.95),
    size: Float32Array.from(drawn, ({ isBig }) => (isBig ? 2 : 1)),
    strokes,
    names,
    edges: [],
    isByLinks: false,
    isFlat: false,
    home: { yaw: 0.35, pitch: 0.62, center: [0, 0, 0], reach: 1.18 },
    placeAt,
  };
}
