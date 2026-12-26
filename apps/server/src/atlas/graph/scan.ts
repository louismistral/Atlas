// oxlint-disable effecttsgo/node-builtin-import -- parcours du disque avec les Dirent de readdir.
// [Atlas] A35 : lit un dossier entier pour le graphe. Le tri par famille doit voir ce qu'un dossier fermé
// contient, donc tout est lu en une fois au lieu de dossier par dossier comme l'explorateur de T3.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { GRAPH_SECOND_BRAIN, type GraphFolder, type GraphScan } from "@t3tools/contracts";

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

const isWithin = (folder: string, path: string) => {
  const inside = NodePath.relative(folder, path);
  return !NodePath.isAbsolute(inside) && inside.split(NodePath.sep)[0] !== "..";
};

/**
 * Les dossiers reliés (jonctions) à suivre, comme une zone rangée dans iCloud : chacun une fois, et pas ceux qui montrent
 * un endroit déjà dans le second brain.
 */
function linkedFolders(root: string) {
  const parts = NodePath.resolve(root).split(NodePath.sep);
  const brain = parts.indexOf(GRAPH_SECOND_BRAIN);
  const known = [parts.slice(0, brain === -1 ? undefined : brain + 1).join(NodePath.sep)];
  return async (path: string) => {
    const written = await NodeFSP.readlink(path).catch(() => null);
    // Suivre un chemin réseau enverrait le compte Windows au serveur nommé.
    if (written === null || /^[\\/]{2}/.test(written)) return false;
    const target = NodePath.resolve(NodePath.dirname(path), written);
    if (known.some((folder) => isWithin(folder, target) || isWithin(target, folder))) return false;
    known.push(target);
    return NodeFSP.stat(target).then(
      (stat) => stat.isDirectory(),
      () => false,
    );
  };
}

type OpenFolder = [name: string, folders: OpenFolder[], files: string[], born?: number[]];

const MINUTE_MS = 60_000;
/** Une archive sans dates écrit 1980 ou 1985. */
const EARLIEST_MS = Date.UTC(1990, 0);
/** Par dossier. La naissance d'un fichier ne change pas : elle se demande une fois au disque. */
const births = new Map<string, ReadonlyMap<string, number>>();
async function bornIn(folder: string, names: ReadonlyArray<string>) {
  const known = births.get(folder);
  const born = await Promise.all(
    names.map(
      (name) =>
        known?.get(name) ||
        NodeFSP.stat(NodePath.join(folder, name)).then(
          ({ birthtimeMs, mtimeMs }) => {
            // Un fichier copié naît le jour de la copie : sa modification, plus ancienne, dit mieux son âge.
            const isOlder = mtimeMs > EARLIEST_MS && mtimeMs < birthtimeMs;
            return Math.floor((isOlder ? mtimeMs : birthtimeMs || mtimeMs) / MINUTE_MS);
          },
          () => 0,
        ),
    ),
  );
  births.set(folder, new Map(names.map((name, index) => [name, born[index]!])));
  return born;
}

export async function scanFolder(
  root: string,
  maxEntries = MAX_ENTRIES,
  isDated = false,
): Promise<Omit<GraphScan, "links">> {
  const tree: OpenFolder = [NodePath.basename(root) || root, [], []];
  const hidden = new Set<string>();
  const repos: string[] = [];
  let unreadable = 0;
  let entries = 0;
  const isNewFolder = linkedFolders(root);

  const read = async (folderPath: string, folder: OpenFolder) => {
    const children = await NodeFSP.readdir(folderPath, { withFileTypes: true }).catch((error) => {
      if (folder === tree) throw error;
      unreadable += 1;
      return [];
    });
    const next: Array<[string, OpenFolder]> = [];
    for (const child of children) {
      // Un dossier, ou un fichier dans un worktree.
      if (child.name === ".git" && folder !== tree)
        repos.push(NodePath.relative(root, folderPath).replaceAll("\\", "/"));
      if (child.isFile()) {
        folder[2].push(child.name);
        entries += 1;
        continue;
      }
      const path = NodePath.join(folderPath, child.name);
      if (child.isDirectory() || (child.isSymbolicLink() && (await isNewFolder(path)))) {
        if (TECHNICAL_FOLDERS.has(child.name.toLowerCase())) {
          hidden.add(child.name.toLowerCase());
          continue;
        }
        const sub: OpenFolder = [child.name, [], []];
        folder[1].push(sub);
        next.push([path, sub]);
        entries += 1;
      }
    }
    if (isDated) folder[3] = await bornIn(folderPath, folder[2]);
    return next;
  };

  let level: Array<[string, OpenFolder]> = [[root, tree]];
  while (level.length > 0 && entries < maxEntries) {
    const batch = level.splice(0, FOLDERS_AT_ONCE);
    const found = await Promise.all(batch.map(([path, folder]) => read(path, folder)));
    level.push(...found.flat());
  }
  return {
    tree,
    hidden: [...hidden].sort(),
    repos: repos.sort(),
    unreadable,
    truncated: level.length > 0,
  };
}

/** Les dossiers seuls, sur `levels` niveaux ; ceux dont le nom commence par un point n'y sont pas. */
export async function listFolders(path: string, levels: number): Promise<GraphFolder> {
  const children =
    levels === 0 ? [] : await NodeFSP.readdir(path, { withFileTypes: true }).catch(() => []);
  const names = children
    .filter((child) => child.isDirectory() && !child.name.startsWith("."))
    .filter((child) => !TECHNICAL_FOLDERS.has(child.name.toLowerCase()))
    .map((child) => child.name);
  const folders = names.map((name) => listFolders(NodePath.join(path, name), levels - 1));
  return [NodePath.basename(path) || path, await Promise.all(folders), []];
}
