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
  const scale = Math.min(1.5, Math.max(SMALLEST, free / reach));
  return { x: 0, y: ISLAND / 2 / scale, scale };
}

/** Un cadrage en route, de 0 à 1. */
export const betweenCameras = (from: GraphCamera, to: GraphCamera, part: number): GraphCamera => ({
  x: from.x + (to.x - from.x) * part,
  y: from.y + (to.y - from.y) * part,
  scale: from.scale * (to.scale / from.scale) ** part,
});

export const clampScale = (scale: number) => Math.max(SMALLEST, Math.min(LARGEST, scale));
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
