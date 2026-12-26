// [Atlas] A35 : les styles de l'espace en mouvement, hors de React : caméra, temps, gestes, noms. Un fichier garde son
// point d'un style ou d'un dossier à l'autre : il y glisse. À l'arrêt, rien ne se redessine.
import { observeResize } from "../../../lib/observeResize";
import { coast } from "../../globe/motion";
import {
  betweenCameras,
  clampScale,
  fitReach,
  type GraphCamera,
  keepInPlace,
  zoomCamera,
} from "../camera";
import { type Colors, rgbOf } from "../colors";
import { GRAPH_FAMILIES } from "../families";
import { addRings, drawRings } from "../GraphCanvas";
import { fullPath, type GraphFilters, type GraphNode } from "../graph";
import { useGraphCameras } from "../graphStore";
import { linkSide } from "../links";
import { createTaken, textWidth } from "../names";
import { countUntil, timeOf, today, useGraphTimes } from "../time";
import {
  clamp,
  createStrokes,
  grainOf,
  type SpaceLook,
  type SpaceName,
  STROKE,
  type Vec,
} from "./space";
import { createSpacePainter, EPOCH, KIND, project, type SpaceColors, turnOf } from "./spacePainter";

/** Du milieu au bord d'un style, en unités du graphe. */
const REACH = 400;
/** Le temps que les points mettent à rejoindre leur place dans un autre style, ou dans un autre dossier. */
const STYLE_MS = 1100;
const FOLDER_MS = 520;
/** Le zoom rejoint ce que demande la molette : les deux tiers du chemin en ce temps. */
const ZOOM_MS = 70;
/** Le calcul d'une toile à chaque image, le reste du temps va au dessin. */
const SETTLE_MS = 8;
const HIT_SLOP = 9;
const STEEPEST = 1.5;
const NAME_PX = 11.5;
/** Ce qui n'est pas mis en avant, comme dans les autres graphes. */
const HOVERED_DIM = 0.25;
const SELECTED_DIM = 0.5;
const LIT = 1.6;
/** La mise en avant vient et part en ce temps : passer sur mille points ne clignote pas. */
const FOCUS_MS = 90;
const DELAYS = 0.618_033_988_7;

export type SpaceEngine = NonNullable<ReturnType<typeof createSpaceEngine>>;
type View = Required<GraphCamera>;
interface Shown {
  readonly look: SpaceLook;
  readonly style: string;
  /** Les points du style, puis ceux de l'ancien qui s'effacent. */
  readonly keys: ReadonlyArray<string>;
  readonly names: ReadonlyArray<SpaceName>;
  /** Les numéros des points, du premier né au dernier, et leurs naissances. */
  readonly byBirth: Uint32Array;
  readonly births: ReadonlyArray<number>;
}
const keyOf = ({ kind, path }: GraphNode, folder: string) =>
  kind === "notion" ? path : fullPath(folder, path);

/** Null si la carte graphique ne sait pas faire. `onRestored` : elle a redémarré, il faut un moteur neuf. */
export function createSpaceEngine(
  host: HTMLElement,
  id: string,
  onHover: (node: GraphNode | null, point: number) => void,
  onRestored: () => void,
) {
  const { ownerDocument } = host;
  const canvas = ownerDocument.createElement("canvas");
  canvas.className = "absolute inset-0 size-full touch-none";
  canvas.setAttribute("role", "img");
  canvas.setAttribute(
    "aria-label",
    "Graph of the folder: drag to turn it, scroll to zoom. The Files panel lists the same files.",
  );
  const painter = createSpacePainter(canvas);
  if (painter === null) return null;
  const over = ownerDocument.createElement("canvas");
  over.className = "pointer-events-none absolute inset-0 size-full";
  const pen = over.getContext("2d")!;
  host.append(canvas, over);

  const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const stop = new AbortController();
  const { signal } = stop;
  let shown: Shown | null = null;
  let css: Colors | null = null;
  let colors: SpaceColors | null = null;
  let isByAge = false;
  let fontFamily = "sans-serif";
  let size = { width: 0, height: 0 };

  let from = new Float32Array();
  let to = new Float32Array();
  let kind = new Float32Array();
  let move = { start: 0, length: 1, part: 1 };
  let isSettling = false;
  let day = Infinity;
  let isPast = false;

  let selected: string | null = null;
  let hovered: { readonly node: GraphNode; readonly point: number } | null = null;
  let hot: { readonly node: GraphNode; readonly point: number } | null = null;
  /** La lumière du reste et du nœud mis en avant ; à l'arrêt, `focusGoal`. */
  let focus: readonly [number, number] = [1, 1];
  let focusGoal: readonly [number, number] = focus;

  let view: View = { x: 0, y: 0, scale: 1, yaw: 0, pitch: 0 };
  /** Le cadrage choisi par Louis ; sinon il suit l'étendue du style. */
  let isFixed = false;
  let isSaving = false;
  let glide:
    | { kind: "home"; from: View; start: number; length: number }
    | { kind: "coast"; from: View; speed: readonly [number, number]; start: number }
    | { kind: "zoom"; scale: number; at: { x: number; y: number }; time: number }
    | null = null;
  let held: {
    readonly x: number;
    readonly y: number;
    readonly view: View;
    isMoved: boolean;
    trail: Array<{ readonly t: number; readonly x: number; readonly y: number }>;
  } | null = null;
  let wasDragged = false;
  let labels: Array<{
    readonly node: GraphNode;
    readonly point: number;
    readonly box: readonly [number, number, number, number];
  }> = [];
  const strikes = new Map<number, number>();
  let frame = 0;
  let last = 0;

  const wake = () => {
    if (frame === 0) frame = requestAnimationFrame(tick);
  };
  const home = (): View => ({
    ...fitReach(REACH, size, 34),
    yaw: shown?.look.home.yaw ?? 0,
    pitch: shown?.look.home.pitch ?? 0,
  });
  const goHome = (length: number) => {
    isFixed = false;
    const goal = home();
    // Par le plus court : un tour complet ramène au même point.
    const turns = Math.round((view.yaw - goal.yaw) / (2 * Math.PI)) * 2 * Math.PI;
    const start = { ...view, yaw: view.yaw - turns };
    glide = isStill ? null : { kind: "home", from: start, start: Infinity, length };
    if (isStill) view = goal;
    wake();
  };
  const save = (next: View) => {
    view = next;
    isFixed = true;
    isSaving = true;
    useGraphCameras.setState({ [id]: next });
    isSaving = false;
    wake();
  };

  /** Regardé d'ailleurs. Zoomé, le graphe tourne autour de ce qui est au milieu de l'écran, pas de son centre. */
  const turned = (start: View, yaw: number, by: number): View => {
    const pitch = clamp(by, -STEEPEST, STEEPEST);
    const rest = home();
    const [x, y] = [start.x - rest.x, rest.y - start.y];
    const from = turnOf(start.yaw, start.pitch);
    const [px, py, pz] = [0, 1, 2].map((axis) => from[axis * 3]! * x + from[axis * 3 + 1]! * y);
    const at = project(turnOf(yaw, pitch), false, px!, py!, pz!);
    return { x: rest.x + at.x, y: rest.y + at.y, scale: start.scale, yaw, pitch };
  };

  /** Où en est un point de son voyage : le même calcul que la carte graphique. */
  const placeOf = (index: number): readonly [number, number, number, number] => {
    const at = index * 4;
    const late = kind[index * KIND + 3]!;
    const time = clamp(move.part * 1.35 - late * 0.35, 0, 1);
    const t = 1 - (1 - time) ** 3;
    const on = (axis: number) => from[at + axis]! + (to[at + axis]! - from[at + axis]!) * t;
    return [on(0), on(1), on(2), on(3)];
  };
  const isBorn = (index: number) => !isPast || kind[index * KIND + 1]! + EPOCH <= day;

  const fill = ({ look }: Shown) => {
    const { spots, light, home: place } = look;
    const by = REACH / place.reach;
    for (let index = 0; index < look.points.length; index += 1) {
      for (let axis = 0; axis < 3; axis += 1)
        to[index * 4 + axis] = (spots[index * 3 + axis]! - place.center[axis]!) * by;
      to[index * 4 + 3] = light[index]!;
    }
    painter.send("to", to);
  };
  const strokesOf = ({ home: place }: SpaceLook, strokes: ReadonlyArray<number>) => {
    const by = REACH / place.reach;
    const sent = Float32Array.from(strokes);
    for (let at = 0; at < sent.length; at += STROKE) {
      for (let axis = 0; axis < 3; axis += 1) {
        sent[at + axis] = (strokes[at + axis]! - place.center[axis]!) * by;
        sent[at + 3 + axis] = (strokes[at + 3 + axis]! - place.center[axis]!) * by;
      }
      sent[at + 10] = strokes[at + 10]! - EPOCH;
    }
    return sent;
  };

  /** Allume le nœud survolé, sinon le sélectionné, et ce qui va avec. */
  const highlight = () => {
    if (!shown) return;
    const { look } = shown;
    hot = hovered;
    if (hot === null && selected !== null) {
      const plot = look.plots.get(selected);
      const point = plot ? -1 : look.points.findIndex(({ path }) => path === selected);
      const node = plot?.node ?? look.points[point];
      // Le dossier au centre est tout le graphe : le mettre en avant n'éteindrait rien.
      if (node && node.level > 0) hot = { node, point };
    }
    const { strokes, path } = createStrokes();
    const lit = new Uint8Array(to.length / 4);
    let hasOthers = false;
    if (hot !== null) {
      const { node, point } = hot;
      const plot = look.plots.get(node.kind === "folder" ? node.path : (node.parent?.path ?? ""));
      if (point === -1) {
        if (plot) lit.fill(255, plot.from, plot.from + plot.count);
        hasOthers = true;
      } else {
        lit[point] = 255;
        hasOthers = !look.isByLinks;
        if (hasOthers && plot) lit.fill(255, plot.from, plot.from + plot.own);
        const spotAt = (index: number): Vec => [
          look.spots[index * 3]!,
          look.spots[index * 3 + 1]!,
          look.spots[index * 3 + 2]!,
        ];
        for (const edge of look.edges) {
          const side = linkSide(edge, point);
          if (!side) continue;
          hasOthers = true;
          lit[side.other] = 255;
          const [a, b] = [spotAt(edge.from), spotAt(edge.to)];
          path(look.wayOf?.(a, b) ?? [a, b], "link", 0.95, { width: 1.6 });
        }
      }
    }
    // Un fichier sans lien n'éteint pas la toile autour de lui. Quand plus rien n'est mis en avant, le dernier
    // reste allumé le temps que les autres reviennent.
    focusGoal = hasOthers ? [hovered === null ? SELECTED_DIM : HOVERED_DIM, LIT] : [1, 1];
    if (hasOthers || focus[0] > 0.99) painter.send("lit", lit);
    painter.sendStrokes("hot", strokesOf(look, strokes));
    wake();
  };
  const hover = (next: typeof hovered) => {
    if (next?.node === hovered?.node) return;
    hovered = next;
    if (held === null) canvas.style.cursor = next === null ? "" : "pointer";
    onHover(next?.node ?? null, next?.point ?? -1);
    highlight();
  };

  /** Suit la règle du temps ; `appeared` : les fichiers nés depuis la dernière image d'une lecture. */
  const followTime = (time: number) => {
    if (!shown) return;
    const state = timeOf(id);
    const next = state?.day ?? Infinity;
    const before = day;
    day = next;
    isPast = next < today();
    if (next === before) return;
    if (shown.look.placeAt) {
      shown.look.placeAt(isPast ? next : Infinity);
      fill(shown);
    }
    if (!state?.isPlaying || isStill || before > next) return;
    const { births, byBirth } = shown;
    addRings(
      strikes,
      [...byBirth.subarray(countUntil(births, before), countUntil(births, next))],
      time,
    );
  };

  const show = (look: SpaceLook, style: string, folder: string) => {
    const isNewStyle = shown?.style !== style;
    const time = performance.now();
    const keys = look.points.map((node) => keyOf(node, folder));
    const known = new Map(keys.map((key, index) => [key, index]));
    const count = keys.length;
    // Là où chaque fichier est à l'écran ; ceux que le nouveau style n'a pas s'y effacent.
    const starts = new Map<number, ReturnType<typeof placeOf>>();
    const leaving: Array<{ key: string; at: ReturnType<typeof placeOf>; kind: Float32Array }> = [];
    if (shown && !isStill)
      for (const [index, key] of shown.keys.entries()) {
        const at = placeOf(index);
        const now = known.get(key);
        if (now !== undefined) starts.set(now, at);
        else if (at[3] > 0.02 && isBorn(index))
          leaving.push({ key, at, kind: kind.slice(index * KIND, (index + 1) * KIND) });
      }
    const total = count + leaving.length;
    from = new Float32Array(total * 4);
    to = new Float32Array(total * 4);
    kind = new Float32Array(total * KIND);
    const now = today();
    look.points.forEach(({ born = 0, family }, index) => {
      const rank = GRAPH_FAMILIES.findIndex((entry) => entry.id === (family ?? "other"));
      kind.set(
        [look.size[index]!, Math.min(born, now) - EPOCH, rank, (index * DELAYS) % 1],
        index * KIND,
      );
    });
    leaving.forEach(({ at, kind: own }, index) => {
      const place = count + index;
      kind.set(own, place * KIND);
      from.set(at, place * 4);
      to.set([at[0], at[1], at[2], 0], place * 4);
    });
    const byBirth = Uint32Array.from(keys.keys()).sort(
      (a, b) => (look.points[a]!.born ?? 0) - (look.points[b]!.born ?? 0),
    );
    const isFirst = shown === null;
    shown = {
      look,
      style,
      keys: [...keys, ...leaving.map(({ key }) => key)],
      names: look.names.toSorted((a, b) => b.weight - a.weight),
      byBirth,
      births: Array.from(byBirth, (index) => look.points[index]!.born ?? 0),
    };
    day = NaN;
    followTime(time);
    fill(shown);
    for (let index = 0; index < count; index += 1) {
      const start = starts.get(index);
      if (start) from.set(start, index * 4);
      else from.set([to[index * 4]!, to[index * 4 + 1]!, to[index * 4 + 2]!, 0], index * 4);
    }
    painter.send("from", from);
    painter.send("kind", kind);
    painter.sendStrokes("strokes", strokesOf(look, look.strokes));
    const { center, reach } = look.home;
    painter.setSolid(look.solid, [...center, REACH / reach]);
    move = {
      start: Infinity,
      length: isNewStyle ? STYLE_MS : FOLDER_MS,
      part: isStill ? 1 : 0,
    };
    isSettling = look.settle !== undefined;
    strikes.clear();
    hovered = null;
    onHover(null, -1);
    highlight();
    const saved = useGraphCameras.getState()[id];
    if (saved?.yaw !== undefined && saved.pitch !== undefined) {
      if (isFirst) view = { ...saved, yaw: saved.yaw, pitch: saved.pitch };
      isFixed = true;
    } else if (isFirst) view = home();
    else goHome(move.length);
    wake();
  };

  const advance = (time: number) => {
    if (!shown) return false;
    // Un voyage part de la première image, pas du calcul qui la précède.
    if (move.start === Infinity) move = { ...move, start: time };
    if (glide?.kind === "home" && glide.start === Infinity) glide = { ...glide, start: time };
    const elapsed = Math.min(64, time - last);
    last = time;
    const left = isStill ? 0 : Math.exp(-elapsed / FOCUS_MS);
    const isFocused = Math.abs(focus[0] - focusGoal[0]) + Math.abs(focus[1] - focusGoal[1]) < 0.01;
    focus = isFocused
      ? focusGoal
      : [
          focusGoal[0] + (focus[0] - focusGoal[0]) * left,
          focusGoal[1] + (focus[1] - focusGoal[1]) * left,
        ];
    if (move.part < 1) move = { ...move, part: clamp((time - move.start) / move.length, 0, 1) };
    if (isSettling) {
      const strokes = shown.look.settle!(performance.now() + SETTLE_MS);
      isSettling = strokes !== null;
      if (strokes) {
        fill(shown);
        painter.sendStrokes("strokes", strokesOf(shown.look, strokes));
        if (hot && hot.point !== -1) highlight();
      }
    }
    followTime(time);
    if (glide?.kind === "home") {
      const part = clamp((time - glide.start) / glide.length, 0, 1);
      const eased = part * part * (3 - 2 * part);
      const goal = home();
      view = {
        ...betweenCameras(glide.from, goal, eased),
        yaw: glide.from.yaw + (goal.yaw - glide.from.yaw) * eased,
        pitch: glide.from.pitch + (goal.pitch - glide.from.pitch) * eased,
      };
      if (part === 1) glide = null;
    } else if (glide?.kind === "coast") {
      const { speed, start } = glide;
      const [yaw, pitch] = speed.map((along) => coast(along, time - start));
      save(turned(glide.from, glide.from.yaw + yaw!.angle, glide.from.pitch + pitch!.angle));
      if (yaw!.done && pitch!.done) glide = null;
    } else if (glide?.kind === "zoom") {
      const left = Math.log(glide.scale / view.scale);
      const isDone = Math.abs(left) < 0.002;
      const part = 1 - Math.exp(Math.min(0, glide.time - time) / ZOOM_MS);
      const scale = isDone ? glide.scale : view.scale * Math.exp(left * part);
      save({ ...view, ...zoomCamera(view, scale, glide.at) });
      glide = isDone ? null : { ...glide, time };
    }
    return move.part < 1 || isSettling || glide !== null || strikes.size > 0 || !isFocused;
  };

  const paint = (time: number) => {
    if (!shown || !colors || !css || size.width === 0) return;
    const { look, names } = shown;
    const { width, height } = size;
    const turn = turnOf(view.yaw, view.pitch);
    const zoom = view.scale / fitReach(REACH, size, 34).scale;
    // Au début d'une lecture, les premiers fichiers sont plus gros ; ils laissent la place aux suivants.
    const grain = grainOf(look.points.length);
    const grown = isPast ? Math.sqrt(grain * grainOf(countUntil(shown.births, day))) : grain;
    const dot = clamp(1.75 * zoom ** 0.55, 1.2, 7) * grown;
    const middle = [-view.x * view.scale, -view.y * view.scale] as const;
    const now = today();
    painter.draw({
      width,
      height,
      scale: view.scale,
      middle,
      turn,
      isFlat: look.isFlat,
      colors,
      part: move.part,
      dot,
      day: Math.min(day, now),
      isPast,
      isByAge,
      focus,
    });

    const ratio = window.devicePixelRatio || 1;
    const [wide, tall] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (over.width !== wide) over.width = wide;
    if (over.height !== tall) over.height = tall;
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    const onScreen = (x: number, y: number, z: number) => {
      const at = project(turn, look.isFlat, x, y, z);
      return {
        x: width / 2 + middle[0] + at.x * view.scale,
        y: height / 2 + middle[1] + at.y * view.scale,
        z: at.z,
      };
    };
    const pointAt = (index: number) => {
      const [x, y, z] = placeOf(index);
      return onScreen(x, y, z);
    };
    const { center, reach } = look.home;
    const by = REACH / reach;

    if (hot && hot.point !== -1 && isBorn(hot.point)) {
      const { x, y } = pointAt(hot.point);
      pen.beginPath();
      pen.arc(x, y, 3 + (look.size[hot.point]! * dot) / 2, 0, 2 * Math.PI);
      pen.strokeStyle = css.foreground;
      pen.lineWidth = 1.5;
      pen.stroke();
    }
    drawRings(pen, css.accent, strikes, time, (index) => {
      const { x, y } = pointAt(index);
      return [x, y];
    });

    labels = [];
    const taken = createTaken(NAME_PX * 1.4);
    const fade = clamp(move.part * 2.5 - 1.5, 0, 1);
    pen.textBaseline = "middle";
    pen.lineJoin = "round";
    pen.lineWidth = 3.5;
    pen.strokeStyle = css.background;
    const write = ({ node, point, text, isStrong, side, at }: SpaceName, isForced: boolean) => {
      if (point !== undefined && !isForced && !isBorn(point)) return;
      // Un dossier arrive avec son premier fichier.
      if (isPast && node?.kind === "folder" && node.level > 0)
        if (look.plots.get(node.path)!.born > day) return;
      const spot =
        point === undefined
          ? onScreen((at[0] - center[0]) * by, (at[1] - center[1]) * by, (at[2] - center[2]) * by)
          : pointAt(point);
      const isRoot = node?.level === 0;
      // Derrière la surface, un nom se lirait à travers.
      if (!isForced && !isRoot && look.solid && spot.z < -REACH * 0.12) return;
      const top = spot.y + (point === undefined ? 0 : 9 + (look.size[point]! * dot) / 2);
      if (spot.x < -80 || top < -10 || spot.x > width + 80 || top > height + 10) return;
      const font = `${isStrong || isForced ? 600 : 400} ${isRoot ? 13 : NAME_PX}px ${fontFamily}`;
      const long = textWidth(pen, font, text);
      const left =
        side === "center" ? spot.x - long / 2 : side === "left" ? spot.x - long - 8 : spot.x + 8;
      const half = NAME_PX * 0.65;
      const box = [left - 3, top - half, left + long + 3, top + half] as const;
      if (!isForced && taken.overlaps(box)) return;
      taken.add(box);
      const depth = look.isFlat || isRoot ? 1 : clamp(0.92 + (spot.z / REACH) * 0.75, 0.12, 1);
      const isHot = hot !== null && node === hot.node;
      const isOff = hot !== null && !isHot && !isRoot && node !== null;
      pen.font = font;
      pen.globalAlpha = (isForced || isHot ? 1 : depth * (isOff ? 0.4 : 1)) * fade;
      pen.strokeText(text, left, top);
      pen.fillStyle = isStrong || isHot || isForced ? css!.foreground : css!.muted;
      pen.fillText(text, left, top);
      if (node !== null) labels.push({ node, point: point ?? -1, box });
    };
    if (hot && hot.point !== -1)
      write(
        {
          node: hot.node,
          at: [0, 0, 0],
          point: hot.point,
          text: hot.node.name,
          weight: 0,
          isStrong: true,
          side: "center",
        },
        true,
      );
    for (const name of names)
      if ((name.zoom ?? 0) <= zoom && (name.point === undefined || name.point !== hot?.point))
        write(name, false);
    pen.globalAlpha = 1;
  };
  function tick(time: number) {
    frame = 0;
    const isBusy = advance(time);
    paint(time);
    if (isBusy) wake();
  }

  /** Le nœud sous le curseur : un nom d'abord, sinon le point le plus proche, devant plutôt que derrière. */
  const find = (event: { clientX: number; clientY: number }): typeof hovered => {
    if (!shown) return null;
    const { look } = shown;
    const box = canvas.getBoundingClientRect();
    const [x, y] = [event.clientX - box.left, event.clientY - box.top];
    for (const { node, point, box: b } of labels)
      if (x > b[0] && x < b[2] && y > b[1] && y < b[3]) return { node, point };
    const turn = turnOf(view.yaw, view.pitch);
    const [toX, toY] = [
      (x - size.width / 2) / view.scale + view.x,
      (y - size.height / 2) / view.scale + view.y,
    ];
    let found = -1;
    let closest = HIT_SLOP;
    for (let index = 0; index < look.points.length; index += 1) {
      if (!isBorn(index)) continue;
      const at = index * 4;
      const spot = project(turn, look.isFlat, to[at]!, to[at + 1]!, to[at + 2]!);
      const far = Math.hypot(spot.x - toX, spot.y - toY) * view.scale;
      if (far >= HIT_SLOP) continue;
      const score = far - clamp(spot.z / 40, -7, 7);
      if (score < closest) {
        closest = score;
        found = index;
      }
    }
    return found === -1 ? null : { node: look.points[found]!, point: found };
  };

  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      // Attrapé en route : le geste part de ce qui est à l'écran.
      if (glide?.kind === "home") save(view);
      glide = null;
      const { clientX: x, clientY: y } = event;
      held = { x, y, view, isMoved: false, trail: [{ t: event.timeStamp, x, y }] };
    },
    { signal },
  );
  canvas.addEventListener(
    "pointermove",
    (event) => {
      if (!held || !shown) return hover(find(event));
      const [x, y] = [event.clientX - held.x, event.clientY - held.y];
      if (!held.isMoved && Math.hypot(x, y) < 4) return;
      if (!held.isMoved) {
        held.isMoved = true;
        hover(null);
        canvas.style.cursor = "grabbing";
      }
      held.trail = [
        ...held.trail.slice(-6),
        { t: event.timeStamp, x: event.clientX, y: event.clientY },
      ];
      const start = held.view;
      if (shown.look.isFlat)
        return save({ ...start, x: start.x - x / start.scale, y: start.y - y / start.scale });
      const by = turnPerPixel();
      save(turned(start, start.yaw + x * by, start.pitch + y * by));
    },
    { signal },
  );
  /** Ce qui est devant, sous le doigt, le suit. */
  const turnPerPixel = () => Math.min(0.008, 1 / (REACH * 1.2 * view.scale));
  const release = () => {
    const last = held;
    held = null;
    wasDragged = last?.isMoved === true;
    canvas.style.cursor = hovered === null ? "" : "pointer";
    if (!last?.isMoved || isStill || shown?.look.isFlat) return;
    const recent = last.trail.filter(({ t }) => performance.now() - t < 90);
    const [a, b] = [recent[0], recent.at(-1)];
    if (!a || !b || b.t - a.t < 8) return;
    const by = turnPerPixel() / (b.t - a.t);
    const speed = [(b.x - a.x) * by, (b.y - a.y) * by] as const;
    glide = { kind: "coast", from: view, speed, start: performance.now() };
    wake();
  };
  canvas.addEventListener("pointerup", release, { signal });
  canvas.addEventListener("pointercancel", () => (held = null), { signal });
  canvas.addEventListener("pointerleave", () => hover(null), { signal });
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const box = canvas.getBoundingClientRect();
      const at = {
        x: event.clientX - box.left - size.width / 2,
        y: event.clientY - box.top - size.height / 2,
      };
      hover(null);
      const last = glide?.kind === "zoom" ? glide : null;
      const by = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
      const scale = clampScale((last?.scale ?? view.scale) * by);
      if (isStill) return save({ ...view, ...zoomCamera(view, scale, at) });
      glide = { kind: "zoom", scale, at, time: last?.time ?? performance.now() };
      wake();
    },
    { signal, passive: false },
  );
  canvas.addEventListener("webglcontextlost", (event) => event.preventDefault(), { signal });
  canvas.addEventListener("webglcontextrestored", onRestored, { signal });

  const stopTimes = useGraphTimes.subscribe(wake);
  const stopCameras = useGraphCameras.subscribe((cameras) => {
    if (!isSaving && isFixed && !cameras[id]) goHome(FOLDER_MS);
  });
  const stopSize = observeResize(host, () => {
    const next = { width: host.clientWidth, height: host.clientHeight };
    if (next.width === 0 || (next.width === size.width && next.height === size.height)) return;
    const before = size;
    size = next;
    if (before.width === 0 || !isFixed) {
      if (glide === null && !isFixed) view = home();
    } else {
      const point = hot?.point ?? -1;
      const [x, y, z] = point === -1 ? [0, 0, 0] : [0, 1, 2].map((axis) => to[point * 4 + axis]!);
      const at = project(turnOf(view.yaw, view.pitch), shown!.look.isFlat, x!, y!, z!);
      save({ ...view, ...keepInPlace(view, before, next, point === -1 ? undefined : at) });
    }
    // Tout de suite : une image étirée se verrait.
    paint(performance.now());
  });

  return {
    show,
    /** Les couleurs du thème, et ce qu'elles disent. */
    dress: (next: Colors, by: GraphFilters["color"]) => {
      css = next;
      isByAge = by === "age";
      ({ fontFamily } = getComputedStyle(host));
      const paper = rgbOf(next.background);
      colors = {
        paper,
        tones: [next.foreground, next.muted, next.link, next.accent].map(rgbOf),
        families: GRAPH_FAMILIES.map((family) => rgbOf(next[family.id])),
        ages: next.ages.map(rgbOf),
        isDark: paper[0] + paper[1] + paper[2] < 1.5,
      };
      wake();
    },
    select: (path: string | null) => {
      selected = path;
      highlight();
    },
    nodeAt: (event: { clientX: number; clientY: number }) => find(event)?.node ?? null,
    /** Le dernier appui a tourné le graphe : ce n'est pas un clic. */
    wasDragged: () => wasDragged,
    leave: () => hover(null),
    dispose: () => {
      stop.abort();
      stopTimes();
      stopCameras();
      stopSize();
      cancelAnimationFrame(frame);
      painter.dispose();
      canvas.remove();
      over.remove();
    },
  };
}
