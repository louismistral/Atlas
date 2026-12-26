// [Atlas] A35 : Shells. By folder en globe : le dossier au centre, une sphère par niveau, chaque dossier sur son
// morceau de sphère, que ses fichiers tapissent.
import type { FileFilters } from "../graph";
import type { GraphData } from "../links";
import { folderLabel } from "./look";
import {
  clamp,
  createStrokes,
  curve,
  type Plot,
  readPlots,
  rootName,
  scaled,
  type SpaceLook,
  type SpaceName,
  splitBox,
  TAU,
  type Vec,
} from "./space";

const MOST_LEVELS = 9;
/** Peu de fichiers : chacun est relié à son dossier, et chaque sphère montre son équateur. */
const FEW = 700;
/** Un dossier de mille fichiers ne prend pas toute la sphère. */
const WEIGHT = 0.6;

export function placeShells(data: GraphData, view: FileFilters): SpaceLook {
  const { root, points, plots } = readPlots(data, view);
  const deepest = clamp(
    points.reduce((most, { level }) => Math.max(most, level), 1),
    2,
    MOST_LEVELS,
  );
  const radiusOf = (level: number) => 0.16 + 0.84 * (Math.min(level, deepest) / deepest) ** 0.72;
  /** Une même part de rectangle, une même part de sphère. */
  const toward = (x: number, y: number): Vec => {
    const up = clamp(y * 2 - 1, -0.985, 0.985);
    const flat = Math.sqrt(1 - up * up);
    return [flat * Math.cos(x * TAU), up, flat * Math.sin(x * TAU)];
  };
  const spots = new Float32Array(points.length * 3);
  const { strokes, line, path } = createStrokes();
  const isFew = points.length <= FEW;
  const names: SpaceName[] = [];

  const put = (
    plot: Plot,
    [x, y, width, height]: readonly [number, number, number, number],
    from: Vec | null,
  ) => {
    const { node, own, folders } = plot;
    const { level } = node;
    const heading = toward(x + width / 2, y + height / 2);
    const at: Vec = level === 0 ? [0, 0, 0] : scaled(heading, radiusOf(level));
    if (from) {
      const middle = (radiusOf(level - 1) + radiusOf(level)) / 2;
      const out = scaled(from, middle / (Math.hypot(...from) || 1));
      const way =
        level === 1 ? [from, at] : curve(from, out, scaled(heading, middle), at, isFew ? 14 : 5);
      path(way, "ink", clamp(0.5 - level * 0.08, 0.06, 0.5), { born: plot.born });
      names.push({
        node,
        at,
        text: folderLabel(node.name, 24),
        weight: plot.count * (level < 3 ? 40 : 1),
        isStrong: level === 1,
        side: "center",
        zoom: level < 3 ? 0 : level < 5 ? 1.4 : 2.4,
      });
    }
    const inside = [
      ...folders.map((item) => ({ item: item as Plot | null, weight: item.count ** WEIGHT })),
      ...(own > 0 ? [{ item: null, weight: own ** WEIGHT }] : []),
    ].toSorted((a, b) => b.weight - a.weight);
    const gap = level === 0 ? 0.006 : 0.04;
    const box = [
      x + width * gap,
      y + height * gap,
      width * (1 - 2 * gap),
      height * (1 - 2 * gap),
    ] as const;
    splitBox(inside, box, Math.PI, (child, part) => {
      if (child !== null) {
        put(child, part, at);
        return;
      }
      const [left, low, wide, tall] = part;
      const columns = Math.max(1, Math.round(Math.sqrt((own * wide * Math.PI) / tall)));
      const rows = Math.ceil(own / columns);
      for (let index = 0; index < own; index += 1) {
        const spot = toward(
          left + (((index % columns) + 0.5) / columns) * wide,
          low + ((Math.floor(index / columns) + 0.5) / rows) * tall,
        );
        const end = scaled(spot, radiusOf(level + 1));
        spots.set(end, (plot.from + index) * 3);
        if (isFew)
          line(at, end, "muted", 0.4, { end: 0.15, born: points[plot.from + index]!.born ?? 0 });
      }
    });
  };
  put(root, [0, 0, 1, 1], null);
  names.push(rootName(root, [0, 0, 0]));
  for (let level = 1; isFew && level <= deepest; level += 1) {
    const radius = radiusOf(level);
    const ring = Array.from({ length: 97 }, (_, step): Vec => {
      const angle = (step / 96) * TAU;
      return [Math.cos(angle) * radius, 0, Math.sin(angle) * radius];
    });
    path(ring, "muted", 0.16);
  }
  return {
    points,
    plots,
    spots,
    light: new Float32Array(points.length).fill(0.8),
    size: new Float32Array(points.length).fill(1),
    strokes,
    names,
    edges: [],
    isByLinks: false,
    isFlat: false,
    home: { yaw: 0.6, pitch: 0.32, center: [0, 0, 0], reach: 1.02 },
  };
}
