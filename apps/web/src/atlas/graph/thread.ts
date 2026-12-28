// [Atlas] A35 : By thread, ce qu'une session a lu, dans l'ordre. Logique pure.
import type { GraphCompaction, GraphRead, GraphThreadEntry } from "@t3tools/contracts/atlas";

import type { GraphFamily, GraphFile } from "./families";
import { type FileFilters, isShown } from "./graph";
import { fileAt } from "./links";

export interface ThreadRow {
  /** Sa place dans la session. */
  readonly id: number;
  readonly read: GraphRead;
  readonly file: GraphFile;
}
/** Ce qui est entré entre deux compactages. */
export interface ThreadSection {
  readonly id: number;
  readonly rows: ReadonlyArray<ThreadRow>;
  /** Ce qui l'a fait sortir du contexte ; null : c'est encore dedans. */
  readonly end: GraphCompaction | null;
}

/** Tous les fichiers lus, une fois chacun. */
export function filesRead(
  entries: ReadonlyArray<GraphThreadEntry>,
): ReadonlyMap<string, GraphFile> {
  const files = new Map<string, GraphFile>();
  for (const entry of entries)
    if ("path" in entry && !files.has(entry.path)) files.set(entry.path, fileAt(entry.path));
  return files;
}

export function splitThread(
  entries: ReadonlyArray<GraphThreadEntry>,
  files: ReadonlyMap<string, GraphFile>,
  view: FileFilters,
): ReadonlyArray<ThreadSection> {
  const sections: ThreadSection[] = [];
  let rows: ThreadRow[] = [];
  entries.forEach((entry, id) => {
    if ("path" in entry) {
      const file = files.get(entry.path)!;
      if (isShown(file, view)) rows.push({ id, read: entry, file });
      return;
    }
    sections.push({ id, rows, end: entry });
    rows = [];
  });
  return [...sections, { id: -1, rows, end: null }];
}

/** Ce que pèse chaque famille dans le contexte d'aujourd'hui, de la plus lourde à la plus légère. */
export function weighContext(
  entries: ReadonlyArray<GraphThreadEntry>,
  files: ReadonlyMap<string, GraphFile>,
) {
  const weights = new Map<GraphFamily, number>();
  for (const entry of entries.slice(entries.findLastIndex((entry) => !("path" in entry)) + 1)) {
    if (!("path" in entry)) continue;
    const { family } = files.get(entry.path)!;
    weights.set(family, (weights.get(family) ?? 0) + entry.tokens);
  }
  return [...weights].toSorted((a, b) => b[1] - a[1]);
}

/** Une barre pleine : la plus grosse lecture. Un fichier entier plus gros que ça est coupé au bord. */
export const longestRead = (sections: ReadonlyArray<ThreadSection>) =>
  Math.max(1, ...sections.flatMap(({ rows }) => rows.map(({ read }) => read.tokens)));
