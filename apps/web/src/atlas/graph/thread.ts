// [Atlas] A35 : By thread, ce qu'une session a lu, dans l'ordre, et ce qui en reste dans son contexte. Logique pure.
import type { GraphCompaction, GraphRead, GraphThreadEntry } from "@t3tools/contracts/atlas";

import type { GraphFamily, GraphFile } from "./families";
import { type FileFilters, isShown } from "./graph";
import { fileAt } from "./links";

type Entries = ReadonlyArray<GraphThreadEntry>;
type Files = ReadonlyMap<string, GraphFile>;
/** `edge` : la frontière, entre ce qui est sorti du contexte et ce qui y est encore. */
export type ThreadItem = {
  /** Sa place dans la session. */
  readonly id: number;
  readonly height: number;
  /** De son haut à la fin de la liste : ce qui arrive en bas ne change que cette distance. */
  readonly fromEnd: number;
} & (
  | {
      readonly kind: "read";
      readonly read: GraphRead;
      readonly file: GraphFile;
      readonly isOut: boolean;
    }
  | { readonly kind: "cut"; readonly end: GraphCompaction }
  | { readonly kind: "edge" }
);
export type ThreadRow = Extract<ThreadItem, { kind: "read" }>;

/** En pixels : à hauteur connue, seules les lignes à l'écran sont dessinées. */
const HEIGHTS = { read: 28, cut: 56, edge: 180 };

/** Tous les fichiers lus, une fois chacun. */
export function filesRead(entries: Entries): Files {
  const files = new Map<string, GraphFile>();
  for (const entry of entries)
    if ("path" in entry && !files.has(entry.path)) files.set(entry.path, fileAt(entry.path));
  return files;
}

/** Au-delà, tout est encore dans le contexte ; -1 : rien n'en est sorti. */
const edgeOf = (entries: Entries) => entries.findLastIndex((entry) => !("path" in entry));

/**
 * `longest` : une barre pleine. Une lecture sur cent la dépasse et se coupe au bord, comme un fichier entier plus gros :
 * à l'échelle d'une seule lecture géante, toutes les autres se ressembleraient.
 */
export function layoutThread(entries: Entries, files: Files, view: FileFilters) {
  const edge = edgeOf(entries);
  const items: ThreadItem[] = [];
  const sizes: number[] = [];
  let height = 0;
  for (let id = entries.length - 1; id >= 0; id -= 1) {
    const entry = entries[id]!;
    if ("path" in entry) {
      const file = files.get(entry.path)!;
      if (!isShown(file, view)) continue;
      height += HEIGHTS.read;
      sizes.push(entry.tokens);
      const place = { id, height: HEIGHTS.read, fromEnd: height };
      items.push({ ...place, kind: "read", read: entry, file, isOut: id < edge });
    } else {
      const kind = id === edge ? "edge" : "cut";
      height += HEIGHTS[kind];
      items.push({ id, kind, end: entry, height: HEIGHTS[kind], fromEnd: height });
    }
  }
  sizes.sort((a, b) => a - b);
  const longest = sizes[Math.floor(sizes.length * 0.99)] ?? 1;
  return { items: items.toReversed(), height, longest };
}

/** Une part de la roue ; `rest` : consignes, outils, conversation, et ce que les commandes ont répondu d'autre. */
export interface ContextSlice {
  readonly id: GraphFamily | "rest";
  readonly tokens: number;
  readonly files: number;
}
const sum = (slices: ReadonlyArray<ContextSlice>) =>
  slices.reduce((total, { tokens }) => total + tokens, 0);

/** Par famille, de la plus lourde à la plus légère, puis tout ce que `total` compte en plus. */
function weigh(entries: Entries, files: Files, total: number): ContextSlice[] {
  const weights = new Map<GraphFamily, { tokens: number; readonly paths: Set<string> }>();
  for (const entry of entries) {
    if (!("path" in entry)) continue;
    const { family } = files.get(entry.path)!;
    const weight = weights.get(family) ?? { tokens: 0, paths: new Set() };
    weight.tokens += entry.tokens;
    weight.paths.add(entry.path);
    weights.set(family, weight);
  }
  const slices = [...weights]
    .map(([id, { tokens, paths }]): ContextSlice => ({ id, tokens, files: paths.size }))
    .toSorted((a, b) => b.tokens - a.tokens);
  const rest = total - sum(slices);
  return rest > 0 ? [...slices, { id: "rest", tokens: rest, files: 0 }] : slices;
}

/** `used` : le contexte entier d'après T3 ; 0, pas encore connu. */
export function weighThread(entries: Entries, files: Files, used: number) {
  const edge = edgeOf(entries);
  const dropped = entries.reduce(
    (total, entry) => total + ("path" in entry ? 0 : Math.max(0, entry.before - entry.after)),
    0,
  );
  const inside = weigh(entries.slice(edge + 1), files, used);
  const outside = weigh(entries.slice(0, edge + 1), files, dropped);
  return { inside, outside, used: sum(inside), dropped: sum(outside) };
}

export interface PlacedSlice extends ContextSlice {
  readonly key: string;
  readonly isOut: boolean;
  /** En degrés, depuis midi, dans le sens des aiguilles d'une montre. */
  readonly start: number;
  readonly length: number;
}
/** Une part minuscule garde de quoi se voir. */
const LEAST = 3;
/** Dedans, la moitié droite ; dehors, la gauche. Chacune se partage à sa propre échelle : ses deux totaux la disent. */
export function placeSlices(
  inside: ReadonlyArray<ContextSlice>,
  outside: ReadonlyArray<ContextSlice>,
): PlacedSlice[] {
  const half = outside.length > 0 && inside.length > 0 ? 180 : 360;
  const place = (slices: ReadonlyArray<ContextSlice>, isOut: boolean) => {
    const total = sum(slices);
    let at = 0;
    return slices.map((slice): PlacedSlice => {
      const length = (slice.tokens / total) * (half - slices.length * LEAST) + LEAST;
      const start = isOut ? 360 - at - length : at;
      at += length;
      return { ...slice, key: `${isOut ? "out" : "in"}-${slice.id}`, isOut, start, length };
    });
  };
  return [...place(inside, false), ...place(outside, true)];
}
