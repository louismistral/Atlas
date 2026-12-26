// [Atlas] A35 : dessine le graphe et traduit les gestes : glisser, molette, clic, double-clic.
import { type PointerEvent, useLayoutEffect, useRef, useState } from "react";

import { useTheme } from "../../hooks/useTheme";
import { observeResize } from "../../lib/observeResize";
import { strike, STRIKE_MS } from "../globe/motion";
import {
  betweenCameras,
  clampScale,
  fitCamera,
  fitReach,
  type GraphCamera,
  keepInPlace,
  zoomCamera,
} from "./camera";
import { type Colors, ColorSwatches, createFileColor, readColors } from "./colors";
import { type GraphFilters, type GraphNode } from "./graph";
import { setGraphCamera, useGraphCamera, useGraphView } from "./graphStore";
import { type GraphData, linkSide } from "./links";
import type { GraphLook } from "./looks/look";
import { type GraphScene, moveScene, sceneOf } from "./motion";
import { createTaken, textWidth } from "./names";
import { type NodeActions, NodeHint, useNodeClicks } from "./nodeClicks";
import type { GraphEdge } from "./simulation";
import { birthsOf, createPast, type Past, timeOf, today, useGraphTimes } from "./time";

const HIT_SLOP = 10;
const EDGES_AT_ONCE = 200;
/** Au-delà, les fichiers sont reliés par des traits droits : une courbe coûte dix fois plus à dessiner. */
const DENSE = 1500;
/** Le temps que les nœuds mettent à rejoindre leur place. */
const MOVE_MS = 240;
/** Le zoom rejoint ce que demande la molette : les deux tiers du chemin en ce temps. */
const ZOOM_MS = 70;
/** Ce qui n'est pas lié au nœud mis en avant : quand on le survole, et plus doucement tant qu'il est sélectionné. */
const HOVERED = { node: 0.2, branch: 0.1, link: 0.12 };
const SELECTED = { node: 0.5, branch: 0.2, link: 0.25 };

const keyOf = ({ kind, path }: GraphNode) => `${kind}:${path}`;
function baseSize({ kind, level, degree }: GraphNode) {
  if (level === 0) return 12;
  if (degree !== undefined) return Math.min(10, 4 + Math.sqrt(degree) * 0.8);
  return kind === "file" ? 4.5 : kind === "more" ? 9 : 5.5;
}
const nodeSize = (node: GraphNode, scale: number) =>
  baseSize(node) * Math.max(0.55, Math.min(1.25, scale));

const isAt = ({ kind, path }: GraphNode, selected: string | null) =>
  path === selected && (kind === "file" || kind === "folder");

/** Un nœud mis en avant, ses dossiers, ce qu'il contient et ce qui lui est lié : un nombre par nœud. */
const TRAIL = 1;
const WITHIN = 2;
const NEAR = 4;
const REACHED = 8;

/** Ce qu'on dessine, à l'arrivée d'un mouvement. Les numéros valent aussi pendant : les nœuds y gardent le leur. */
interface Picture {
  readonly nodes: ReadonlyArray<GraphNode>;
  readonly edges: ReadonlyArray<GraphEdge>;
  readonly view: Pick<GraphFilters, "mode" | "direction" | "showFolders" | "color">;
  /** Numéro du nœud survolé, et du sélectionné ; -1 : aucun. */
  readonly hovered: number;
  readonly target: number;
}
type Size = { readonly width: number; readonly height: number };

/** Sans `showFolders`, un dossier ouvert n'est qu'un passage ; fermé, il reste : il tient lieu de ses fichiers. */
const isPassage = ({ kind, open, level }: GraphNode, showFolders: boolean) =>
  !showFolders && kind === "folder" && open && level > 0;

function highlight({ nodes, edges, view, hovered, target }: Picture) {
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
type Highlight = ReturnType<typeof highlight>;

const screenOf = (camera: GraphCamera, { width, height }: Size) => ({
  centerX: width / 2 - camera.x * camera.scale,
  centerY: height / 2 - camera.y * camera.scale,
  scale: camera.scale,
});

interface GraphLabel {
  readonly index: number;
  readonly text: string;
  readonly font: string;
  /** Décalage depuis le nœud. */
  readonly left: number;
  readonly top: number;
}
/** Les noms qui se chevaucheraient attendent le zoom ; la branche survolée et les dossiers passent d'abord. */
function placeLabels(
  context: CanvasRenderingContext2D,
  { nodes, view, target }: Picture,
  { has, isDim, isDrawn }: Highlight,
  camera: GraphCamera,
  size: Size,
): GraphLabel[] {
  const { centerX, centerY, scale } = screenOf(camera, size);
  const byLinks = view.mode === "links";
  const fontFamily = getComputedStyle(context.canvas).fontFamily;
  const fontSize = Math.max(10, Math.min(13, 11 * scale));
  const rankOf = (node: GraphNode, index: number) => {
    if (has(index, TRAIL) || index === target) return node.level;
    if (isDim(node, index)) return 1000 + node.level - (node.degree ?? 0);
    if (byLinks) return node.level === 0 ? 1 : (has(index, NEAR) ? 100 : 200) - (node.degree ?? 0);
    return (node.kind === "file" ? 200 : 100) + node.level;
  };
  const named: Array<{ node: GraphNode; index: number; x: number; y: number; rank: number }> = [];
  nodes.forEach((node, index) => {
    const x = centerX + node.x * scale;
    const y = centerY + node.y * scale;
    if (x < -60 || y < -20 || x > size.width + 60 || y > size.height + 20) return;
    if (node.alpha === 0 || !isDrawn(node, index)) return;
    const rank = rankOf(node, index);
    // De loin, un grand graphe de liens ne nomme que ses fichiers les plus liés ; zoomer montre les autres.
    if (!byLinks || scale > 0.5 || (node.degree ?? 0) >= 4 / scale || rank < 100)
      named.push({ node, index, x, y, rank });
  });
  const taken = createTaken(fontSize + 2);
  const labels: GraphLabel[] = [];
  for (const { node, index, x, y } of named.toSorted((a, b) => a.rank - b.rank)) {
    const lit = has(index, TRAIL);
    const radius = nodeSize(node, scale);
    const centered = byLinks || node.level === 0;
    const isLeft = !centered && Math.cos(node.angle) < -0.05;
    const edge = centered ? 0 : isLeft ? -radius - 5 : radius + 5;
    const top = centered ? radius + 11 : 0;
    // Le nom commence déjà dans un autre : inutile de le mesurer, c'est ce qui coûte.
    if (!lit && taken.covers(x + edge, y + top)) continue;
    const longest = lit || node.level === 0 ? 60 : 26;
    const name = node.name.length > longest ? `${node.name.slice(0, longest - 1)}…` : node.name;
    const text =
      node.kind === "folder" && !node.open
        ? `${name} · ${node.count.toLocaleString("en-US")}`
        : name;
    const font = `${node.level > 0 && node.kind !== "folder" ? 400 : 600} ${node.level === 0 ? 13 : fontSize}px ${fontFamily}`;
    const width = textWidth(context, font, text);
    const left = centered ? -width / 2 : isLeft ? edge - width : edge;
    const box = [
      x + left - 2,
      y + top - fontSize / 2 - 1,
      x + left + width + 2,
      y + top + fontSize / 2 + 1,
    ] as const;
    if (!lit && taken.overlaps(box)) continue;
    taken.add(box);
    labels.push({ index, text, font, left, top });
  }
  return labels;
}

/** Rend le nombre de pixels par point. */
function clearCanvas(context: CanvasRenderingContext2D, { width, height }: Size) {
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

/** `nodes` : ceux du dessin ou, pendant un mouvement, leurs copies en route. */
function draw(
  context: CanvasRenderingContext2D,
  colors: Colors,
  nodes: ReadonlyArray<GraphNode>,
  { view, target }: Picture,
  { focus, strong, faint, has, dim, isDim, isDrawn }: Highlight,
  labels: ReadonlyArray<GraphLabel>,
  camera: GraphCamera,
  size: Size,
  day: number,
) {
  const { width, height } = size;
  const { centerX, centerY, scale } = screenOf(camera, size);
  const { canvas } = context;
  const fileColor = createFileColor(colors, view.color, day);
  clearCanvas(context, size);
  const circle = (x: number, y: number, radius: number) => {
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
  };

  const byLinks = view.mode === "links";
  if (!byLinks) {
    // Un cercle par niveau ; pendant un mouvement, celui de son nœud le plus loin.
    const rings: number[] = [];
    for (const { level, radius, leaving } of nodes)
      if (!leaving) rings[level] = Math.max(rings[level] ?? 0, radius);
    context.strokeStyle = colors.border;
    context.lineWidth = 1;
    for (const radius of rings.slice(1)) {
      circle(centerX, centerY, radius * scale);
      context.stroke();
    }
  }

  const isDense = nodes.length > DENSE;
  const drawBranch = (node: GraphNode, parent: GraphNode) => {
    const [startX, startY] = [centerX + parent.x * scale, centerY + parent.y * scale];
    const [endX, endY] = [centerX + node.x * scale, centerY + node.y * scale];
    if (
      Math.max(startX, endX) < 0 ||
      Math.max(startY, endY) < 0 ||
      Math.min(startX, endX) > width ||
      Math.min(startY, endY) > height
    )
      return;
    const middle = ((parent.radius + node.radius) / 2) * scale;
    context.beginPath();
    context.moveTo(startX, startY);
    if (parent.level === 0 || (isDense && node.kind !== "folder")) context.lineTo(endX, endY);
    else
      context.bezierCurveTo(
        centerX + Math.cos(parent.angle) * middle,
        centerY + Math.sin(parent.angle) * middle,
        centerX + Math.cos(node.angle) * middle,
        centerY + Math.sin(node.angle) * middle,
        endX,
        endY,
      );
    context.stroke();
  };
  context.strokeStyle = colors.muted;
  context.lineWidth = 1;
  nodes.forEach((node, index) => {
    if (!node.parent || node.alpha === 0 || has(index, TRAIL)) return;
    context.globalAlpha =
      (focus !== -1 && !has(index, WITHIN) ? dim.branch : 0.32) * (node.alpha ?? 1);
    drawBranch(node, node.parent);
  });
  context.strokeStyle = colors.foreground;
  context.lineWidth = 1.6;
  for (let node = nodes[focus] ?? null; node?.parent; node = node.parent) {
    context.globalAlpha = node.alpha ?? 1;
    drawBranch(node, node.parent);
  }
  context.globalAlpha = 1;

  const drawEdges = (drawn: ReadonlyArray<GraphEdge>, arrows: boolean) => {
    const lines = new Path2D();
    const heads = new Path2D();
    const arrow = (node: GraphNode, fromX: number, fromY: number) => {
      const x = centerX + node.x * scale;
      const y = centerY + node.y * scale;
      const angle = Math.atan2(y - fromY, x - fromX);
      const gap = nodeSize(node, scale) + 1.5;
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
      // Par-dessus l'arbre, un lien passe vers le centre : il ne se confond pas avec les branches.
      const bend = byLinks ? 0.5 : 0.28;
      const middleX = centerX + (a.x + b.x) * bend * scale;
      const middleY = centerY + (a.y + b.y) * bend * scale;
      lines.moveTo(centerX + a.x * scale, centerY + a.y * scale);
      const end: [number, number] = [centerX + b.x * scale, centerY + b.y * scale];
      if (byLinks) lines.lineTo(...end);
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
    drawEdges(faint.slice(start, start + EDGES_AT_ONCE), scale > 0.55 && dim !== HOVERED);
  context.lineWidth = 1.5;
  context.globalAlpha = 0.95;
  drawEdges(strong, true);

  const aimed = nodes[target];
  if (aimed) {
    const x = centerX + aimed.x * scale;
    const y = centerY + aimed.y * scale;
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

  const fontFamily = getComputedStyle(canvas).fontFamily;
  nodes.forEach((node, index) => {
    if (node.alpha === 0) return;
    const x = centerX + node.x * scale;
    const y = centerY + node.y * scale;
    if (x < -20 || y < -20 || x > width + 20 || y > height + 20 || !isDrawn(node, index)) return;
    const radius = nodeSize(node, scale);
    context.globalAlpha = (isDim(node, index) ? dim.node : 1) * (node.alpha ?? 1);
    if (index === target) {
      circle(x, y, radius + 3);
      context.strokeStyle = colors.foreground;
      context.lineWidth = 1.5;
      context.stroke();
    }
    if (node.kind === "notion") {
      context.beginPath();
      context.roundRect(x - radius, y - radius, radius * 2, radius * 2, radius * 0.35);
      context.fillStyle = colors.background;
      context.fill();
      context.strokeStyle = colors.foreground;
      context.lineWidth = 1.2;
      context.stroke();
      context.font = `700 ${radius * 1.5}px ${fontFamily}`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillStyle = colors.foreground;
      context.fillText("N", x, y + radius * 0.1);
      context.textAlign = "start";
      return;
    }
    circle(x, y, radius);
    if (node.kind === "file") {
      context.fillStyle = fileColor(node);
      context.fill();
      return;
    }
    context.fillStyle = node.kind === "more" || node.open ? colors.background : colors.foreground;
    context.fill();
    context.strokeStyle = node.kind === "more" ? colors.muted : colors.foreground;
    context.lineWidth = 1.6;
    context.setLineDash(node.kind === "more" ? [3, 2] : []);
    context.stroke();
    context.setLineDash([]);
  });

  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.lineWidth = 3.5;
  context.strokeStyle = colors.background;
  for (const { index, text, font, left, top } of labels) {
    const node = nodes[index]!;
    const x = centerX + node.x * scale + left;
    const y = centerY + node.y * scale + top;
    context.font = font;
    context.globalAlpha = (isDim(node, index) ? dim.node : 1) * (node.alpha ?? 1);
    context.strokeText(text, x, y);
    context.fillStyle =
      node.kind === "file" && node.level > 0 && !has(index, TRAIL | NEAR)
        ? colors.muted
        : colors.foreground;
    context.fillText(text, x, y);
  }
}

/** Le même travail, confié à un style. */
function drawLook(
  context: CanvasRenderingContext2D,
  colors: Colors,
  look: GraphLook,
  nodes: ReadonlyArray<GraphNode>,
  part: number,
  isMoving: boolean,
  { focus, has }: Highlight,
  { view, target }: Picture,
  camera: GraphCamera,
  size: Size,
  day: number,
) {
  const ratio = clearCanvas(context, size);
  const { centerX, centerY, scale } = screenOf(camera, size);
  context.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * centerX, ratio * centerY);
  context.lineJoin = "round";
  look.paint({
    context,
    colors,
    fontFamily: getComputedStyle(context.canvas).fontFamily,
    scale,
    nodes,
    part,
    isMoving,
    focus,
    isOn: (index) => focus === -1 || has(index, TRAIL | WITHIN | NEAR),
    isTrail: (index) => has(index, TRAIL),
    fileColor: createFileColor(colors, view.color, day),
    isByAge: view.color === "age",
  });
  const aimed = nodes[target];
  if (!aimed) return;
  context.beginPath();
  context.arc(aimed.x, aimed.y, look.sizeOf(aimed) + 3 / scale, 0, 2 * Math.PI);
  context.globalAlpha = 1;
  context.strokeStyle = colors.foreground;
  context.lineWidth = 1.5 / scale;
  context.stroke();
}

/** Les derniers nœuds reçus, ce qui est à l'écran et, tant qu'ils bougent, le mouvement qui y mène. */
interface Shown {
  readonly nodes: ReadonlyArray<GraphNode>;
  readonly scene: GraphScene;
  readonly move?: {
    readonly moveTo: (part: number) => void;
    readonly start: number;
    readonly from: GraphCamera;
  };
}
/** Dessine, image par image tant que les nœuds bougent ; rend de quoi arrêter. */
function present(
  context: CanvasRenderingContext2D,
  colors: Colors,
  picture: Picture,
  camera: GraphCamera,
  size: Size,
  state: {
    readonly folder: string;
    /** Le cadrage choisi par Louis ; sinon il suit l'étendue du graphe. */
    readonly isFixed: boolean;
    readonly shown: { current: Shown | null };
    readonly drawn: { current: GraphCamera };
    readonly zooming: { readonly current: unknown };
  },
  look: GraphLook | undefined,
) {
  const { nodes, view } = picture;
  const { folder, isFixed, shown, drawn, zooming } = state;
  const now = performance.now();
  const last = shown.current;
  if (last?.nodes !== nodes) {
    const scene = sceneOf(nodes, folder);
    const isMoving =
      last !== null &&
      (view.mode === "folders" || look !== undefined) &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const move = isMoving ? moveScene(last.scene, scene) : null;
    shown.current = move
      ? { nodes, scene: move.scene, move: { moveTo: move.moveTo, start: now, from: drawn.current } }
      : { nodes, scene };
  }
  const lit = highlight(picture);
  const labels = look ? [] : placeLabels(context, picture, lit, camera, size);
  let frame = 0;
  const paint = (time: number) => {
    const { scene, move } = shown.current!;
    const part = move ? Math.min(1, Math.max(0, time - move.start) / MOVE_MS) : 1;
    const eased = 1 - (1 - part) ** 3;
    drawn.current = move && !isFixed ? betweenCameras(move.from, camera, eased) : camera;
    if (move && part < 1) {
      move.moveTo(eased);
      frame = requestAnimationFrame(paint);
    } else shown.current = { nodes, scene: move ? sceneOf(nodes, folder) : scene };
    const placed = part < 1 ? scene.nodes : nodes;
    const isMoving = part < 1 || zooming.current !== null;
    const day = today();
    if (look)
      drawLook(
        context,
        colors,
        look,
        placed,
        eased,
        isMoving,
        lit,
        picture,
        drawn.current,
        size,
        day,
      );
    else draw(context, colors, placed, picture, lit, labels, drawn.current, size, day);
  };
  paint(now);
  return () => cancelAnimationFrame(frame);
}

/** Au-delà, un anneau par fichier apparu ne se lirait plus. */
const MOST_RINGS = 90;
const RING_PX = 17;
/** Un anneau par fichier qui vient d'apparaître, comme pour une commande sur le globe. */
export function drawRings(
  context: CanvasRenderingContext2D,
  color: string,
  strikes: Map<number, number>,
  time: number,
  spotOf: (index: number) => readonly [x: number, y: number] | null,
) {
  context.strokeStyle = color;
  context.lineWidth = 1.4;
  for (const [index, since] of strikes) {
    if (time - since >= STRIKE_MS) {
      strikes.delete(index);
      continue;
    }
    const spot = spotOf(index);
    if (spot === null) continue;
    for (const { radius, alpha } of strike(time - since).rings) {
      context.globalAlpha = alpha;
      context.beginPath();
      context.arc(...spot, radius * RING_PX, 0, 2 * Math.PI);
      context.stroke();
    }
  }
  context.globalAlpha = 1;
}
export function addRings(
  strikes: Map<number, number>,
  appeared: ReadonlyArray<number>,
  time: number,
) {
  // Trop d'un coup : quelques-uns, pris partout.
  const step = Math.max(1, Math.ceil(appeared.length / 8));
  for (let at = 0; at < appeared.length && strikes.size < MOST_RINGS; at += step)
    strikes.set(appeared[at]!, time);
}

interface PastShown {
  readonly source: ReadonlyArray<GraphNode>;
  readonly past: Past;
  readonly strikes: Map<number, number>;
}
/** Le même dessin, à la date de la règle du temps : il la suit tant qu'elle avance, et rend de quoi arrêter. */
function presentPast(
  context: CanvasRenderingContext2D,
  colors: Colors,
  picture: Picture,
  camera: GraphCamera,
  size: Size,
  { past, strikes }: PastShown,
  id: string,
  isStill: boolean,
  look: GraphLook | undefined,
  onClosed: () => void,
) {
  const lit = highlight(picture);
  let frame = 0;
  const paint = (time: number) => {
    frame = 0;
    const state = timeOf(id);
    const day = state?.day ?? Infinity;
    const appeared = past.goTo(day, time);
    if (state?.isPlaying && !isStill) addRings(strikes, appeared, time);
    const { nodes } = past;
    const at = Math.min(day, today());
    if (look)
      drawLook(context, colors, look, nodes, 1, past.isMoving(), lit, picture, camera, size, at);
    else {
      const labels = placeLabels(context, { ...picture, nodes }, lit, camera, size);
      draw(context, colors, nodes, picture, lit, labels, camera, size, at);
    }
    if (strikes.size > 0) {
      const ratio = window.devicePixelRatio || 1;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const { centerX, centerY, scale } = screenOf(camera, size);
      drawRings(context, colors.accent, strikes, time, (index) => {
        const { x, y } = nodes[index]!;
        return [centerX + x * scale, centerY + y * scale];
      });
    }
    if (past.isMoving() || strikes.size > 0) frame = requestAnimationFrame(paint);
    else if (!state) onClosed();
  };
  paint(performance.now());
  const stop = useGraphTimes.subscribe(() => {
    if (frame === 0) paint(performance.now());
  });
  return () => {
    stop();
    cancelAnimationFrame(frame);
  };
}

export function GraphCanvas(
  props: NodeActions & {
    readonly data: GraphData;
    readonly nodes: ReadonlyArray<GraphNode>;
    readonly edges: ReadonlyArray<GraphEdge>;
    /** Le style qui a placé ces nœuds, et qui les dessine. */
    readonly look?: GraphLook;
  },
) {
  const { pane, data, nodes, edges, selected, look } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colorsRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; camera: GraphCamera; moved: boolean } | null>(null);
  /** Le zoom demandé, tant qu'il n'est pas atteint. */
  const zooming = useRef<{ scale: number; at: { x: number; y: number }; time: number } | null>(
    null,
  );
  const dragged = useRef(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hovered, setHovered] = useState<string | null>(null);
  const view = useGraphView(pane);
  // Le canvas ne suit pas les couleurs du thème : il se redessine quand il change.
  const theme = useTheme();
  const saved = useGraphCamera(pane);
  const camera = saved ?? (look ? fitReach(look.reach, size) : fitCamera(nodes, size));
  /** Le cadrage à l'écran : pendant un mouvement, pas encore `camera`. */
  const drawn = useRef(camera);
  const shown = useRef<Shown | null>(null);
  /** À une date passée : les nœuds à cette date, jusqu'à ce que tous soient revenus. */
  const past = useRef<PastShown | null>(null);
  const isTimed = useGraphTimes((times) => times[pane.id] !== undefined);
  const { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places } = view;
  const births = isTimed
    ? birthsOf(nodes, edges, data.files, {
        families,
        hiddenDivisions,
        hiddenExtensions,
        onlyExtensions,
        places,
      })
    : null;
  const setCamera = (next: GraphCamera) => setGraphCamera(pane, next);
  const focusIndex = hovered === null ? -1 : nodes.findIndex((node) => keyOf(node) === hovered);
  const focus = nodes[focusIndex] ?? null;
  const sides = focus ? edges.flatMap((edge) => linkSide(edge, focusIndex) ?? []) : [];

  const { folder, id } = pane;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dessine dans le canvas quand l'image change, thème compris
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const swatches = colorsRef.current;
    if (!canvas || !swatches || size.width === 0) return;
    const colors = readColors(swatches, theme);
    const context = canvas.getContext("2d");
    if (!context) return;
    const target = nodes.findIndex((node) => isAt(node, selected));
    const picture = { nodes, edges, view, hovered: focusIndex, target };
    if (births !== null && past.current?.source !== nodes)
      past.current = { source: nodes, past: createPast(nodes, births), strikes: new Map() };
    const state = { folder, isFixed: saved !== null, shown, drawn, zooming };
    const presentNow = () => present(context, colors, picture, camera, size, state, look);
    if (past.current?.source !== nodes) return presentNow();
    drawn.current = camera;
    shown.current = { nodes, scene: sceneOf(nodes, folder) };
    const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let stop = () => {};
    stop = presentPast(
      context,
      colors,
      picture,
      camera,
      size,
      past.current,
      id,
      isStill,
      look,
      () => {
        past.current = null;
        stop();
        stop = presentNow();
      },
    );
    return () => stop();
  }, [
    nodes,
    edges,
    view,
    focusIndex,
    selected,
    camera,
    size,
    saved,
    look,
    folder,
    id,
    births,
    theme,
    canvasRef,
    colorsRef,
    shown,
    drawn,
    zooming,
    past,
  ]);

  const onResize = useRef<(next: typeof size) => void>(setSize);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- la mesure du panneau arrive hors de React et part du dernier cadrage
  useLayoutEffect(() => {
    onResize.current = (next) => {
      const target = nodes.find((node) => isAt(node, selected));
      if (saved && size.width > 0) setCamera(keepInPlace(saved, size, next, target));
      setSize(next);
    };
  });
  const measure = (host: HTMLDivElement | null) => {
    if (!host) return;
    return observeResize(host, () =>
      onResize.current({ width: host.clientWidth, height: host.clientHeight }),
    );
  };

  /** Position du curseur depuis le centre du panneau, à l'écran. */
  const offset = (event: { clientX: number; clientY: number }) => {
    const box = canvasRef.current!.getBoundingClientRect();
    return {
      x: event.clientX - box.left - size.width / 2,
      y: event.clientY - box.top - size.height / 2,
    };
  };
  const glide = (time: number) => {
    const goal = zooming.current;
    if (!goal) {
      // Arrêté en route par un clic : une dernière image, au net.
      if (canvasRef.current) setCamera({ ...drawn.current });
      return;
    }
    const from = drawn.current;
    const left = Math.log(goal.scale / from.scale);
    const isDone = Math.abs(left) < 0.002;
    const part = 1 - Math.exp(Math.min(0, goal.time - time) / ZOOM_MS);
    zooming.current = isDone ? null : { ...goal, time };
    setCamera(zoomCamera(from, isDone ? goal.scale : from.scale * Math.exp(left * part), goal.at));
    if (!isDone) requestAnimationFrame(glide);
  };
  const zoom = (factor: number, at: { x: number; y: number }) => {
    const goal = zooming.current;
    const scale = clampScale((goal?.scale ?? camera.scale) * factor);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCamera(zoomCamera(camera, scale, at));
      return;
    }
    zooming.current = { scale, at, time: goal?.time ?? performance.now() };
    if (!goal) requestAnimationFrame(glide);
  };
  const nodeAt = (event: { clientX: number; clientY: number }) => {
    const { x, y } = offset(event);
    let found: GraphNode | null = null;
    let closest = HIT_SLOP;
    for (const [index, node] of nodes.entries()) {
      if (!look && isPassage(node, view.showFolders)) continue;
      if (past.current?.past.nodes[index]?.alpha === 0) continue;
      const distance =
        Math.hypot((node.x - camera.x) * camera.scale - x, (node.y - camera.y) * camera.scale - y) -
        (look ? look.sizeOf(node) * camera.scale : nodeSize(node, camera.scale));
      if (distance < closest) {
        closest = distance;
        found = node;
      }
    }
    return found;
  };

  const onWheel = useRef<(event: WheelEvent) => void>(() => undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- la molette part du dernier cadrage
  useLayoutEffect(() => {
    onWheel.current = (event) => {
      event.preventDefault();
      zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), offset(event));
    };
  });
  // Une seule fois : retirée et remise à chaque image, l'écoute annulerait le zoom en cours.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- écoute la molette sans mode passif : React ne peut pas bloquer le défilement
  useLayoutEffect(() => {
    const canvas = canvasRef.current!;
    const listener = (event: WheelEvent) => onWheel.current(event);
    canvas.addEventListener("wheel", listener, { passive: false });
    return () => {
      zooming.current = null;
      canvas.removeEventListener("wheel", listener);
    };
  }, [canvasRef, zooming]);

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = drag.current;
    if (!current) {
      const node = nodeAt(event);
      setHovered(node && keyOf(node));
      return;
    }
    const x = event.clientX - current.x;
    const y = event.clientY - current.y;
    if (!current.moved && Math.hypot(x, y) < 4) return;
    current.moved = true;
    const { scale } = current.camera;
    setCamera({ x: current.camera.x - x / scale, y: current.camera.y - y / scale, scale });
  };
  const { onClick, onContextMenu } = useNodeClicks(props, nodeAt, () => setHovered(null));

  return (
    <div ref={measure} className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
      <ColorSwatches ref={colorsRef} />
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Graph of the folder. The Files panel lists the same files."
        className="absolute inset-0 size-full touch-none"
        style={{ cursor: focus ? "pointer" : "grab" }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          zooming.current = null;
          drag.current = { x: event.clientX, y: event.clientY, camera, moved: false };
        }}
        onPointerMove={onPointerMove}
        onPointerUp={() => {
          dragged.current = drag.current?.moved === true;
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onPointerLeave={() => setHovered(null)}
        onClick={(event) => {
          if (!dragged.current) onClick(event);
        }}
        onContextMenu={onContextMenu}
      />
      {focus ? <NodeHint node={focus} sides={sides} direction={view.direction} /> : null}
    </div>
  );
}
