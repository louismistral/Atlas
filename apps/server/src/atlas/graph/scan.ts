// oxlint-disable effecttsgo/node-builtin-import -- parcours du disque avec les Dirent de readdir.
// [Atlas] A35 : lit un dossier entier pour le graphe. Le tri par famille doit voir ce qu'un dossier fermé
// contient, donc tout est lu en une fois au lieu de dossier par dossier comme l'explorateur de T3.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  GRAPH_SECOND_BRAIN,
  type GraphFolder,
  graphIsMarkdown,
  graphMother,
  type GraphRoot,
  type GraphScan,
} from "@t3tools/contracts/atlas";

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
/**
 * Ce que Claude Code range pour lui dans `.claude` : des dizaines de milliers de fichiers, ceux des plugins, des skills
 * recopiés de claude.ai, des sessions, et ses jetons. Le reste est à Louis : consignes, skills, agents, mémoires.
 */
const CLAUDE_OWN = new Set(
  (
    "backups cache chrome debug dev-mods file-history ide plugins ponytail-modes session-env sessions " +
    "shell-snapshots skills/synced spares state statsig tasks telemetry todos tokens .credentials.json"
  ).split(" "),
);
/** `path` : depuis `.claude`, avec `/`. D'un projet, seule sa mémoire se montre. */
const isClaudeOwn = (path: string) =>
  CLAUDE_OWN.has(path) ||
  /^skills\/\./.test(path) ||
  /^projects\/[^/]+\/(?!memory(?:\/|$))/.test(path);

const slashed = (path: string) => path.replaceAll("\\", "/");
/** Le chemin depuis `.claude` ; null : `path` n'est pas dedans. */
function insideClaude(path: string) {
  const mother = graphMother(path);
  return mother?.endsWith("/.claude") ? slashed(path).slice(mother.length + 1) : null;
}

const MAX_ENTRIES = 200_000;
const FOLDERS_AT_ONCE = 64;

const isWithin = (folder: string, path: string) => {
  const inside = NodePath.relative(folder, path);
  return !NodePath.isAbsolute(inside) && inside.split(NodePath.sep)[0] !== "..";
};

/**
 * Les dossiers reliés (jonctions) à suivre, comme une zone rangée dans iCloud : chacun une fois, et pas ceux qui montrent
 * un endroit déjà dans le même dossier mère.
 */
function linkedFolders(root: string) {
  const known = [NodePath.resolve(graphMother(root) ?? root)];
  return async (path: string) => {
    const written = await NodeFSP.readlink(path).catch(() => null);
    // Suivre un chemin réseau enverrait le compte Windows au serveur nommé.
    if (written === null || /^[\\/]{2}/.test(written)) return false;
    const target = NodePath.resolve(NodePath.dirname(path), written);
    if (known.some((folder) => isWithin(folder, target) || isWithin(target, folder))) return false;
    known.push(target);
    return isFolder(target);
  };
}

const isFolder = (path: string) =>
  NodeFSP.stat(path).then(
    (stat) => stat.isDirectory(),
    () => false,
  );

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

/** `onLinked` : appelé avant d'entrer dans un dossier relié (jonction). */
export async function scanFolder(
  root: string,
  maxEntries = MAX_ENTRIES,
  isDated = false,
  onLinked: (path: string) => void = () => undefined,
): Promise<Omit<GraphScan, "links">> {
  const tree: OpenFolder = [NodePath.basename(root) || root, [], []];
  const hidden = new Set<string>();
  const repos: string[] = [];
  let unreadable = 0;
  let entries = 0;
  const isNewFolder = linkedFolders(root);

  const read = async (folderPath: string, folder: OpenFolder) => {
    const own = insideClaude(folderPath);
    const children = await NodeFSP.readdir(folderPath, { withFileTypes: true }).catch((error) => {
      if (folder === tree) throw error;
      unreadable += 1;
      return [];
    });
    const next: Array<[string, OpenFolder]> = [];
    for (const child of children) {
      const place = own ? `${own}/${child.name}` : child.name;
      if (own !== null && isClaudeOwn(place)) {
        if (child.isDirectory() && CLAUDE_OWN.has(place)) hidden.add(place);
        continue;
      }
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
        // Entre un projet et sa mémoire il n'y a rien à montrer : un seul dossier pour les deux.
        const inside = own === "projects" ? "/memory" : "";
        if (inside && !(await isFolder(path + inside))) continue;
        if (child.isSymbolicLink()) onLinked(path + inside);
        const sub: OpenFolder = [child.name + inside, [], []];
        folder[1].push(sub);
        next.push([path + inside, sub]);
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
  const isClaude = insideClaude(path) === "";
  const names = children
    .filter((child) => child.isDirectory() && !child.name.startsWith("."))
    .map((child) => child.name)
    .filter(
      (name) => !TECHNICAL_FOLDERS.has(name.toLowerCase()) && !(isClaude && CLAUDE_OWN.has(name)),
    );
  const folders = names.map((name) => listFolders(NodePath.join(path, name), levels - 1));
  return [NodePath.basename(path) || path, await Promise.all(folders), []];
}

/** `home` : le dossier du compte Windows. */
export const secondBrain = (home = NodeOS.homedir()) =>
  NodePath.join(home, "Documents", GRAPH_SECOND_BRAIN);
const mothersOf = (home: string) => [secondBrain(home), NodePath.join(home, ".claude")];
/**
 * Un markdown déjà là, dans le second brain ou `.claude` : il s'enregistre depuis le graphe, projet ou pas. Rien d'autre :
 * un réglage ou un script de `.claude` pourrait lancer n'importe quoi.
 */
export async function isMotherNote(cwd: string, path: string, home = NodeOS.homedir()) {
  const file = NodePath.resolve(cwd, path);
  const isInside = (mother: string, target: string) =>
    isWithin(mother, target) && target !== mother;
  // Le chemin écrit d'abord : résoudre celui d'un autre ordinateur lui enverrait le compte Windows.
  const mother = mothersOf(home).find((folder) => isInside(folder, file));
  if (mother === undefined || !graphIsMarkdown(file)) return false;
  const [realMother, realFile] = await Promise.all(
    [mother, file].map((target) => NodeFSP.realpath(target).catch(() => null)),
  );
  return realMother != null && realFile != null && isInside(realMother, realFile);
}
/** Les dossiers où le graphe peut aller depuis `top` : lui, le second brain et `.claude`. */
export async function listRoots(top: string, home = NodeOS.homedir()): Promise<GraphRoot[]> {
  const mothers = mothersOf(home);
  const isMother = mothers.some(
    (path) => slashed(path).toLowerCase() === slashed(top).toLowerCase(),
  );
  const roots: GraphRoot[] = [];
  for (const path of isMother ? mothers : [top, ...mothers]) {
    if (!(await isFolder(path))) continue;
    // Du second brain, jusqu'aux projets ; de `.claude`, le premier niveau : il y a un dossier par skill.
    roots.push({ path, tree: await listFolders(path, insideClaude(path) === "" ? 1 : 2) });
  }
  return roots;
}
