// [Atlas] A35 : ce qu'est un style dans l'espace : un point par fichier, des traits et des noms. `spaceEngine` les
// dessine et s'occupe des gestes ; chaque style ne fait que les placer. Le haut est vers y, l'avant vers z.
import type { SortedFolder } from "../families";
import { type FileFilters, type GraphNode, isShown } from "../graph";
import type { GraphData } from "../links";
import type { GraphEdge } from "../simulation";
import { fileNode, folderLabel } from "./look";

export type Vec = readonly [x: number, y: number, z: number];
export const TAU = 2 * Math.PI;
export const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
export const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, value));
export const mix = (a: number, b: number, part: number) => a + (b - a) * part;
export const mixed = (a: Vec, b: Vec, part: number): Vec => [
  mix(a[0], b[0], part),
  mix(a[1], b[1], part),
  mix(a[2], b[2], part),
];
export const scaled = (a: Vec, by: number): Vec => [a[0] * by, a[1] * by, a[2] * by];

/** La taille des points selon leur nombre : quelques fichiers font de gros points, comme ceux de By folder. */
export const grainOf = (count: number) => clamp(Math.sqrt(9000 / Math.max(1, count)), 1, 5.5);

/** Un nom écrit dans l'espace. Celui d'un dossier se clique ; une légende, sans nœud, non. */
export interface SpaceName {
  readonly node: GraphNode | null;
  readonly at: Vec;
  /** Numéro du point qu'il suit, à la place de `at`. */
  readonly point?: number;
  readonly text: string;
  /** Les plus lourds passent d'abord quand deux noms se touchent. */
  readonly weight: number;
  readonly isStrong: boolean;
  readonly side: "center" | "left" | "right";
  /** À partir de quel zoom il s'écrit ; 1 : le style entier à l'écran. */
  readonly zoom?: number;
}
/** Une surface pleine, sous les points : le cerveau. */
export interface Solid {
  readonly corners: Float32Array;
  readonly normals: Int8Array;
  /** Par coin, ce qu'il voit du ciel : clair sur une crête, sombre dans un pli. */
  readonly sky: Uint8Array;
  readonly indices: Uint16Array;
}
export interface SpaceLook {
  readonly points: ReadonlyArray<GraphNode>;
  /** Par dossier : ses fichiers, à la suite dans `points`. */
  readonly plots: ReadonlyMap<string, Plot>;
  /** Trois nombres par point. */
  readonly spots: Float32Array;
  readonly light: Float32Array;
  readonly size: Float32Array;
  readonly strokes: ReadonlyArray<number>;
  readonly names: ReadonlyArray<SpaceName>;
  readonly solid?: Solid;
  /** Entre deux points : ceux du point survolé s'allument. */
  readonly edges: ReadonlyArray<GraphEdge>;
  /** Le chemin d'un lien ; sinon tout droit. */
  readonly wayOf?: (from: Vec, to: Vec) => ReadonlyArray<Vec>;
  /** Un fichier mis en avant l'est avec ceux auxquels il est lié, et non ceux de son dossier. */
  readonly isByLinks: boolean;
  /** À plat : glisser déplace, au lieu de tourner. */
  readonly isFlat: boolean;
  readonly home: {
    readonly yaw: number;
    readonly pitch: number;
    /** Ce qu'on met au milieu, et du milieu au bord. */
    readonly center: Vec;
    readonly reach: number;
  };
  /** Refait `spots` pour les fichiers nés à cette date. */
  readonly placeAt?: (day: number) => void;
  /** Avance vers l'équilibre jusqu'à cette heure, dans `spots` ; rend les traits, et null une fois fini. */
  readonly settle?: (until: number) => ReadonlyArray<number> | null;
}

export type PlaceSpace = (
  data: GraphData,
  view: FileFilters & { readonly notion: boolean },
) => SpaceLook;

/** Les couleurs d'un trait, dans l'ordre où le dessin les reçoit. `age` : celle de sa naissance, `ink` par type. */
export const TONES = { ink: 0, muted: 1, link: 2, accent: 3, age: 4 } as const;
/**
 * Nombres par trait : deux bouts, couleur, opacité à chaque bout, épaisseur, jour où il apparaît. Une épaisseur est en
 * pixels ; négative, elle suit le zoom, en unités du graphe, et ses bouts sont droits.
 */
export const STROKE = 11;
export function createStrokes() {
  const strokes: number[] = [];
  const line = (
    a: Vec,
    b: Vec,
    tone: keyof typeof TONES,
    alpha: number,
    { end = alpha, width = 1, born = 0 }: { end?: number; width?: number; born?: number } = {},
  ) => strokes.push(...a, ...b, TONES[tone], alpha, end, width, born);
  const path = (
    points: ReadonlyArray<Vec>,
    tone: keyof typeof TONES,
    alpha: number,
    options: { width?: number; born?: number } = {},
  ) => {
    for (let index = 1; index < points.length; index += 1)
      line(points[index - 1]!, points[index]!, tone, alpha, options);
  };
  return { strokes, line, path };
}
export const curve = (a: Vec, b: Vec, c: Vec, d: Vec, steps: number): Vec[] =>
  Array.from({ length: steps + 1 }, (_, step) => {
    const t = step / steps;
    const u = 1 - t;
    const on = (axis: 0 | 1 | 2) =>
      u * u * u * a[axis] + 3 * u * u * t * b[axis] + 3 * u * t * t * c[axis] + t * t * t * d[axis];
    return [on(0), on(1), on(2)];
  });

/** Un dossier : ses propres fichiers, puis ceux de ses sous-dossiers, à la suite dans `points`. */
export interface Plot {
  readonly node: GraphNode;
  readonly folders: ReadonlyArray<Plot>;
  readonly from: number;
  readonly own: number;
  readonly count: number;
  /** La naissance de son premier fichier. */
  readonly born: number;
}
export function readPlots({ tree }: Pick<GraphData, "tree">, view: FileFilters) {
  const points: GraphNode[] = [];
  const plots = new Map<string, Plot>();
  const read = (
    [name, inside, files]: SortedFolder,
    path: string,
    level: number,
    parent: GraphNode | null,
  ): Plot | null => {
    const node = {
      kind: "folder" as const,
      path,
      name,
      level,
      parent,
      family: null,
      open: true,
      count: 0,
      angle: 0,
      radius: 0,
      x: 0,
      y: 0,
    };
    const prefix = path === "" ? "" : `${path}/`;
    const from = points.length;
    for (const file of files)
      if (isShown(file, view))
        points.push(fileNode({ path: prefix + file.name, file }, node, [0, 0]));
    const own = points.length - from;
    const folders = inside.flatMap(
      (child) => read(child, prefix + child[0], level + 1, node) ?? [],
    );
    node.count = points.length - from;
    if (node.count === 0 && level > 0) return null;
    const births = [
      ...points.slice(from, from + own).map((point) => point.born ?? 0),
      ...folders.map((folder) => folder.born),
    ];
    const born = births.reduce((first, one) => Math.min(first, one), Infinity);
    const plot = { node, folders, from, own, count: node.count, born };
    plots.set(path, plot);
    return plot;
  };
  return { root: read(tree, "", 0, null)!, points, plots };
}

/** Un gros dossier et ses fichiers, en morceaux qui se suivent. */
export interface Share {
  readonly node: GraphNode | null;
  readonly text: string;
  readonly count: number;
  readonly spans: ReadonlyArray<readonly [from: number, count: number]>;
}
/** Partage tous les fichiers entre au plus `most` dossiers, les plus gros d'abord ; les autres font le dernier. */
export function shareOut(root: Plot, most: number): Share[] {
  let parts = [{ plot: root, isOwn: false, count: root.count }];
  while (parts.length < most) {
    const next = parts
      .filter(({ plot, isOwn }) => !isOwn && plot.folders.length > 0)
      .toSorted((a, b) => b.count - a.count)[0];
    if (!next) break;
    const { plot } = next;
    parts = [
      ...parts.filter((part) => part !== next),
      ...plot.folders.map((child) => ({ plot: child, isOwn: false, count: child.count })),
      ...(plot.own > 0 ? [{ plot, isOwn: true, count: plot.own }] : []),
    ];
  }
  parts = parts.filter(({ count }) => count > 0).toSorted((a, b) => b.count - a.count);
  const kept = parts.length > most ? parts.slice(0, most - 1) : parts;
  const rest = parts.slice(kept.length);
  const shares = kept.map(({ plot, count }): Share => ({
    node: plot.node,
    text: folderLabel(plot.node.name, 24),
    count,
    spans: [[plot.from, count]],
  }));
  if (rest.length === 0) return shares;
  const others = rest.map(({ plot, count }) => [plot.from, count] as const);
  const count = rest.reduce((sum, part) => sum + part.count, 0);
  return [...shares, { node: null, text: "Other", count, spans: others }];
}
/** Par point, le numéro de sa part. */
export function shareOfPoints(shares: ReadonlyArray<Share>, length: number) {
  const owner = new Uint16Array(length);
  shares.forEach(({ spans }, index) => {
    for (const [from, count] of spans) owner.fill(index, from, from + count);
  });
  return owner;
}

/** Partage un rectangle selon des poids, moitié par moitié. `ratio` : la largeur réelle d'une unité, en hauteurs. */
export function splitBox<Item>(
  items: ReadonlyArray<{ readonly item: Item; readonly weight: number }>,
  [x, y, width, height]: readonly [number, number, number, number],
  ratio: number,
  put: (item: Item, box: readonly [number, number, number, number]) => void,
) {
  if (items.length === 0) return;
  if (items.length === 1) {
    put(items[0]!.item, [x, y, width, height]);
    return;
  }
  const all = items.reduce((sum, { weight }) => sum + weight, 0);
  let half = 0;
  let index = 0;
  while (index < items.length - 1 && (index === 0 || half + items[index]!.weight / 2 < all / 2))
    half += items[index++]!.weight;
  const part = half / all;
  const [first, second] = [items.slice(0, index), items.slice(index)];
  if (width * ratio > height) {
    splitBox(first, [x, y, width * part, height], ratio, put);
    splitBox(second, [x + width * part, y, width * (1 - part), height], ratio, put);
  } else {
    splitBox(first, [x, y, width, height * part], ratio, put);
    splitBox(second, [x, y + height * part, width, height * (1 - part)], ratio, put);
  }
}

/** Un hasard propre à chaque fichier : il garde sa place quand un filtre change. */
export function chanceOf(path: string) {
  let state = 0x811c9dc5;
  for (let index = 0; index < path.length; index += 1)
    state = Math.imul(state ^ path.charCodeAt(index), 0x01000193);
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    /** Autour de 0, presque toujours entre -1 et 1. */
    around: () => (next() + next() + next() + next() - 2) * 0.87,
  };
}

/** Le nom du dossier au centre : un double-clic remonte. */
export const rootName = (
  { node }: Plot,
  at: Vec,
  side: SpaceName["side"] = "center",
): SpaceName => ({
  node,
  at,
  text: folderLabel(node.name, 30),
  weight: Infinity,
  isStrong: true,
  side,
});
