// [Atlas] A35 : By folder : la roue et ses gestes. La molette zoome, Maj + molette écarte les cercles, Alt + molette
// change la taille des noms ; glisser suit la roue, ou la tourne depuis son premier cercle ; un clic sur un dossier y va.
import { type PointerEvent, useLayoutEffect, useRef, useState } from "react";

import { useTheme } from "../../hooks/useTheme";
import { observeResize } from "../../lib/observeResize";
import { keepInPlace } from "./camera";
import { ColorSwatches, readColors } from "./colors";
import {
  betweenDials,
  carryDial,
  clamp,
  type Dial,
  type DialView,
  dragDial,
  frameDial,
  holdDial,
  isDialView,
  isInHub,
  mostScale,
  placeDial,
  projectDial,
  spaceDial,
  spotAt,
  turnDial,
  wholeDial,
  wrap,
  zoomDial,
} from "./dial";
import { dialStyle, drawCircles, drawMap, mapLight } from "./drawDial";
import { addRings, drawRings } from "./GraphCanvas";
import { DIAL_LIMITS, type GraphNode } from "./graph";
import {
  setGraphCamera,
  setGraphFilters,
  useGraphCamera,
  useGraphCameras,
  useGraphView,
} from "./graphStore";
import { type GraphData, linkSide } from "./links";
import { type GraphScene, moveScene, sceneOf } from "./motion";
import { type NodeActions, NodeHint, useNodeClicks } from "./nodeClicks";
import { highlight, isAt, isPassage, keyOf } from "./picture";
import { drawQuiet, placeQuietNames, quietLength, quietNameAt, type QuietNames } from "./quiet";
import type { GraphEdge } from "./simulation";
import { birthsOf, createPast, type Past, timeOf, today, useGraphTimes } from "./time";

const HIT_SLOP = 10;
/** Le temps que les nœuds mettent à rejoindre leur place, et d'un dossier central à l'autre. */
const MOVE_MS = 240;
const TRAVEL_MS = 620;
/** Le zoom rejoint ce que demande la molette : les deux tiers du chemin en ce temps. */
const ZOOM_MS = 70;
/** Aller à un dossier : un vol court, un peu plus long de loin. */
const FLIGHT_MS = 480;

interface Point {
  readonly x: number;
  readonly y: number;
}
/** Ce qui est à l'écran et, tant que les nœuds bougent, le mouvement qui y mène. */
interface Shown {
  readonly dial: Dial;
  readonly folder: string;
  readonly scene: GraphScene;
  readonly move?: {
    readonly moveTo: (part: number) => void;
    readonly start: number;
    readonly length: number;
    readonly from: Point;
  };
}
interface Flight {
  /** `keyOf` du dossier : une sélection refait l'arbre en route. */
  readonly goal: string;
  readonly from: DialView;
  readonly to: DialView;
  /** Il finit sur la roue entière. */
  readonly isHome: boolean;
  readonly level: number;
  readonly angle: number;
  readonly start: number;
  readonly length: number;
}

/** Part doucement, arrive doucement. */
const ease = (part: number) => (part < 0.5 ? 4 * part ** 3 : 1 - 4 * (1 - part) ** 3);
const isStill = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Le même arbre, relu ou recalculé : rien ne bouge. */
const isSameDial = (a: Dial, b: Dial) =>
  a.nodes.length === b.nodes.length &&
  a.nodes.every((node, index) => {
    const other = b.nodes[index]!;
    return node.angle === other.angle && node.path === other.path && node.kind === other.kind;
  });

interface Panel {
  readonly width: number;
  readonly height: number;
}
/** Toute la roue dans un panneau de cette taille. */
function wholeIn(dial: Dial, size: Panel, gap: number, text: number) {
  const style = dialStyle(text, 1);
  return wholeDial(dial, size, gap, (node, scale) => quietLength(node, scale, style));
}

interface Props extends NodeActions {
  readonly data: GraphData;
  readonly edges: ReadonlyArray<GraphEdge>;
}

/** `nodes` : ceux de `buildGraph` ; la roue leur donne une autre place. */
export function DialCanvas({
  nodes,
  ...props
}: Props & { readonly nodes: ReadonlyArray<GraphNode> }) {
  const { even } = useGraphView(props.pane);
  // Dans un composant à part : le compilateur de React recalcule une valeur avec tout ce à quoi elle est passée, donc la
  // roue à chaque image d'un zoom. Une prop, il la garde.
  return <Wheel {...props} dial={placeDial(nodes, even)} />;
}

function Wheel(props: Props & { readonly dial: Dial }) {
  // Pas de reste (`...props`) : le compilateur de React recalculerait tout, et redessinerait, à chaque rendu.
  const { dial, pane, data, edges, selected } = props;
  const { id, folder } = pane;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colorsRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Panel>({ width: 0, height: 0 });
  /** `anchor` : le nœud dont les voisins sont nommés ; passer sur leurs noms ne le change pas. */
  const [hover, setHover] = useState<{ readonly node: string; readonly anchor: string } | null>(
    null,
  );
  // Le canvas ne suit pas les couleurs du thème : il se redessine quand il change.
  const theme = useTheme();
  const view = useGraphView(pane);
  const { gap, text, color, direction, showFolders } = view;
  const { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places } = view;

  const whole = wholeIn(dial, size, gap, text);
  const kept = useGraphCamera(pane);
  // Le cadrage d'un autre style, ou d'un autre dossier central, ne vaut rien ici.
  const saved = isDialView(kept) && kept.held?.folder === folder ? kept : null;
  const camera = saved ? carryDial(dial, saved, gap) : whole;

  const drag = useRef<{ from: Point; readonly isTurning: boolean; moved: boolean } | null>(null);
  const dragged = useRef(false);
  /** Le zoom demandé, tant qu'il n'est pas atteint. */
  const zooming = useRef<{ scale: number; at: Point; time: number } | null>(null);
  const flying = useRef<Flight | null>(null);
  const frame = useRef(0);
  /** Le dernier rendu, pour ce qui avance hors de React. */
  const live = useRef({ dial, whole, camera });
  const shown = useRef<Shown | null>(null);
  /** Le milieu du panneau à la dernière image : pendant un mouvement, pas encore `camera`. */
  const middle = useRef<Point>(camera);
  const names = useRef<QuietNames | null>(null);
  /** À une date passée : les nœuds à cette date, jusqu'à ce que tous soient revenus. */
  const past = useRef<{
    readonly source: Dial;
    readonly past: Past;
    readonly strikes: Map<number, number>;
  } | null>(null);
  const isTimed = useGraphTimes((times) => times[id] !== undefined);
  const births = isTimed
    ? birthsOf(dial.nodes, edges, data.files, {
        families,
        hiddenDivisions,
        hiddenExtensions,
        onlyExtensions,
        places,
      })
    : null;

  const indexOf = (key: string | undefined) =>
    key === undefined ? -1 : dial.nodes.findIndex((node) => keyOf(node) === key);
  const hovered = indexOf(hover?.node);
  const anchor = hover?.anchor === hover?.node ? hovered : indexOf(hover?.anchor);
  const focus = dial.nodes[hovered] ?? null;
  const sides = focus ? edges.flatMap((edge) => linkSide(edge, hovered) ?? []) : [];
  const target = dial.nodes.findIndex((node) => isAt(node, selected));
  const lit = highlight({
    nodes: dial.nodes,
    edges,
    view: { mode: "folders", direction, showFolders, color },
    hovered,
    target,
  });

  /** Null : la roue entière, qui suit la taille du panneau. */
  const save = (next: DialView | null) =>
    setGraphCamera(pane, next && holdDial(live.current.dial, next, folder));
  /** Le cadrage d'aujourd'hui, même quand plusieurs gestes arrivent entre deux images. */
  const now = () => {
    const last = useGraphCameras.getState()[id] ?? null;
    if (last === kept || !isDialView(last)) return live.current.camera;
    return carryDial(live.current.dial, last, gap);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dessine dans le canvas quand l'image change, thème compris
  useLayoutEffect(() => {
    live.current = { dial, whole, camera };
    const context = canvasRef.current?.getContext("2d");
    const swatches = colorsRef.current;
    if (!context || !swatches || size.width === 0) return;
    const colors = readColors(swatches, theme);
    const style = dialStyle(text, camera.scale / whole.scale);
    if (births !== null && past.current?.source !== dial)
      past.current = { source: dial, past: createPast(dial.nodes, births), strikes: new Map() };
    let running = 0;

    const draw = (
      nodes: ReadonlyArray<GraphNode>,
      center: Point,
      day: number,
      isMoving: boolean,
      part = 1,
    ) => {
      drawQuiet(
        context,
        colors,
        nodes,
        { nodes, edges, view: { mode: "folders", direction, showFolders, color }, hovered, target },
        lit,
        names.current!,
        { ...center, scale: 1 },
        size,
        day,
        isMoving,
        style,
        () => drawCircles(context, colors, dial, { ...camera, ...center }, size, part),
      );
      drawMap(context, colors, dial, camera, whole, size);
    };
    const nameNodes = (nodes: ReadonlyArray<GraphNode>) => {
      const at = { x: camera.x, y: camera.y, scale: 1 };
      names.current = placeQuietNames(context, { nodes, target }, lit, at, size, anchor, style);
    };
    const isHeld = () =>
      zooming.current !== null || flying.current !== null || drag.current?.moved === true;

    const present = () => {
      const nodes = projectDial(dial, camera, size);
      const last = shown.current;
      if (last?.dial !== dial) {
        const scene = sceneOf(nodes, folder);
        const isSame = last?.folder === folder && isSameDial(last.dial, dial);
        const move = last && !isSame && !isStill() ? moveScene(last.scene, scene) : null;
        shown.current = move
          ? {
              dial,
              folder,
              scene: move.scene,
              move: {
                moveTo: move.moveTo,
                start: performance.now(),
                length: last?.folder === folder ? MOVE_MS : TRAVEL_MS,
                from: middle.current,
              },
            }
          : { dial, folder, scene };
      }
      nameNodes(nodes);
      const paint = (time: number) => {
        const { scene, move } = shown.current!;
        const part = move ? clamp((time - move.start) / move.length, 0, 1) : 1;
        const eased = move?.length === TRAVEL_MS ? ease(part) : 1 - (1 - part) ** 3;
        if (!move || part === 1) {
          if (move) shown.current = { dial, folder, scene: sceneOf(nodes, folder) };
          middle.current = { x: camera.x, y: camera.y };
          draw(nodes, middle.current, today(), isHeld());
          return;
        }
        move.moveTo(eased);
        const mix = (from: number, to: number) => from + (to - from) * eased;
        middle.current = { x: mix(move.from.x, camera.x), y: mix(move.from.y, camera.y) };
        draw(scene.nodes, middle.current, today(), true, eased);
        running = requestAnimationFrame(paint);
      };
      paint(performance.now());
    };

    /** Le même dessin, à la date de la règle du temps : il la suit tant qu'elle avance. */
    const presentPast = (time: number) => {
      running = 0;
      const { past: then, strikes } = past.current!;
      const state = timeOf(id);
      const appeared = then.goTo(state?.day ?? Infinity, time);
      if (state?.isPlaying && !isStill()) addRings(strikes, appeared, time);
      if (!state && !then.isMoving() && strikes.size === 0) {
        past.current = null;
        shown.current = null;
        present();
        return;
      }
      const nodes = projectDial(dial, camera, size, then.nodes);
      shown.current = { dial, folder, scene: sceneOf(nodes, folder) };
      middle.current = { x: camera.x, y: camera.y };
      nameNodes(nodes);
      const isMoving = state?.isPlaying === true || then.isMoving() || isHeld();
      draw(nodes, middle.current, Math.min(state?.day ?? Infinity, today()), isMoving);
      const [centerX, centerY] = [size.width / 2 - camera.x, size.height / 2 - camera.y];
      drawRings(context, colors.accent, strikes, time, (index) => {
        const { x, y } = nodes[index]!;
        return [centerX + x, centerY + y];
      });
      if (then.isMoving() || strikes.size > 0) running = requestAnimationFrame(presentPast);
    };

    if (past.current?.source !== dial) {
      present();
      return () => cancelAnimationFrame(running);
    }
    presentPast(performance.now());
    const stop = useGraphTimes.subscribe(() => {
      if (running === 0 && past.current) presentPast(performance.now());
    });
    return () => {
      stop();
      cancelAnimationFrame(running);
    };
  }, [
    dial,
    whole,
    camera,
    size,
    edges,
    lit,
    hovered,
    anchor,
    target,
    births,
    text,
    color,
    direction,
    showFolders,
    theme,
    folder,
    id,
    canvasRef,
    colorsRef,
    live,
    shown,
    middle,
    names,
    past,
    drag,
    zooming,
    flying,
  ]);

  /** Avance le vol ou le zoom en cours, une image à la fois. */
  const advance = (time: number) => {
    frame.current = 0;
    const { dial, whole, camera } = live.current;
    const flight = flying.current;
    const goal = zooming.current;
    if (flight) {
      const part = clamp((time - flight.start) / flight.length, 0, 1);
      if (part === 1) flying.current = null;
      const { from, to, level, angle } = flight;
      save(
        part === 1 && flight.isHome
          ? null
          : betweenDials(dial, from, to, ease(part), level, angle, whole),
      );
    } else if (goal) {
      const part = 1 - Math.exp(Math.min(0, goal.time - time) / ZOOM_MS);
      const left = Math.log(goal.scale / camera.scale);
      const isThere = Math.abs(left) < 0.003;
      const scale = isThere ? goal.scale : camera.scale * Math.exp(left * part);
      let next = zoomDial(dial, camera, whole, scale, goal.at);
      const isLeaving = goal.scale <= whole.scale && scale < whole.scale * 1.6;
      // Tout au bout, la roue revient se poser au milieu, midi en haut : elle est toujours au même endroit.
      if (isLeaving)
        next = {
          ...next,
          turn: wrap(next.turn) * (1 - part),
          x: next.x + (whole.x - next.x) * part,
          y: next.y + (whole.y - next.y) * part,
        };
      const isHome =
        isLeaving &&
        isThere &&
        Math.hypot(next.x - whole.x, next.y - whole.y) + Math.abs(next.turn) * 100 < 0.6;
      zooming.current = isHome || (isThere && !isLeaving) ? null : { ...goal, time };
      save(isHome ? null : next);
    } else if (useGraphCameras.getState()[id]) {
      // Arrêté en route par un clic : une dernière image, au net.
      save(camera);
    }
    if (flying.current || zooming.current) frame.current = requestAnimationFrame(advance);
  };
  const start = () => {
    frame.current ||= requestAnimationFrame(advance);
  };
  const halt = () => {
    zooming.current = null;
    flying.current = null;
  };

  /** Va à un dossier ; le centre ramène à la roue entière. */
  const flyTo = (goal: string, within = size) => {
    const index = indexOf(goal);
    if (index === -1) return;
    const from = now();
    const home = wholeIn(dial, within, gap, text);
    const lineAt = (scale: number) =>
      dialStyle(text, scale / home.scale).lineOf(dial.nodes[index]!) * 1.2;
    const framed = frameDial(dial, from, home, index, within, lineAt);
    const middle = spotAt(dial, from, { x: 0, y: 0 });
    const level = framed?.level ?? clamp(middle.level, 1, dial.at.length - 1);
    const to = framed?.view ?? home;
    halt();
    setHover(null);
    if (isStill()) {
      save(framed ? to : null);
      return;
    }
    flying.current = {
      goal,
      from,
      to,
      isHome: framed === null,
      level,
      angle: framed?.angle ?? middle.angle,
      start: performance.now(),
      length: FLIGHT_MS + Math.min(420, Math.abs(Math.log2(to.scale / from.scale)) * 60),
    };
    start();
  };

  const onResize = useRef<(next: Panel) => void>(setSize);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- la mesure du panneau arrive hors de React et part du dernier cadrage
  useLayoutEffect(() => {
    onResize.current = (next) => {
      if (saved && size.width > 0) {
        const seen = shown.current?.scene.nodes[target];
        const { x, y } = keepInPlace({ x: camera.x, y: camera.y, scale: 1 }, size, next, seen);
        save({ ...camera, x, y });
      }
      setSize(next);
      // Le panneau d'à côté s'est ouvert pendant le vol : le dossier se cadre dans ce qui reste.
      if (flying.current) flyTo(flying.current.goal, next);
    };
  });
  const measure = (host: HTMLDivElement | null) => {
    if (!host) return;
    return observeResize(host, () =>
      onResize.current({ width: host.clientWidth, height: host.clientHeight }),
    );
  };

  /** Position du curseur depuis le milieu du panneau. */
  const offset = (event: { clientX: number; clientY: number }): Point => {
    const box = canvasRef.current!.getBoundingClientRect();
    return {
      x: event.clientX - box.left - size.width / 2,
      y: event.clientY - box.top - size.height / 2,
    };
  };
  const onWheel = useRef<(event: WheelEvent) => void>(() => undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- la molette part du dernier cadrage
  useLayoutEffect(() => {
    onWheel.current = (event) => {
      event.preventDefault();
      const at = offset(event);
      // Avec Maj, Windows donne le mouvement en largeur.
      const by = event.deltaY || event.deltaX;
      const from = now();
      if (event.shiftKey) {
        const { min, max } = DIAL_LIMITS.gap;
        const next = clamp(Math.round(gap * Math.exp(-by * 0.0012)), min, max);
        if (saved) save(spaceDial(dial, from, next, at));
        setGraphFilters(pane, { gap: next });
        return;
      }
      if (event.altKey) {
        const { min, max } = DIAL_LIMITS.text;
        setGraphFilters(pane, { text: clamp(text - Math.sign(by) * 0.5, min, max) });
        return;
      }
      flying.current = null;
      const factor = Math.exp(-by * (event.ctrlKey ? 0.01 : 0.0015));
      const most = by > 0 ? Infinity : Math.max(from.scale, mostScale(dial, from, whole, at, size));
      const goal = zooming.current;
      const scale = clamp((goal?.scale ?? from.scale) * factor, whole.scale, most);
      if (isStill()) {
        save(scale === whole.scale ? null : zoomDial(dial, from, whole, scale, at));
        return;
      }
      if (scale === from.scale && !saved) return;
      zooming.current = { scale, at, time: goal?.time ?? performance.now() };
      start();
    };
  });
  // Une seule fois : retirée et remise à chaque image, l'écoute annulerait le zoom en cours.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- écoute la molette sans mode passif : React ne peut pas bloquer le défilement
  useLayoutEffect(() => {
    const canvas = canvasRef.current!;
    const listener = (event: WheelEvent) => onWheel.current(event);
    canvas.addEventListener("wheel", listener, { passive: false });
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      canvas.removeEventListener("wheel", listener);
    };
  }, [canvasRef, frame]);

  /** Le nom sous le curseur : de près, il est plus facile à viser que son point. */
  const nameAt = (event: { clientX: number; clientY: number }) => {
    const { x, y } = offset(event);
    return names.current && quietNameAt(names.current, x + camera.x, y + camera.y);
  };
  const nodeAt = (event: { clientX: number; clientY: number }) => {
    const name = nameAt(event);
    if (name) return dial.nodes[name.index] ?? null;
    const at = offset(event);
    const [x, y] = [at.x + camera.x, at.y + camera.y];
    const { sizeOf } = dialStyle(text, camera.scale / whole.scale);
    let found = -1;
    let closest = HIT_SLOP;
    shown.current?.scene.nodes.forEach((node, index) => {
      if (isPassage(node, showFolders) || node.alpha === 0 || node.leaving) return;
      const distance = Math.hypot(node.x - x, node.y - y) - sizeOf(node, 1);
      if (distance < closest) [closest, found] = [distance, index];
    });
    return dial.nodes[found] ?? null;
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = drag.current;
    if (!current) {
      const node = nodeAt(event);
      const isNeighbor = hover !== null && nameAt(event)?.isAround === true;
      setHover(node && { node: keyOf(node), anchor: isNeighbor ? hover.anchor : keyOf(node) });
      return;
    }
    const to = offset(event);
    const { from } = current;
    if (!current.moved && Math.hypot(to.x - from.x, to.y - from.y) < 4) return;
    current.moved = true;
    current.from = to;
    const last = now();
    save(current.isTurning ? turnDial(last, from, to) : dragDial(last, whole, from, to, size));
  };
  const { onClick, onContextMenu } = useNodeClicks(
    {
      ...props,
      onSelect: (node) => {
        if (node?.kind === "folder") flyTo(keyOf(node));
        props.onSelect(node);
      },
    },
    nodeAt,
    () => setHover(null),
  );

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
          halt();
          const from = offset(event);
          drag.current = { from, isTurning: isInHub(dial, camera, from), moved: false };
        }}
        onPointerMove={onPointerMove}
        onPointerUp={() => {
          dragged.current = drag.current?.moved === true;
          drag.current = null;
          // En mouvement, les noms sont des images : une dernière, au net.
          if (dragged.current) save(now());
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onPointerLeave={() => setHover(null)}
        onClick={(event) => {
          if (dragged.current) return;
          const node = nodeAt(event);
          // Déplier une bulle resserre ses voisins : son dossier garde sa place.
          if (node?.kind === "more" && saved)
            setGraphCamera(pane, holdDial(dial, camera, folder, node.parent!));
          onClick(event);
        }}
        onContextMenu={onContextMenu}
      />
      {focus ? (
        <NodeHint
          node={focus}
          sides={sides}
          direction={direction}
          isBesideMap={mapLight(camera, whole) > 0}
        />
      ) : null}
    </div>
  );
}
