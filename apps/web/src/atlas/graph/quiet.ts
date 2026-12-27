// [Atlas] A35 : le dessin de By folder, au calme. Un fichier est un point, plus gros quand il coûte beaucoup de tokens ;
// un nom suit le rayon, vers l'extérieur, et les branches d'un dossier partent de la fin de son nom. Les trois premiers
// niveaux sont nommés d'abord, le reste quand le zoom lui fait de la place ; survoler un fichier nomme ses voisins.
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
import { today } from "./time";
import { formatTokens } from "./tokens";

/** Les niveaux qui servent à se repérer : nommés même de loin. */
const LANDMARKS = 3;
/** La place d'un nom sur son cercle, en pixels ; en dessous d'`ENTERS` il n'est pas là, à `SETTLED` il l'est en entier. */
const LINE_PX = 12.5;
const ENTERS = 8;
const SETTLED = 13;
const GAP = 7;
/** Jusqu'où va le nom d'un dossier ouvert, du chemin vers le cercle suivant ; ses branches ont le reste. */
const REACHED = 0.84;
/** Autour du fichier survolé : au moins ceux-ci de chaque côté, et tout son dossier jusqu'à `MOST_AROUND`. */
const LEAST_AROUND = 5;
const MOST_AROUND = 40;
/** Un voisin d'un autre dossier compte jusqu'à cette distance. */
const NEAR_PX = 180;
/** Ce que prend un nom écrit vers le centre. */
const INWARD_PX = 130;
/** L'éventail ne fait pas plus qu'un tour, moins un peu. */
const WIDEST = Math.PI * 0.92;
/** Au-delà, une courbe par fichier coûte dix fois plus cher qu'un trait droit. */
const DENSE = 1500;
const AT_ONCE = 200;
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

/** Le rayon d'un nœud, en pixels ; le centre est un nom entouré de vide. */
export function quietSize(node: GraphNode, scale: number) {
  const { gap = 0 } = node;
  if (node.level === 0)
    return clamp(node.name.length * 3.6 + 8, 20, Math.max(20, gap * scale * 0.7));
  if (node.kind === "more") return 4;
  const room = roomOf(node, scale);
  if (node.kind === "folder") return clamp(room * 0.3, 0.9, node.open ? 2.6 : 3.2);
  const light = clamp(room * 0.45, 0.7, 2.1);
  const heavy = Math.sqrt((node.tokens ?? 0) / 1000) * 1.25;
  return Math.min(9, light + heavy * clamp(scale, 0.5, 1.1));
}

/** La longueur de son nom, à peu près, pour cadrer le graphe entier : rien quand il n'a pas la place d'en montrer un. */
export function quietLength(node: GraphNode, scale: number) {
  if ((node.kind === "folder" && node.open) || roomOf(node, scale) < ENTERS) return 12;
  const extra = node.kind === "folder" || (node.tokens ?? 0) >= 1000 ? 5 : 0;
  return 20 + (Math.min(26, node.name.length) + extra) * 5.5;
}

export interface QuietName {
  readonly index: number;
  readonly text: string;
  readonly font: string;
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
  /** Vers l'extérieur ; sinon il finit avant le nœud, quand l'écran s'arrête juste après. */
  readonly outward: boolean;
}

const touches = (a: QuietName, b: QuietName) =>
  a.from < b.to &&
  a.to > b.from &&
  Math.abs(turnTo(a.angle, b.angle)) * Math.max(a.from, b.from) < LINE_PX;

/** Les voisins du nœud `anchor` sur le même cercle, écartés autour de lui pour que chaque nom se lise. */
function around(nodes: ReadonlyArray<GraphNode>, anchor: number, scale: number, isInward = false) {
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
  // Vers le centre, les noms se resserrent : moins de voisins, plus écartés.
  const step = LINE_PX / (isInward ? Math.max(90, radius - INWARD_PX) : radius + 2 * GAP);
  const most = isInward ? LEAST_AROUND : MOST_AROUND;
  const spots = [{ index: ring[middle]!, turn: 0, angle: first.angle, far: 0 }];
  for (const side of [1, -1] as const) {
    let last = 0;
    for (let count = 1; count <= most && count < ring.length / 2; count += 1) {
      const index = ring[(middle + side * count + ring.length) % ring.length]!;
      const node = nodes[index]!;
      const own = turnTo(first.angle, node.angle) * side;
      const isNear = !isParent && count <= LEAST_AROUND && Math.abs(own) * radius < NEAR_PX;
      if (node.parent !== parent && !isNear) break;
      last = Math.max(own < 0 ? 0 : own, last + step);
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
) {
  const { centerX, centerY, scale } = screenOf(camera, size);
  const { fontFamily } = getComputedStyle(context.canvas);
  const names: QuietName[] = [];
  const starts = new Map<number, number>();
  const nameOf = (
    index: number,
    { isStrong = false, alpha = 1, gap = 0, turn = 0, isAround = false, outward = true } = {},
  ): QuietName => {
    const node = nodes[index]!;
    const { level, kind, tokens = 0 } = node;
    const isFolder = kind === "folder";
    const weight = isStrong || (isFolder && level === 1) ? 600 : 400;
    const pixels = isFolder && level === 1 ? 12 : isFolder && level === 2 ? 11 : 10.5;
    const font = `${weight} ${pixels}px ${fontFamily}`;
    const count = isFolder && !node.open ? `  ${node.count.toLocaleString("en-US")}` : "";
    const cost = kind === "file" && tokens >= 1000 ? `  ${formatTokens(tokens)}` : "";
    const own = node.radius * scale;
    const clear = quietSize(node, scale) + GAP + gap;
    // Un dossier ouvert s'arrête avant le cercle de ses fichiers ; zoomer lui rend ce qu'il perd.
    const free = isFolder && node.open ? (node.gap ?? 0) * scale * REACHED - clear : Infinity;
    let name = isFolder ? folderLabel(node.name, 60) : node.name;
    let wide = textWidth(context, font, name);
    if (wide > free && !isStrong) {
      name = withoutNumber(name);
      wide = textWidth(context, font, name);
    }
    const fitting = wide <= free ? 26 : Math.floor((name.length * free) / wide) - 1;
    const text = short(name, isStrong ? 60 : clamp(fitting, 8, 26)) + count + cost;
    const width = textWidth(context, font, text);
    const from = outward ? own + clear : own - clear - width;
    return {
      index,
      text,
      font,
      alpha,
      isStrong,
      gap: outward ? clear : -clear,
      turn,
      from,
      to: from + width,
      angle: node.angle + turn,
      isAround,
      outward,
    };
  };
  const add = (name: QuietName, isForced = false) => {
    if (!isForced && names.some((other) => touches(name, other))) return;
    names.push(name);
  };

  // La branche mise en avant, puis les voisins : ils passent devant les autres.
  let spots = anchor === -1 ? [] : around(nodes, anchor, scale);
  // Au bord de l'écran, les noms passent de l'autre côté de leur cercle.
  const middle = spots[0] && nameOf(spots[0].index, { isStrong: true });
  const isOffScreen = (radius: number, angle: number) => {
    const x = centerX + Math.cos(angle) * radius;
    const y = centerY + Math.sin(angle) * radius;
    return x < 0 || y < 0 || x > size.width || y > size.height;
  };
  const outward = !middle || middle.from < 260 || !isOffScreen(middle.to + 2 * GAP, middle.angle);
  if (!outward) spots = around(nodes, anchor, scale, true);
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
        outward,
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
    const room = roomOf(node, scale);
    // Au troisième niveau, un dossier minuscule attend le zoom : par centaines, ils cacheraient les autres.
    const isLandmark =
      node.kind === "folder" &&
      (node.level < LANDMARKS || (node.level === LANDMARKS && room > SETTLED));
    const part = clamp((room - ENTERS) / (SETTLED - ENTERS), 0, 1);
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
  return closest && awayFrom(closest) < LINE_PX * 0.6 ? closest : null;
}

const numbers = new WeakMap<ReadonlyArray<GraphNode>, ReadonlyMap<GraphNode, number>>();
const numbersOf = (nodes: ReadonlyArray<GraphNode>) => {
  let known = numbers.get(nodes);
  if (!known) numbers.set(nodes, (known = new Map(nodes.map((node, index) => [node, index]))));
  return known;
};

/** Des milliers de formes, tracées par paquets de même couleur et de même lumière. */
function createBatches(finish: (path: Path2D, color: string, alpha: number) => void) {
  const open = new Map<string, { path: Path2D; count: number; color: string; alpha: number }>();
  return {
    path: (color: string, light: number) => {
      const alpha = Math.round(light * 50) / 50;
      const key = `${alpha} ${color}`;
      let batch = open.get(key);
      if (batch?.count === AT_ONCE) {
        finish(batch.path, color, alpha);
        batch = undefined;
      }
      if (!batch) open.set(key, (batch = { path: new Path2D(), count: 0, color, alpha }));
      batch.count += 1;
      return batch.path;
    },
    end: () => {
      for (const { path, color, alpha } of open.values()) finish(path, color, alpha);
    },
  };
}

/**
 * Les nœuds qu'un voisin du même cercle, déjà dessiné, cache entièrement : de loin, des dizaines de milliers. `lone` :
 * ceux qui se montrent toujours.
 */
function findHidden(
  nodes: ReadonlyArray<GraphNode>,
  scale: number,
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
    const isAlone = quietSize(node, scale) > 1.4 || lone(index);
    if (!isAlone && isSame(lastDot[level], node)) dots[index] = 1;
    else lastDot[level] = node;
    const before = lastBranch[level];
    if (!isAlone && before?.parent === parent && isSame(before, node)) branches[index] = 1;
    else lastBranch[level] = node;
  });
  return { dots, branches };
}

/** `nodes` : ceux du dessin ou, pendant un mouvement, leurs copies en route. */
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
) {
  const { focus, has, dim, isDim, isDrawn } = lit;
  const ratio = clearCanvas(context, size);
  const screen = screenOf(camera, size);
  const { centerX, centerY, scale } = screen;
  const fileColor = createFileColor(colors, view.color, day);
  const { width, height } = size;
  const isDense = nodes.length > DENSE;
  const indexes = numbersOf(nodes);
  const hub = nodes[0] ? quietSize(nodes[0], scale) : 0;
  const at = (radius: number, angle: number): [number, number] => [
    centerX + Math.cos(angle) * radius,
    centerY + Math.sin(angle) * radius,
  ];

  /** Du bout du nom du dossier au nœud, en partant dans le sens du rayon. */
  const addBranch = (path: Path2D, node: GraphNode, parent: GraphNode) => {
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
  const hidden = findHidden(nodes, scale, (index) => index === target || isNamed.has(index));
  context.lineWidth = 0.8;
  const branches = createBatches((path, color, alpha) => {
    context.strokeStyle = color;
    context.globalAlpha = alpha;
    context.stroke(path);
  });
  nodes.forEach((node, index) => {
    const { parent, alpha = 1 } = node;
    if (!parent || alpha === 0 || hidden.branches[index]) return;
    if (has(index, TRAIL) || isOut(node, parent)) return;
    // Des milliers de traits serrés feraient un disque plein.
    const crowd = node.kind === "folder" ? 1 : clamp(roomOf(node, scale) / 5, 0.3, 1);
    const light = (node.kind === "folder" ? 0.5 : 0.26) * crowd;
    const isOff = focus !== -1 && !has(index, WITHIN);
    addBranch(
      branches.path(colors.muted, (isOff ? dim.branch * 0.9 : light) * alpha),
      node,
      parent,
    );
  });
  branches.end();
  context.strokeStyle = colors.foreground;
  context.lineWidth = 1.4;
  for (let node = nodes[focus] ?? null; node?.parent; node = node.parent) {
    const path = new Path2D();
    addBranch(path, node, node.parent);
    context.globalAlpha = node.alpha ?? 1;
    context.stroke(path);
  }

  drawEdges(context, colors, nodes, lit, screen, 0.28, (node) => quietSize(node, scale));
  drawCross(context, colors, nodes[target], screen, size);

  const dots = createBatches((path, color, alpha) => {
    context.fillStyle = color;
    context.globalAlpha = alpha;
    context.fill(path);
  });
  const rings: number[] = [];
  nodes.forEach((node, index) => {
    const { x, y, alpha = 1 } = node;
    if (hidden.dots[index]) return;
    const [left, top] = [centerX + x * scale, centerY + y * scale];
    if (alpha === 0 || left < -20 || top < -20 || left > width + 20 || top > height + 20) return;
    if (node.level === 0 || !isDrawn(node, index)) return;
    const light = (isDim(node, index) ? (isNamed.has(index) ? 0.7 : dim.node) : 1) * alpha;
    const radius = quietSize(node, scale);
    // Trop petit pour un rond, un dossier ouvert n'est plus qu'un point.
    const isRing = node.kind === "more" || (node.kind === "folder" && node.open && radius > 1.8);
    if (isRing) rings.push(index);
    if (isRing || index === target) return;
    const path = dots.path(node.kind === "file" ? fileColor(node) : colors.foreground, light);
    // Si petit, un carré se voit comme un rond, et coûte dix fois moins.
    if (radius < 1) {
      path.rect(left - radius * 0.9, top - radius * 0.9, radius * 1.8, radius * 1.8);
      return;
    }
    path.moveTo(left + radius, top);
    path.arc(left, top, radius, 0, 2 * Math.PI);
  });
  dots.end();
  context.lineWidth = 1.2;
  for (const index of target === -1 ? rings : [...rings, target]) {
    const node = nodes[index]!;
    if (node.level === 0) continue;
    const [left, top] = [centerX + node.x * scale, centerY + node.y * scale];
    const radius = quietSize(node, scale);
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
  for (const { index, turn, gap, alpha, outward } of names) {
    const node = nodes[index]!;
    if (turn === 0) continue;
    const own = node.radius * scale;
    context.globalAlpha = 0.55 * alpha;
    context.beginPath();
    const side = outward ? 1 : -1;
    context.moveTo(...at(own + side * (quietSize(node, scale) + 1), node.angle));
    context.lineTo(...at(own + gap - 3 * side, node.angle + turn));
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
        color: isLoud ? colors.foreground : colors.muted,
        halo: colors.background,
        alpha: name.alpha * (node.alpha ?? 1),
        radius: node.radius * scale + name.gap,
        angle: node.angle + name.turn,
        outward: name.outward,
      };
    }),
  );
  // Les tokens d'un fichier ne sont connus que pour aujourd'hui : dans le passé, pas de total.
  if (nodes[0]) drawCenter(context, colors, nodes[0], scale, day < today() ? 0 : nodes[0].tokens);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function drawCenter(
  context: CanvasRenderingContext2D,
  colors: Colors,
  node: GraphNode,
  scale: number,
  tokens = 0,
) {
  const { fontFamily } = getComputedStyle(context.canvas);
  const write = (text: string, top: number, font: string, color: string) => {
    context.font = `${font} ${fontFamily}`;
    context.fillStyle = color;
    context.strokeText(text, 0, top);
    context.fillText(text, 0, top);
  };
  context.globalAlpha = node.alpha ?? 1;
  context.textAlign = "center";
  context.textBaseline = "middle";
  // Jusqu'au premier cercle, de chaque côté.
  const longest = Math.max(6, Math.floor(((node.gap ?? 0) * scale) / 3));
  const isLong = node.name.length > longest;
  const name = short(isLong ? withoutNumber(node.name) : node.name, longest);
  context.strokeStyle = colors.background;
  context.lineWidth = 4;
  context.lineJoin = "round";
  write(name, tokens > 0 ? -6 : 0, "600 13px", colors.foreground);
  if (tokens > 0) write(`${formatTokens(tokens)} tokens`, 9, "400 10px", colors.muted);
  context.textAlign = "start";
}
