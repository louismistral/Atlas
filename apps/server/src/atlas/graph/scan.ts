// oxlint-disable effecttsgo/node-builtin-import -- parcours du disque avec les Dirent de readdir.
// [Atlas] A35 : lit un dossier entier pour le graphe. Le tri par famille doit voir ce qu'un dossier fermé
// contient, donc tout est lu en une fois au lieu de dossier par dossier comme l'explorateur de T3.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { GraphScan } from "@t3tools/contracts";

export const TECHNICAL_FOLDERS = new Set([
  ".deps",
  ".git",
  ".next",
  ".repos",
  ".turbo",
  ".venv",
  "__pycache__",
  "node_modules",
  "venv",
]);
const MAX_ENTRIES = 200_000;
const FOLDERS_AT_ONCE = 64;

type OpenFolder = [name: string, folders: OpenFolder[], files: string[]];

export async function scanFolder(
  root: string,
  maxEntries = MAX_ENTRIES,
): Promise<Omit<GraphScan, "links">> {
  const tree: OpenFolder = [NodePath.basename(root) || root, [], []];
  const hidden = new Set<string>();
  let unreadable = 0;
  let entries = 0;

  const read = async (path: string, folder: OpenFolder) => {
    const children = await NodeFSP.readdir(path, { withFileTypes: true }).catch((error) => {
      if (folder === tree) throw error;
      unreadable += 1;
      return [];
    });
    const next: Array<[string, OpenFolder]> = [];
    for (const child of children) {
      if (child.isDirectory()) {
        if (TECHNICAL_FOLDERS.has(child.name.toLowerCase())) {
          hidden.add(child.name.toLowerCase());
          continue;
        }
        const sub: OpenFolder = [child.name, [], []];
        folder[1].push(sub);
        next.push([NodePath.join(path, child.name), sub]);
      } else if (child.isFile()) {
        folder[2].push(child.name);
      } else {
        continue;
      }
      entries += 1;
    }
    return next;
  };

  let level: Array<[string, OpenFolder]> = [[root, tree]];
  while (level.length > 0 && entries < maxEntries) {
    const batch = level.splice(0, FOLDERS_AT_ONCE);
    const found = await Promise.all(batch.map(([path, folder]) => read(path, folder)));
    level.push(...found.flat());
  }
  return { tree, hidden: [...hidden].sort(), unreadable, truncated: level.length > 0 };
}
