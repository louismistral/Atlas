// oxlint-disable effecttsgo/node-builtin-import -- lecture des fichiers.
// [Atlas] A35 : les liens entre les fichiers d'un dossier. Sont lus dans les markdown : `[[chemin]]`,
// `[texte](chemin)`, `@fichier` et les pages Notion. Entre accents graves, un chemin n'est pas un lien.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  GRAPH_SECOND_BRAIN,
  type GraphFolder,
  type GraphLinks,
  graphIsMarkdown,
  graphMother,
  graphTokens,
} from "@t3tools/contracts/atlas";

import { nameNotionPages } from "./notion.ts";
import { scanFolder, secondBrain } from "./scan.ts";

const FILES_AT_ONCE = 64;
const MAX_BYTES = 2_000_000;
const MAX_FOLLOWED_OUTSIDE = 2_000;
/**
 * Dans le dossier, les liens vont aussi loin qu'ils veulent ; dehors, ils s'arrêtent après ce nombre de pas. Le
 * `CLAUDE.md` général cite tous les projets : sans cette limite, chaque graphe finirait par les montrer tous.
 */
const STEPS_OUTSIDE = 2;

interface Citation {
  readonly target: string;
  /** Écrit pour être un lien : s'il ne mène à rien, il est cassé. Un `@mot` peut être autre chose. */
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
interface ReadNote extends Citations {
  readonly tokens: number;
}

const FENCE = /^\s*(?:```|~~~)/;
const INLINE_CODE = /(`+)([^`\n]+)\1/g;
const WIKI_LINK = /\[\[([^\]\n|#]+)[^\]\n]*\]\]/g;
const MARKDOWN_LINK = /\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|((?:[^()\s]|\([^()\s]*\))+))[^)\n]*\)/g;
const IMPORT = /(?:^|\s)@([\w~./\\-]+\.[a-z0-9]+)/gim;
const NOTION = /https?:\/\/(?:[\w-]+\.)*notion\.(?:so|com|site)\/[^\s)>\]"'`|]+/g;
const NOTION_ID = /[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}/gi;

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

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
  }
  const written = prose.join("\n");
  const plain = written.replace(INLINE_CODE, " ");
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

// Un markdown n'est relu que s'il a changé, même d'un démarrage d'Atlas à l'autre : après celui du PC, l'antivirus
// contrôle chaque fichier ouvert, et le second brain entier demanderait 10 à 20 s.
type KnownNote = { readonly stamp: string; readonly citations: ReadNote };
const cache = new Map<string, KnownNote>();
/** Ce qui lit les notes : s'il change, ce qui était gardé ne vaut plus. */
const READER = NodeCrypto.hash(
  "sha1",
  [FENCE, INLINE_CODE, WIKI_LINK, MARKDOWN_LINK, IMPORT, NOTION, NOTION_ID]
    .map(String)
    .concat([findCitations, notionPage, decode, graphTokens].map(String))
    .join("\n"),
);
/** Lus depuis le dernier enregistrement. */
let unsaved = 0;
const SAVE_FROM = 50;
let recalled: Promise<void> | undefined;
/** À attendre avant la première lecture. `file` : là où les notes lues sont gardées. */
export const recallNotes = (file: string) =>
  (recalled ??= NodeFSP.readFile(file, "utf8")
    .then((text) => {
      const saved = JSON.parse(text) as { reader: string; notes: Array<[string, KnownNote]> };
      if (saved.reader !== READER) return;
      for (const [path, note] of saved.notes) if (!cache.has(path)) cache.set(path, note);
    })
    .catch(() => undefined));
/** Enregistre les notes lues, s'il y en a assez de nouvelles pour que ça vaille la peine. */
export async function keepNotes(file: string) {
  if (unsaved < SAVE_FROM) return;
  unsaved = 0;
  const text = JSON.stringify({ reader: READER, notes: [...cache] });
  await NodeFSP.writeFile(`${file}.new`, text)
    .then(() => NodeFSP.rename(`${file}.new`, file))
    .catch(() => undefined);
}
async function citationsOf(path: string): Promise<ReadNote | null> {
  try {
    const { mtimeMs, size } = await NodeFSP.stat(path);
    if (size > MAX_BYTES) return { files: [], notion: [], tokens: Math.round(size * 0.435) };
    const stamp = `${mtimeMs}:${size}`;
    const known = cache.get(path);
    if (known?.stamp === stamp) return known.citations;
    const text = await NodeFSP.readFile(path, "utf8");
    const found = { ...findCitations(text), tokens: graphTokens(text) };
    // Recopié : un bout de texte découpé garde en mémoire tout le fichier d'où il vient.
    const citations = JSON.parse(JSON.stringify(found)) as ReadNote;
    cache.set(path, { stamp, citations });
    unsaved += 1;
    return citations;
  } catch {
    return null;
  }
}

const slashed = (path: string) => path.replaceAll("\\", "/").replace(/\/$/, "");
const normal = (path: string) => slashed(NodePath.normalize(path));
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const isAbsolute = (path: string) => /^(?:[a-z]:)?\//i.test(path);

/** `folder`, puis ceux au-dessus, jusqu'au dossier mère : les dossiers d'où un chemin écrit dedans peut partir. */
function foldersAbove(folder: string) {
  const parts = slashed(folder).split("/");
  const above = graphMother(folder)?.split("/").length ?? 1;
  return parts.slice(above - 1).map((_, up) => parts.slice(0, parts.length - up).join("/"));
}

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

/**
 * Trouve le fichier cité : depuis le dossier du fichier, puis en remontant, puis par la fin de son chemin. Le
 * fichier qui cite est dans `root`, ou ailleurs sur le disque avec un chemin complet.
 */
function createResolver(root: string, files: ReadonlyArray<string>) {
  const inside = new Map(files.map((path) => [path.toLowerCase(), path]));
  const byName = new Map<string, string[]>();
  for (const path of inside.keys()) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const same = byName.get(name);
    if (same) same.push(path);
    else byName.set(name, [path]);
  }
  // Un lien vers un autre projet part du second brain, d'où qu'il soit écrit.
  const brain = slashed(secondBrain());
  const aroundRoot = graphMother(root) === null ? [] : [...foldersAbove(root).slice(1), brain];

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
  const firstIn = async (folders: ReadonlyArray<string>, cited: string) => {
    for (const folder of folders) {
      const found = await lookUp(normal(`${folder}/${cited}`));
      if (found !== null) return found;
    }
    return null;
  };

  const resolve = async (from: string, cited: string) => {
    if (isAbsolute(cited)) return lookUp(normal(cited));
    if (isAbsolute(from))
      return firstIn([...foldersAbove(folderOf(from)), ...foldersAbove(root), brain], cited);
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
      const found = await firstIn(aroundRoot, cited);
      if (found !== null) return found;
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

/**
 * Le fichier où mène `[[target]]` écrit dans un fichier de `folder`, comme dans le graphe ; chemin complet. `root` :
 * le dossier d'où l'on regarde, quand le fichier est ailleurs (une mémoire de Claude qui cite le projet).
 */
export async function findLinked(
  folder: string,
  target: string,
  root = folder,
): Promise<string | null> {
  const cited = citedPath(target);
  if (cited === null) return null;
  const folders = [...foldersAbove(folder), ...foldersAbove(root), slashed(secondBrain())];
  for (const wanted of [cited, `${cited}.md`]) {
    for (const place of isAbsolute(wanted) ? [wanted] : folders.map((at) => `${at}/${wanted}`)) {
      const path = normal(place);
      if (await isFile(path)) return path;
    }
  }
  // Un nom seul, comme dans Obsidian : il faut voir tous les fichiers.
  const top = foldersAbove(folder).at(-1)!;
  if (!top.endsWith(`/${GRAPH_SECOND_BRAIN}`)) return null;
  const files = listFiles((await scanFolder(top)).tree);
  const from = `${slashed(folder).slice(top.length + 1)}/x`.replace(/^\//, "");
  const found = await createResolver(top, files)(from, { target, explicit: true });
  return found && (isAbsolute(found) ? found : `${top}/${found}`);
}

/**
 * Les liens d'un dossier. Un fichier cité dehors, dans un dossier mère, est là aussi, et ce qu'il cite, jusqu'à
 * `STEPS_OUTSIDE` ; des derniers, seuls comptent les liens vers un fichier déjà là.
 */
export async function readLinks(folder: string, tree: GraphFolder): Promise<GraphLinks> {
  const root = slashed(folder);
  const files = listFiles(tree);
  const resolve = createResolver(root, files);

  const links: Array<readonly [string, string]> = [];
  const notion = new Map<string, NotionPage>();
  const tokens: Record<string, number> = {};
  let broken = 0;
  /** Les fichiers de dehors, et à combien de pas ils sont. */
  const outside = new Map<string, number>();
  const isAdmitted = (path: string) => graphMother(path) !== null || graphMother(root) === null;
  const read = async (path: string) => {
    const citations = await citationsOf(isAbsolute(path) ? path : `${root}/${path}`);
    if (!citations) return null;
    const found = await Promise.all(citations.files.map((citation) => resolve(path, citation)));
    return { path, citations, found };
  };
  // Lus ensemble, ajoutés dans l'ordre : un dossier où rien n'a changé donne exactement le même texte.
  const add = (file: Awaited<ReturnType<typeof read>>) => {
    if (!file) return;
    const { path, citations, found } = file;
    const step = outside.get(path) ?? 0;
    const isLast = step === STEPS_OUTSIDE;
    tokens[path] = citations.tokens;
    const seen = new Set<string>([path]);
    const link = (to: string) => {
      if (seen.has(to)) return;
      seen.add(to);
      if (isAbsolute(to) && !outside.has(to)) {
        if (isLast || !isAdmitted(to) || outside.size >= MAX_FOLLOWED_OUTSIDE) return;
        outside.set(to, step + 1);
      }
      links.push([path, to]);
    };
    citations.files.forEach(({ explicit }, index) => {
      const to = found[index]!;
      if (to !== null) link(to);
      else if (explicit) broken += 1;
    });
    for (const page of isLast ? [] : citations.notion) {
      const known = notion.get(page.id);
      if (!known || (known.title === "" && page.title !== "")) notion.set(page.id, page);
      link(`notion:${page.id}`);
    }
  };
  const readAll = async (paths: ReadonlyArray<string>) => {
    const markdown = paths.filter(graphIsMarkdown);
    for (let start = 0; start < markdown.length; start += FILES_AT_ONCE)
      (await Promise.all(markdown.slice(start, start + FILES_AT_ONCE).map(read))).forEach(add);
  };
  await readAll(files);
  // Les notes supprimées depuis.
  const start = `${root}/`;
  for (const path of cache.keys())
    if (path.startsWith(start) && tokens[path.slice(start.length)] === undefined)
      cache.delete(path);
  for (let step = 1; step <= STEPS_OUTSIDE; step += 1)
    await readAll([...outside].flatMap(([path, at]) => (at === step ? [path] : [])));
  const names = await nameNotionPages([...notion.keys()]);
  return {
    links,
    notion: Object.fromEntries(
      [...notion].map(([id, { url, title }]) => {
        const known = names.get(id);
        const isDatabase = known?.isDatabase ?? /[?&]v=/.test(url);
        return [`notion:${id}`, { url, title: known?.title || title, isDatabase }];
      }),
    ),
    broken,
    tokens,
  };
}
