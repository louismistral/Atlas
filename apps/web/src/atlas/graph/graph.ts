// [Atlas] A35 : du dossier lu par le serveur aux points du graphe. Arbre radial : un cercle par niveau,
// l'angle partagé selon le nombre de feuilles. Logique pure.
import { GRAPH_SECOND_BRAIN } from "@t3tools/contracts";
import type { GraphDivision, GraphFamily, GraphFile, SortedFolder } from "./families";
import type { GraphForces } from "./simulation";

export interface FileFilters {
  readonly families: ReadonlyArray<GraphFamily>;
  readonly hiddenDivisions: ReadonlyArray<GraphDivision>;
  readonly hiddenExtensions: ReadonlyArray<string>;
}
export interface GraphFilters extends FileFilters {
  /** Niveaux ouverts d'office. */
  readonly depth: number;
  /** Ce qui place les points : les dossiers, ou les liens entre les fichiers. */
  readonly mode: "folders" | "links";
  /** Dessine aussi les liens par-dessus les dossiers. */
  readonly showLinks: boolean;
  /** Les liens montrés d'un fichier : ceux qu'il cite, ceux qui le citent, ou les deux. */
  readonly direction: "links" | "backlinks" | "both";
  readonly notion: boolean;
  readonly forces: GraphForces;
}
export interface GraphView extends GraphFilters {
  /** Dossiers ouverts ou fermés à la main, par chemin. */
  readonly toggled: Readonly<Record<string, boolean>>;
  /** Dossiers dont la bulle « +N » est dépliée. */
  readonly expanded: ReadonlyArray<string>;
}
export const DEFAULT_GRAPH_FILTERS: GraphFilters = {
  families: ["notes"],
  hiddenDivisions: [],
  hiddenExtensions: [],
  depth: 3,
  mode: "folders",
  showLinks: false,
  direction: "both",
  notion: true,
  forces: { center: 1, repel: 20, link: 1, distance: 30 },
};

export interface GraphNode {
  readonly kind: "folder" | "file" | "more" | "notion";
  /**
   * Chemin depuis le dossier central, avec `/` ; vide pour le centre. Une bulle porte celui de son dossier, un
   * fichier d'ailleurs son chemin complet.
   */
  readonly path: string;
  readonly name: string;
  readonly level: number;
  readonly parent: GraphNode | null;
  readonly family: GraphFamily | null;
  readonly open: boolean;
  /** Fichiers visibles dedans. */
  readonly count: number;
  readonly angle: number;
  readonly radius: number;
  readonly x: number;
  readonly y: number;
  /** Placé par les liens : combien il en a. */
  readonly degree?: number;
  /** Page Notion. */
  readonly url?: string;
}

// On ne remonte pas plus haut que le second brain de Louis ou, ailleurs, que le dossier d'un projet.
const segments = (folder: string) => folder.split(/[\\/]/).filter(Boolean);
/** Le dossier du dessus ; null : on est tout en haut. */
export function parentFolder(folder: string, projects: ReadonlyArray<string>) {
  const parent = folder.replace(/[\\/]+[^\\/]*[\\/]*$/, "");
  const path = segments(parent);
  if (path.length === segments(folder).length) return null;
  const inside = (project: string) =>
    segments(project).every((name, index) => name.toLowerCase() === path[index]?.toLowerCase());
  const allowed = segments(folder).includes(GRAPH_SECOND_BRAIN)
    ? path.includes(GRAPH_SECOND_BRAIN)
    : projects.some(inside);
  return allowed ? parent : null;
}
/** Le plus haut dossier où l'on peut remonter : les fichiers ouverts partent de lui, quel que soit le centre. */
export function topFolder(folder: string, projects: ReadonlyArray<string>) {
  let top = folder;
  for (let up = parentFolder(top, projects); up !== null; up = parentFolder(top, projects))
    top = up;
  return top;
}
/** Du plus haut dossier au dossier central, avec `/` à la fin ; vide quand c'est le même. */
export const pathFromTop = (top: string, folder: string) =>
  segments(folder)
    .slice(segments(top).length)
    .map((name) => `${name}/`)
    .join("");
/** Un dossier du graphe, écrit comme le dossier central. */
export const childFolder = (folder: string, path: string) =>
  folder.includes("\\") ? `${folder}\\${path.replaceAll("/", "\\")}` : `${folder}/${path}`;

const MAX_CHILDREN = 99;
const MIN_RING_GAP = 92;
const NODE_SPACING = 14;

interface Draft extends Omit<GraphNode, "parent" | "angle" | "radius" | "x" | "y"> {
  readonly children: Draft[];
  weight: number;
}

const isOffered = ({ family, division }: GraphFile, view: FileFilters) =>
  view.families.includes(family) && (division === null || !view.hiddenDivisions.includes(division));

export const isShown = (file: GraphFile, view: FileFilters) =>
  isOffered(file, view) && !view.hiddenExtensions.includes(file.extension);

export function buildGraph(tree: SortedFolder, view: GraphView): GraphNode[] {
  const visible = (file: GraphFile) => isShown(file, view);
  const counts = new Map<SortedFolder, number>();
  const count = (folder: SortedFolder): number => {
    const total =
      folder[1].reduce((sum, child) => sum + count(child), 0) + folder[2].filter(visible).length;
    counts.set(folder, total);
    return total;
  };
  count(tree);

  const draft = (folder: SortedFolder, path: string, level: number): Draft => {
    const open = view.toggled[path] ?? level < view.depth;
    const prefix = path === "" ? "" : `${path}/`;
    const children: Draft[] = [];
    if (open) {
      for (const child of folder[1])
        if (counts.get(child)! > 0) children.push(draft(child, prefix + child[0], level + 1));
      const files = folder[2].filter(visible);
      const leaf = { level: level + 1, open: false, children: [], weight: 1 / (level + 1) };
      if (children.length + files.length > MAX_CHILDREN && !view.expanded.includes(path)) {
        if (files.length > 0)
          children.push({
            ...leaf,
            kind: "more",
            path,
            name: `+${files.length.toLocaleString("en-US")}`,
            family: null,
            count: files.length,
          });
      } else {
        for (const { name, family } of files)
          children.push({
            ...leaf,
            kind: "file",
            path: prefix + name,
            name,
            family,
            count: 1,
          });
      }
    }
    // Un point du cercle n a besoin de n fois moins d'angle qu'un point du premier cercle.
    const own = 1 / Math.max(level, 1);
    const weight = Math.max(
      children.reduce((sum, child) => sum + child.weight, 0),
      own,
    );
    return {
      kind: "folder",
      path,
      name: folder[0],
      level,
      family: null,
      open,
      count: counts.get(folder)!,
      children,
      weight,
    };
  };
  const root = draft(tree, "", 0);

  const gap = Math.max(MIN_RING_GAP, (NODE_SPACING * root.weight) / (2 * Math.PI));
  const nodes: GraphNode[] = [];
  const place = (item: Draft, parent: GraphNode | null, start: number, span: number) => {
    const { children, weight: _weight, ...rest } = item;
    const angle = start + span / 2;
    const radius = item.level * gap;
    const node: GraphNode = {
      ...rest,
      parent,
      angle,
      radius,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    };
    nodes.push(node);
    const total = children.reduce((sum, child) => sum + child.weight, 0);
    let from = start;
    for (const child of children) {
      const share = (span * child.weight) / total;
      place(child, node, from, share);
      from += share;
    }
  };
  place(root, null, -Math.PI / 2, 2 * Math.PI);
  return nodes;
}

/** Les trois lignes de filtres : combien de fichiers derrière chacun. */
export function filterCounts(files: Iterable<GraphFile>, view: FileFilters) {
  const families = new Map<GraphFamily, number>();
  const divisions = new Map<GraphDivision, number>();
  /** Seulement ce que les familles et les divisions laissent passer. */
  const extensions = new Map<string, number>();
  const add = <Key>(counts: Map<Key, number>, key: Key) =>
    counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const file of files) {
    add(families, file.family);
    if (file.division !== null) add(divisions, file.division);
    if (isOffered(file, view)) add(extensions, file.extension);
  }
  return { families, divisions, extensions };
}
