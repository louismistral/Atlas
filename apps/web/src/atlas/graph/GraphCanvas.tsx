// [Atlas] A35 : dessine le graphe et traduit les gestes : glisser, molette, clic, double-clic.
import { graphOpensOutside } from "@t3tools/contracts";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";

import { observeResize } from "../../lib/observeResize";
import type { GraphFamily } from "./families";
import type { GraphNode } from "./graph";
import {
  changeGraphFolder,
  type GraphCamera,
  type GraphPane,
  updateGraphView,
  useGraphView,
} from "./graphStore";

const HIT_SLOP = 10;
// Laisse au double-clic le temps d'arriver avant que l'aperçu ne décale le graphe sous le curseur.
const DOUBLE_CLICK_MS = 250;

/** Couleurs lues sur des éléments cachés : le canvas ne comprend pas les variables du thème. */
const COLOR_CLASSES = {
  background: "text-background",
  foreground: "text-foreground",
  muted: "text-muted-foreground",
  border: "text-border",
  blue: "text-[#257de0] dark:text-[#338ced]",
  orange: "text-[#f47230] dark:text-[#e76624]",
  green: "text-[#00b894] dark:text-[#00a888]",
} as const;
type Colors = Record<keyof typeof COLOR_CLASSES, string>;
/** Mêmes formes que `SWATCHES`, sur les boutons. */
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

const nodeSize = (node: GraphNode, scale: number) =>
  (node.kind === "file" ? 4.5 : node.kind === "more" ? 9 : node.level === 0 ? 12 : 5.5) *
  Math.max(0.55, Math.min(1.25, scale));

/** Cadre tout le graphe, avec la place des noms de part et d'autre du dernier cercle. */
function fitCamera(nodes: ReadonlyArray<GraphNode>, width: number, height: number): GraphCamera {
  const reach = nodes.reduce((max, node) => Math.max(max, node.radius), 1);
  const free = Math.min(width - 2 * Math.min(110, width * 0.2), height - 60);
  return { x: 0, y: 0, scale: Math.min(1.5, Math.max(0.03, free / 2 / reach)) };
}

function draw(
  canvas: HTMLCanvasElement,
  colors: Colors,
  nodes: ReadonlyArray<GraphNode>,
  camera: GraphCamera,
  size: { width: number; height: number },
  focus: GraphNode | null,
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

  context.strokeStyle = colors.border;
  for (const radius of new Set(nodes.map((node) => node.radius))) {
    if (radius === 0) continue;
    circle(centerX, centerY, radius * scale);
    context.stroke();
  }

  const trail = new Set<GraphNode>();
  for (let node = focus; node; node = node.parent) trail.add(node);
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
    context.globalAlpha = lit ? 1 : 0.32;
    context.lineWidth = lit ? 1.6 : 1;
    context.beginPath();
    context.moveTo(centerX + parent.x * scale, centerY + parent.y * scale);
    const end: [number, number] = [centerX + node.x * scale, centerY + node.y * scale];
    if (parent.level === 0) context.lineTo(...end);
    else context.bezierCurveTo(...bend(parent.angle), ...bend(node.angle), ...end);
    context.stroke();
  }
  context.globalAlpha = 1;

  const onScreen: Array<{ node: GraphNode; x: number; y: number; radius: number }> = [];
  for (const node of nodes) {
    const x = centerX + node.x * scale;
    const y = centerY + node.y * scale;
    if (x < -60 || y < -20 || x > width + 60 || y > height + 20) continue;
    const radius = nodeSize(node, scale);
    onScreen.push({ node, x, y, radius });
    if (node.kind === "file") {
      const { color, shape, hollow } = MARKS[node.family ?? "other"];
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
      context.fillStyle = hollow ? colors.background : colors[color];
      context.fill();
      if (hollow) {
        context.strokeStyle = colors[color];
        context.lineWidth = 1.4;
        context.stroke();
      }
      if (node.path === selected) {
        circle(x, y, radius + 3);
        context.strokeStyle = colors.foreground;
        context.lineWidth = 1.5;
        context.stroke();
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
  const rank = ({ node }: { node: GraphNode }) =>
    (trail.has(node) || node.path === selected ? 0 : node.kind === "file" ? 200 : 100) + node.level;
  const fontSize = Math.max(10, Math.min(13, 11 * scale));
  const fontFamily = view.getComputedStyle(canvas).fontFamily;
  const taken: Array<[number, number, number, number]> = [];
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.lineWidth = 3.5;
  context.strokeStyle = colors.background;
  for (const { node, x, y, radius } of onScreen.toSorted((a, b) => rank(a) - rank(b))) {
    const lit = trail.has(node);
    const longest = lit || node.level === 0 ? 60 : 26;
    const name = node.name.length > longest ? `${node.name.slice(0, longest - 1)}…` : node.name;
    const label =
      node.kind === "folder" && !node.open
        ? `${name} · ${node.count.toLocaleString("en-US")}`
        : name;
    context.font = `${node.kind === "file" ? 400 : 600} ${node.level === 0 ? 13 : fontSize}px ${fontFamily}`;
    const textWidth = context.measureText(label).width;
    const centered = node.level === 0;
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
    context.strokeText(label, left, top);
    context.fillStyle = node.kind === "file" && !lit ? colors.muted : colors.foreground;
    context.fillText(label, left, top);
  }
}

export function GraphCanvas(props: {
  readonly pane: GraphPane;
  readonly nodes: ReadonlyArray<GraphNode>;
  readonly selected: string | null;
  readonly onSelect: (path: string) => void;
  readonly onOpenOutside: (path: string) => void;
  /** Double-clic sur un dossier : il devient le centre ; `""`, le centre lui-même : on remonte. */
  readonly onCenter: (path: string) => void;
}) {
  const { pane, nodes, selected } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colorsRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; camera: GraphCamera; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const click = useRef<{
    node: GraphNode;
    timer?: ReturnType<typeof setTimeout>;
    undo?: () => void;
  } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hovered, setHovered] = useState<GraphNode | null>(null);
  const view = useGraphView(pane);
  const camera = view.camera ?? fitCamera(nodes, size.width, size.height);
  const setCamera = (next: GraphCamera) => updateGraphView(pane, { camera: next });
  const focus = hovered && nodes.includes(hovered) ? hovered : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dessine dans le canvas à chaque rendu, thème compris
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const swatches = colorsRef.current;
    if (!canvas || !swatches || size.width === 0) return;
    const view = canvas.ownerDocument.defaultView!;
    const colors = Object.fromEntries(
      Object.keys(COLOR_CLASSES).map((name, index) => [
        name,
        view.getComputedStyle(swatches.children[index]!).color,
      ]),
    ) as Colors;
    draw(canvas, colors, nodes, camera, size, focus, selected);
  });

  const measure = (host: HTMLDivElement | null) => {
    if (!host) return;
    return observeResize(host, () =>
      setSize({ width: host.clientWidth, height: host.clientHeight }),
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
  const zoom = (factor: number, at = { x: 0, y: 0 }) => {
    const scale = Math.max(0.03, Math.min(6, camera.scale * factor));
    setCamera({
      x: camera.x + at.x / camera.scale - at.x / scale,
      y: camera.y + at.y / camera.scale - at.y / scale,
      scale,
    });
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
    return () => canvas.removeEventListener("wheel", listener);
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = drag.current;
    if (!current) {
      setHovered(nodeAt(event));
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
    if (event.detail > 1) {
      const last = click.current;
      click.current = null;
      if (last?.node.kind === "folder") {
        last.undo?.();
        props.onCenter(last.node.path);
      } else if (last?.node.kind === "file" && graphOpensOutside(last.node.name)) {
        clearTimeout(last.timer);
        props.onOpenOutside(last.node.path);
      }
      return;
    }
    const node = nodeAt(event);
    click.current = node && { node };
    if (!node) return;
    if (node.kind === "file") {
      const select = () => props.onSelect(node.path);
      click.current = {
        node,
        timer: setTimeout(select, graphOpensOutside(node.name) ? DOUBLE_CLICK_MS : 0),
      };
    } else if (node.kind === "more") {
      changeGraphFolder(pane, node.parent!, camera, "expand");
    } else if (node.level > 0) {
      // Un double-clic défait ce que son premier clic a ouvert ou fermé.
      click.current = { node, undo: () => updateGraphView(pane, view) };
      changeGraphFolder(pane, node, camera, "toggle");
    }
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
      />
      {focus ? (
        <div className="pointer-events-none absolute bottom-2 left-2 max-w-[calc(100%-1rem)] truncate rounded-md border border-border/60 bg-popover px-2 py-1 text-xs text-popover-foreground">
          {focus.path || focus.name}
          {focus.kind === "file" ? null : (
            <span className="text-muted-foreground">
              {" "}
              · {focus.count.toLocaleString("en-US")} files
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}
