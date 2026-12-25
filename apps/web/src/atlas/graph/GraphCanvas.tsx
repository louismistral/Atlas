// [Atlas] A35 : dessine le graphe et traduit les gestes : glisser, molette, clic, double-clic.
import { graphOpensOutside } from "@t3tools/contracts";
import { type MouseEvent, type PointerEvent, useLayoutEffect, useRef, useState } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { observeResize } from "../../lib/observeResize";
import { readLocalApi } from "../../localApi";
import { clampScale, fitCamera, type GraphCamera, keepInPlace, zoomCamera } from "./camera";
import type { GraphFamily } from "./families";
import { type GraphFilters, type GraphNode, isElsewhere } from "./graph";
import {
  expandGraphFolder,
  type GraphPane,
  setGraphCamera,
  useGraphCamera,
  useGraphView,
} from "./graphStore";
import { linkSide } from "./links";
import type { GraphEdge } from "./simulation";

const HIT_SLOP = 10;
const EDGES_AT_ONCE = 200;
// Laisse au double-clic le temps d'arriver avant que l'aperçu ne décale le graphe sous le curseur.
const DOUBLE_CLICK_MS = 250;
/** Le zoom rejoint ce que demande la molette : les deux tiers du chemin en ce temps. */
const ZOOM_MS = 70;
/** Ce qui n'est pas lié au nœud mis en avant : quand on le survole, et plus doucement tant qu'il est sélectionné. */
const HOVERED = { node: 0.2, branch: 0.1, link: 0.12 };
const SELECTED = { node: 0.5, branch: 0.2, link: 0.25 };

/** Couleurs lues sur des éléments cachés : le canvas ne comprend pas les variables du thème. */
const COLOR_CLASSES = {
  background: "text-background",
  foreground: "text-foreground",
  muted: "text-muted-foreground",
  border: "text-border",
  blue: "text-[#257de0] dark:text-[#338ced]",
  orange: "text-[#f47230] dark:text-[#e76624]",
  green: "text-[#00b894] dark:text-[#00a888]",
  link: "text-[#7c3aed] dark:text-[#a78bfa]",
} as const;
type Colors = Record<keyof typeof COLOR_CLASSES, string>;
/** Mêmes formes que `SWATCHES`, dans la barre flottante. */
const MARKS: Record<
  GraphFamily,
  { color: keyof Colors; shape: "circle" | "square" | "triangle"; hollow?: true }
> = {
  notes: { color: "blue", shape: "circle" },
  documents: { color: "blue", shape: "circle", hollow: true },
  design: { color: "orange", shape: "circle" },
  assets: { color: "green", shape: "circle" },
  code: { color: "muted", shape: "square" },
  data: { color: "muted", shape: "square", hollow: true },
  system: { color: "muted", shape: "triangle" },
  other: { color: "muted", shape: "circle", hollow: true },
};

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

function draw(
  canvas: HTMLCanvasElement,
  colors: Colors,
  nodes: ReadonlyArray<GraphNode>,
  edges: ReadonlyArray<GraphEdge>,
  { mode, direction }: Pick<GraphFilters, "mode" | "direction">,
  camera: GraphCamera,
  size: { width: number; height: number },
  hovered: GraphNode | null,
  selected: string | null,
) {
  const context = canvas.getContext("2d");
  const view = canvas.ownerDocument.defaultView;
  if (!context || !view) return;
  const { width, height } = size;
  const { scale } = camera;
  const ratio = view.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const centerX = width / 2 - camera.x * scale;
  const centerY = height / 2 - camera.y * scale;
  const circle = (x: number, y: number, radius: number) => {
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
  };

  const byLinks = mode === "links";
  context.strokeStyle = colors.border;
  for (const radius of new Set(byLinks ? [] : nodes.map((node) => node.radius))) {
    if (radius === 0) continue;
    circle(centerX, centerY, radius * scale);
    context.stroke();
  }

  const target = nodes.find((node) => isAt(node, selected));
  const focus = hovered ?? target ?? null;
  const dim = hovered ? HOVERED : SELECTED;
  const trail = new Set<GraphNode>();
  for (let node = focus; node; node = node.parent) trail.add(node);
  const watched = focus === null ? -1 : nodes.indexOf(focus);
  const near = new Set<GraphNode>();
  const reached = new Set<GraphNode>();
  const strong: GraphEdge[] = [];
  const faint: GraphEdge[] = [];
  for (const edge of edges) {
    const side = linkSide(edge, watched);
    (side ? strong : faint).push(edge);
    if (side) near.add(nodes[side.other]!);
    reached.add(nodes[edge.from]!).add(nodes[edge.to]!);
  }
  // Un dossier survolé garde tout ce qu'il contient. Un parent vient toujours avant ses enfants.
  const within = new Set<GraphNode | null>(focus && [focus]);
  for (const node of nodes) if (node.parent && within.has(node.parent)) within.add(node);
  /** Un nœud mis en avant efface ceux qui ne lui sont pas liés ; suivre un sens, ceux qu'on n'atteint pas. */
  const isDim = (node: GraphNode) =>
    focus
      ? !trail.has(node) && !near.has(node) && !within.has(node)
      : byLinks && direction !== "both" && edges.length > 0 && node.level > 0 && !reached.has(node);

  for (const node of nodes) {
    const { parent } = node;
    if (!parent) continue;
    const lit = trail.has(node);
    const middle = ((parent.radius + node.radius) / 2) * scale;
    const bend = (angle: number): [number, number] => [
      centerX + Math.cos(angle) * middle,
      centerY + Math.sin(angle) * middle,
    ];
    context.strokeStyle = lit ? colors.foreground : colors.muted;
    context.globalAlpha = lit ? 1 : focus && !within.has(node) ? dim.branch : 0.32;
    context.lineWidth = lit ? 1.6 : 1;
    context.beginPath();
    context.moveTo(centerX + parent.x * scale, centerY + parent.y * scale);
    const end: [number, number] = [centerX + node.x * scale, centerY + node.y * scale];
    if (parent.level === 0) context.lineTo(...end);
    else context.bezierCurveTo(...bend(parent.angle), ...bend(node.angle), ...end);
    context.stroke();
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
  context.globalAlpha = focus ? dim.link : 0.45;
  // Par paquets : un seul tracé de milliers de traits coûte bien plus cher.
  for (let start = 0; start < faint.length; start += EDGES_AT_ONCE)
    drawEdges(faint.slice(start, start + EDGES_AT_ONCE), scale > 0.55 && !hovered);
  context.lineWidth = 1.5;
  context.globalAlpha = 0.95;
  drawEdges(strong, true);

  if (target) {
    const x = centerX + target.x * scale;
    const y = centerY + target.y * scale;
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

  const fontFamily = view.getComputedStyle(canvas).fontFamily;
  const onScreen: Array<{ node: GraphNode; x: number; y: number; radius: number }> = [];
  for (const node of nodes) {
    const x = centerX + node.x * scale;
    const y = centerY + node.y * scale;
    if (x < -60 || y < -20 || x > width + 60 || y > height + 20) continue;
    const radius = nodeSize(node, scale);
    onScreen.push({ node, x, y, radius });
    context.globalAlpha = isDim(node) ? dim.node : 1;
    if (node === target) {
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
      continue;
    }
    if (node.kind === "file") {
      const { color, shape, hollow } = MARKS[node.family ?? "other"];
      const elsewhere = isElsewhere(node.path);
      if (shape === "circle") circle(x, y, radius);
      else {
        context.beginPath();
        if (shape === "square")
          context.rect(x - radius * 0.85, y - radius * 0.85, radius * 1.7, radius * 1.7);
        else {
          context.moveTo(x, y - radius * 1.1);
          context.lineTo(x + radius * 1.1, y + radius * 0.9);
          context.lineTo(x - radius * 1.1, y + radius * 0.9);
          context.closePath();
        }
      }
      context.fillStyle = hollow || elsewhere ? colors.background : colors[color];
      context.fill();
      if (hollow || elsewhere) {
        context.strokeStyle = colors[color];
        context.lineWidth = 1.4;
        context.setLineDash(elsewhere ? [2.5, 2] : []);
        context.stroke();
        context.setLineDash([]);
      }
      continue;
    }
    circle(x, y, radius);
    context.fillStyle = node.kind === "more" || node.open ? colors.background : colors.foreground;
    context.fill();
    context.strokeStyle = node.kind === "more" ? colors.muted : colors.foreground;
    context.lineWidth = 1.6;
    context.setLineDash(node.kind === "more" ? [3, 2] : []);
    context.stroke();
    context.setLineDash([]);
  }

  // Les noms qui se chevaucheraient attendent le zoom ; la branche survolée et les dossiers passent d'abord.
  const rank = ({ node }: { node: GraphNode }): number => {
    if (trail.has(node) || node === target) return node.level;
    if (isDim(node)) return 1000 + node.level - (node.degree ?? 0);
    if (byLinks) return node.level === 0 ? 1 : (near.has(node) ? 100 : 200) - (node.degree ?? 0);
    return (node.kind === "file" ? 200 : 100) + node.level;
  };
  const fontSize = Math.max(10, Math.min(13, 11 * scale));
  const taken: Array<[number, number, number, number]> = [];
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.lineWidth = 3.5;
  context.strokeStyle = colors.background;
  // De loin, un grand graphe de liens ne nomme que ses fichiers les plus liés ; zoomer montre les autres.
  const isNamed = ({ node }: { node: GraphNode }) =>
    !byLinks || scale > 0.5 || (node.degree ?? 0) >= 4 / scale || rank({ node }) < 100;
  const named = onScreen.filter(isNamed).toSorted((a, b) => rank(a) - rank(b));
  for (const { node, x, y, radius } of named) {
    const lit = trail.has(node);
    const longest = lit || node.level === 0 ? 60 : 26;
    const name = node.name.length > longest ? `${node.name.slice(0, longest - 1)}…` : node.name;
    const label =
      node.kind === "folder" && !node.open
        ? `${name} · ${node.count.toLocaleString("en-US")}`
        : name;
    context.font = `${node.level > 0 && node.kind !== "folder" ? 400 : 600} ${node.level === 0 ? 13 : fontSize}px ${fontFamily}`;
    const textWidth = context.measureText(label).width;
    const centered = byLinks || node.level === 0;
    const left = centered
      ? x - textWidth / 2
      : Math.cos(node.angle) < -0.05
        ? x - radius - 5 - textWidth
        : x + radius + 5;
    const top = centered ? y + radius + 11 : y;
    const box: [number, number, number, number] = [
      left - 2,
      top - fontSize / 2 - 1,
      left + textWidth + 2,
      top + fontSize / 2 + 1,
    ];
    if (
      !lit &&
      taken.some(
        (other) => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1],
      )
    )
      continue;
    taken.push(box);
    context.globalAlpha = isDim(node) ? dim.node : 1;
    context.strokeText(label, left, top);
    context.fillStyle =
      node.kind === "file" && node.level > 0 && !lit && !near.has(node)
        ? colors.muted
        : colors.foreground;
    context.fillText(label, left, top);
  }
}

export function GraphCanvas(props: {
  readonly pane: GraphPane;
  readonly nodes: ReadonlyArray<GraphNode>;
  readonly edges: ReadonlyArray<GraphEdge>;
  readonly selected: string | null;
  /** Clic sur un fichier, un dossier ou une page Notion ; null : dans le vide. */
  readonly onSelect: (node: GraphNode | null) => void;
  readonly onOpenOutside: (path: string) => void;
  /** Double-clic sur un dossier : il devient le centre ; `""`, le centre lui-même : on remonte. */
  readonly onCenter: (path: string) => void;
  readonly onAddToChat: (node: GraphNode) => void;
}) {
  const { pane, nodes, edges, selected } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colorsRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; camera: GraphCamera; moved: boolean } | null>(null);
  /** Le zoom demandé, tant qu'il n'est pas atteint. */
  const zooming = useRef<{ scale: number; at: { x: number; y: number }; time: number } | null>(
    null,
  );
  const dragged = useRef(false);
  const click = useRef<{
    node: GraphNode;
    timer?: ReturnType<typeof setTimeout>;
  } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hovered, setHovered] = useState<string | null>(null);
  const view = useGraphView(pane);
  const saved = useGraphCamera(pane);
  const camera = saved ?? fitCamera(nodes, size);
  const drawn = useRef(camera);
  const setCamera = (next: GraphCamera) => setGraphCamera(pane, next);
  const focusIndex = hovered === null ? -1 : nodes.findIndex((node) => keyOf(node) === hovered);
  const focus = nodes[focusIndex] ?? null;
  const sides = focus ? edges.flatMap((edge) => linkSide(edge, focusIndex) ?? []) : [];
  const count = (side: "link" | "backlink") => sides.filter((entry) => entry[side]).length;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dessine dans le canvas à chaque rendu, thème compris
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const swatches = colorsRef.current;
    if (!canvas || !swatches || size.width === 0) return;
    const { getComputedStyle } = canvas.ownerDocument.defaultView!;
    const colors = Object.fromEntries(
      Object.keys(COLOR_CLASSES).map((name, index) => [
        name,
        getComputedStyle(swatches.children[index]!).color,
      ]),
    ) as Colors;
    drawn.current = camera;
    draw(canvas, colors, nodes, edges, view, camera, size, focus, selected);
  });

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
    if (!goal) return;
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
    for (const node of nodes) {
      const distance =
        Math.hypot((node.x - camera.x) * camera.scale - x, (node.y - camera.y) * camera.scale - y) -
        nodeSize(node, camera.scale);
      if (distance < closest) {
        closest = distance;
        found = node;
      }
    }
    return found;
  };

  const onWheel = useRef<(event: WheelEvent) => void>(() => undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- écoute la molette sans mode passif : React ne peut pas bloquer le défilement
  useLayoutEffect(() => {
    onWheel.current = (event) => {
      event.preventDefault();
      zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), offset(event));
    };
  });
  const listenToWheel = (canvas: HTMLCanvasElement | null) => {
    canvasRef.current = canvas;
    if (!canvas) return;
    const listener = (event: WheelEvent) => onWheel.current(event);
    canvas.addEventListener("wheel", listener, { passive: false });
    return () => {
      zooming.current = null;
      canvas.removeEventListener("wheel", listener);
    };
  };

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
  const onClick = (event: { clientX: number; clientY: number; detail: number }) => {
    if (dragged.current) return;
    // Des clics qui s'enchaînent se comptent 1, 2, 3, 4 : chaque nombre pair finit un double-clic.
    if (event.detail % 2 === 0) {
      const last = click.current;
      click.current = null;
      clearTimeout(last?.timer);
      if (last?.node.kind === "folder") props.onCenter(last.node.path);
      else if (last?.node.kind === "file" && graphOpensOutside(last.node.name))
        props.onOpenOutside(last.node.path);
      return;
    }
    const node = nodeAt(event);
    click.current = null;
    if (!node) {
      props.onSelect(null);
    } else if (node.kind === "more") {
      expandGraphFolder(pane, node.parent!, selected);
    } else {
      const hasDoubleClick =
        node.kind === "folder" || (node.kind === "file" && graphOpensOutside(node.name));
      const timer = setTimeout(() => props.onSelect(node), hasDoubleClick ? DOUBLE_CLICK_MS : 0);
      click.current = { node, timer };
    }
  };
  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault();
    const node = nodeAt(event);
    if (!node || node.kind === "more") return;
    // La lettre du raccourci vient d'A26 : la première du libellé.
    void readLocalApi()
      ?.contextMenu.show(
        [{ id: "add-to-chat", label: "Add to chat" }],
        { x: event.clientX, y: event.clientY },
        contextMenuSourceOf(event),
      )
      .then((clicked) => {
        if (clicked !== null) props.onAddToChat(node);
      });
  };

  return (
    <div ref={measure} className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
      <div ref={colorsRef} hidden>
        {Object.entries(COLOR_CLASSES).map(([name, className]) => (
          <span key={name} className={className} />
        ))}
      </div>
      <canvas
        ref={listenToWheel}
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
        onClick={onClick}
        onContextMenu={onContextMenu}
      />
      {focus ? (
        <div className="pointer-events-none absolute bottom-15 left-2 max-w-[calc(100%-1rem)] truncate @5xl:bottom-2 @5xl:max-w-[calc(50%-9rem)] rounded-md border border-border/60 bg-popover px-2 py-1 text-xs text-popover-foreground">
          {(focus.kind === "notion" ? "" : focus.path) || focus.name}
          <span className="text-muted-foreground">
            {focus.kind === "folder" || focus.kind === "more"
              ? ` · ${focus.count.toLocaleString("en-US")} files`
              : null}
            {sides.length > 0
              ? [
                  view.direction === "backlinks" ? "" : ` · ${count("link")} links`,
                  view.direction === "links" ? "" : ` · ${count("backlink")} backlinks`,
                ].join("")
              : null}
          </span>
        </div>
      ) : null}
    </div>
  );
}
