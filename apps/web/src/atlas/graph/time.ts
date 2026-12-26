// [Atlas] A35 : la date que montre un graphe. Chaque fichier apparaît le jour de sa naissance, en sortant de son
// dossier ; revenir en arrière l'y fait rentrer. Logique pure, et la date de chaque graphe.
import { create } from "zustand";

import { localDay } from "../globe/orders";
import type { GraphFile } from "./families";
import { type FileFilters, type GraphNode, isShown } from "./graph";
import type { GraphEdge } from "./simulation";

export interface GraphTime {
  /** En jours locaux ; `Infinity` : maintenant. */
  readonly day: number;
  readonly isPlaying: boolean;
}
/** Par graphe ; absent : la règle du temps est fermée. À part : la date change à chaque image d'une lecture. */
export const useGraphTimes = create<Readonly<Record<string, GraphTime | undefined>>>()(() => ({}));
export const timeOf = (id: string) => useGraphTimes.getState()[id];
export const setGraphTime = (id: string, time: GraphTime | undefined) =>
  useGraphTimes.setState({ [id]: time });
/** Depuis maintenant, la lecture repart du début ; `TimeRuler` avance la date. */
export const togglePlay = (id: string) => {
  const time = timeOf(id);
  setGraphTime(id, { day: time?.day ?? Infinity, isPlaying: !time?.isPlaying });
};
export const today = () => localDay(Date.now());

/** Combien de `dates`, triées, sont passées à cette date. */
export function countUntil(dates: ReadonlyArray<number>, day: number) {
  let [from, to] = [0, dates.length];
  while (from < to) {
    const middle = (from + to) >> 1;
    if (dates[middle]! <= day) from = middle + 1;
    else to = middle;
  }
  return from;
}

/** Les naissances des fichiers montrés, de la plus ancienne à la plus récente. */
export const birthsIn = (files: Iterable<GraphFile>, view: FileFilters) =>
  [...files].flatMap((file) => (isShown(file, view) ? file.born : [])).sort((a, b) => a - b);

/** Un nombre de fichiers par jour, du premier jour à aujourd'hui, pour la règle du temps. */
export function readDays(births: ReadonlyArray<number>, now: number) {
  const known = births.slice(countUntil(births, 0));
  const last = Math.floor(now);
  const from = Math.min(last - 7, Math.floor(known[0] ?? last) - 1);
  const counts = Array.from({ length: last - from + 1 }, () => 0);
  for (const born of known) {
    const index = Math.min(last, Math.floor(born)) - from;
    counts[index]! += 1;
  }
  return { from, counts };
}

/** Une page Notion, ou un fichier d'ailleurs, sans date : il arrive avec le premier fichier qui lui est lié. */
export function firstCited(nodes: ReadonlyArray<GraphNode>, edges: ReadonlyArray<GraphEdge>) {
  const cited = new Map<number, number>();
  for (const { from, to } of edges)
    for (const [node, other] of [
      [from, to],
      [to, from],
    ] as const) {
      const { born } = nodes[other]!;
      if (!nodes[node]!.born && born) cited.set(node, Math.min(cited.get(node) ?? Infinity, born));
    }
  return cited;
}

/** Par nœud, les naissances de ses fichiers : la sienne, ou celles de tout ce que tient un dossier ou une bulle. */
export function birthsOf(
  nodes: ReadonlyArray<GraphNode>,
  edges: ReadonlyArray<GraphEdge>,
  files: ReadonlyMap<string, GraphFile>,
  view: FileFilters,
): ReadonlyArray<ReadonlyArray<number>> {
  const folders = new Map<string, number[]>();
  const bundles = new Map<string, number[]>();
  for (const { kind, path } of nodes) {
    if (kind === "folder") folders.set(path, []);
    if (kind === "more") bundles.set(path, []);
  }
  if (folders.size > 0)
    for (const [path, file] of files) {
      if (!isShown(file, view)) continue;
      let folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
      bundles.get(folder)?.push(file.born);
      for (;;) {
        folders.get(folder)?.push(file.born);
        if (folder === "") break;
        folder = folder.slice(0, Math.max(0, folder.lastIndexOf("/")));
      }
    }
  for (const dates of [...folders.values(), ...bundles.values()]) dates.sort((a, b) => a - b);
  const cited = firstCited(nodes, edges);
  return nodes.map(({ kind, path, born }, index) =>
    kind === "folder"
      ? folders.get(path)!
      : kind === "more"
        ? bundles.get(path)!
        : [born || (cited.get(index) ?? 0)],
  );
}

/** Le temps qu'un nœud met à sortir de son dossier. */
const APPEAR_MS = 320;
type Copy = { -readonly [Key in keyof GraphNode]: GraphNode[Key] };
export interface Past {
  /** Des copies, au même numéro : leur place, leur opacité et leur compte suivent la date. */
  readonly nodes: ReadonlyArray<GraphNode>;
  /** À appeler à chaque image, dans l'ordre du temps ; rend les nœuds apparus depuis la dernière. */
  readonly goTo: (day: number, time: number) => ReadonlyArray<number>;
  readonly isMoving: () => boolean;
}
export function createPast(
  nodes: ReadonlyArray<GraphNode>,
  births: ReadonlyArray<ReadonlyArray<number>>,
): Past {
  const numbers = new Map(nodes.map((node, index) => [node, index]));
  const copies = nodes.map((node): Copy => ({ ...node }));
  for (const copy of copies) if (copy.parent) copy.parent = copies[numbers.get(copy.parent)!]!;
  /** De 0, dans son dossier, à 1, à sa place. */
  const out = new Float32Array(nodes.length).fill(-1);
  let last = 0;
  let isMoving = false;
  return {
    nodes: copies,
    isMoving: () => isMoving,
    goTo: (day, time) => {
      const isFirst = last === 0;
      const step = Math.min(64, time - last) / APPEAR_MS;
      last = time;
      isMoving = false;
      const appeared: number[] = [];
      nodes.forEach((node, index) => {
        const copy = copies[index]!;
        const count = countUntil(births[index]!, day);
        const goal = count > 0 || node.level === 0 ? 1 : 0;
        const before = isFirst ? goal : out[index]!;
        const now = goal === 1 ? Math.min(1, before + step) : Math.max(0, before - step);
        if (before === 0 && goal === 1 && node.kind === "file") appeared.push(index);
        if (now !== goal) isMoving = true;
        if (node.kind !== "file" && copy.count !== count) {
          copy.count = count;
          if (node.kind === "more") copy.name = `+${count.toLocaleString("en-US")}`;
        }
        if (now === out[index]) return;
        out[index] = now;
        const part = 1 - (1 - now) ** 3;
        const from = node.parent ?? node;
        copy.x = from.x + (node.x - from.x) * part;
        copy.y = from.y + (node.y - from.y) * part;
        copy.angle = part === 1 ? node.angle : Math.atan2(copy.y, copy.x);
        copy.radius = part === 1 ? node.radius : Math.hypot(copy.x, copy.y);
        copy.alpha = part;
        copy.leaving = part < 1;
      });
      return appeared;
    },
  };
}
