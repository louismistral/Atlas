// [Atlas] A35 : Wheel. Quel dossier, quel jour : un anneau par gros dossier, une part par jour, et dans chaque case les
// fichiers nés ce jour-là. Les barres du tour les comptent tous.
import { formatDay } from "../../globe/orders";
import type { FileFilters } from "../graph";
import type { GraphData } from "../links";
import { countUntil, today } from "../time";
import {
  chanceOf,
  clamp,
  createStrokes,
  mix,
  readPlots,
  rootName,
  shareOfPoints,
  shareOut,
  type SpaceLook,
  type SpaceName,
  TAU,
  type Vec,
} from "./space";

const MOST_RINGS = 7;
const INNER = 0.24;
const THICK = 0.63;
/** Un vide en haut, pour les noms des anneaux. */
const GAP = 0.5;
const BAR = 0.16;
const FEWEST_DAYS = 14;
/** Les premiers fichiers, épars sur des mois, tiennent dans une seule part : sinon tout le reste serait serré. */
const EARLY = 0.02;
const REACH = 1.12;

export function placeWheel(data: GraphData, view: FileFilters): SpaceLook {
  const { root, points, plots } = readPlots(data, view);
  const shares = shareOut(root, MOST_RINGS);
  const owner = shareOfPoints(shares, points.length);
  const births = points.map(({ born = 0 }) => born).sort((a, b) => a - b);
  const last = Math.floor(today());
  const usual = Math.floor(births[Math.floor(births.length * EARLY)] || last);
  const first = Math.min(usual, last - FEWEST_DAYS + 1);
  const hasEarly = countUntil(births, first - 1e-6) > 0;
  /** La part 0, s'il y en a, tient tout ce qui est né avant `first`. */
  const days = last - first + 1 + (hasEarly ? 1 : 0);
  const sliceOf = (born: number) =>
    clamp(Math.floor(born) - first + (hasEarly ? 1 : 0), 0, days - 1);
  const dayOf = (slice: number) => first + slice - (hasEarly ? 1 : 0);
  const angleOf = (slice: number) => Math.PI / 2 - GAP / 2 - (slice / days) * (TAU - GAP);
  const at = (radius: number, angle: number): Vec => [
    Math.cos(angle) * radius,
    Math.sin(angle) * radius,
    0,
  ];
  const ring = THICK / shares.length;
  /** Le plus gros dossier à l'extérieur, là où il y a de la place. */
  const innerOf = (share: number) => INNER + (shares.length - 1 - share) * ring;

  const inCell = new Map<number, number>();
  const inDay = new Float64Array(days);
  const cellOf = (index: number) => owner[index]! * days + sliceOf(points[index]!.born ?? 0);
  points.forEach(({ born = 0 }, index) => {
    const cell = cellOf(index);
    inCell.set(cell, (inCell.get(cell) ?? 0) + 1);
    inDay[sliceOf(born)]! += 1;
  });
  const spots = new Float32Array(points.length * 3);
  const light = new Float32Array(points.length);
  const size = new Float32Array(points.length);
  points.forEach(({ path, born = 0 }, index) => {
    const { next } = chanceOf(path);
    const angle = angleOf(sliceOf(born) + 0.08 + next() * 0.84);
    const low = innerOf(owner[index]!) + 0.004;
    const high = low + ring - 0.01;
    spots.set(at(Math.sqrt(mix(low * low, high * high, next())), angle), index * 3);
    // Dans une case pleine, les points rapetissent : on les distingue encore.
    const crowd = inCell.get(cellOf(index))!;
    light[index] = clamp(260 / crowd, 0.3, 1);
    size[index] = 0.9 * clamp(Math.sqrt(30 / crowd), 0.45, 1);
  });

  const { strokes, line, path } = createStrokes();
  for (let index = 0; index <= shares.length; index += 1) {
    const radius = INNER + index * ring - 0.003;
    const arc = Array.from({ length: 121 }, (_, step) => at(radius, angleOf((step / 120) * days)));
    path(arc, "muted", 0.26);
  }
  const edge = INNER + THICK + 0.02;
  const most = Math.max(1, ...inDay);
  const wide = ((TAU - GAP) / days) * 0.76 * edge * (400 / REACH);
  inDay.forEach((count, slice) => {
    if (count === 0) return;
    const angle = angleOf(slice + 0.5);
    line(at(edge, angle), at(edge + Math.sqrt(count / most) * BAR, angle), "age", 0.6, {
      width: -wide,
      born: slice === 0 && hasEarly ? 0 : dayOf(slice) + 0.01,
    });
  });

  const names = shares.map(({ node, text }, index): SpaceName => ({
    node: node?.path === "" ? null : node,
    at: [-0.015, innerOf(index) + ring / 2, 0],
    text,
    weight: 1e5 - index,
    isStrong: false,
    side: "center",
  }));
  const labelEvery = Math.max(1, Math.round(days / 12));
  for (let slice = 0; slice < days; slice += labelEvery)
    names.push({
      node: null,
      at: at(edge + BAR + 0.05, angleOf(slice + 0.5)),
      text:
        slice === 0 && hasEarly
          ? "Earlier"
          : formatDay(dayOf(slice), { month: "short", day: "numeric" }),
      weight: 100 - slice / days,
      isStrong: false,
      side: "center",
    });
  names.push(rootName(root, [0, 0, 0]));
  return {
    points,
    plots,
    spots,
    light,
    size,
    strokes,
    names,
    edges: [],
    isByLinks: false,
    isFlat: true,
    home: { yaw: 0, pitch: 0, center: [0, 0, 0], reach: REACH },
  };
}
