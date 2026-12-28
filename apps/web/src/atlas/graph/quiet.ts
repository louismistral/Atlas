// [Atlas] A35 : le dessin de By folder, au calme. Un fichier est un point ; un nom suit le rayon, toujours vers
// l'extérieur, et les branches d'un dossier partent de la fin de son nom. Les trois premiers niveaux sont nommés
// d'abord, le reste quand le zoom lui fait de la place ; survoler un fichier nomme ses voisins. La roue (`dial.ts`) et
// By folder V2 le partagent, chacun avec son style.
import type { GraphCamera } from "./camera";
import { type Colors, createFileColor } from "./colors";
import type { GraphNode } from "./graph";
import { folderLabel, short, withoutNumber } from "./looks/look";
import { drawRadialNames, type RadialName } from "./looks/radialNames";
import { textWidth } from "./names";
import {
  clearCanvas,
  drawCross,
  drawEdges,
  type Highlight,
  type Picture,
  screenOf,
  type Size,
  TRAIL,
  WITHIN,
} from "./picture";

/** Les niveaux qui servent à se repérer : nommés même de loin. */
const LANDMARKS = 3;
/** La taille où s'écrivent les noms d'un style `isFluid`, avant d'être agrandis. */
const DRAWN_PX = 10;
const GAP = 7;
/** Jusqu'où va le nom d'un dossier ouvert, du chemin vers le cercle suivant ; ses branches ont le reste. */
const REACHED = 0.84;
/** Autour du fichier survolé : au moins ceux-ci de chaque côté, et tout son dossier jusqu'à `MOST_AROUND`. */
const LEAST_AROUND = 5;
const MOST_AROUND = 40;
/** Un voisin d'un autre dossier compte jusqu'à cette distance. */
const NEAR_PX = 180;
/** L'éventail ne fait pas plus qu'un tour, moins un peu. */
const WIDEST = Math.PI * 0.92;
/** Au-delà, une courbe par fichier coûte dix fois plus cher qu'un trait droit. */
const DENSE = 1500;
/** Deux nœuds plus proches que ça, en pixels, n'en font qu'un à l'écran. */
const SAME_SPOT = 0.8;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
/** L'écart d'un angle à l'autre par le plus court, de -π à π. */
const turnTo = (from: number, to: number) => {
  const turn = (to - from) % (2 * Math.PI);
  return turn > Math.PI ? turn - 2 * Math.PI : turn < -Math.PI ? turn + 2 * Math.PI : turn;
};
/** La place qu'un nœud a pour lui sur son cercle, en pixels. */
const roomOf = ({ span = 0, radius }: GraphNode, scale: number) => span * radius * scale;

export interface QuietStyle {
  /** Le rayon d'un nœud, en pixels. */
  readonly sizeOf: (node: GraphNode, scale: number) => number;
  /** La taille de son nom, son épaisseur, et la hauteur d'une ligne. */
  readonly pixelsOf: (node: GraphNode) => number;
  readonly weightOf: (node: GraphNode) => number;
  readonly lineOf: (node: GraphNode) => number;
  /** La place d'un nom sur son cercle, en lignes : sous `enters` il n'est pas là, à `settled` il l'est en entier. */
  readonly enters: number;
  readonly settled: number;
  /** Les lettres d'un nom : au plus, et au moins celles d'un dossier ouvert à l'étroit. */
  readonly longest: number;
  readonly least: number;
  /** L'opacité d'une branche vers un dossier, et vers un fichier. */
  readonly folderLight: number;
  readonly fileLight: number;
  /** Les noms grandissent avec le zoom. */
  readonly isFluid: boolean;
}

/** Le rayon d'un nœud, en pixels ; le centre est un nom entouré de vide. */
export function quietSize(node: GraphNode, scale: number) {
  const { gap = 0 } = node;
  if (node.level === 0)
    return clamp(node.name.length * 3.6 + 8, 20, Math.max(20, gap * scale * 0.7));
  if (node.kind === "more") return 4;
  const room = roomOf(node, scale);
  if (node.kind === "folder") return clamp(room * 0.3, 0.9, node.open ? 2.6 : 3.2);
  return clamp(room * 0.45, 0.7, 2.1);
}

export const QUIET: QuietStyle = {
  sizeOf: quietSize,
  pixelsOf: ({ kind, level }) =>
    kind === "folder" && level === 1 ? 12 : kind === "folder" && level === 2 ? 11 : 10.5,
  weightOf: ({ kind, level }) => (kind === "folder" && level === 1 ? 600 : 400),
  lineOf: () => 12.5,
  enters: 0.64,
  settled: 1.04,
  longest: 26,
  least: 8,
  folderLight: 0.5,
  fileLight: 0.26,
  isFluid: false,
};

/** La longueur de son nom, à peu près, pour cadrer le graphe entier : rien quand il n'a pas la place d'en montrer un. */
export function quietLength(node: GraphNode, scale: number, style = QUIET) {
  if (
    (node.kind === "folder" && node.open) ||
    roomOf(node, scale) < style.enters * style.lineOf(node)
  )
    return 12;
  const extra = node.kind === "folder" ? 5 : 0;
  return 20 + (Math.min(style.longest, node.name.length) + extra) * style.pixelsOf(node) * 0.524;
}

export interface QuietName {
  readonly index: number;
  readonly text: string;
  readonly font: string;
  /** Agrandi d'autant. */
  readonly grow: number;
  readonly line: number;
  readonly alpha: number;
  readonly isStrong: boolean;
  /** Du nœud au début du nom, le long du rayon, et ce qu'il a tourné pour laisser lire ses voisins. */
  readonly gap: number;
  readonly turn: number;
  /** Où il est, en pixels depuis le centre. */
  readonly from: number;
  readonly to: number;
  readonly angle: number;
  /** Il est là parce qu'on survole un voisin. */
  readonly isAround: boolean;
}

const touches = (a: QuietName, b: QuietName) =>
  a.from < b.to &&
  a.to > b.from &&
  Math.abs(turnTo(a.angle, b.angle)) * Math.max(a.from, b.from) < Math.max(a.line, b.line);

/** Les voisins du nœud `anchor` sur le même cercle, écartés autour de lui pour que chaque nom se lise. */
function around(
  nodes: ReadonlyArray<GraphNode>,
  anchor: number,
  scale: number,
  lineOf: QuietStyle["lineOf"],
) {
  const center = nodes[anchor];
  if (!center || center.level === 0) return [];
  const isParent = center.kind === "folder" && center.open;
  const level = isParent ? center.level + 1 : center.level;
  const parent = isParent ? center : center.parent;
  // Les nœuds se suivent dans l'ordre des angles, niveau par niveau.
  const ring = nodes.flatMap((node, index) =>
    node.level === level && node.alpha !== 0 && !node.leaving ? [index] : [],
  );
  let middle = 0;
  if (isParent)
    ring.forEach((index, at) => {
      const isCloser = (one: GraphNode, other: GraphNode) =>
        Math.abs(turnTo(center.angle, one.angle)) < Math.abs(turnTo(center.angle, other.angle));
      const [node, best] = [nodes[index]!, nodes[ring[middle]!]!];
      if (node.parent === parent && (best.parent !== parent || isCloser(node, best))) middle = at;
    });
  else middle = ring.indexOf(anchor);
  const first = nodes[ring[middle]!];
  if (!first) return [];
  const radius = first.radius * scale;
  const step = lineOf(first) / (radius + 2 * GAP);
  const spots = [{ index: ring[middle]!, turn: 0, angle: first.angle, far: 0 }];
  for (const side of [1, -1] as const) {
    let last = 0;
    for (let count = 1; count <= MOST_AROUND && count < ring.length / 2; count += 1) {
      const index = ring[(middle + side * count + ring.length) % ring.length]!;
      const node = nodes[index]!;
      // Toujours dans le sens où l'on avance : passé le demi-tour, le plus court irait de l'autre côté.
      const own = (turnTo(first.angle, node.angle) * side + 2 * Math.PI) % (2 * Math.PI);
      const isNear = !isParent && count <= LEAST_AROUND && own * radius < NEAR_PX;
      if (node.parent !== parent && !isNear) break;
      last = Math.max(own, last + step);
      if (last > WIDEST) break;
      const angle = first.angle + last * side;
      spots.push({ index, turn: turnTo(node.angle, angle), angle, far: count });
    }
  }
  return spots;
}

/**
 * Les noms qui se lisent à ce cadrage. `anchor` : le nœud dont on montre les voisins ; -1 : aucun. `starts` : où
 * commencent les branches de chaque dossier, en pixels depuis lui.
 */
export function placeQuietNames(
  context: CanvasRenderingContext2D,
  { nodes, target }: Pick<Picture, "nodes" | "target">,
  { focus, has, isDim, isDrawn }: Highlight,
  camera: GraphCamera,
  size: Size,
  anchor: number,
  style = QUIET,
) {
  const { sizeOf, lineOf, enters, settled, longest } = style;
  const { centerX, centerY, scale } = screenOf(camera, size);
  const { fontFamily } = getComputedStyle(context.canvas);
  const names: QuietName[] = [];
  const starts = new Map<number, number>();
  const nameOf = (
    index: number,
    { isStrong = false, alpha = 1, gap = 0, turn = 0, isAround = false } = {},
  ): QuietName => {
    const node = nodes[index]!;
    const isFolder = node.kind === "folder";
    const pixels = style.pixelsOf(node);
    const grow = style.isFluid ? pixels / DRAWN_PX : 1;
    const font = `${isStrong ? 600 : style.weightOf(node)} ${pixels / grow}px ${fontFamily}`;
    const widthOf = (text: string) => textWidth(context, font, text) * grow;
    const count = isFolder && !node.open ? `  ${node.count.toLocaleString("en-US")}` : "";
    const own = node.radius * scale;
    const clear = sizeOf(node, scale) + GAP + gap;
    // Un dossier ouvert s'arrête avant le cercle de ses fichiers ; zoomer lui rend ce qu'il perd.
    const free = isFolder && node.open ? (node.gap ?? 0) * scale * REACHED - clear : Infinity;
    let name = isFolder ? folderLabel(node.name, 60) : node.name;
    let wide = widthOf(name);
    if (wide > free && !isStrong) {
      name = withoutNumber(name);
      wide = widthOf(name);
    }
    const fitting = wide <= free ? longest : Math.floor((name.length * free) / wide) - 1;
    const text = short(name, isStrong ? 60 : clamp(fitting, style.least, longest)) + count;
    const width = widthOf(text);
    const from = own + clear;
    return {
      index,
      text,
      font,
      grow,
      line: lineOf(node),
      alpha,
      isStrong,
      gap: clear,
      turn,
      from,
      to: from + width,
      angle: node.angle + turn,
      isAround,
    };
  };
  const add = (name: QuietName, isForced = false) => {
    if (!isForced && names.some((other) => touches(name, other))) return;
    names.push(name);
  };

  // La branche mise en avant, puis les voisins : ils passent devant les autres.
  const spots = anchor === -1 ? [] : around(nodes, anchor, scale, lineOf);
  const isSpread = spots.some(({ turn }) => Math.abs(turn) > 0.002);
  const isHere = new Set(spots.map(({ index }) => index));
  for (const { index, turn, far } of spots)
    add(
      nameOf(index, {
        isStrong: index === focus,
        alpha: clamp(1.15 - far / (MOST_AROUND * 0.8), 0.4, 1),
        gap: isSpread ? 2 * GAP : 0,
        turn,
        isAround: true,
      }),
      true,
    );
  nodes.forEach((node, index) => {
    if (node.level === 0 || isHere.has(index) || !(has(index, TRAIL) || index === target)) return;
    add(nameOf(index, { isStrong: true }), index === focus || index === target);
  });

  const isSeen = ({ x, y }: GraphNode) => {
    const [left, top] = [centerX + x * scale, centerY + y * scale];
    return left > -260 && top > -260 && left < size.width + 260 && top < size.height + 260;
  };
  const rest = nodes.flatMap((node, index) => {
    if (node.level === 0 || node.alpha === 0 || isHere.has(index) || has(index, TRAIL)) return [];
    if (!isDrawn(node, index) || index === target) return [];
    const room = roomOf(node, scale) / lineOf(node);
    // Au troisième niveau, un dossier minuscule attend le zoom : par centaines, ils cacheraient les autres.
    const isLandmark =
      node.kind === "folder" &&
      (node.level < LANDMARKS || (node.level === LANDMARKS && room > settled));
    const part = clamp((room - enters) / (settled - enters), 0, 1);
    if ((part === 0 && !isLandmark) || !isSeen(node)) return [];
    // Survoler efface ce qui n'est pas lié ; une sélection, plus doucement.
    const light = !isDim(node, index) ? 1 : anchor === -1 ? 0.45 : 0.16;
    return [{ node, index, isLandmark, alpha: (isLandmark ? 1 : part) * light }];
  });
  const landmarks = rest.filter(({ isLandmark }) => isLandmark);
  landmarks.sort((a, b) => a.node.level - b.node.level || b.node.count - a.node.count);
  for (const { index, alpha } of landmarks) add(nameOf(index, { alpha }));
  // Les autres ont chacun leur place : ils ne peuvent toucher que ceux d'avant.
  const placed = [...names];
  for (const { index, isLandmark, alpha } of rest) {
    if (isLandmark) continue;
    const name = nameOf(index, { alpha });
    if (!placed.some((other) => touches(name, other))) names.push(name);
  }

  for (const { index, to, turn } of names) {
    const node = nodes[index]!;
    if (node.kind !== "folder" || !node.open || turn !== 0) continue;
    const own = node.radius * scale;
    starts.set(index, Math.min(to + 5 - own, (node.gap ?? 0) * scale * REACHED));
  }
  return { names, starts };
}
export type QuietNames = ReturnType<typeof placeQuietNames>;

/** Le nœud dont le nom est à ce point, en pixels depuis le centre du graphe. */
export function quietNameAt({ names }: QuietNames, x: number, y: number) {
  const radius = Math.hypot(x, y);
  const angle = Math.atan2(y, x);
  const on = names.filter(({ from, to }) => radius > from - 4 && radius < to + 6);
  const awayFrom = (name: QuietName) => Math.abs(turnTo(name.angle, angle)) * radius;
  const closest = on.toSorted((a, b) => awayFrom(a) - awayFrom(b))[0];
  return closest && awayFrom(closest) < closest.line * 0.6 ? closest : null;
}

const numbers = new WeakMap<ReadonlyArray<GraphNode>, ReadonlyMap<GraphNode, number>>();
const numbersOf = (nodes: ReadonlyArray<GraphNode>) => {
  let known = numbers.get(nodes);
  if (!known) numbers.set(nodes, (known = new Map(nodes.map((node, index) => [node, index]))));
  return known;
};

/**
 * Les nœuds qu'un voisin du même cercle, déjà dessiné, cache entièrement : de loin, des dizaines de milliers. `lone` :
 * ceux qui se montrent toujours.
 */
function findHidden(
  nodes: ReadonlyArray<GraphNode>,
  scale: number,
  sizeOf: QuietStyle["sizeOf"],
  lone: (index: number) => boolean,
) {
  const [dots, branches] = [new Uint8Array(nodes.length), new Uint8Array(nodes.length)];
  const lastDot: GraphNode[] = [];
  const lastBranch: GraphNode[] = [];
  const isSame = (a: GraphNode | undefined, b: GraphNode) =>
    a !== undefined && Math.hypot(a.x - b.x, a.y - b.y) * scale < SAME_SPOT;
  nodes.forEach((node, index) => {
    const { level, alpha, parent } = node;
    if (alpha === 0) return;
    const isAlone = sizeOf(node, scale) > 1.4 || lone(index);
    if (!isAlone && isSame(lastDot[level], node)) dots[index] = 1;
    else lastDot[level] = node;
    const before = lastBranch[level];
    if (!isAlone && before?.parent === parent && isSame(before, node)) branches[index] = 1;
    else lastBranch[level] = node;
  });
  return { dots, branches };
}

/** `nodes` : ceux du dessin ou, pendant un mouvement, leurs copies en route. `drawUnder` : ce qui passe dessous. */
export function drawQuiet(
  context: CanvasRenderingContext2D,
  colors: Colors,
  nodes: ReadonlyArray<GraphNode>,
  { view, target }: Picture,
  lit: Highlight,
  { names, starts }: QuietNames,
  camera: GraphCamera,
  size: Size,
  day: number,
  isMoving: boolean,
  style = QUIET,
  drawUnder?: () => void,
) {
  const { focus, has, dim, isDim, isDrawn } = lit;
  const { sizeOf } = style;
  const ratio = clearCanvas(context, size);
  drawUnder?.();
  const screen = screenOf(camera, size);
  const { centerX, centerY, scale } = screen;
  const fileColor = createFileColor(colors, view.color, day);
  const { width, height } = size;
  const isDense = nodes.length > DENSE;
  const indexes = numbersOf(nodes);
  const hub = nodes[0] ? Math.max(sizeOf(nodes[0], scale), nodes[0].radius * scale) : 0;
  const at = (radius: number, angle: number): [number, number] => [
    centerX + Math.cos(angle) * radius,
    centerY + Math.sin(angle) * radius,
  ];

  /** Du bout du nom du dossier au nœud, en partant dans le sens du rayon. */
  const addBranch = (path: CanvasPath, node: GraphNode, parent: GraphNode) => {
    const end = at(node.radius * scale, node.angle);
    if (parent.level === 0) {
      path.moveTo(...at(Math.min(hub, node.radius * scale), node.angle));
      path.lineTo(...end);
      return;
    }
    const own = parent.radius * scale;
    const from =
      own + Math.min(starts.get(indexes.get(parent)!) ?? 0, (parent.gap ?? 0) * scale * REACHED);
    path.moveTo(...at(from, parent.angle));
    if (isDense && node.kind !== "folder") {
      path.lineTo(...end);
      return;
    }
    const middle = (from + node.radius * scale) / 2;
    path.bezierCurveTo(...at(middle, parent.angle), ...at(middle, node.angle), ...end);
  };
  const isOut = (node: GraphNode, parent: GraphNode) => {
    const [startX, startY] = [centerX + parent.x * scale, centerY + parent.y * scale];
    const [endX, endY] = [centerX + node.x * scale, centerY + node.y * scale];
    return (
      Math.max(startX, endX) < 0 ||
      Math.max(startY, endY) < 0 ||
      Math.min(startX, endX) > width ||
      Math.min(startY, endY) > height
    );
  };
  const isNamed = new Set(names.filter(({ isAround }) => isAround).map(({ index }) => index));
  const isLone = (index: number) => index === target || isNamed.has(index);
  const hidden = findHidden(nodes, scale, sizeOf, isLone);
  context.lineWidth = 0.8;
  context.strokeStyle = colors.muted;
  nodes.forEach((node, index) => {
    const { parent, alpha = 1 } = node;
    if (!parent || alpha === 0 || hidden.branches[index]) return;
    if (has(index, TRAIL) || isOut(node, parent)) return;
    // Des milliers de traits serrés feraient un disque plein.
    const crowd = node.kind === "folder" ? 1 : clamp(roomOf(node, scale) / 5, 0.3, 1);
    const light = (node.kind === "folder" ? style.folderLight : style.fileLight) * crowd;
    const isOff = focus !== -1 && !has(index, WITHIN);
    // Un trait envoyé seul est bien plus rapide pour la carte graphique que dans un tracé de centaines de traits.
    context.globalAlpha = (isOff ? dim.branch * 0.9 : light) * alpha;
    context.beginPath();
    addBranch(context, node, parent);
    context.stroke();
  });
  context.strokeStyle = colors.foreground;
  context.lineWidth = 1.4;
  for (let node = nodes[focus] ?? null; node?.parent; node = node.parent) {
    const path = new Path2D();
    addBranch(path, node, node.parent);
    context.globalAlpha = node.alpha ?? 1;
    context.stroke(path);
  }

  drawEdges(context, colors, nodes, lit, screen, 0.28, (node) => sizeOf(node, scale));
  drawCross(context, colors, nodes[target], screen, size);

  const rings: number[] = [];
  nodes.forEach((node, index) => {
    const { x, y, alpha = 1 } = node;
    if (hidden.dots[index]) return;
    const [left, top] = [centerX + x * scale, centerY + y * scale];
    if (alpha === 0 || left < -20 || top < -20 || left > width + 20 || top > height + 20) return;
    if (node.level === 0 || !isDrawn(node, index)) return;
    const light = (isDim(node, index) ? (isNamed.has(index) ? 0.7 : dim.node) : 1) * alpha;
    const radius = sizeOf(node, scale);
    // Trop petit pour un rond, un dossier ouvert n'est plus qu'un point.
    const isRing = node.kind === "more" || (node.kind === "folder" && node.open && radius > 1.8);
    if (isRing) rings.push(index);
    if (isRing || index === target) return;
    context.fillStyle = node.kind === "file" ? fileColor(node) : colors.foreground;
    context.globalAlpha = light;
    // Si petit, un carré se voit comme un rond, et coûte dix fois moins.
    if (radius < 1) {
      context.fillRect(left - radius * 0.9, top - radius * 0.9, radius * 1.8, radius * 1.8);
      return;
    }
    context.beginPath();
    context.arc(left, top, radius, 0, 2 * Math.PI);
    context.fill();
  });
  context.lineWidth = 1.2;
  for (const index of target === -1 ? rings : [...rings, target]) {
    const node = nodes[index]!;
    if (node.level === 0) continue;
    const [left, top] = [centerX + node.x * scale, centerY + node.y * scale];
    const radius = sizeOf(node, scale);
    const isOpen = node.kind === "more" || (node.kind === "folder" && node.open);
    context.globalAlpha = (isDim(node, index) ? dim.node : 1) * (node.alpha ?? 1);
    context.beginPath();
    context.arc(left, top, radius, 0, 2 * Math.PI);
    context.fillStyle = isOpen
      ? colors.background
      : node.kind === "file"
        ? fileColor(node)
        : colors.foreground;
    context.fill();
    context.strokeStyle = node.kind === "more" ? colors.muted : colors.foreground;
    context.setLineDash(node.kind === "more" ? [2, 2] : []);
    if (isOpen) context.stroke();
    context.setLineDash([]);
    if (index !== target) continue;
    context.beginPath();
    context.arc(left, top, radius + 3.5, 0, 2 * Math.PI);
    context.stroke();
  }

  // Un nom écarté de son point y reste relié.
  context.strokeStyle = colors.muted;
  context.lineWidth = 0.7;
  for (const { index, turn, gap, alpha } of names) {
    const node = nodes[index]!;
    if (turn === 0) continue;
    const own = node.radius * scale;
    context.globalAlpha = 0.55 * alpha;
    context.beginPath();
    context.moveTo(...at(own + sizeOf(node, scale) + 1, node.angle));
    context.lineTo(...at(own + gap - 3, node.angle + turn));
    context.stroke();
  }

  context.setTransform(ratio, 0, 0, ratio, ratio * centerX, ratio * centerY);
  drawRadialNames(
    { context, isMoving },
    names.map((name): RadialName => {
      const node = nodes[name.index]!;
      const isLoud = name.isStrong || (node.kind === "folder" && node.level <= 2);
      return {
        text: name.text,
        font: name.font,
        grow: name.grow,
        color: isLoud ? colors.foreground : colors.muted,
        halo: colors.background,
        alpha: name.alpha * (node.alpha ?? 1),
        radius: node.radius * scale + name.gap,
        angle: node.angle + name.turn,
      };
    }),
  );
  if (nodes[0]) drawCenter(context, colors, nodes[0], scale, style);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function drawCenter(
  context: CanvasRenderingContext2D,
  colors: Colors,
  node: GraphNode,
  scale: number,
  { isFluid }: QuietStyle,
) {
  // Jusqu'au premier cercle, de chaque côté.
  const longest = Math.max(6, Math.floor(((node.gap ?? 0) * scale) / (isFluid ? 4.5 : 3)));
  const isLong = node.name.length > longest;
  const name = isLong ? withoutNumber(node.name) : node.name;
  // Près du centre, la roue le coupe en deux lignes plutôt que de couvrir ses premiers points.
  const middle = name.length / 2;
  const gaps = [...name.matchAll(/ /g)].map(({ index }) => index);
  const cut = gaps.toSorted((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
  const lines =
    isFluid && name.length > longest && cut !== undefined
      ? [name.slice(0, cut), name.slice(cut + 1)]
      : [name];
  context.globalAlpha = node.alpha ?? 1;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `600 13px ${getComputedStyle(context.canvas).fontFamily}`;
  context.strokeStyle = colors.background;
  context.lineWidth = 4;
  context.lineJoin = "round";
  context.fillStyle = colors.foreground;
  lines.forEach((line, index) => {
    const top = (index - (lines.length - 1) / 2) * 15;
    context.strokeText(short(line, longest), 0, top);
    context.fillText(short(line, longest), 0, top);
  });
  context.textAlign = "start";
}
