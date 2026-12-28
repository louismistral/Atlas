// [Atlas] A35 : les liens du graphe. En mode Links ils font le graphe : tous les markdown, plus ce qu'ils citent.
// En mode Folders ils se dessinent par-dessus l'arbre. Logique pure.
import { graphIsMarkdown, type GraphScan } from "@t3tools/contracts/atlas";
import { type GraphFile, type SortedFolder, sortFolder } from "./families";
import {
  type FileFilters,
  folderTitle,
  type GraphFilters,
  type GraphNode,
  isElsewhere,
  isShown,
  notionKind,
} from "./graph";
import type { GraphEdge } from "./simulation";

/** Un dossier lu, rangé une fois : le graphe est recalculé à chaque déplacement. */
export interface GraphData extends Omit<GraphScan, "tree"> {
  readonly tree: SortedFolder;
  /** Tous les fichiers du dossier, par chemin. */
  readonly files: ReadonlyMap<string, GraphFile>;
  /** Ceux du mode Links : les markdown et les fichiers cités, même hors du dossier. */
  readonly linked: ReadonlyMap<string, GraphFile>;
  /** Lu avec la naissance de chaque fichier. */
  readonly isDated: boolean;
}

const NOTION = "notion:";
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** Un fichier rangé sans lire son dossier : son nom et son chemin suffisent. */
export const fileAt = (path: string, tokens = 0): GraphFile =>
  sortFolder(["", [], [nameOf(path)]], folderOf(path), [], { [nameOf(path)]: tokens })[2][0]!;

export function readScan(scan: GraphScan, folder: string): GraphData {
  const { tokens } = scan.links;
  const tree = sortFolder(scan.tree, folder, scan.repos, tokens);
  const files = new Map<string, GraphFile>();
  const collect = ([, folders, own]: SortedFolder, prefix: string) => {
    for (const file of own) files.set(prefix + file.name, file);
    for (const child of folders) collect(child, `${prefix}${child[0]}/`);
  };
  collect(tree, "");
  const linked = new Map([...files].filter(([path]) => graphIsMarkdown(path)));
  for (const [, path] of scan.links.links) {
    if (linked.has(path) || path.startsWith(NOTION)) continue;
    linked.set(path, files.get(path) ?? fileAt(path, tokens[path]));
  }
  return { ...scan, tree, files, linked, isDated: scan.tree[3] !== undefined };
}

/** Un trait par paire de points ; `both` quand chacun cite l'autre. */
export function joinEdges(pairs: Iterable<readonly [from: number, to: number]>): GraphEdge[] {
  const edges = new Map<string, GraphEdge>();
  for (const [from, to] of pairs) {
    if (from === to) continue;
    const back = edges.get(`${to} ${from}`);
    if (back) edges.set(`${to} ${from}`, { ...back, both: true });
    else if (!edges.has(`${from} ${to}`)) edges.set(`${from} ${to}`, { from, to, both: false });
  }
  return [...edges.values()];
}

/** De lien en lien, à partir de `start` : ce qu'on atteint (`links`), ce qui y mène (`backlinks`), ou tout. */
export function followLinks<Point>(
  links: ReadonlyArray<readonly [from: Point, to: Point]>,
  start: Point,
  direction: GraphFilters["direction"],
) {
  if (direction === "both") return links;
  const [near, far] = direction === "links" ? ([0, 1] as const) : ([1, 0] as const);
  const next = new Map<Point, Point[]>();
  for (const pair of links) {
    const known = next.get(pair[near]);
    if (known) known.push(pair[far]);
    else next.set(pair[near], [pair[far]]);
  }
  const reached = new Set([start]);
  for (const point of reached) for (const other of next.get(point) ?? []) reached.add(other);
  return links.filter((pair) => reached.has(pair[near]));
}

export type LinkFilters = FileFilters & Pick<GraphFilters, "notion">;
const passesIn = (data: GraphData, view: LinkFilters) => (path: string) => {
  const page = data.links.notion[path];
  if (page) return view.notion.includes(notionKind(page));
  const file = data.linked.get(path);
  return file !== undefined && isShown(file, view);
};
/** Un markdown du dossier reste, même sans lien ; le reste n'est là que par ses liens, sauf si aucune note n'est montrée. */
const staysAlone = (path: string, view: LinkFilters) =>
  !view.families.includes("notes") || (graphIsMarkdown(path) && !isElsewhere(path));

/** Le fichier regardé, quand les filtres ou l'absence de lien le laisseraient hors du graphe ; sinon null. */
export function missingFile(data: GraphData, view: LinkFilters, selected: string | null) {
  if (selected === null || !(data.files.has(selected) || data.linked.has(selected))) return null;
  const passes = passesIn(data, view);
  const isThere =
    passes(selected) &&
    (staysAlone(selected, view) ||
      data.links.links.some(
        ([from, to]) => (to === selected && passes(from)) || (from === selected && passes(to)),
      ));
  return isThere ? null : selected;
}

/**
 * Le graphe des liens, avant que les forces le placent. `extra` : un fichier montré en plus. `main` : le numéro du
 * fichier au centre, ou -1.
 */
export function linkGraph(data: GraphData, view: LinkFilters, extra: string | null = null) {
  const { notion, links } = data.links;
  const isKept = passesIn(data, view);
  const passes = (path: string) => path === extra || isKept(path);
  const shown = links.filter(([from, to]) => passes(from) && passes(to));
  const joined = new Set(shown.flat());
  const paths = [
    ...[...data.linked.keys()].filter(
      (path) => path !== extra && passes(path) && (joined.has(path) || staysAlone(path, view)),
    ),
    ...(extra === null ? [] : [extra]),
    ...Object.keys(notion).filter((id) => joined.has(id)),
  ];
  const numbers = new Map(paths.map((path, index) => [path, index]));
  const pairs = shown.map(([from, to]) => [numbers.get(from)!, numbers.get(to)!] as const);
  const edges = joinEdges(pairs);
  const degrees = paths.map(() => 0);
  for (const { from, to } of edges) {
    degrees[from]! += 1;
    degrees[to]! += 1;
  }

  const main = mainFile(paths);
  const sameName = new Map<string, number>();
  for (const path of paths) sameName.set(nameOf(path), (sameName.get(nameOf(path)) ?? 0) + 1);
  const nodes = paths.map((path, index): GraphNode => {
    const page = notion[path];
    const file = data.linked.get(path) ?? data.files.get(path);
    const folder = folderTitle(folderOf(path));
    // Sans dossiers autour, dix `TASKS.md` se ressemblent : le nom du dossier les distingue.
    const name =
      sameName.get(nameOf(path)) === 1 || folder === ""
        ? nameOf(path)
        : `${folder}/${nameOf(path)}`;
    return {
      kind: page ? "notion" : "file",
      path,
      name: page ? page.title || (page.isDatabase ? "Notion database" : "Notion page") : name,
      level: index === main ? 0 : 1,
      parent: null,
      family: file?.family ?? null,
      open: false,
      count: 1,
      angle: 0,
      radius: 0,
      x: 0,
      y: 0,
      degree: degrees[index]!,
      ...(file && { born: file.born, tokens: file.tokens }),
      ...(page && { url: page.url, isDatabase: page.isDatabase }),
    };
  });
  return { nodes, edges, links: pairs, main };
}

/** Le premier markdown du dossier, le moins profond ; un `CLAUDE.md` d'abord. Sans eux, une mémoire et son index. */
function mainFile(paths: ReadonlyArray<string>) {
  const rank = (path: string) =>
    (isElsewhere(path) ? 1000 : 0) +
    path.split("/").length * 2 +
    (/^(?:claude|memory)\.md$/i.test(nameOf(path)) ? 0 : 1);
  let main = -1;
  paths.forEach((path, index) => {
    if (!graphIsMarkdown(path)) return;
    if (main === -1 || rank(path) < rank(paths[main]!)) main = index;
  });
  return main;
}

/** Les liens entre les points de l'arbre. Un fichier rangé dans un dossier fermé est remplacé par ce dossier. */
export function folderEdges(
  data: GraphData,
  nodes: ReadonlyArray<GraphNode>,
  view: FileFilters & Pick<GraphFilters, "direction">,
): GraphEdge[] {
  const numbers = new Map(nodes.map(({ kind, path }, index) => [`${kind}:${path}`, index]));
  const passes = (path: string) => {
    const file = data.files.get(path);
    return file !== undefined && isShown(file, view);
  };
  const pointOf = (path: string) => {
    let found = numbers.get(`file:${path}`);
    for (let folder = path; found === undefined && folder !== "";) {
      folder = folderOf(folder);
      found = numbers.get(`more:${folder}`) ?? numbers.get(`folder:${folder}`);
    }
    return found;
  };
  const links = data.links.links.filter(([from, to]) => passes(from) && passes(to));
  const paths = [...data.files.keys()].filter(passes);
  return joinEdges(
    followLinks(links, paths[mainFile(paths)] ?? "", view.direction).flatMap(([from, to]) => {
      const pair = [pointOf(from), pointOf(to)] as const;
      return pair[0] === undefined || pair[1] === undefined ? [] : [[pair[0], pair[1]] as const];
    }),
  );
}

/** Le fichier regardé cite `other`, est cité par lui, ou les deux ; null : ce lien ne le touche pas. */
export function linkSide({ from, to, both }: GraphEdge, focus: number) {
  if (from !== focus && to !== focus) return null;
  const other = from === focus ? to : from;
  return { other, link: both || from === focus, backlink: both || to === focus };
}
