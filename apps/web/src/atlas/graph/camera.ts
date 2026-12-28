// [Atlas] A35 : le cadrage du graphe. Le dossier central est au point (0, 0) : garder le cadrage le garde en place.
import type { GraphNode } from "./graph";

/** Point du graphe au milieu du panneau, et zoom. */
export interface GraphCamera {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  /** Un graphe dans l'espace : d'où on le regarde, en radians. */
  readonly yaw?: number;
  readonly pitch?: number;
}
interface Size {
  readonly width: number;
  readonly height: number;
}
interface Point {
  readonly x: number;
  readonly y: number;
}
const SMALLEST = 0.03;
const LARGEST = 6;
/** Un petit graphe ne grossit pas jusqu'à remplir l'écran. */
const LARGEST_WHOLE = 1.8;
const EDGE = 90;
/** La barre flottante, en bas : le graphe entier se cadre au-dessus. */
const ISLAND = 52;

/** Cadre tout le graphe, avec la place des noms de part et d'autre du dernier cercle. */
export function fitCamera(nodes: ReadonlyArray<GraphNode>, size: Size): GraphCamera {
  const reach = nodes.reduce((max, node) => Math.max(max, node.radius), 1);
  return fitReach(reach, size, Math.min(110, size.width * 0.2));
}
/** `reach` : du centre au bord. `names` : la place des noms de part et d'autre, quand il ne la compte pas. */
export function fitReach(reach: number, { width, height }: Size, names = 20): GraphCamera {
  const free = Math.min(width / 2 - names, (height - ISLAND) / 2 - 20);
  return wholeAt(Math.min(LARGEST_WHOLE, Math.max(1, free) / reach));
}
/** Le centre au milieu de la place libre, au-dessus de la barre. */
const wholeAt = (scale: number) => ({ x: 0, y: ISLAND / 2 / scale, scale });
/**
 * Cadre tout un arbre radial : chaque nœud, avec la place de son nom, tient dans sa direction. `nameOf` : la longueur
 * de ce nom en pixels, si l'arbre était à ce zoom. `most` : le plus gros zoom pour tout voir.
 */
export function fitRound(
  nodes: ReadonlyArray<GraphNode>,
  { width, height }: Size,
  nameOf: (node: GraphNode, scale: number) => number,
  most = LARGEST_WHOLE,
): GraphCamera {
  const [beside, above] = [width / 2 - 14, (height - ISLAND) / 2 - 10];
  const freeOf = ({ angle }: GraphNode) =>
    Math.max(1, Math.min(beside / Math.abs(Math.cos(angle)), above / Math.abs(Math.sin(angle))));
  const largest = (lengthOf: (node: GraphNode) => number) =>
    nodes.reduce((scale, node) => {
      if (node.level === 0) return scale;
      const free = freeOf(node);
      return Math.min(scale, Math.max(free - lengthOf(node), free * 0.4) / node.radius);
    }, most);
  const bare = largest(() => 12);
  return wholeAt(largest((node) => nameOf(node, bare)));
}

/** Un cadrage en route, de 0 à 1. */
export const betweenCameras = (from: GraphCamera, to: GraphCamera, part: number): GraphCamera => ({
  x: from.x + (to.x - from.x) * part,
  y: from.y + (to.y - from.y) * part,
  scale: from.scale * (to.scale / from.scale) ** part,
});

/** `whole` : le zoom qui montre tout le graphe ; on peut toujours s'éloigner jusque-là, et un peu plus. */
export const clampScale = (scale: number, whole = 1) =>
  Math.max(Math.min(SMALLEST, whole * 0.7), Math.min(LARGEST, scale));
/** Change le zoom ; ce qui est sous `at`, à l'écran depuis le milieu du panneau, y reste. */
export const zoomCamera = (camera: GraphCamera, scale: number, at: Point): GraphCamera => ({
  x: camera.x + at.x / camera.scale - at.x / scale,
  y: camera.y + at.y / camera.scale - at.y / scale,
  scale,
});

/**
 * Le panneau change de taille : rien ne bouge à l'écran. Il est tenu par son coin en bas à gauche : le panneau latéral
 * s'ouvre à droite. Seul un fichier sélectionné qui se retrouverait caché
 * ramène le graphe, juste assez pour le voir.
 */
export function keepInPlace(
  camera: GraphCamera,
  before: Size,
  after: Size,
  selected: Point | undefined,
): GraphCamera {
  const { scale } = camera;
  const along = (at: number, from: number, to: number, point: number | undefined, side: 1 | -1) => {
    const moved = at + (side * (to - from)) / 2 / scale;
    if (point === undefined || Math.abs(point - at) * scale > from / 2) return moved;
    const reach = Math.max(0, to / 2 - EDGE) / scale;
    return Math.min(Math.max(moved, point - reach), point + reach);
  };
  return {
    x: along(camera.x, before.width, after.width, selected?.x, 1),
    y: along(camera.y, before.height, after.height, selected?.y, -1),
    scale,
  };
}
