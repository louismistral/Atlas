// [Atlas] A35 : By folder est une roue. Un cercle par niveau, de A à Z depuis midi comme une montre. Zoomer écarte les
// cercles jusqu'à `gap` pixels, puis seulement les voisins d'un même cercle ; en route, la roue tourne pour que ce
// qu'on vise se lise à plat, du côté le plus proche. Logique pure ; tous les points de l'écran partent de son milieu.
import { fitRound, type GraphCamera } from "./camera";
import type { GraphNode } from "./graph";
import { keyOf, type Size } from "./picture";

const TAU = 2 * Math.PI;
const NOON = -Math.PI / 2;
/** De chaque côté de ce que contient un dossier, la part de son angle laissée vide. */
const MARGIN = 0.03;
/** La place d'un fichier sur son cercle, en pixels, quand zoomer davantage n'apprend plus rien. */
const ENOUGH = 36;
/** Le zoom, en doublements, au bout duquel tout est à plat. */
const FLAT_AFTER = 2.6;
/** Glisser remet à plat : les deux tiers du chemin en autant de pixels. */
const FLAT_DRAG = 40;
/** Plus près du centre, tourner la roue ne va pas plus vite. */
const KNOB = 40;

export const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, value));
const smooth = (part: number) => {
  const at = clamp(part, 0, 1);
  return at * at * (3 - 2 * at);
};
/** Le même angle, de -π à π. */
export const wrap = (angle: number) => {
  const turn = angle % TAU;
  return turn > Math.PI ? turn - TAU : turn < -Math.PI ? turn + TAU : turn;
};

interface Point {
  readonly x: number;
  readonly y: number;
}
/** L'arbre rangé sur la roue, sans zoom : `angle` et `span` de chaque nœud, les cercles en unités. */
export interface Dial {
  readonly nodes: ReadonlyArray<GraphNode>;
  /** L'écart de chaque cercle avec le précédent, et sa distance au centre. */
  readonly weights: ReadonlyArray<number>;
  readonly at: ReadonlyArray<number>;
  /** Par nœud, le numéro du premier nœud qu'il ne contient pas. */
  readonly ends: ReadonlyArray<number>;
}
/** Le cadrage de la roue. `x`, `y` : ce qui est au milieu du panneau, en pixels depuis le centre de la roue. */
export interface DialView extends GraphCamera {
  /** Ce que la roue a tourné. */
  readonly turn: number;
  /** Le cercle autour duquel les autres se resserrent quand l'écart est atteint. */
  readonly ring: number;
  readonly gap: number;
  /** Quand l'arbre de ce dossier change, ce nœud garde sa place à l'écran. `radius` : son cercle, en pixels. */
  readonly held?: {
    readonly folder: string;
    readonly index: number;
    readonly key: string;
    readonly angle: number;
    readonly radius: number;
  };
}
export const isDialView = (camera: GraphCamera | null): camera is DialView =>
  camera !== null && "turn" in camera;
/**
 * `nodes` : ceux de `buildGraph`, un parent juste avant ce qu'il contient. `even` : de 0, un angle selon le nombre de
 * fichiers, à 1, le même pour tous.
 */
export function placeDial(nodes: ReadonlyArray<GraphNode>, even: number): Dial {
  const parents: number[] = [];
  const last: number[] = [];
  const counts = [0, 0];
  nodes.forEach(({ level }, index) => {
    parents.push(level === 0 ? -1 : last[level - 1]!);
    last[level] = index;
    counts[level] = (counts[level] ?? 0) + 1;
  });
  const ends = nodes.map((_, index) => index + 1);
  const leaves = nodes.map(() => 0);
  const shares = nodes.map(() => 0);
  /** Par dossier, la somme des parts de ses enfants. */
  const sums = nodes.map(() => 0);
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    leaves[index] ||= 1;
    shares[index] = leaves[index]! ** (1 - even);
    const parent = parents[index]!;
    if (parent === -1) continue;
    ends[parent] = Math.max(ends[parent]!, ends[index]!);
    leaves[parent]! += leaves[index]!;
    sums[parent]! += shares[index]!;
  }

  // Un cercle qui porte peu de nœuds prend moins de place tant qu'on voit tout ; les deux premiers servent à se repérer.
  const most = Math.max(...counts);
  const weights = counts.map((count, level) =>
    level === 0
      ? 0
      : level === 1
        ? 0.75
        : level === 2
          ? 1.45
          : clamp((count / most) ** 0.35, 0.3, 1) * 0.82 ** (level - 3),
  );
  const at: number[] = [];
  for (const weight of weights) at.push((at.at(-1) ?? 0) + weight);

  const placed: GraphNode[] = [];
  /** Où commence le prochain enfant de chaque dossier. */
  const next: number[] = [];
  nodes.forEach((node, index) => {
    const { level } = node;
    const parent = placed[parents[index]!] ?? null;
    let [start, span] = [NOON, TAU];
    if (parent) {
      const from = parents[index]!;
      const room = parent.span! * (parent.level === 0 ? 1 : 1 - 2 * MARGIN);
      start = next[from]!;
      span = (room * shares[index]!) / sums[from]!;
      next[from] = start + span;
    }
    const angle = start + span / 2;
    const radius = at[level]!;
    next.push(start + (level === 0 ? 0 : span * MARGIN));
    placed.push({
      ...node,
      parent,
      angle,
      span,
      gap: weights[level + 1] ?? 1,
      radius,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    });
  });
  return { nodes: placed, weights, at, ends };
}

/** La valeur au niveau `level`, entre deux cercles ou au-delà du dernier. */
function along(list: ReadonlyArray<number>, level: number) {
  const from = clamp(Math.floor(level), 0, list.length - 2);
  return list[from]! + (level - from) * (list[from + 1]! - list[from]!);
}
/** Le niveau où elle vaut `value`. */
function levelOf(list: ReadonlyArray<number>, value: number) {
  let from = 0;
  while (from < list.length - 2 && list[from + 1]! <= value) from += 1;
  return from + (value - list[from]!) / (list[from + 1]! - list[from]! || 1);
}
/** Les cercles les uns contre les autres : chacun suit le zoom, puis s'arrête à l'écart choisi. */
function boundsOf({ weights }: Dial, scale: number, gap: number) {
  const bounds: number[] = [];
  for (const weight of weights) bounds.push((bounds.at(-1) ?? 0) + Math.min(gap, weight * scale));
  return bounds;
}
/** Où sont les cercles. Le zoom que leur écart ne prend pas creuse le milieu : les voisins s'écartent, pas les niveaux. */
export function circlesOf(dial: Dial, { scale, gap, ring }: DialView) {
  const bounds = boundsOf(dial, scale, gap);
  const hole = Math.max(0, scale * along(dial.at, ring) - along(bounds, ring));
  return {
    hole,
    radiusAt: (level: number) => hole + along(bounds, level),
    levelAt: (radius: number) => levelOf(bounds, radius - hole),
  };
}

/** Toute la roue. `nameOf` : la longueur d'un nom en pixels, comme dans `fitRound`. */
export function wholeDial(
  dial: Dial,
  size: Size,
  gap: number,
  nameOf: (node: GraphNode, scale: number) => number,
): DialView {
  const camera = fitRound(dial.nodes, size, nameOf, gap / Math.max(...dial.weights));
  return { x: 0, y: camera.y * camera.scale, scale: camera.scale, turn: 0, ring: 0, gap };
}

/** Ce qui est sous `point` : son cercle, avec sa virgule, et son angle, à l'écran et dans l'arbre. */
export function spotAt(dial: Dial, view: DialView, point: Point) {
  const [x, y] = [point.x + view.x, point.y + view.y];
  const radius = Math.hypot(x, y);
  const side = Math.atan2(y, x);
  return { radius, side, angle: side - view.turn, level: circlesOf(dial, view).levelAt(radius) };
}
/** Le même cadrage, déplacé pour que ce niveau et cet angle de l'arbre tombent sur `point`. */
function pin(dial: Dial, view: DialView, level: number, angle: number, point: Point): DialView {
  const radius = circlesOf(dial, view).radiusAt(level);
  const side = angle + view.turn;
  return { ...view, x: Math.cos(side) * radius - point.x, y: Math.sin(side) * radius - point.y };
}

/** De combien tourner pour que cet angle de l'écran soit à plat, sans jamais faire demi-tour. */
const toFlat = (side: number) => wrap((Math.cos(side) < 0 ? Math.PI : 0) - side);
/** De 0, tout le graphe à l'écran, à 1, où ce qu'on vise est à plat. */
const flatness = (view: DialView, whole: DialView) =>
  smooth(Math.log2(Math.max(1, view.scale / whole.scale)) / FLAT_AFTER);

function rescale(dial: Dial, view: DialView, scale: number, gap: number, point: Point) {
  const { radius, level, angle, side } = spotAt(dial, view, point);
  const bounds = boundsOf(dial, scale, gap);
  const hole = (radius * scale) / view.scale - along(bounds, level);
  const holes = bounds.map((bound, index) => scale * dial.at[index]! - bound);
  const ring = hole <= 0 ? 0 : clamp(levelOf(holes, hole), 0, holes.length - 1);
  return { view: { ...view, scale, gap, ring }, level, angle, side };
}
/** Zoome ; ce qui est sous `point` y reste. */
export function zoomDial(
  dial: Dial,
  view: DialView,
  whole: DialView,
  scale: number,
  point: Point,
): DialView {
  // Autour du centre il n'y a rien à lire : on zoome sur le premier cercle, dans cette direction, sans tourner.
  const first = circlesOf(dial, view).radiusAt(1);
  const [x, y] = [point.x + view.x, point.y + view.y];
  const away = Math.hypot(x, y);
  const aimed =
    away >= first
      ? point
      : { x: (x / (away || 1)) * first - view.x, y: (y / (away || 1)) * first - view.y };
  const next = rescale(dial, view, scale, view.gap, aimed);
  const [before, after] = [flatness(view, whole), flatness(next.view, whole)];
  let { turn } = view;
  if (scale < view.scale) {
    // S'éloigner ramène midi en haut.
    if (before > 0) turn = (wrap(turn) * after) / before;
  } else if (away >= first) {
    const due = before < 1 ? (after - before) / (1 - before) : 0;
    const more = before * (1 - (view.scale / scale) ** 1.5);
    turn += toFlat(next.side) * Math.max(due, more);
  }
  return pin(dial, { ...next.view, turn }, next.level, next.angle, aimed);
}
/** Change l'écart des cercles ; ce qui est sous `point` y reste. */
export function spaceDial(dial: Dial, view: DialView, gap: number, point: Point): DialView {
  const next = rescale(dial, view, view.scale, gap, point);
  return pin(dial, next.view, next.level, next.angle, point);
}

/** Dans le premier cercle : glisser y tourne la roue. */
export const isInHub = (dial: Dial, view: DialView, point: Point) =>
  Math.hypot(point.x + view.x, point.y + view.y) < circlesOf(dial, view).radiusAt(1);
/** Tourne la roue autour de son centre, comme un bouton. */
export function turnDial(view: DialView, from: Point, to: Point): DialView {
  const [x, y] = [from.x + view.x, from.y + view.y];
  const away = Math.max(1, Math.hypot(x, y));
  const slide = (x * (to.y - from.y) - y * (to.x - from.x)) / away;
  return { ...view, turn: view.turn + slide / Math.max(KNOB, away) };
}
/** Glisse la roue : ce qu'on tient reste sous le curseur, et se remet à plat en route. */
export function dragDial(
  view: DialView,
  whole: DialView,
  from: Point,
  to: Point,
  { height }: Size,
): DialView {
  const x = view.x + from.x - to.x;
  const y = view.y + from.y - to.y;
  const [heldX, heldY] = [to.x + x, to.y + y];
  const away = Math.hypot(heldX, heldY) || 1;
  const side = Math.atan2(heldY, heldX);
  // Le centre revient à mi-hauteur : c'est le milieu de l'écran qui est à plat.
  const rise = Math.asin(clamp((to.y + whole.y) / away, -1, 1));
  const goal = Math.cos(side) < 0 ? Math.PI - rise : rise;
  const part =
    flatness(view, whole) *
    (1 - Math.exp(-Math.hypot(to.x - from.x, to.y - from.y) / FLAT_DRAG)) *
    Math.min(1, away / (height / 2));
  const by = wrap(goal - side) * part;
  return {
    ...view,
    turn: view.turn + by,
    x: Math.cos(side + by) * away - to.x,
    y: Math.sin(side + by) * away - to.y,
  };
}

/** Le nœud le plus profond à cet angle, ou le plus proche ; pas plus loin que `deepest` cercles. */
function nodeToward({ nodes, ends }: Dial, angle: number, deepest = Infinity) {
  const from = NOON + ((((angle - NOON) % TAU) + TAU) % TAU);
  let found = 0;
  while (ends[found]! > found + 1 && nodes[found]!.level < deepest) {
    let [best, away] = [found + 1, Infinity];
    for (let child = found + 1; child < ends[found]! && away > 0; child = ends[child]!) {
      const { angle: middle, span } = nodes[child]!;
      const distance = Math.max(0, Math.abs(from - middle) - span! / 2);
      if (distance < away) [best, away] = [child, distance];
    }
    found = best;
  }
  return found;
}
/**
 * Le plus fort zoom utile sous `point` : le fichier dans cette direction a toute sa place, et les cercles leur écart. Un
 * fichier trop profond pour l'écran ne compte pas : zoomer pour lui viderait ce qu'on regarde. Toujours assez pour finir
 * à plat.
 */
export function mostScale(
  dial: Dial,
  view: DialView,
  whole: DialView,
  point: Point,
  { width }: Size,
) {
  const { angle, side, level: from } = spotAt(dial, view, point);
  const reach = width / 2 - Math.sign(Math.cos(side)) * point.x;
  const deepest = Math.max(1, Math.floor(from + reach / view.gap));
  const { span, level } = dial.nodes[nodeToward(dial, angle, deepest)]!;
  const seen = Math.max(1, level);
  return Math.max(
    whole.scale * 2 ** FLAT_AFTER,
    ENOUGH / (span! * dial.at[seen]!),
    view.gap / dial.weights[Math.min(seen, 3)]!,
  );
}

/** Retient le nœud au milieu du panneau, ou `node` : si l'arbre change, il y reste. */
export function holdDial(dial: Dial, view: DialView, folder: string, node?: GraphNode): DialView {
  const { angle, level } = spotAt(dial, view, { x: 0, y: 0 });
  const index = node
    ? dial.nodes.indexOf(node)
    : nodeToward(dial, angle, Math.max(1, Math.round(level)));
  const held = dial.nodes[index]!;
  const radius = circlesOf(dial, view).radiusAt(held.level);
  return { ...view, held: { folder, index, key: keyOf(held), angle: held.angle, radius } };
}
/** Le cadrage gardé, pour l'arbre et l'écart d'aujourd'hui. */
export function carryDial(dial: Dial, saved: DialView, gap: number): DialView {
  const { held } = saved;
  const isHeld = (entry: GraphNode | undefined) =>
    entry !== undefined && keyOf(entry) === held?.key;
  // Presque toujours le même arbre : sa place n'a pas changé.
  const same = dial.nodes[held?.index ?? 0];
  const node = isHeld(same) ? same : dial.nodes.find(isHeld);
  let view = saved;
  if (held && node) {
    const side = held.angle + saved.turn;
    const moved = circlesOf(dial, saved).radiusAt(node.level) - held.radius;
    view = {
      ...saved,
      turn: saved.turn + held.angle - node.angle,
      x: saved.x + Math.cos(side) * moved,
      y: saved.y + Math.sin(side) * moved,
    };
  }
  return gap === saved.gap ? view : spaceDial(dial, view, gap, { x: 0, y: 0 });
}

/**
 * Le cadrage d'un dossier : chacun de ses fichiers se lit ; s'il y en a trop pour l'écran, il commence au premier. Un
 * dossier fermé, parmi ses voisins. Null : la roue entière. `level` et `angle` : ce qui sera au milieu. `lineAt` : la
 * hauteur d'une ligne à ce zoom.
 */
export function frameDial(
  dial: Dial,
  view: DialView,
  whole: DialView,
  index: number,
  { width, height }: Size,
  lineAt: (scale: number) => number,
) {
  const aimed = dial.nodes[index]!;
  const isClosed = dial.ends[index] === index + 1;
  const from = isClosed && aimed.parent ? dial.nodes.indexOf(aimed.parent) : index;
  const folder = dial.nodes[from]!;
  const inside: GraphNode[] = [];
  for (let child = from + 1; child < dial.ends[from]!; child = dial.ends[child]!)
    inside.push(dial.nodes[child]!);
  if (aimed.level === 0 || inside.length === 0) return null;
  const level = folder.level + 1;
  const span = folder.span!;
  const least = Math.min(...inside.map((node) => node.span!));
  const room = height * 0.74;
  let { scale } = whole;
  let { angle } = aimed;
  // La taille d'une ligne dépend du zoom, et le zoom de la taille d'une ligne.
  for (let step = 0; step < 12; step += 1) {
    const need = Math.min(span / least, inside.length * 1.6) * lineAt(scale);
    const tall = need > room ? need : Math.min(room, need * 1.7);
    scale = Math.max(whole.scale, tall / span / dial.at[level]!);
    angle =
      need > room && !isClosed ? folder.angle - span / 2 + (span * room) / 2 / tall : aimed.angle;
  }
  const turn = view.turn + toFlat(angle + view.turn);
  const middle = { x: Math.cos(angle + turn) * width * 0.04, y: -whole.y };
  const framed = pin(dial, { ...view, scale, ring: level, turn }, level, angle, middle);
  return { view: framed, level, angle };
}

/** D'un cadrage à l'autre ; ce niveau et cet angle avancent tout droit à l'écran. */
export function betweenDials(
  dial: Dial,
  from: DialView,
  to: DialView,
  part: number,
  level: number,
  angle: number,
  whole: DialView,
): DialView {
  if (part >= 1) return to;
  const mix = (a: number, b: number) => a + (b - a) * part;
  const spot = (view: DialView) => {
    const radius = circlesOf(dial, view).radiusAt(level);
    const side = angle + view.turn;
    return { x: Math.cos(side) * radius - view.x, y: Math.sin(side) * radius - view.y };
  };
  const [start, end] = [spot(from), spot(to)];
  // Vu en entier, un graphe n'a pas de cercle préféré : il prend celui de l'autre bout.
  const isWhole = ({ scale }: DialView) => scale < whole.scale * 1.3;
  const view = {
    ...to,
    scale: from.scale * (to.scale / from.scale) ** part,
    ring: mix(isWhole(from) ? to.ring : from.ring, isWhole(to) ? from.ring : to.ring),
    turn: from.turn + wrap(to.turn - from.turn) * part,
  };
  return pin(dial, view, level, angle, { x: mix(start.x, end.x), y: mix(start.y, end.y) });
}

type Copy = { -readonly [Key in keyof GraphNode]: GraphNode[Key] };
const projections = new WeakMap<Dial, Copy[]>();
/** Un nœud trop près du bord ne montrerait pas son nom. */
const EDGE = 12;
/** La barre flottante couvre le bas. */
const BOTTOM = 42;

/** Les angles d'un cercle qui sont à l'écran, depuis `middle` ; null : aucun. */
function seenOf(
  radius: number,
  middle: number,
  [low, high]: readonly [number, number],
  isOnScreen: (x: number, y: number) => boolean,
) {
  const isSeen = (turn: number) =>
    isOnScreen(Math.cos(middle + turn) * radius, Math.sin(middle + turn) * radius);
  const from = [0, 0.15, -0.15, 0.3, -0.3, 0.45, -0.45, 0.6, -0.6, 0.8, -0.8]
    .map((part) => (part < 0 ? -part * low : part * high))
    .find(isSeen);
  if (from === undefined) return null;
  const edgeToward = (end: number) => {
    let [inside, outside] = [from, end];
    for (let step = 0; step < 24; step += 1) {
      const half = (inside + outside) / 2;
      if (isSeen(half)) inside = half;
      else outside = half;
    }
    return inside;
  };
  return [edgeToward(low), edgeToward(high)] as const;
}
/** Ce que l'écran voit de la roue quand son centre est dehors : une direction, et les angles de part et d'autre. */
export function sectorOf(view: DialView, { width, height }: Size) {
  const [left, top] = [view.x - width / 2, view.y - height / 2];
  const away = Math.hypot(clamp(0, left, left + width), clamp(0, top, top + height));
  if (away === 0) return null;
  const middle = Math.atan2(view.y, view.x);
  const turns = [left, left + width].flatMap((x) =>
    [top, top + height].map((y) => wrap(Math.atan2(y, x) - middle)),
  );
  return { away, middle, range: [Math.min(...turns), Math.max(...turns)] as const };
}

/**
 * Les nœuds de la roue à ce cadrage, en pixels depuis son centre : toujours les mêmes copies, remises en place.
 * `past` : les nœuds à une date passée ; un fichier y sort de son dossier.
 */
export function projectDial(
  dial: Dial,
  view: DialView,
  size: Size,
  past?: ReadonlyArray<GraphNode>,
): ReadonlyArray<GraphNode> {
  let copies = projections.get(dial);
  if (!copies) {
    const fresh = dial.nodes.map((node): Copy => ({ ...node }));
    dial.ends.forEach((end, index) => {
      for (let child = index + 1; child < end; child = dial.ends[child]!)
        fresh[child]!.parent = fresh[index]!;
    });
    projections.set(dial, (copies = fresh));
  }
  const { hole, radiusAt } = circlesOf(dial, view);
  const radii = dial.at.map((_, level) => radiusAt(level));
  radii.push(radiusAt(dial.at.length));
  const sector = sectorOf(view, size);
  const stick = clamp(((sector?.away ?? 0) - 30) / 160, 0, 1);
  const [left, top] = [view.x - size.width / 2, view.y - size.height / 2];
  const seen =
    sector && stick > 0
      ? radii.map((radius) =>
          seenOf(
            radius + 40,
            sector.middle,
            sector.range,
            (x, y) =>
              x > left + EDGE &&
              y > top + EDGE &&
              x < left + size.width - EDGE &&
              y < top + size.height - BOTTOM,
          ),
        )
      : [];
  dial.nodes.forEach((node, index) => {
    const copy = copies[index]!;
    const { level, open, kind } = node;
    const own = node.span!;
    let radius = level === 0 ? (hole > 4 ? hole + 34 : 0) : radii[level]!;
    let angle = node.angle + view.turn;
    let span = own;
    const part = seen[level];
    if (part && sector && open && kind === "folder" && level > 0) {
      // Le nom d'un dossier ouvert reste au milieu de ce qu'on voit de ses fichiers.
      const from = wrap(angle - sector.middle);
      let [low, high] = [0, 0];
      for (const start of [from, from - TAU, from + TAU]) {
        const [a, b] = [Math.max(start - own / 2, part[0]), Math.min(start + own / 2, part[1])];
        if (b - a > high - low) [low, high] = [a, b];
      }
      if (high > low) {
        angle = sector.middle + from + wrap((low + high) / 2 - from) * stick;
        if (stick === 1) span = Math.min(own, high - low + 30 / radius);
      }
    }
    const then = past?.[index] ?? node;
    const alpha = then.alpha ?? 1;
    copy.count = then.count;
    copy.name = then.name;
    if (alpha < 1 && copy.parent) {
      const before = radii[level - 1]!;
      radius = before + (radius - before) * alpha;
      angle = copy.parent.angle + wrap(angle - copy.parent.angle) * alpha;
    }
    copy.alpha = alpha;
    copy.leaving = alpha < 1;
    copy.angle = angle;
    copy.span = span;
    copy.radius = radius;
    copy.gap = radii[level + 1]! - radii[level]!;
    copy.x = level === 0 ? 0 : Math.cos(angle) * radius;
    copy.y = level === 0 ? 0 : Math.sin(angle) * radius;
  });
  return copies;
}
