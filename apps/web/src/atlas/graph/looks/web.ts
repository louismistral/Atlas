// [Atlas] A35 : Web. By link en volume : les notes reliées s'attirent, le reste se repousse, et les fichiers sans lien
// flottent autour. Les forces avancent un peu à chaque image, puis plus rien ne bouge.
import type { FileFilters, GraphNode } from "../graph";
import { type GraphData, linkGraph } from "../links";
import type { GraphEdge } from "../simulation";
import { firstCited } from "../time";
import { folderLabel } from "./look";
import {
  chanceOf,
  clamp,
  createStrokes,
  GOLDEN_ANGLE,
  grainOf,
  readPlots,
  rootName,
  type SpaceLook,
  type SpaceName,
  TAU,
} from "./space";

/** Avant la première image : la toile apparaît déjà dépliée. */
const HEAD_START_MS = 60;
const COOLING = 0.985;
const COLD = 0.004;
const START = 200;
const LENGTH = 26;
const REPEL = 120;
/** Au-delà, deux points ne se repoussent plus. */
const FAR = 90_000;
const MOST_NAMES = 80;

type Place = readonly [number, number, number];
/** La dernière toile, et ce qui l'a placée : y revenir ne recalcule rien. */
let last: { readonly cause: string; readonly places: ReadonlyMap<string, Place> } | null = null;

export function placeWeb(
  data: GraphData,
  view: FileFilters & { readonly notion: boolean },
): SpaceLook {
  const { root, points: own, plots } = readPlots(data, view);
  const graph = linkGraph(data, view);
  const points: GraphNode[] = [...own];
  const numbers = new Map(own.map(({ path }, index) => [path, index]));
  /** Dans `points`, les nœuds reliés, dans l'ordre du calcul. */
  const linked: number[] = [];
  const numberOf = graph.nodes.map((node) => {
    if (node.degree === 0) return -1;
    let index = numbers.get(node.path);
    if (index === undefined) index = points.push(node) - 1;
    else points[index] = { ...node, parent: points[index]!.parent };
    return linked.push(index) - 1;
  });
  const pairs = graph.edges.map(({ from, to }) => [numberOf[from]!, numberOf[to]!] as const);
  const edges = graph.edges.map(({ from, to, both }): GraphEdge => ({
    from: linked[numberOf[from]!]!,
    to: linked[numberOf[to]!]!,
    both,
  }));
  for (const [index, born] of firstCited(points, edges))
    points[index] = { ...points[index]!, born };
  const degree = linked.map((index) => points[index]!.degree!);
  const count = linked.length;
  const cause = JSON.stringify([linked.map((index) => points[index]!.path), pairs]);
  const known = last?.places;
  let heat = last?.cause === cause ? 0 : known && known.size > 0 ? 0.35 : 1;

  const place = new Float64Array(count * 3);
  const speed = new Float64Array(count * 3);
  linked.forEach((index, at) => {
    const up = 1 - (2 * at + 1) / count;
    const flat = Math.sqrt(1 - up * up) * START;
    const angle = at * GOLDEN_ANGLE;
    place.set(
      known?.get(points[index]!.path) ?? [
        Math.cos(angle) * flat,
        up * START,
        Math.sin(angle) * flat,
      ],
      at * 3,
    );
  });
  const step = () => {
    const push = REPEL * heat;
    for (let i = 0; i < count; i += 1) {
      const [x, y, z] = [place[i * 3]!, place[i * 3 + 1]!, place[i * 3 + 2]!];
      let [moveX, moveY, moveZ] = [0, 0, 0];
      for (let j = i + 1; j < count; j += 1) {
        const dx = x - place[j * 3]!;
        const dy = y - place[j * 3 + 1]!;
        const dz = z - place[j * 3 + 2]!;
        const square = dx * dx + dy * dy + dz * dz + 30;
        if (square > FAR) continue;
        const force = push / square;
        moveX += dx * force;
        moveY += dy * force;
        moveZ += dz * force;
        speed[j * 3]! -= dx * force;
        speed[j * 3 + 1]! -= dy * force;
        speed[j * 3 + 2]! -= dz * force;
      }
      speed[i * 3]! += moveX;
      speed[i * 3 + 1]! += moveY;
      speed[i * 3 + 2]! += moveZ;
    }
    for (const [from, to] of pairs) {
      const dx = place[to * 3]! - place[from * 3]!;
      const dy = place[to * 3 + 1]! - place[from * 3 + 1]!;
      const dz = place[to * 3 + 2]! - place[from * 3 + 2]!;
      const length = Math.hypot(dx, dy, dz) || 1;
      const [a, b] = [degree[from]!, degree[to]!];
      const force = (((length - LENGTH) / length) * heat) / Math.min(a, b);
      const share = a / (a + b);
      [dx, dy, dz].forEach((along, axis) => {
        speed[to * 3 + axis]! -= along * force * share;
        speed[from * 3 + axis]! += along * force * (1 - share);
      });
    }
    for (let axis = 0; axis < count * 3; axis += 1) {
      speed[axis] = (speed[axis]! - place[axis]! * 0.035 * heat) * 0.6;
      place[axis]! += speed[axis]!;
    }
    heat *= COOLING;
  };

  const spots = new Float32Array(points.length * 3);
  // Les notes reliées se touchent vite : leur taille suit leur nombre, sans compter la poussière autour.
  const grain = clamp(Math.sqrt(900 / count), 0.9, 4) / grainOf(points.length);
  const light = new Float32Array(points.length).fill(0.2);
  const size = new Float32Array(points.length).fill(0.65);
  points.forEach(({ path }, index) => {
    const { next } = chanceOf(path);
    const up = next() * 2 - 1;
    const angle = next() * TAU;
    const radius = 1.12 + next() * next() * 0.5;
    const flat = Math.sqrt(1 - up * up) * radius;
    spots.set([Math.cos(angle) * flat, up * radius, Math.sin(angle) * flat], index * 3);
  });
  linked.forEach((index, at) => {
    light[index] = 1.4;
    size[index] = (1.3 + Math.sqrt(degree[at]!) * 0.65) * grain;
  });
  const put = () => {
    const far = linked.map((_, at) =>
      Math.hypot(place[at * 3]!, place[at * 3 + 1]!, place[at * 3 + 2]!),
    );
    const edge = far.sort((a, b) => a - b)[Math.floor(count * 0.98)] || 1;
    linked.forEach((index, at) => {
      for (let axis = 0; axis < 3; axis += 1)
        spots[index * 3 + axis] = place[at * 3 + axis]! / edge;
    });
    const { strokes, line } = createStrokes();
    const at = (index: number) =>
      [spots[index * 3]!, spots[index * 3 + 1]!, spots[index * 3 + 2]!] as const;
    for (const { from, to } of edges)
      line(at(from), at(to), "link", 0.34, {
        born: Math.max(points[from]!.born ?? 0, points[to]!.born ?? 0),
      });
    return strokes;
  };
  const settle = (until: number) => {
    if (heat < COLD) return null;
    do step();
    while (heat >= COLD && performance.now() < until);
    if (heat < COLD) {
      const places = linked.map(
        (index, at) =>
          [points[index]!.path, [place[at * 3]!, place[at * 3 + 1]!, place[at * 3 + 2]!]] as const,
      );
      last = { cause, places: new Map(places) };
    }
    return put();
  };
  const strokes =
    (count > 0 ? settle(performance.now() + HEAD_START_MS) : null) ?? (count > 0 ? put() : []);

  const names = linked
    .map((index, at) => ({ index, links: degree[at]! }))
    .toSorted((a, b) => b.links - a.links)
    .slice(0, MOST_NAMES)
    .map(({ index, links }, rank): SpaceName => ({
      node: points[index]!,
      at: [0, 0, 0],
      point: index,
      text: folderLabel(points[index]!.name.replace(/\.md$/i, ""), 30),
      weight: links,
      isStrong: rank < 5,
      side: "center",
      zoom: rank < 24 ? 0 : 1.6,
    }));
  names.push(rootName(root, [0, -1.3, 0]));
  return {
    points,
    plots,
    spots,
    light,
    size,
    strokes,
    names,
    edges,
    isByLinks: true,
    isFlat: false,
    home: { yaw: -0.5, pitch: 0.25, center: [0, 0, 0], reach: 1.3 },
    settle,
  };
}
