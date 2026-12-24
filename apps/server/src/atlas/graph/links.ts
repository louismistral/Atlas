// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- lecture des fichiers et surveillance du disque.
// [Atlas] A35 : les liens entre les fichiers d'un dossier. Trois écritures sont lues dans les markdown : `[[chemin]]`,
// `[texte](chemin)` et le chemin entre accents graves ; plus les commandes, `@fichier`, et les pages Notion.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  GRAPH_SECOND_BRAIN,
  type GraphFolder,
  type GraphLinks,
  graphIsMarkdown,
} from "@t3tools/contracts";

import { scanFolder, TECHNICAL_FOLDERS } from "./scan.ts";

const FILES_AT_ONCE = 64;
const MAX_BYTES = 2_000_000;

interface Citation {
  readonly target: string;
  /** Écrit pour être un lien : s'il ne mène à rien, il est cassé. Un chemin entre accents graves peut être un exemple. */
  readonly explicit: boolean;
}
interface NotionPage {
  readonly id: string;
  readonly url: string;
  readonly title: string;
}
interface Citations {
  readonly files: ReadonlyArray<Citation>;
  readonly notion: ReadonlyArray<NotionPage>;
}

const FENCE = /^\s*(?:```|~~~)/;
const COMMAND = /^\s*(?:[$>&]\s*)?(?:python3?|py|node|bun|bash|sh|uv|npx|powershell|pwsh)\s/i;
const INLINE_CODE = /(`+)([^`\n]+)\1/g;
const WIKI_LINK = /\[\[([^\]\n|#]+)[^\]\n]*\]\]/g;
const MARKDOWN_LINK = /\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|((?:[^()\s]|\([^()\s]*\))+))[^)\n]*\)/g;
const IMPORT = /(?:^|\s)@([\w~./\\-]+\.[a-z0-9]+)/gim;
const NOTION = /https?:\/\/(?:[\w-]+\.)*notion\.(?:so|com|site)\/[^\s)>\]"'`|]+/g;
const NOTION_ID = /[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}/gi;
const WORDS = /"([^"\n]+)"|'([^'\n]+)'|(\S+)/g;
const HAS_EXTENSION = /\.[a-z0-9_]{1,12}(?::\d+(?:-\d+)?)?$/i;

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
const words = (command: string) =>
  [...command.matchAll(WORDS)].map(([, double, single, bare]) => double ?? single ?? bare!);

function notionPage(url: string, text: string | undefined): NotionPage | null {
  const last = url.split(/[?#]/)[0]!.split("/").findLast(Boolean) ?? "";
  const id = last.match(NOTION_ID)?.at(-1);
  if (id === undefined) return null;
  const slug = decode(last.replace(id, "")).replaceAll("-", " ").trim();
  return {
    id: id.replaceAll("-", "").toLowerCase(),
    url,
    title: text?.trim() && !text.startsWith("http") ? text.trim() : slug,
  };
}

export function findCitations(text: string): Citations {
  const files: Citation[] = [];
  const cite = (target: string, explicit = false) => files.push({ target, explicit });
  const prose: string[] = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) fenced = !fenced;
    else if (!fenced) prose.push(line);
    else if (COMMAND.test(line))
      for (const word of words(line)) if (HAS_EXTENSION.test(word)) cite(word);
  }
  const written = prose.join("\n");
  // Un lien entre accents graves est un exemple, pas un lien.
  const plain = written.replace(INLINE_CODE, (_all, _ticks, code: string) => {
    if (HAS_EXTENSION.test(code)) cite(code.trim());
    if (/\s/.test(code)) for (const word of words(code)) if (HAS_EXTENSION.test(word)) cite(word);
    return " ";
  });
  for (const [, target] of plain.matchAll(WIKI_LINK)) cite(target!.replace(/\\$/, ""), true);
  const titles = new Map<string, string>();
  for (const [, label, quoted, bare] of written.matchAll(MARKDOWN_LINK))
    titles.set((quoted ?? bare)!, label!.replaceAll("`", ""));
  for (const [, , quoted, bare] of plain.matchAll(MARKDOWN_LINK)) {
    const target = quoted ?? bare!;
    if (/^(?:#|[a-z][a-z0-9+.-]+:)/i.test(target)) continue;
    cite(decode(target.split("#")[0]!), true);
  }
  for (const [, target] of plain.matchAll(IMPORT)) cite(target!);
  const notion = [...written.matchAll(NOTION)].flatMap(([url]) => {
    const page = notionPage(url, titles.get(url));
    return page ? [page] : [];
  });
  return { files, notion };
}

// Un markdown n'est relu que s'il a changé.
const cache = new Map<string, { readonly stamp: string; readonly citations: Citations }>();
async function citationsOf(path: string): Promise<Citations | null> {
  try {
    const { mtimeMs, size } = await NodeFSP.stat(path);
    if (size > MAX_BYTES) return null;
    const stamp = `${mtimeMs}:${size}`;
    const known = cache.get(path);
    if (known?.stamp === stamp) return known.citations;
    const citations = findCitations(await NodeFSP.readFile(path, "utf8"));
    cache.set(path, { stamp, citations });
    return citations;
  } catch {
    return null;
  }
}

const slashed = (path: string) => path.replaceAll("\\", "/").replace(/\/$/, "");
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

const isFile = (path: string) =>
  NodeFSP.stat(path).then(
    (stat) => stat.isFile(),
    () => false,
  );

/** Le chemin cité, sans numéro de ligne ; null : ce n'est pas un chemin de fichier. */
function citedPath(target: string) {
  const path = target
    .trim()
    .replaceAll("\\", "/")
    .replace(/:\d+(?:[-:]\d+)?$/, "")
    .replace(/^\/(?=[a-z]:\/)/i, "")
    .replace(/^~(?=\/)/, slashed(NodeOS.homedir()));
  // Un chemin réseau enverrait le compte Windows au serveur nommé.
  return path === "" || path.length > 400 || /^\/\/|\/$|[*?<>|"{}\n]|…|\.{3}/.test(path)
    ? null
    : path;
}

/** Trouve le fichier cité : depuis le dossier du fichier, puis en remontant, puis par la fin de son chemin. */
function createResolver(root: string, files: ReadonlyArray<string>) {
  const inside = new Map(files.map((path) => [path.toLowerCase(), path]));
  const byName = new Map<string, string[]>();
  for (const path of inside.keys()) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const same = byName.get(name);
    if (same) same.push(path);
    else byName.set(name, [path]);
  }
  const rootParts = root.split("/");
  const brain = rootParts.indexOf(GRAPH_SECOND_BRAIN);
  const topLength = brain === -1 ? rootParts.length : brain + 1;

  const outside = new Map<string, Promise<string | null>>();
  const onDisk = (path: string) => {
    const key = path.toLowerCase();
    let found = outside.get(key);
    if (!found) {
      found = isFile(path).then((exists) => (exists ? path : null));
      outside.set(key, found);
    }
    return found;
  };
  /** `path` absolu et sans `..` : du dossier s'il y est, sinon lu sur le disque. */
  const start = `${root.toLowerCase()}/`;
  const lookUp = (path: string) =>
    path.toLowerCase().startsWith(start)
      ? (inside.get(path.slice(start.length).toLowerCase()) ?? null)
      : onDisk(path);
  const normal = (path: string) => slashed(NodePath.normalize(path));

  const resolve = async (from: string, cited: string) => {
    if (/^(?:[a-z]:)?\//i.test(cited)) return lookUp(normal(cited));
    const fromFile = /^\.{1,2}\//.test(cited);
    if (fromFile) {
      const found = await lookUp(normal(`${root}/${folderOf(from)}/${cited}`));
      if (found !== null) return found;
    }
    const end = cited.replace(/^(?:\.{1,2}\/)+/, "").toLowerCase();
    const same = (byName.get(end.slice(end.lastIndexOf("/") + 1)) ?? []).filter(
      (path) => path === end || path.endsWith(`/${end}`),
    );
    const above: string[] = [];
    for (let folder = folderOf(from.toLowerCase()); ; folder = folderOf(folder)) {
      above.push(folder === "" ? "" : `${folder}/`);
      if (folder === "") break;
    }
    if (!fromFile) {
      for (const folder of same.length > 0 ? above : []) {
        const found = inside.get(folder + end);
        if (found !== undefined) return found;
      }
      for (let length = rootParts.length - 1; length >= topLength; length -= 1) {
        const found = await lookUp(`${rootParts.slice(0, length).join("/")}/${cited}`);
        if (found !== null) return found;
      }
    }
    // `TASKS.md` tout court : celui du plus petit dossier autour qui n'en a qu'un.
    for (const folder of above) {
      const near = same.filter((path) => path.startsWith(folder));
      if (near.length > 0) return near.length === 1 ? inside.get(near[0]!)! : null;
    }
    return null;
  };
  return async (from: string, { target, explicit }: Citation) => {
    const cited = citedPath(target);
    if (cited === null) return null;
    return (await resolve(from, cited)) ?? (explicit ? resolve(from, `${cited}.md`) : null);
  };
}

function listFiles(tree: GraphFolder) {
  const files: string[] = [];
  const collect = ([, folders, names]: GraphFolder, prefix: string) => {
    for (const name of names) files.push(prefix + name);
    for (const child of folders) collect(child, `${prefix}${child[0]}/`);
  };
  collect(tree, "");
  return files;
}

/** Le fichier où mène `[[target]]` écrit dans un fichier de `folder`, comme dans le graphe ; chemin complet. */
export async function findLinked(folder: string, target: string): Promise<string | null> {
  const parts = slashed(folder).split("/");
  const cited = citedPath(target);
  if (cited === null) return null;
  const brain = parts.indexOf(GRAPH_SECOND_BRAIN);
  const topLength = brain === -1 ? 1 : brain + 1;
  for (const wanted of [cited, `${cited}.md`]) {
    const places = /^(?:[a-z]:)?\//i.test(wanted)
      ? [wanted]
      : parts.slice(topLength - 1).map((_, up) => {
          return `${parts.slice(0, parts.length - up).join("/")}/${wanted}`;
        });
    for (const place of places) {
      const path = slashed(NodePath.normalize(place));
      if (await isFile(path)) return path;
    }
  }
  // Un nom seul, comme dans Obsidian : il faut voir tous les fichiers.
  if (brain === -1) return null;
  const top = parts.slice(0, topLength).join("/");
  const files = listFiles((await scanFolder(top)).tree);
  const from = [...parts.slice(topLength), "x"].join("/");
  const found = await createResolver(top, files)(from, { target, explicit: true });
  return found && (/^(?:[a-z]:)?\//i.test(found) ? found : `${top}/${found}`);
}

export async function readLinks(folder: string, tree: GraphFolder): Promise<GraphLinks> {
  const root = slashed(folder);
  const files = listFiles(tree);
  const resolve = createResolver(root, files);

  const links: Array<readonly [string, string]> = [];
  const notion = new Map<string, NotionPage>();
  let broken = 0;
  const read = async (path: string) => {
    const citations = await citationsOf(`${root}/${path}`);
    if (!citations) return;
    const seen = new Set<string>([path]);
    const link = (to: string) => {
      if (seen.has(to)) return;
      seen.add(to);
      links.push([path, to]);
    };
    for (const citation of citations.files) {
      const found = await resolve(path, citation);
      if (found !== null) link(found);
      else if (citation.explicit) broken += 1;
    }
    for (const page of citations.notion) {
      const known = notion.get(page.id);
      if (!known || (known.title === "" && page.title !== "")) notion.set(page.id, page);
      link(`notion:${page.id}`);
    }
  };
  const markdown = files.filter(graphIsMarkdown);
  for (let start = 0; start < markdown.length; start += FILES_AT_ONCE)
    await Promise.all(markdown.slice(start, start + FILES_AT_ONCE).map(read));
  return {
    links,
    notion: Object.fromEntries(
      [...notion].map(([id, { url, title }]) => [`notion:${id}`, { url, title }]),
    ),
    broken,
  };
}

/** Appelle `onChange` une fois, dès qu'un markdown du dossier est écrit, créé ou supprimé. Rend de quoi arrêter. */
export function watchMarkdown(root: string, onChange: () => void) {
  const since = Date.now();
  let settle: NodeJS.Timeout | undefined;
  const watcher = NodeFS.watch(root, { recursive: true }, (_event, name) => {
    if (settle || name === null || !graphIsMarkdown(name)) return;
    if (name.split(/[\\/]/).some((part) => TECHNICAL_FOLDERS.has(part.toLowerCase()))) return;
    // Sous Windows, lire un fichier compte comme un changement : seule une vraie écriture est retenue.
    NodeFS.stat(NodePath.join(root, name), (error, stat) => {
      if (settle || (!error && Math.max(stat.mtimeMs, stat.ctimeMs) < since)) return;
      settle = setTimeout(onChange, 150);
    });
  });
  watcher.on("error", onChange);
  return () => {
    clearTimeout(settle);
    watcher.close();
  };
}
