// oxlint-disable effecttsgo/node-builtin-import -- lit le début des transcriptions sur le disque.
// [Atlas] A8 : l'import de T3 ne regarde que les dossiers qui sont déjà des projets. On ajoute en
// projet chaque dossier où Louis a eu une session humaine (Desktop, app Codex, terminal) ces 30 jours.
// Un dossier ajouté une fois est noté : si Louis supprime le projet, il ne revient pas.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { startOf } from "./t3Born.ts";

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** Node lit quatre fichiers à la fois pour tout le serveur : on lui en laisse la moitié. */
const FILES_AT_ONCE = 2;

const key = (path: string) => NodePath.resolve(path).toLowerCase();

/** Seul l'Atlas de Louis (~/.t3) synchronise : une version de test a ses propres données mais écrirait dans les fichiers partagés. */
export const isLiveHome = (baseDir: string, home: string) =>
  key(baseDir) === key(NodePath.join(home, ".t3"));

/** Un dossier de transcriptions, et à combien de niveaux dessous elles sont. */
export interface TranscriptRoot {
  readonly path: string;
  readonly depth: number;
}
async function recentTranscripts(roots: ReadonlyArray<TranscriptRoot>, nowMs: number) {
  const out: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await NodeFSP.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = NodePath.join(dir, entry.name);
      if (entry.isDirectory() && depth > 0) await walk(path, depth - 1);
      else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        const stat = await NodeFSP.stat(path).catch(() => null);
        if (stat && nowMs - stat.mtimeMs <= WINDOW_MS) out.push(path);
      }
    }
  };
  for (const { path, depth } of roots) await walk(path, depth);
  return out;
}

/** Choisit les dossiers à ajouter en projet. Pur, pour le test. */
export function pickProjectFolders(input: {
  readonly cwds: Iterable<string>;
  readonly projectRoots: ReadonlyArray<string>;
  readonly alreadyAdded: ReadonlyArray<string>;
  readonly home: string;
  readonly tmp: string;
  readonly exists: (path: string) => boolean;
}): string[] {
  const covered = [...input.projectRoots, ...input.alreadyAdded].map(key);
  const inside = (path: string, root: string) =>
    path === root || path.startsWith(root.endsWith(NodePath.sep) ? root : root + NodePath.sep);
  const candidates = [...new Set([...input.cwds].map((cwd) => NodePath.resolve(cwd)))].filter(
    (cwd) => {
      const k = key(cwd);
      return (
        k !== key(input.home) &&
        !inside(k, key(input.tmp)) &&
        !/^tmp/i.test(NodePath.basename(cwd)) &&
        !covered.some((root) => inside(k, root)) &&
        input.exists(cwd)
      );
    },
  );
  // Un sous-dossier d'un autre candidat suit son parent.
  return candidates.filter(
    (cwd) => !candidates.some((other) => other !== cwd && inside(key(cwd), key(other))),
  );
}

/** Le dossier de chaque session humaine récente : ni née dans T3, ni lancée par un script. */
export async function humanSessionFolders(roots: ReadonlyArray<TranscriptRoot>, nowMs: number) {
  const files = await recentTranscripts(roots, nowMs);
  const folders: string[] = [];
  const read = async () => {
    for (let file = files.pop(); file !== undefined; file = files.pop()) {
      const { isSkipped, cwd } = await startOf(file);
      if (!isSkipped && cwd !== null) folders.push(cwd);
    }
  };
  await Promise.all(Array.from({ length: FILES_AT_ONCE }, read));
  return folders;
}

export function readAdded(file: string): string[] {
  try {
    return JSON.parse(NodeFS.readFileSync(file, "utf8")) as string[];
  } catch {
    return [];
  }
}

export function writeAdded(file: string, folders: ReadonlyArray<string>): void {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, JSON.stringify(folders, null, 2));
}
