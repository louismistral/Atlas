// [Atlas] A35 : du dossier lu par le serveur aux points du graphe. Arbre radial : un cercle par niveau,
// l'angle partagé selon le nombre de feuilles. Logique pure.
import { GRAPH_MEMORY, GRAPH_SECOND_BRAIN, graphMother } from "@t3tools/contracts/atlas";
import {
  GRAPH_DIVISIONS,
  GRAPH_FAMILIES,
  type GraphDivision,
  type GraphFamily,
  type GraphFile,
  type GraphPlace,
  type SortedFolder,
} from "./families";
import type { GraphLookId } from "./looks/looks";
import type { GraphForces } from "./simulation";

type NotionKind = "pages" | "databases";
export const NOTION_KINDS: ReadonlyArray<{ id: NotionKind; label: string }> = [
  { id: "pages", label: "Pages" },
  { id: "databases", label: "Databases" },
];
export const notionKind = ({ isDatabase }: { readonly isDatabase?: boolean }): NotionKind =>
  isDatabase ? "databases" : "pages";

/** Les trois lignes de filtres. */
interface FileChoice {
  readonly families: ReadonlyArray<GraphFamily>;
  readonly hiddenDivisions: ReadonlyArray<GraphDivision>;
  readonly hiddenExtensions: ReadonlyArray<string>;
  /** Isolées par un Ctrl+clic : elles seules, même quand un autre dossier en apporte de nouvelles. */
  readonly onlyExtensions: ReadonlyArray<string> | null;
}
export interface FileFilters extends FileChoice {
  /** Dossiers rangés à part et montrés quand même. */
  readonly places: ReadonlyArray<GraphPlace>;
}
export interface GraphFilters extends FileFilters {
  /** Les filtres d'avant un Ctrl+clic : le même Ctrl+clic les remet. */
  readonly before: FileChoice | null;
  /** Niveaux ouverts d'office. */
  readonly depth: number;
  /** Au-delà, un dossier regroupe ses fichiers dans une bulle « +N ». */
  readonly bundle: number;
  /** Ce qui place les fichiers : les dossiers, leurs liens, ou l'ordre où la session les a lus. */
  readonly mode: "folders" | "links" | "thread";
  /** Un autre style d'affichage, à la place de l'arbre ou des liens. */
  readonly look?: GraphLookId | null;
  /** Sans eux, un dossier ouvert n'est plus qu'un passage du trait. */
  readonly showFolders: boolean;
  /** Dessine aussi les liens par-dessus les dossiers. */
  readonly showLinks: boolean;
  /** Ce qu'on atteint depuis le fichier central de lien en lien, ce qui y mène, ou tout. */
  readonly direction: "links" | "backlinks" | "both";
  /** Ce qu'on montre de Notion. */
  readonly notion: ReadonlyArray<NotionKind>;
  readonly forces: GraphForces;
  /** Ce que dit la couleur d'un fichier. */
  readonly color: "type" | "age";
  /** La roue de By folder : l'écart maximum des cercles et la taille des noms, en pixels. */
  readonly gap: number;
  readonly text: number;
  /** De 0, un angle selon le nombre de fichiers, à 1, le même pour tous. */
  readonly even: number;
  /** By thread sans couleurs : les quantités seules. */
  readonly mono: boolean;
  /** Les filtres de By thread, à part : une session lit de tout, les autres graphes montrent d'abord les notes. */
  readonly thread: Pick<GraphFilters, keyof FileFilters | "before">;
}
export const DEFAULT_GRAPH_FILTERS: GraphFilters = {
  families: ["notes"],
  hiddenDivisions: [],
  hiddenExtensions: [],
  onlyExtensions: null,
  places: [],
  before: null,
  depth: 3,
  bundle: 99,
  mode: "folders",
  showFolders: true,
  showLinks: false,
  direction: "both",
  notion: ["pages", "databases"],
  forces: { center: 1, repel: 20, link: 1, distance: 30 },
  color: "type",
  gap: 190,
  text: 8,
  even: 0.75,
  mono: false,
  thread: {
    families: GRAPH_FAMILIES.map(({ id }) => id),
    hiddenDivisions: [],
    hiddenExtensions: [],
    onlyExtensions: null,
    places: [],
    before: null,
  },
};
/** `max` : le bout du curseur ; celui de `depth` est `deepestLevel`. `none` : la valeur qui enlève la limite. */
export const GRAPH_LIMITS = {
  depth: { none: 99 },
  bundle: { max: 300, none: 99_999 },
} as const;

export const DIAL_LIMITS = {
  gap: { min: 50, max: 420, step: 5 },
  text: { min: 6, max: 18, step: 0.5 },
  even: { min: 0, max: 1, step: 0.05 },
} as const;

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
  /** Fichier : sa naissance, comme dans `GraphFile`. */
  readonly born?: number;
  /** Ce que ses markdown montrés coûtent au modèle ; 0 ou rien : pas compté. */
  readonly tokens?: number;
  /** Rangé par dossiers : l'angle qu'il a pour lui, avec ce qu'il contient. */
  readonly span?: number;
  /** Rangé par dossiers : de son cercle au suivant. */
  readonly gap?: number;
  /** Page Notion. */
  readonly url?: string;
  readonly isDatabase?: boolean;
  /** Pendant un mouvement : son opacité, et s'il s'en va. */
  readonly alpha?: number;
  readonly leaving?: boolean;
}

// On ne remonte pas plus haut que le dossier mère, le second brain ou `.claude` ; ailleurs, que le dossier d'un projet.
const segments = (folder: string) => folder.split(/[\\/]/).filter(Boolean);
/** Le dossier du dessus ; null : on est tout en haut. */
export function parentFolder(folder: string, projects: ReadonlyArray<string>) {
  // Une mémoire et le dossier de son projet n'en font qu'un.
  const isMemory = GRAPH_MEMORY.test(slashed(folder));
  const parent = isMemory ? dirname(dirname(folder)) : dirname(folder);
  const path = segments(parent);
  if (path.length === segments(folder).length) return null;
  const inside = (project: string) =>
    segments(project).every((name, index) => name.toLowerCase() === path[index]?.toLowerCase());
  const allowed =
    graphMother(folder) === null ? projects.some(inside) : graphMother(parent) !== null;
  return allowed ? parent : null;
}
/** Le plus haut dossier où l'on peut remonter : les fichiers ouverts partent de lui, quel que soit le centre. */
export function topFolder(folder: string, projects: ReadonlyArray<string>) {
  let top = folder;
  for (let up = parentFolder(top, projects); up !== null; up = parentFolder(top, projects))
    top = up;
  return top;
}
const dirname = (path: string) => path.replace(/[\\/]+[^\\/]*[\\/]*$/, "");
const slashed = (path: string) => path.replaceAll("\\", "/").replace(/\/$/, "");
export const isElsewhere = (path: string) => /^(?:[a-z]:)?\//i.test(path);
/** Le chemin de `path` depuis `folder`, avec `/` ; vide : c'est lui ; null : il n'est pas dedans. */
export function pathInside(folder: string, path: string) {
  const [base, full] = [slashed(folder), slashed(path)];
  if (full.toLowerCase() === base.toLowerCase()) return "";
  return full.toLowerCase().startsWith(`${base.toLowerCase()}/`)
    ? full.slice(base.length + 1)
    : null;
}
/** Le chemin complet d'un point du graphe, avec `/`. */
export const fullPath = (folder: string, path: string) =>
  isElsewhere(path) ? slashed(path) : path === "" ? slashed(folder) : `${slashed(folder)}/${path}`;
/**
 * Le nom d'un dossier à l'écran. Claude nomme une mémoire d'après le chemin de son projet, tirets compris :
 * `C--Users-x-Documents-00---Second-Brain-Domaine-Projet/memory` devient `Domaine Projet`.
 */
const BRAIN_IN_MEMORY = `${GRAPH_SECOND_BRAIN.replaceAll(" ", "-")}-`;
export function folderTitle(path: string) {
  const project = GRAPH_MEMORY.exec(path)?.[1];
  if (project === undefined) return path.slice(path.lastIndexOf("/") + 1);
  const start = project.indexOf(BRAIN_IN_MEMORY);
  return (
    start === -1
      ? project.replace(/^(?:[a-z]-)?-(?:users-[^-]+-+)?/i, "")
      : project.slice(start + BRAIN_IN_MEMORY.length)
  ).replaceAll(/-+/g, (dashes) => (dashes === "---" ? " - " : " "));
}
/** Un dossier du graphe, écrit comme le dossier central. */
export const childFolder = (folder: string, path: string) =>
  folder.includes("\\") ? `${folder}\\${path.replaceAll("/", "\\")}` : `${folder}/${path}`;

const MIN_RING_GAP = 92;
const NODE_SPACING = 14;
/**
 * Le rayon d'un cercle, en écarts : le premier est plus près, le centre n'a pas de nom le long d'un rayon ; ses
 * dossiers, les plus utiles pour se repérer, ont plus de place pour le leur.
 */
const quietRing = (level: number) => (level === 0 ? 0 : level === 1 ? 0.7 : level - 0.05);
/** Ceux de By folder V1 : le même écart partout. */
export const firstRing = (level: number) => level;

/**
 * Le dossier à mettre au centre pour montrer `path` : celui de la session s'il le contient, sinon son projet, sinon
 * le dossier où il est.
 */
export function folderToShow(path: string, session: string, projects: ReadonlyArray<string>) {
  const holds = (folder: string) => folder !== "" && pathInside(folder, path) !== null;
  if (holds(session)) return session;
  const written = (folder: string) =>
    /^[a-z]:/i.test(path) ? folder.replaceAll("/", "\\") : folder;
  const mother = graphMother(path);
  if (mother?.endsWith("/.claude")) return written(mother);
  const parts = segments(path);
  const brain = parts.indexOf(GRAPH_SECOND_BRAIN);
  // Second brain, domaine, projet : un fichier posé plus haut a son dossier au centre.
  if (brain !== -1)
    return parts.slice(0, Math.max(brain + 1, Math.min(brain + 3, parts.length - 1))).join("\\");
  const closest = projects.filter(holds).toSorted((a, b) => b.length - a.length)[0];
  return closest ?? written(dirname(path));
}

interface GraphOpened {
  readonly selected?: string | null;
  readonly expanded?: ReadonlyArray<string>;
}
interface Draft extends Omit<
  GraphNode,
  "parent" | "angle" | "span" | "gap" | "radius" | "x" | "y"
> {
  readonly children: Draft[];
  weight: number;
}

const isPlaced = ({ place }: GraphFile, view: FileFilters) =>
  place === null || view.places.includes(place);
const isOffered = (file: GraphFile, view: FileFilters) =>
  isPlaced(file, view) &&
  view.families.includes(file.family) &&
  (file.division === null || !view.hiddenDivisions.includes(file.division));

export const isExtensionOn = (extension: string, view: FileChoice) =>
  view.onlyExtensions?.includes(extension) ?? !view.hiddenExtensions.includes(extension);
export const isShown = (file: GraphFile, view: FileFilters) =>
  isOffered(file, view) && isExtensionOn(file.extension, view);

/** Le niveau du fichier montré le plus profond : ouvrir plus de niveaux ne montrerait rien de plus. */
export function deepestLevel(files: ReadonlyMap<string, GraphFile>, view: FileFilters) {
  let deepest = 1;
  for (const [path, file] of files)
    if (isShown(file, view)) deepest = Math.max(deepest, path.split("/").length);
  return deepest;
}

export const toggled = <Value>(values: ReadonlyArray<Value>, value: Value) =>
  values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];
const divisionsOf = (family: GraphFamily) =>
  GRAPH_DIVISIONS.filter((division) => division.family === family).map(({ id }) => id);
/** Rallumer une famille dont toutes les divisions sont éteintes les rallume aussi. */
export function toggleFamily(view: FileChoice, family: GraphFamily): Partial<FileChoice> {
  const { hiddenDivisions } = view;
  const divisions = divisionsOf(family);
  return {
    families: toggled(view.families, family),
    hiddenDivisions: divisions.every((id) => hiddenDivisions.includes(id))
      ? hiddenDivisions.filter((id) => !divisions.includes(id))
      : hiddenDivisions,
  };
}
/** Une division s'allume seule quand sa famille était éteinte, et l'éteint avec la dernière allumée. */
export function toggleDivision(view: FileChoice, division: GraphDivision): Partial<FileChoice> {
  const { family } = GRAPH_DIVISIONS.find(({ id }) => id === division)!;
  const divisions = divisionsOf(family);
  const others = view.hiddenDivisions.filter((id) => !divisions.includes(id));
  const families = view.families.filter((id) => id !== family);
  const lit = toggled(
    view.families.includes(family)
      ? divisions.filter((id) => !view.hiddenDivisions.includes(id))
      : [],
    division,
  );
  if (lit.length === 0) return { families, hiddenDivisions: others };
  return {
    families: [...families, family],
    hiddenDivisions: [...others, ...divisions.filter((id) => !lit.includes(id))],
  };
}

const choiceOf = (view: FileChoice): FileChoice => ({
  families: view.families,
  hiddenDivisions: view.hiddenDivisions,
  hiddenExtensions: view.hiddenExtensions,
  onlyExtensions: view.onlyExtensions,
});
/**
 * Ctrl+clic sur un filtre : lui seul reste allumé ; le même encore rallume ce qu'il avait éteint. `lit` : les filtres
 * allumés de sa ligne.
 */
export function soloFilter(
  view: FileChoice & Pick<GraphFilters, "before">,
  target:
    | { readonly row: "families"; readonly id: GraphFamily }
    | { readonly row: "divisions"; readonly id: GraphDivision }
    | { readonly row: "extensions"; readonly id: string },
  lit: ReadonlyArray<string>,
): Partial<GraphFilters> {
  const { row, id } = target;
  const family = GRAPH_DIVISIONS.find((division) => division.id === id)?.family;
  const [alone, all]: [Partial<FileChoice>, Partial<FileChoice>] =
    row === "families"
      ? [{ families: [id] }, { families: GRAPH_FAMILIES.map((entry) => entry.id) }]
      : row === "divisions"
        ? [
            {
              families: family ? [family] : [],
              hiddenDivisions: GRAPH_DIVISIONS.map((entry) => entry.id).filter((e) => e !== id),
            },
            { hiddenDivisions: [] },
          ]
        : [{ onlyExtensions: [id] }, { hiddenExtensions: [], onlyExtensions: null }];
  const isAlone =
    lit.length === 1 && lit[0] === id && (row !== "divisions" || view.families.length === 1);
  if (!isAlone) return { before: view.before ?? choiceOf(view), ...alone };
  const { before } = view;
  const changed =
    before !== null && JSON.stringify(choiceOf(before)) !== JSON.stringify(choiceOf(view));
  return { ...(changed ? before : all), before: null };
}

/**
 * `selected` : le fichier ou le dossier regardé. Il est toujours montré, même au-delà de la profondeur, dans une bulle
 * ou éteint par les filtres. `expanded` : les dossiers dont la bulle « +N » est dépliée.
 */
export function buildGraph(
  tree: SortedFolder,
  view: FileFilters & Pick<GraphFilters, "depth" | "bundle">,
  { selected = null, expanded = [] }: GraphOpened = {},
  ringOf = quietRing,
): GraphNode[] {
  const holdsSelected = (path: string) =>
    selected !== null && (path === "" || path === selected || selected.startsWith(`${path}/`));
  const filesOf = (folder: SortedFolder, prefix: string) =>
    folder[2].filter((file) => isShown(file, view) || prefix + file.name === selected);
  const totals = new Map<SortedFolder, { readonly count: number; readonly tokens: number }>();
  const total = (folder: SortedFolder, prefix: string) => {
    const files = filesOf(folder, prefix);
    let count = files.length;
    let tokens = files.reduce((sum, file) => sum + file.tokens, 0);
    for (const child of folder[1]) {
      const inside = total(child, `${prefix}${child[0]}/`);
      count += inside.count;
      tokens += inside.tokens;
    }
    const own = { count, tokens };
    totals.set(folder, own);
    return own;
  };
  total(tree, "");

  const draft = (folder: SortedFolder, path: string, level: number): Draft => {
    const open = level < view.depth || (path !== selected && holdsSelected(path));
    const prefix = path === "" ? "" : `${path}/`;
    const children: Draft[] = [];
    if (open) {
      for (const child of folder[1])
        if (totals.get(child)!.count > 0 || holdsSelected(prefix + child[0]))
          children.push(draft(child, prefix + child[0], level + 1));
      const files = filesOf(folder, prefix);
      const leaf = { level: level + 1, open: false, children: [], weight: 1 / ringOf(level + 1) };
      const isBundled = children.length + files.length > view.bundle && !expanded.includes(path);
      const apart = isBundled ? files.filter(({ name }) => prefix + name === selected) : files;
      const hidden = isBundled ? files.filter(({ name }) => prefix + name !== selected) : [];
      const bundled = hidden.length;
      if (bundled > 0)
        children.push({
          ...leaf,
          kind: "more",
          path,
          name: `+${bundled.toLocaleString("en-US")}`,
          family: null,
          count: bundled,
          tokens: hidden.reduce((sum, file) => sum + file.tokens, 0),
        });
      for (const { name, family, born, tokens } of apart)
        children.push({
          ...leaf,
          kind: "file",
          path: prefix + name,
          name,
          family,
          born,
          tokens,
          count: 1,
        });
    }
    // Un point du cercle n a besoin de n fois moins d'angle qu'un point du premier cercle.
    const own = 1 / ringOf(Math.max(level, 1));
    const weight = Math.max(
      children.reduce((sum, child) => sum + child.weight, 0),
      own,
    );
    return {
      kind: "folder",
      path,
      name: folderTitle(folder[0]),
      level,
      family: null,
      open,
      ...totals.get(folder)!,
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
    const radius = ringOf(item.level) * gap;
    const node: GraphNode = {
      ...rest,
      parent,
      angle,
      span,
      gap: (ringOf(item.level + 1) - ringOf(item.level)) * gap,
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

/** `family` : la première, quand des fichiers de même extension sont dans plusieurs (`a.md`, `README.md`). */
interface ExtensionCount {
  readonly extension: string;
  readonly family: GraphFamily;
  readonly count: number;
}
export const familyRank = (family: GraphFamily) =>
  GRAPH_FAMILIES.findIndex(({ id }) => id === family);
/** Combien de fichiers derrière chaque filtre ; les extensions dans l'ordre des familles. */
export function filterCounts(files: Iterable<GraphFile>, view: FileFilters) {
  const places = new Map<GraphPlace, number>();
  const families = new Map<GraphFamily, number>();
  const divisions = new Map<GraphDivision, number>();
  /** Seulement ce que les familles et les divisions laissent passer. */
  const extensions = new Map<string, ExtensionCount>();
  const add = <Key>(counts: Map<Key, number>, key: Key) =>
    counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const file of files) {
    if (file.place !== null) add(places, file.place);
    if (!isPlaced(file, view)) continue;
    add(families, file.family);
    if (file.division !== null) add(divisions, file.division);
    if (!isOffered(file, view)) continue;
    const { extension, family } = file;
    const last = extensions.get(extension) ?? { extension, family, count: 0 };
    extensions.set(extension, {
      extension,
      family: familyRank(family) < familyRank(last.family) ? family : last.family,
      count: last.count + 1,
    });
  }
  return {
    places,
    families,
    divisions,
    extensions: [...extensions.values()].toSorted(
      (a, b) => familyRank(a.family) - familyRank(b.family) || b.count - a.count,
    ),
  };
}
