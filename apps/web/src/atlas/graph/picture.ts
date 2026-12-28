// [Atlas] A35 : ce que les dessins du graphe ont en commun : ce qui est à l'écran, ce qui est mis en avant, les liens.
import type { GraphCamera } from "./camera";
import type { Colors } from "./colors";
import type { GraphFilters, GraphNode } from "./graph";
import { linkSide } from "./links";
import type { GraphEdge } from "./simulation";

const EDGES_AT_ONCE = 200;
/** Ce qui n'est pas lié au nœud mis en avant : quand on le survole, et plus doucement tant qu'il est sélectionné. */
const HOVERED = { node: 0.2, branch: 0.1, link: 0.12 };
const SELECTED = { node: 0.5, branch: 0.2, link: 0.25 };

/** Un nœud mis en avant, ses dossiers, ce qu'il contient et ce qui lui est lié : un nombre par nœud. */
export const TRAIL = 1;
export const WITHIN = 2;
export const NEAR = 4;
const REACHED = 8;

/** Ce qu'on dessine, à l'arrivée d'un mouvement. Les numéros valent aussi pendant : les nœuds y gardent le leur. */
export interface Picture {
  readonly nodes: ReadonlyArray<GraphNode>;
  readonly edges: ReadonlyArray<GraphEdge>;
  readonly view: Pick<GraphFilters, "mode" | "look" | "direction" | "showFolders" | "color">;
  /** Numéro du nœud survolé, et du sélectionné ; -1 : aucun. */
  readonly hovered: number;
  readonly target: number;
}
export const keyOf = ({ kind, path }: GraphNode) => `${kind}:${path}`;
export const isAt = ({ kind, path }: GraphNode, selected: string | null) =>
  path === selected && (kind === "file" || kind === "folder");
export type Size = { readonly width: number; readonly height: number };

/** Sans `showFolders`, un dossier ouvert n'est qu'un passage ; fermé, il reste : il tient lieu de ses fichiers. */
export const isPassage = ({ kind, open, level }: GraphNode, showFolders: boolean) =>
  !showFolders && kind === "folder" && open && level > 0;

export function highlight({ nodes, edges, view, hovered, target }: Picture) {
  const focus = hovered === -1 ? target : hovered;
  const marks = new Uint8Array(nodes.length);
  const mark = (index: number, bit: number) => {
    marks[index]! |= bit;
  };
  const strong: GraphEdge[] = [];
  const faint: GraphEdge[] = [];
  for (const edge of edges) {
    const side = linkSide(edge, focus);
    (side ? strong : faint).push(edge);
    if (side) mark(side.other, NEAR);
    mark(edge.from, REACHED);
    mark(edge.to, REACHED);
  }
  if (focus !== -1) {
    const numbers = new Map(nodes.map((node, index) => [node, index]));
    for (let node = nodes[focus] ?? null; node; node = node.parent) mark(numbers.get(node)!, TRAIL);
    // Un dossier survolé garde tout ce qu'il contient. Un parent vient toujours avant ses enfants.
    mark(focus, WITHIN);
    nodes.forEach(({ parent }, index) => {
      if (parent && marks[numbers.get(parent)!]! & WITHIN) mark(index, WITHIN);
    });
  }
  const byLinks = view.mode === "links";
  const isPartial = byLinks && view.direction !== "both" && edges.length > 0;
  const has = (index: number, bits: number) => ((marks[index] ?? 0) & bits) !== 0;
  return {
    focus,
    strong,
    faint,
    has,
    dim: hovered === -1 ? SELECTED : HOVERED,
    /** Un nœud mis en avant efface ceux qui ne lui sont pas liés ; suivre un sens, ceux qu'on n'atteint pas. */
    isDim: (node: GraphNode, index: number) =>
      focus === -1
        ? isPartial && node.level > 0 && !has(index, REACHED)
        : !has(index, TRAIL | WITHIN | NEAR),
    /** Le dossier d'un fichier mis en avant se montre quand même. */
    isDrawn: (node: GraphNode, index: number) =>
      has(index, TRAIL) || !isPassage(node, view.showFolders),
  };
}
export type Highlight = ReturnType<typeof highlight>;

export const screenOf = (camera: GraphCamera, { width, height }: Size) => ({
  centerX: width / 2 - camera.x * camera.scale,
  centerY: height / 2 - camera.y * camera.scale,
  scale: camera.scale,
});

/** Rend le nombre de pixels par point. */
export function clearCanvas(context: CanvasRenderingContext2D, { width, height }: Size) {
  const { canvas } = context;
  const ratio = window.devicePixelRatio || 1;
  const [pixelsX, pixelsY] = [Math.round(width * ratio), Math.round(height * ratio)];
  if (canvas.width !== pixelsX) canvas.width = pixelsX;
  if (canvas.height !== pixelsY) canvas.height = pixelsY;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.globalAlpha = 1;
  context.clearRect(0, 0, width, height);
  return ratio;
}

/**
 * Les liens entre les nœuds ; ceux du nœud mis en avant par-dessus les autres. `bend` : 0,5, tout droit ; moins, le
 * trait passe vers le centre et ne se confond pas avec les branches de l'arbre. `sizeOf` : où s'arrête la flèche.
 */
export function drawEdges(
  context: CanvasRenderingContext2D,
  colors: Colors,
  nodes: ReadonlyArray<GraphNode>,
  { focus, strong, faint, dim }: Highlight,
  { centerX, centerY, scale }: ReturnType<typeof screenOf>,
  bend: number,
  sizeOf: (node: GraphNode) => number,
) {
  const draw = (drawn: ReadonlyArray<GraphEdge>, arrows: boolean) => {
    const lines = new Path2D();
    const heads = new Path2D();
    const arrow = (node: GraphNode, fromX: number, fromY: number) => {
      const x = centerX + node.x * scale;
      const y = centerY + node.y * scale;
      const angle = Math.atan2(y - fromY, x - fromX);
      const gap = sizeOf(node) + 1.5;
      const point = (distance: number, side: number): [number, number] => [
        x - Math.cos(angle) * distance + Math.sin(angle) * side,
        y - Math.sin(angle) * distance - Math.cos(angle) * side,
      ];
      const length = 7 * Math.max(0.7, Math.min(1.2, scale));
      heads.moveTo(...point(gap, 0));
      heads.lineTo(...point(gap + length, length * 0.42));
      heads.lineTo(...point(gap + length, -length * 0.42));
      heads.closePath();
    };
    for (const { from, to, both } of drawn) {
      const [a, b] = [nodes[from]!, nodes[to]!];
      if (a.alpha === 0 || b.alpha === 0) continue;
      const middleX = centerX + (a.x + b.x) * bend * scale;
      const middleY = centerY + (a.y + b.y) * bend * scale;
      lines.moveTo(centerX + a.x * scale, centerY + a.y * scale);
      const end: [number, number] = [centerX + b.x * scale, centerY + b.y * scale];
      if (bend === 0.5) lines.lineTo(...end);
      else lines.quadraticCurveTo(middleX, middleY, ...end);
      if (!arrows) continue;
      arrow(b, middleX, middleY);
      if (both) arrow(a, middleX, middleY);
    }
    context.stroke(lines);
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- le `fill` d'un canvas, pas d'un tableau
    context.fill(heads);
  };
  context.strokeStyle = colors.link;
  context.fillStyle = colors.link;
  context.lineWidth = 1;
  context.globalAlpha = focus === -1 ? 0.45 : dim.link;
  // Par paquets : un seul tracé de milliers de traits coûte bien plus cher.
  for (let start = 0; start < faint.length; start += EDGES_AT_ONCE)
    draw(faint.slice(start, start + EDGES_AT_ONCE), scale > 0.55 && dim !== HOVERED);
  context.lineWidth = 1.5;
  context.globalAlpha = 0.95;
  draw(strong, true);
}

/** Deux lignes sur toute la vue se croisent au fichier sélectionné. */
export function drawCross(
  context: CanvasRenderingContext2D,
  colors: Colors,
  node: GraphNode | undefined,
  { centerX, centerY, scale }: ReturnType<typeof screenOf>,
  { width, height }: Size,
) {
  // Pas encore né, à la date de la règle du temps.
  if (!node || node.alpha === 0) return;
  const x = centerX + node.x * scale;
  const y = centerY + node.y * scale;
  context.beginPath();
  context.moveTo(x, 0);
  context.lineTo(x, height);
  context.moveTo(0, y);
  context.lineTo(width, y);
  context.strokeStyle = colors.foreground;
  context.lineWidth = 1;
  context.globalAlpha = 0.4;
  context.stroke();
}
