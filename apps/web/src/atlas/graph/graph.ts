// [Atlas] A35 : du dossier lu par le serveur aux points du graphe. Arbre radial : un cercle par niveau,
// l'angle partagé selon le nombre de feuilles. Logique pure.
import { graphExtension, type GraphFolder } from "@t3tools/contracts";

export type GraphFamily = "instructions" | "work" | "assets" | "code" | "other";

const EXTENSIONS: Record<Exclude<GraphFamily, "other">, string> = {
  instructions: ".md .mdx",
  work: ".3dm .psd .psb .ai .indd .blend .aep .prproj .drp .skp .dwg .dxf .eps",
  assets:
    ".png .jpg .jpeg .webp .gif .svg .ico .icns .tif .tiff .bmp .mp4 .mov .mkv .webm .mp3 .wav .m4a " +
    ".ttf .otf .woff .woff2",
  code:
    ".py .ps1 .sh .bat .cmd .ts .tsx .mts .cts .js .jsx .mjs .cjs .json .jsonc .jsonl .css .html " +
    ".yaml .yml .toml .sql .lua .swift .kt .java .c .h .cpp .hpp .m .mm .rs .go .rb .php",
};
export const GRAPH_FAMILIES: ReadonlyArray<{ id: GraphFamily; label: string }> = [
  { id: "instructions", label: "Instructions" },
  { id: "work", label: "Work" },
  { id: "assets", label: "Assets" },
  { id: "code", label: "Code" },
  { id: "other", label: "Other" },
];
const FAMILY_BY_EXTENSION = new Map<string, GraphFamily>(
  (Object.keys(EXTENSIONS) as Array<keyof typeof EXTENSIONS>).flatMap((family) =>
    EXTENSIONS[family].split(" ").map((extension) => [extension, family] as const),
  ),
);
export const extensionFamily = (extension: string): GraphFamily =>
  FAMILY_BY_EXTENSION.get(extension) ?? "other";
export const familyOf = (name: string) => extensionFamily(graphExtension(name));

export interface GraphFilters {
  readonly families: ReadonlyArray<GraphFamily>;
  readonly hiddenExtensions: ReadonlyArray<string>;
  /** Niveaux ouverts d'office. */
  readonly depth: number;
}
export interface GraphView extends GraphFilters {
  /** Dossiers ouverts ou fermés à la main, par chemin. */
  readonly toggled: Readonly<Record<string, boolean>>;
  /** Dossiers dont la bulle « +N » est dépliée. */
  readonly expanded: ReadonlyArray<string>;
}
export const DEFAULT_GRAPH_FILTERS: GraphFilters = {
  families: ["instructions"],
  hiddenExtensions: [],
  depth: 3,
};

export interface GraphNode {
  readonly kind: "folder" | "file" | "more";
  /** Chemin depuis le dossier central, avec `/` ; vide pour le centre. Une bulle porte celui de son dossier. */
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
}

// On ne remonte pas plus haut que le second brain de Louis ou, ailleurs, que le dossier d'un projet.
const SECOND_BRAIN = "00 - Second Brain";
const segments = (folder: string) => folder.split(/[\\/]/).filter(Boolean);
/** Le dossier du dessus ; null : on est tout en haut. */
export function parentFolder(folder: string, projects: ReadonlyArray<string>) {
  const parent = folder.replace(/[\\/]+[^\\/]*[\\/]*$/, "");
  const path = segments(parent);
  if (path.length === segments(folder).length) return null;
  const inside = (project: string) =>
    segments(project).every((name, index) => name.toLowerCase() === path[index]?.toLowerCase());
  const allowed = segments(folder).includes(SECOND_BRAIN)
    ? path.includes(SECOND_BRAIN)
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

export function buildGraph(tree: GraphFolder, view: GraphView): GraphNode[] {
  const families = new Set(view.families);
  const hidden = new Set(view.hiddenExtensions);
  const visible = (name: string) => {
    const extension = graphExtension(name);
    return families.has(extensionFamily(extension)) && !hidden.has(extension);
  };
  const counts = new Map<GraphFolder, number>();
  const count = (folder: GraphFolder): number => {
    const total =
      folder[1].reduce((sum, child) => sum + count(child), 0) + folder[2].filter(visible).length;
    counts.set(folder, total);
    return total;
  };
  count(tree);

  const draft = (folder: GraphFolder, path: string, level: number): Draft => {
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
        for (const name of files)
          children.push({
            ...leaf,
            kind: "file",
            path: prefix + name,
            name,
            family: familyOf(name),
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

/** Combien de fichiers par extension dans tout le dossier, triés ou non. */
export function extensionCounts(tree: GraphFolder): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  const visit = (folder: GraphFolder) => {
    for (const name of folder[2]) {
      const extension = graphExtension(name);
      counts.set(extension, (counts.get(extension) ?? 0) + 1);
    }
    folder[1].forEach(visit);
  };
  visit(tree);
  return counts;
}
