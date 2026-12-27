// [Atlas] A35 : ce qu'est un style : des nœuds placés, et de quoi les dessiner. Le reste (glisser, zoom, survol, clic,
// mouvement d'un dossier à l'autre) vient de `GraphCanvas`.
import type { GraphFile, SortedFolder } from "../families";
import { familyRank, type FileFilters, type GraphNode, isShown } from "../graph";
import type { Colors } from "../colors";
import type { GraphData } from "../links";
import { createTaken, textWidth } from "../names";
import type { GraphEdge } from "../simulation";

/** Une image à dessiner, en unités du graphe : le zoom et le décalage sont déjà dans `context`. */
export interface LookFrame {
  readonly context: CanvasRenderingContext2D;
  readonly colors: Colors;
  readonly fontFamily: string;
  readonly scale: number;
  /** Les nœuds du style ou, pendant un mouvement, leurs copies en route. */
  readonly nodes: ReadonlyArray<GraphNode>;
  /** Où en est le mouvement, de 0 à 1. */
  readonly part: number;
  /** Une image d'un zoom ou d'un mouvement : une autre suit tout de suite. */
  readonly isMoving: boolean;
  /** Numéro du nœud mis en avant ; -1 : aucun. */
  readonly focus: number;
  /** Rien n'est mis en avant, ou ce nœud lui est lié. */
  readonly isOn: (index: number) => boolean;
  /** Le nœud mis en avant, ou un de ses dossiers. */
  readonly isTrail: (index: number) => boolean;
  /** La couleur d'un fichier : son type, ou son âge. */
  readonly fileColor: (node: GraphNode) => string;
  readonly isByAge: boolean;
}
export interface GraphLook {
  /** Un parent vient toujours avant ses enfants. */
  readonly nodes: ReadonlyArray<GraphNode>;
  readonly edges: ReadonlyArray<GraphEdge>;
  readonly sizeOf: (node: GraphNode) => number;
  /** Du centre au bord, noms compris : ce qu'il faut pour tout voir. */
  readonly reach: number;
  readonly paint: (frame: LookFrame) => void;
}
export type PlaceLook = (
  data: GraphData,
  view: FileFilters & { readonly notion: boolean },
) => GraphLook;

export const TAU = 2 * Math.PI;
export const sum = (values: ReadonlyArray<number>) => values.reduce((all, one) => all + one, 0);
export const at = (radius: number, angle: number): [number, number] => [
  Math.cos(angle) * radius,
  Math.sin(angle) * radius,
];
export const short = (text: string, longest: number) =>
  text.length > longest ? `${text.slice(0, longest - 1)}…` : text;
/** `2026.12.22 - Graphe` : l'année ne distingue rien. */
export const folderLabel = (name: string, longest: number) =>
  short(name.replace(/^\d{4}\.(\d\d\.\d\d) - /, "$1 "), longest);

/** `01 - Action` : à l'étroit, le numéro part avant les lettres. */
export const withoutNumber = (name: string) => name.replace(/^\d\d - /, "");

/** Un dossier et ses fichiers montrés, les instructions puis les notes d'abord. */
export interface Branch {
  readonly name: string;
  readonly path: string;
  readonly level: number;
  readonly count: number;
  readonly folders: ReadonlyArray<Branch>;
  readonly files: ReadonlyArray<{ readonly path: string; readonly file: GraphFile }>;
}
const rankOf = ({ division, family }: GraphFile) =>
  division === "instructions" ? -1 : familyRank(family);
const allFiles = (branch: Branch): Branch["files"] => [
  ...branch.files,
  ...branch.folders.flatMap(allFiles),
];
/** Au-delà de `depth` niveaux, ou des `most` plus gros dossiers, un dossier donne ses fichiers à son parent. */
export function branchesOf(tree: SortedFolder, view: FileFilters, depth: number, most: number) {
  const counts: number[] = [];
  const read = ([name, inside, own]: SortedFolder, path: string, level: number): Branch => {
    const prefix = path === "" ? "" : `${path}/`;
    const files = own
      .filter((file) => isShown(file, view))
      .map((file) => ({ file, path: prefix + file.name }));
    const folders = inside
      .map((child) => read(child, prefix + child[0], level + 1))
      .filter(({ count }) => count > 0);
    const count = files.length + sum(folders.map((folder) => folder.count));
    if (level > 0 && level <= depth) counts.push(count);
    return { name, path, level, count, folders, files };
  };
  const root = read(tree, "", 0);
  const least = counts.toSorted((a, b) => b - a)[most] ?? 0;
  const fold = (branch: Branch): Branch => {
    const isKept = ({ level, count }: Branch) => level <= depth && count > least;
    return {
      ...branch,
      folders: branch.folders.filter(isKept).map(fold),
      files: [
        ...branch.files,
        ...branch.folders.filter((child) => !isKept(child)).flatMap(allFiles),
      ].toSorted((a, b) => rankOf(a.file) - rankOf(b.file)),
    };
  };
  return fold(root);
}

type Spot = readonly [x: number, y: number];
const placed = (x: number, y: number) => ({
  x,
  y,
  angle: Math.atan2(y, x),
  radius: Math.hypot(x, y),
});
export const folderNode = (
  { name, path, level, count }: Branch,
  parent: GraphNode | null,
  [x, y]: Spot,
): GraphNode => ({
  kind: "folder",
  path,
  name,
  level,
  parent,
  family: null,
  open: true,
  count,
  ...placed(x, y),
});
export const fileNode = (
  { path, file }: Branch["files"][number],
  parent: GraphNode,
  [x, y]: Spot,
): GraphNode => ({
  kind: "file",
  path,
  name: file.name,
  level: parent.level + 1,
  parent,
  family: file.family,
  born: file.born,
  tokens: file.tokens,
  open: false,
  count: 1,
  ...placed(x, y),
});

/** Pour un style en noir et blanc : les notes restent claires, sauf par âge. */
export const inkOf = ({ colors, fileColor, isByAge }: LookFrame, node: GraphNode) =>
  !isByAge && node.family === "notes" ? colors.foreground : fileColor(node);

export function disc(context: CanvasRenderingContext2D, [x, y]: Spot, radius: number) {
  context.beginPath();
  context.arc(x, y, radius, 0, TAU);
}
export function line(context: CanvasRenderingContext2D, from: Spot, to: Spot) {
  context.beginPath();
  context.moveTo(...from);
  context.lineTo(...to);
  context.stroke();
}
/** Une branche qui part et arrive dans le sens des rayons. */
export function branch(
  context: CanvasRenderingContext2D,
  [fromRadius, fromAngle]: Spot,
  [toRadius, toAngle]: Spot,
) {
  const middle = (fromRadius + toRadius) / 2;
  context.beginPath();
  context.moveTo(...at(fromRadius, fromAngle));
  context.bezierCurveTo(...at(middle, fromAngle), ...at(middle, toAngle), ...at(toRadius, toAngle));
  context.stroke();
}
/** Le centre dit ce qui est mis en avant, sinon le dossier entier. */
export function centerText({ context, colors, fontFamily, nodes, focus }: LookFrame, y = 0) {
  const node = nodes[focus] ?? nodes[0]!;
  const write = (text: string, top: number, font: string, color: string) => {
    context.font = `${font} ${fontFamily}`;
    context.fillStyle = color;
    context.fillText(text, 0, y + top);
  };
  context.globalAlpha = 1;
  context.textAlign = "center";
  context.textBaseline = "middle";
  if (node.kind === "file") {
    write(short(node.name, 17), -7, "600 12px", colors.foreground);
    write(short(node.parent?.name ?? "", 19), 10, "400 11px", colors.muted);
    return;
  }
  write(node.count.toLocaleString("en-US"), -14, "300 28px", colors.foreground);
  write(short(node.name, 17), 11, "600 12px", colors.foreground);
  write("files", 27, "400 11px", colors.muted);
}

/** Dit si une boîte, en unités du graphe, touche l'écran. */
export function screenOf(context: CanvasRenderingContext2D) {
  const { a, d, e, f } = context.getTransform();
  const { width, height } = context.canvas;
  const [left, top, right, bottom] = [-e / a, -f / d, (width - e) / a, (height - f) / d];
  return (fromX: number, fromY: number, toX: number, toY: number) =>
    toX > left && fromX < right && toY > top && fromY < bottom;
}

/** Écrit les noms qui tiennent sans se chevaucher, les premiers d'abord ; zoomer en montre d'autres. */
export function drawNames(
  { context, colors, fontFamily, scale }: LookFrame,
  names: ReadonlyArray<{
    readonly node: GraphNode;
    readonly text: string;
    readonly size: number;
    /** Sous le nœud, ou à côté, vers l'extérieur. */
    readonly side: "under" | "beside";
    readonly bold: boolean;
    readonly alpha: number;
  }>,
) {
  const height = Math.max(11, 10 / scale);
  const isOnScreen = screenOf(context);
  const taken = createTaken(height * 1.2);
  context.textBaseline = "middle";
  context.textAlign = "left";
  context.strokeStyle = colors.background;
  context.lineWidth = height / 3;
  for (const { node, text, size, side, bold, alpha } of names) {
    const gap = 4 / scale;
    const middle = side === "under" ? node.y + size + gap + height / 2 : node.y;
    if (taken.covers(node.x, middle)) continue;
    const font = `${bold ? 600 : 400} ${height}px ${fontFamily}`;
    const width = textWidth(context, font, text);
    const left =
      side === "under"
        ? node.x - width / 2
        : node.x < 0
          ? node.x - size - gap - width
          : node.x + size + gap;
    const box = [left, middle - height * 0.6, left + width, middle + height * 0.6] as const;
    if (taken.overlaps(box)) continue;
    taken.add(box);
    // Hors de l'écran, un nom garde sa place mais ne se dessine pas.
    if (!isOnScreen(box[0] - height, box[1] - height, box[2] + height, box[3] + height)) continue;
    context.font = font;
    context.globalAlpha = alpha;
    context.strokeText(text, left, middle);
    context.fillStyle = bold ? colors.foreground : colors.muted;
    context.fillText(text, left, middle);
  }
}
