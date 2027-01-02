// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- surveillance du disque.
// [Atlas] A35 : un dossier surveillé tant qu'un graphe le montre. La surveillance prévient quand un markdown change, et
// dit si la dernière lecture est encore bonne : sans elle, chaque commande d'un agent ferait relire des milliers de fichiers.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { graphIsMarkdown } from "@t3tools/contracts/atlas";

import { matchesIfNoneMatch } from "../../httpConditional.ts";
import { TECHNICAL_FOLDERS } from "./scan.ts";

/** Plusieurs fichiers écrits d'un coup ne préviennent qu'une fois. */
const SETTLE_MS = 150;
/** Le temps qu'un graphe a pour se remettre à l'écoute après une réponse. */
const REST_MS = 5_000;
/**
 * Ce qui apparaît hors du dossier, un fichier cité ou la cible d'une jonction, ne se voit pas d'ici : une lecture ne vaut
 * qu'un moment.
 */
const TRUSTED_MS = 60_000;

interface Reading {
  readonly startedAt: number;
  readonly isDated: boolean;
  /** Ce qu'elle a donné ; absent : elle n'est pas finie, ou elle ne vaut que pour cette fois. */
  version?: string;
  /** Les notes d'ailleurs qu'elle a lues, parce qu'elles sont citées : elles ne sont pas surveillées. */
  outside?: ReadonlyArray<string>;
  /** Quelque chose a changé depuis qu'elle a commencé. */
  isStale?: boolean;
}
interface Watched {
  readonly listeners: Set<() => void>;
  /** La dernière commencée. Un fichier écrit avant elle y est déjà. */
  last: Reading;
  /** Surveille aussi `path` ; échoue si ce dossier n'existe pas. */
  readonly watch: (path: string) => void;
  /** Le numéro de chaque dossier surveillé : la surveillance suit un dossier, même quand un autre a pris sa place. */
  readonly places: ReadonlyMap<string, bigint>;
  readonly close: () => void;
  /** Un de ces dossiers n'est plus là : ferme tout et prévient. */
  readonly lose: () => void;
  rest?: NodeJS.Timeout;
}
const folders = new Map<string, Watched>();

/** Quand un fichier a été écrit pour la dernière fois ; plus là : à l'instant. */
const writtenAt = (path: string) =>
  NodeFSP.stat(path).then(
    ({ mtimeMs, ctimeMs }) => Math.max(mtimeMs, ctimeMs),
    () => Infinity,
  );

function open(root: string): Watched {
  const watchers: NodeFS.FSWatcher[] = [];
  const places = new Map<string, bigint>();
  let settle: NodeJS.Timeout | undefined;
  const notify = () => {
    settle = undefined;
    for (const listener of folder.listeners) listener();
  };
  const changed = (isNote: boolean) => {
    folder.last.isStale = true;
    if (isNote) settle ??= setTimeout(notify, SETTLE_MS);
  };
  const folder: Watched = {
    listeners: new Set(),
    last: { startedAt: Date.now(), isDated: false },
    places,
    watch: (path) => {
      if (places.has(path)) return;
      const { ino } = NodeFS.statSync(path, { bigint: true });
      const watcher = NodeFS.watch(path, { recursive: true }, (event, name) => {
        // Trop de changements d'un coup, une installation par exemple : Windows ne dit plus lesquels.
        if (name === null) return changed(false);
        // Son propre chemin : ce dossier est supprimé, et Windows le redit sans fin tant qu'on l'écoute.
        if (NodePath.isAbsolute(name)) return folder.lose();
        const parents = name.split(/[\\/]/).slice(0, -1);
        if (parents.some((part) => TECHNICAL_FOLDERS.has(part.toLowerCase()))) return;
        const isNote = graphIsMarkdown(name);
        // Créé, supprimé ou renommé.
        if (event === "rename") return changed(isNote);
        if (!isNote) return;
        // Sous Windows, lire un fichier compte comme un changement : seule une vraie écriture est retenue.
        void writtenAt(NodePath.join(path, name)).then((time) => {
          if (time >= folder.last.startedAt) changed(true);
        });
      });
      watcher.on("error", () => folder.lose());
      watchers.push(watcher);
      places.set(path, ino);
    },
    close: () => {
      clearTimeout(settle);
      for (const watcher of watchers) watcher.close();
      if (folders.get(root) === folder) folders.delete(root);
    },
    lose: () => {
      folder.close();
      notify();
    },
  };
  folder.watch(root);
  return folder;
}

/** La surveillance de `root`, ouverte au besoin ; elle s'arrête d'elle-même quand plus personne n'écoute. */
function watched(root: string) {
  const folder = folders.get(root) ?? open(root);
  folders.set(root, folder);
  clearTimeout(folder.rest);
  if (folder.listeners.size === 0) folder.rest = setTimeout(folder.close, REST_MS).unref();
  return folder;
}

/** Appelle `onChange` une fois, dès qu'un markdown du dossier change. Rend de quoi arrêter avant. */
export function watchMarkdown(root: string, onChange: () => void) {
  const folder = watched(root);
  clearTimeout(folder.rest);
  const stop = () => {
    if (folder.listeners.delete(listener) && folders.get(root) === folder) watched(root);
  };
  const listener = () => {
    stop();
    onChange();
  };
  folder.listeners.add(listener);
  return stop;
}

/** Vrai : `root`, ou un dossier relié qu'il montre, a été déplacé, recréé ou pointé ailleurs. Il faut le relire. */
export async function wasReplaced(root: string) {
  const folder = folders.get(root);
  if (!folder) return false;
  const isInPlace = ([path, ino]: readonly [string, bigint]) =>
    NodeFSP.stat(path, { bigint: true }).then(
      (stat) => stat.ino === ino,
      () => false,
    );
  if ((await Promise.all([...folder.places].map(isInPlace))).every(Boolean)) return false;
  folder.lose();
  return true;
}

/** Vrai : relire `root`, avec ou sans les dates, redonnerait `version`. */
export async function isStillCurrent(root: string, version: string, isDated: boolean) {
  if (await wasReplaced(root)) return false;
  const last = folders.get(root)?.last;
  // La compression ajoute `W/` devant la version : elle ne se compare pas telle quelle.
  if (last?.isDated !== isDated || !matchesIfNoneMatch(version, last.version)) return false;
  if (Date.now() - last.startedAt > TRUSTED_MS) return false;
  const written = await Promise.all((last.outside ?? []).map(writtenAt));
  return !last.isStale && written.every((time) => time < last.startedAt);
}

/** À appeler quand une lecture de `root` commence. */
export function startReading(root: string, isDated: boolean) {
  const reading: Reading = { startedAt: Date.now(), isDated };
  let folder: Watched | undefined;
  try {
    folder = watched(root);
    folder.last = reading;
  } catch {
    // Dossier absent, ou qui ne se surveille pas : chaque lecture relira tout.
  }
  return {
    /** Avant de lire un dossier relié (jonction) : ce qui change dedans ne se voit pas depuis `root`. */
    enter: (path: string) => {
      if (folder === undefined || folders.get(root) !== folder) return;
      try {
        folder.watch(path);
      } catch {
        reading.isStale = true;
      }
    },
    /** Sans ça, la lecture ne sert qu'une fois. */
    finish: (version: string, outside: ReadonlyArray<string>) => {
      reading.version = version;
      reading.outside = outside;
    },
  };
}
