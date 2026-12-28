// [Atlas] A35 : l'allure de la roue : des noms qui grandissent avec le zoom, les plus hauts dossiers en plus gros, un
// cercle discret par niveau, et une petite carte qui dit quelle part de la roue est à l'écran.
import type { Colors } from "./colors";
import { circlesOf, clamp, type Dial, type DialView, sectorOf, spotAt, wrap } from "./dial";
import type { Size } from "./picture";
import { quietSize, type QuietStyle } from "./quiet";

/** Un dossier s'écrit plus gros qu'un fichier, de moins en moins de niveau en niveau. */
const LARGER = [0.4, 0.38, 0.2, 0.08, 0.02];
/** Ce que chaque doublement du zoom ajoute à la taille des noms. */
const GROWS = 0.126;
const DOT = 3;

/** `text` : la taille d'un nom de fichier quand toute la roue est à l'écran ; `zoom` : 1, toute la roue. */
export function dialStyle(text: number, zoom: number): QuietStyle {
  const pixels = text * (1 + GROWS * Math.log2(clamp(zoom, 1, 64)));
  const pixelsOf: QuietStyle["pixelsOf"] = ({ kind, level }) =>
    kind === "folder" ? pixels * (1 + LARGER[Math.min(level, 4)]!) : pixels;
  return {
    sizeOf: (node, scale) => {
      if (node.level === 0 || node.kind === "more") return quietSize(node, scale);
      const room = (node.span ?? 0) * node.radius * scale;
      return node.kind === "folder"
        ? clamp(room * 0.3, 0.9, DOT * 1.25)
        : clamp(room * 0.45, 0.7, DOT);
    },
    pixelsOf,
    weightOf: ({ kind, level }) =>
      kind !== "folder" ? 400 : level === 1 ? 600 : level === 2 ? 550 : 450,
    lineOf: (node) => pixelsOf(node) * 1.22,
    enters: 0.8,
    settled: 1.15,
    longest: 44,
    least: 4,
    folderLight: 0.35,
    fileLight: 0.28,
    isFluid: true,
  };
}

/** Au-delà, le rond natif d'un canvas n'est plus assez précis : des traits de 50 pixels suivent mieux le cercle. */
const LARGEST_ROUND = 2000;
/** Un cercle par niveau, tant que deux voisins ne se touchent pas. */
export function drawCircles(
  context: CanvasRenderingContext2D,
  colors: Colors,
  dial: Dial,
  view: DialView,
  size: Size,
  alpha: number,
) {
  const { radiusAt } = circlesOf(dial, view);
  const sector = sectorOf(view, size);
  const [centerX, centerY] = [size.width / 2 - view.x, size.height / 2 - view.y];
  const farthest = Math.hypot(
    size.width / 2 + Math.abs(view.x),
    size.height / 2 + Math.abs(view.y),
  );
  context.strokeStyle = colors.muted;
  context.lineWidth = 1;
  context.globalAlpha = 0.12 * alpha;
  for (let level = 1; level < dial.at.length; level += 1) {
    const radius = radiusAt(level);
    if (radius - radiusAt(level - 1) < 9 || radius > farthest || radius < (sector?.away ?? 0))
      continue;
    context.beginPath();
    if (!sector || radius < LARGEST_ROUND) context.arc(centerX, centerY, radius, 0, 2 * Math.PI);
    else {
      const [from, to] = sector.range;
      const steps = clamp(Math.ceil(((to - from) * radius) / 50), 1, 80);
      for (let step = 0; step <= steps; step += 1) {
        const angle = sector.middle + from + ((to - from) * step) / steps;
        context.lineTo(centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius);
      }
    }
    context.stroke();
  }
}

const MAP = 34;
const MAP_SIDE = 48;
/** Sous cette largeur, la barre flottante passe sous la petite carte. */
const NARROW = 700;
/** La petite carte sert dès qu'on ne voit plus toute la roue. */
export const mapLight = (view: DialView, whole: DialView) =>
  clamp((view.scale / whole.scale - 1.5) / 1.5, 0, 1);

let drawnMap: {
  readonly dial: Dial;
  readonly ink: string;
  readonly canvas: OffscreenCanvas;
} | null = null;
/** Ses deux premiers niveaux, dessinés une fois. */
function mapOf(dial: Dial, colors: Colors) {
  const ink = colors.muted + colors.foreground;
  if (drawnMap?.dial === dial && drawnMap.ink === ink) return drawnMap.canvas;
  const canvas = new OffscreenCanvas(200, 200);
  const context = canvas.getContext("2d")!;
  context.translate(100, 100);
  for (const { level, kind, angle, span, open } of dial.nodes) {
    const isInner = level === 1 && kind === "folder";
    const isOuter = level === 2 || (level === 1 && !(isInner && open));
    const arc = (radius: number, width: number, margin: number, color: string, alpha: number) => {
      const half = Math.max(0.004, span! / 2 - margin);
      context.beginPath();
      context.arc(0, 0, radius, angle - half, angle + half);
      context.lineWidth = width;
      context.strokeStyle = color;
      context.globalAlpha = alpha;
      context.stroke();
    };
    if (isOuter) arc(70, 14, 0.006, colors.muted, kind === "folder" ? 0.75 : 0.35);
    if (isInner) arc(56, 3, 0.03, colors.foreground, 1);
  }
  drawnMap = { dial, ink, canvas };
  return canvas;
}
/** En bas à gauche : la roue entière, midi en haut, et la part qu'on regarde. */
export function drawMap(
  context: CanvasRenderingContext2D,
  colors: Colors,
  dial: Dial,
  view: DialView,
  whole: DialView,
  { width, height }: Size,
) {
  const light = mapLight(view, whole);
  if (light === 0) return;
  const angleAt = (y: number) => spotAt(dial, view, { x: 0, y }).angle;
  const middle = angleAt(0);
  const half = clamp(
    Math.max(
      Math.abs(wrap(angleAt(-height / 2) - middle)),
      Math.abs(wrap(angleAt(height / 2) - middle)),
    ),
    0.035,
    Math.PI,
  );
  const [x, y] = [MAP_SIDE, height - 52 - (width < NARROW ? 52 : 0)];
  context.globalAlpha = 0.8 * light;
  context.drawImage(mapOf(dial, colors), x - MAP * 1.25, y - MAP * 1.25, MAP * 2.5, MAP * 2.5);
  context.globalAlpha = 0.45 * light;
  context.fillStyle = colors.foreground;
  context.beginPath();
  context.moveTo(x, y);
  context.arc(x, y, MAP + 3, middle - half, middle + half);
  context.closePath();
  context.fill();
  context.globalAlpha = 1;
}
