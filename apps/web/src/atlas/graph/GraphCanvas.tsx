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
  fitRound,
  type GraphCamera,
  keepInPlace,
  zoomCamera,
} from "./camera";
import { type Colors, ColorSwatches, createFileColor, readColors } from "./colors";
import { isDialView } from "./dial";
import { drawFirstTree } from "./firstTree";
import type { GraphFilters, GraphNode } from "./graph";
import { setGraphCamera, useGraphCamera, useGraphView } from "./graphStore";
import { type GraphData, linkSide } from "./links";
import type { GraphLook } from "./looks/look";
import { type GraphScene, moveScene, sceneOf } from "./motion";
import { createTaken, textWidth } from "./names";
import { type NodeActions, NodeHint, useNodeClicks } from "./nodeClicks";
import { DATABASE_PATH, DATABASE_SIDE } from "./notionIcons";
import {
  clearCanvas,
  drawCross,
  drawEdges,
  type Highlight,
  highlight,
  isAt,
  isPassage,
  keyOf,
  NEAR,
  type Picture,
  screenOf,
  type Size,
  TRAIL,
  WITHIN,
} from "./picture";
import {
  drawQuiet,
  placeQuietNames,
  quietLength,
  quietNameAt,
  type QuietNames,
  quietSize,
} from "./quiet";
import type { GraphEdge } from "./simulation";
import { birthsOf, createPast, type Past, timeOf, today, useGraphTimes } from "./time";

const HIT_SLOP = 10;
/** Le temps que les nœuds mettent à rejoindre leur place. */
const MOVE_MS = 240;
/** Et d'un dossier à l'autre : le temps de voir ce qui part et ce qui arrive. */
const TRAVEL_MS = 620;
/** Le zoom rejoint ce que demande la molette : les deux tiers du chemin en ce temps. */
const ZOOM_MS = 70;

/** By folder V2 ; V1 se dessine comme les liens. */
const isQuietView = ({ mode, look }: Pick<GraphFilters, "mode" | "look">) =>
  mode === "folders" && look !== "folders1";

/** Placé par les liens : plus gros quand il en a plus. Dans By folder V1, chaque sorte de nœud a sa taille. */
function linkedSize({ kind, level, degree }: GraphNode, scale: number) {
  const size =
    level === 0
      ? 12
      : degree !== undefined
        ? Math.min(10, 4 + Math.sqrt(degree) * 0.8)
        : kind === "file"
          ? 4.5
          : kind === "more"
            ? 9
            : 5.5;
  return size * Math.max(0.55, Math.min(1.25, scale));
}

let databasePath: Path2D | null = null;

interface GraphLabel {
  readonly index: number;
  readonly text: string;
  readonly font: string;
  /** Décalage depuis le nœud. */
  readonly left: number;
  readonly top: number;
}
/**
 * Les noms qui se chevaucheraient attendent le zoom. Placés par les liens, les plus liés passent d'abord ; dans
 * By folder V1, les dossiers, et un nom est à côté de son nœud, vers l'extérieur.
 */
function placeLabels(
  context: CanvasRenderingContext2D,
  { nodes, target, view }: Pick<Picture, "nodes" | "target" | "view">,
  { has, isDim, isDrawn }: Highlight,
  camera: GraphCamera,
  size: Size,
): GraphLabel[] {
  const { centerX, centerY, scale } = screenOf(camera, size);
  const fontFamily = getComputedStyle(context.canvas).fontFamily;
  const fontSize = Math.max(10, Math.min(13, 11 * scale));
  const isTree = view.mode === "folders";
  const rankOf = (node: GraphNode, index: number) => {
    const degree = node.degree ?? 0;
    if (has(index, TRAIL) || index === target) return node.level;
    if (isDim(node, index)) return 1000 + node.level - degree;
    if (isTree) return (node.kind === "file" ? 200 : 100) + node.level;
    return node.level === 0 ? 1 : (has(index, NEAR) ? 100 : 200) - degree;
  };
  const named: Array<{ node: GraphNode; index: number; x: number; y: number; rank: number }> = [];
  nodes.forEach((node, index) => {
    const x = centerX + node.x * scale;
    const y = centerY + node.y * scale;
    if (x < -60 || y < -20 || x > size.width + 60 || y > size.height + 20) return;
    if (node.alpha === 0 || !isDrawn(node, index)) return;
    const rank = rankOf(node, index);
    // De loin, un grand graphe ne nomme que ses fichiers les plus liés ; zoomer montre les autres.
    if (isTree || scale > 0.5 || (node.degree ?? 0) >= 4 / scale || rank < 100)
      named.push({ node, index, x, y, rank });
  });
  const taken = createTaken(fontSize + 2);
  const labels: GraphLabel[] = [];
  for (const { node, index, x, y } of named.toSorted((a, b) => a.rank - b.rank)) {
    const lit = has(index, TRAIL);
    const radius = linkedSize(node, scale);
    const isUnder = !isTree || node.level === 0;
    const isLeft = !isUnder && Math.cos(node.angle) < -0.05;
    const edge = isUnder ? 0 : isLeft ? -radius - 5 : radius + 5;
    const top = isUnder ? radius + 11 : 0;
    // Le nom commence déjà dans un autre : inutile de le mesurer, c'est ce qui coûte.
    if (!lit && taken.covers(x + edge, y + top)) continue;
    const longest = lit || node.level === 0 ? 60 : 26;
    const name = node.name.length > longest ? `${node.name.slice(0, longest - 1)}…` : node.name;
    const isFolder = node.kind === "folder";
    const text = isFolder && !node.open ? `${name} · ${node.count.toLocaleString("en-US")}` : name;
    const font = `${node.level > 0 && !isFolder ? 400 : 600} ${node.level === 0 ? 13 : fontSize}px ${fontFamily}`;
    const width = textWidth(context, font, text);
    const left = isUnder ? -width / 2 : isLeft ? edge - width : edge;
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

/** Une page Notion est un « N » ; une base de données, trois cylindres empilés. */
function drawNotion(
  context: CanvasRenderingContext2D,
  colors: Colors,
  { isDatabase }: GraphNode,
  x: number,
  y: number,
  radius: number,
) {
  context.fillStyle = colors.background;
  context.strokeStyle = colors.foreground;
  context.lineWidth = 1.2;
  if (isDatabase) {
    const base = context.getTransform();
    const scale = (radius * 1.15) / (DATABASE_SIDE / 2);
    context.translate(x - radius * 1.15, y - radius * 1.15);
    context.scale(scale, scale);
    context.lineWidth = 1.2 / scale;
    databasePath ??= new Path2D(DATABASE_PATH);
    context.fill(databasePath);
    context.stroke(databasePath);
    context.setTransform(base);
    return;
  }
  context.beginPath();
  context.roundRect(x - radius, y - radius, radius * 2, radius * 2, radius * 0.35);
  context.fill();
  context.stroke();
  context.font = `700 ${radius * 1.5}px ${getComputedStyle(context.canvas).fontFamily}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = colors.foreground;
  context.fillText("N", x, y + radius * 0.1);
  context.textAlign = "start";
}

/** Le graphe placé par les liens, ou By folder V1. `nodes` : ceux du dessin ou, en route, leurs copies. */
function drawLinked(
  context: CanvasRenderingContext2D,
  colors: Colors,
  nodes: ReadonlyArray<GraphNode>,
  { view, target }: Picture,
  lit: Highlight,
  labels: ReadonlyArray<GraphLabel>,
  camera: GraphCamera,
  size: Size,
  day: number,
) {
  const { has, dim, isDim, isDrawn } = lit;
  const { width, height } = size;
  const isTree = view.mode === "folders";
  const screen = screenOf(camera, size);
  const { centerX, centerY, scale } = screen;
  const fileColor = createFileColor(colors, view.color, day);
  clearCanvas(context, size);
  if (isTree) drawFirstTree(context, colors, nodes, lit, screen, size);
  const bend = isTree ? 0.28 : 0.5;
  drawEdges(context, colors, nodes, lit, screen, bend, (node) => linkedSize(node, scale));
  drawCross(context, colors, nodes[target], screen, size);
  nodes.forEach((node, index) => {
    if (node.alpha === 0) return;
    const x = centerX + node.x * scale;
    const y = centerY + node.y * scale;
    if (x < -20 || y < -20 || x > width + 20 || y > height + 20 || !isDrawn(node, index)) return;
    const radius = linkedSize(node, scale);
    context.globalAlpha = (isDim(node, index) ? dim.node : 1) * (node.alpha ?? 1);
    if (index === target) {
      context.beginPath();
      context.arc(x, y, radius + 3, 0, 2 * Math.PI);
      context.strokeStyle = colors.foreground;
      context.lineWidth = 1.5;
      context.stroke();
    }
    if (node.kind === "notion") {
      drawNotion(context, colors, node, x, y, radius);
      return;
    }
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
    const isMore = node.kind === "more";
    context.fillStyle =
      node.kind === "file"
        ? fileColor(node)
        : isMore || node.open
          ? colors.background
          : colors.foreground;
    context.fill();
    if (node.kind === "file") return;
    context.strokeStyle = isMore ? colors.muted : colors.foreground;
    context.lineWidth = 1.6;
    context.setLineDash(isMore ? [3, 2] : []);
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
  readonly folder: string;
  readonly scene: GraphScene;
  readonly move?: {
    readonly moveTo: (part: number) => void;
    readonly start: number;
    readonly length: number;
    readonly from: GraphCamera;
  };
}
/** Le nœud dont les voisins sont nommés, et les noms à l'écran : cliquer dessus vaut cliquer sur leur nœud. */
interface Names {
  readonly anchor: number;
  readonly shown: { current: QuietNames | null };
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
    /** Un geste en cours : le zoom, ou le graphe qu'on fait glisser. */
    readonly gestures: ReadonlyArray<{ readonly current: unknown }>;
  },
  look: GraphLook | undefined,
  names: Names,
) {
  const { nodes, view } = picture;
  const { folder, isFixed, shown, drawn, gestures } = state;
  const now = performance.now();
  const last = shown.current;
  if (last?.nodes !== nodes) {
    const scene = sceneOf(nodes, folder);
    const isMoving =
      last !== null &&
      (view.mode === "folders" || look !== undefined) &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const move = isMoving ? moveScene(last.scene, scene) : null;
    const length = last?.folder === folder ? MOVE_MS : TRAVEL_MS;
    const { current: from } = drawn;
    shown.current = move
      ? {
          nodes,
          folder,
          scene: move.scene,
          move: { moveTo: move.moveTo, start: now, length, from },
        }
      : { nodes, folder, scene };
  }
  const lit = highlight(picture);
  const quiet =
    !look && isQuietView(view)
      ? placeQuietNames(context, picture, lit, camera, size, names.anchor)
      : null;
  names.shown.current = quiet;
  const labels = look || quiet ? [] : placeLabels(context, picture, lit, camera, size);
  let frame = 0;
  const paint = (time: number) => {
    const { scene, move } = shown.current!;
    const part = move ? Math.min(1, Math.max(0, time - move.start) / move.length) : 1;
    // D'un dossier à l'autre, il part doucement aussi : on suit des yeux d'où vient chaque nœud.
    const eased =
      move?.length === TRAVEL_MS && part < 0.5
        ? 4 * part ** 3
        : 1 - (move?.length === TRAVEL_MS ? 4 : 1) * (1 - part) ** 3;
    drawn.current = move && !isFixed ? betweenCameras(move.from, camera, eased) : camera;
    if (move && part < 1) {
      move.moveTo(eased);
      frame = requestAnimationFrame(paint);
    } else shown.current = { nodes, folder, scene: move ? sceneOf(nodes, folder) : scene };
    const placed = part < 1 ? scene.nodes : nodes;
    const isMoving = part < 1 || gestures.some(({ current }) => current !== null);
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
    else if (quiet)
      drawQuiet(context, colors, placed, picture, lit, quiet, drawn.current, size, day, isMoving);
    else drawLinked(context, colors, placed, picture, lit, labels, drawn.current, size, day);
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
  names: Names,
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
    else if (isQuietView(picture.view)) {
      const then = { ...picture, nodes };
      const quiet = placeQuietNames(context, then, lit, camera, size, names.anchor);
      names.shown.current = quiet;
      const isMoving = state?.isPlaying === true || past.isMoving();
      drawQuiet(context, colors, nodes, picture, lit, quiet, camera, size, at, isMoving);
    } else {
      const labels = placeLabels(context, { ...picture, nodes }, lit, camera, size);
      drawLinked(context, colors, nodes, picture, lit, labels, camera, size, at);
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
  /** `anchor` : le nœud dont les voisins sont nommés ; passer sur leurs noms ne le change pas. */
  const [hover, setHover] = useState<{ readonly node: string; readonly anchor: string } | null>(
    null,
  );
  const view = useGraphView(pane);
  // Le canvas ne suit pas les couleurs du thème : il se redessine quand il change.
  const theme = useTheme();
  const kept = useGraphCamera(pane);
  // Celui de la roue ne vaut rien ici.
  const saved = isDialView(kept) ? null : kept;
  const isQuiet = !look && isQuietView(view);
  const whole = look
    ? fitReach(look.reach, size)
    : isQuiet
      ? fitRound(nodes, size, quietLength)
      : fitCamera(nodes, size);
  const camera = saved ?? whole;
  /** Le cadrage à l'écran : pendant un mouvement, pas encore `camera`. */
  const drawn = useRef(camera);
  const shown = useRef<Shown | null>(null);
  /** À une date passée : les nœuds à cette date, jusqu'à ce que tous soient revenus. */
  const past = useRef<PastShown | null>(null);
  const quiet = useRef<QuietNames | null>(null);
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
  const indexOf = (key: string | undefined) =>
    key === undefined ? -1 : nodes.findIndex((node) => keyOf(node) === key);
  const focusIndex = indexOf(hover?.node);
  const anchor = hover?.anchor === hover?.node ? focusIndex : indexOf(hover?.anchor);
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
    const state = { folder, isFixed: saved !== null, shown, drawn, gestures: [zooming, drag] };
    const names = { anchor, shown: quiet };
    const presentNow = () => present(context, colors, picture, camera, size, state, look, names);
    if (past.current?.source !== nodes) return presentNow();
    drawn.current = camera;
    shown.current = { nodes, folder, scene: sceneOf(nodes, folder) };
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
      names,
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
    anchor,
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
    drag,
    past,
    quiet,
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
    const scale = clampScale((goal?.scale ?? camera.scale) * factor, whole.scale);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCamera(zoomCamera(camera, scale, at));
      return;
    }
    zooming.current = { scale, at, time: goal?.time ?? performance.now() };
    if (!goal) requestAnimationFrame(glide);
  };
  /** Le nom sous le curseur : de près, il est plus facile à viser que son point. */
  const nameAt = (event: { clientX: number; clientY: number }) => {
    const { x, y } = offset(event);
    const { scale } = camera;
    return quiet.current && quietNameAt(quiet.current, x + camera.x * scale, y + camera.y * scale);
  };
  const nodeAt = (event: { clientX: number; clientY: number }) => {
    const name = nameAt(event);
    if (name) return nodes[name.index] ?? null;
    const { x, y } = offset(event);
    let found: GraphNode | null = null;
    let closest = HIT_SLOP;
    for (const [index, node] of nodes.entries()) {
      if (!look && isPassage(node, view.showFolders)) continue;
      if (past.current?.past.nodes[index]?.alpha === 0) continue;
      const distance =
        Math.hypot((node.x - camera.x) * camera.scale - x, (node.y - camera.y) * camera.scale - y) -
        sizeOf(node);
      if (distance < closest) {
        closest = distance;
        found = node;
      }
    }
    return found;
  };

  const sizeOf = (node: GraphNode) =>
    look
      ? look.sizeOf(node) * camera.scale
      : (isQuiet ? quietSize : linkedSize)(node, camera.scale);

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
      const isNeighbor = hover !== null && nameAt(event)?.isAround === true;
      setHover(node && { node: keyOf(node), anchor: isNeighbor ? hover.anchor : keyOf(node) });
      return;
    }
    const x = event.clientX - current.x;
    const y = event.clientY - current.y;
    if (!current.moved && Math.hypot(x, y) < 4) return;
    current.moved = true;
    const { scale } = current.camera;
    setCamera({ x: current.camera.x - x / scale, y: current.camera.y - y / scale, scale });
  };
  const { onClick, onContextMenu } = useNodeClicks(props, nodeAt, () => setHover(null));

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
          // En mouvement, les noms sont des images : une dernière, au net.
          if (dragged.current) setCamera({ ...drawn.current });
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onPointerLeave={() => setHover(null)}
        onClick={(event) => {
          if (!dragged.current) onClick(event);
        }}
        onContextMenu={onContextMenu}
      />
      {focus ? <NodeHint node={focus} sides={sides} direction={view.direction} /> : null}
    </div>
  );
}
