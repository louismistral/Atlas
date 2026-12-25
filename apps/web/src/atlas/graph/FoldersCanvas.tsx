// [Atlas] A35 : le graphe rangé par dossiers. Quand un réglage déplace les nœuds, ils glissent à leur nouvelle place.
import { type ComponentProps, useLayoutEffect, useRef, useState } from "react";

import { buildGraph, type GraphNode } from "./graph";
import { GraphCanvas } from "./GraphCanvas";
import { expandedInside, useGraphView } from "./graphStore";
import { folderEdges, type GraphData } from "./links";
import { NothingHere } from "./LinksCanvas";

const GLIDE_MS = 200;
const keyOf = ({ kind, path }: GraphNode) => `${kind}:${path}`;

/** `part` : de 0, les places de départ, à 1, les nouvelles. */
function between(
  nodes: ReadonlyArray<GraphNode>,
  starts: ReadonlyArray<{ readonly x: number; readonly y: number }>,
  part: number,
) {
  const moved = new Map<GraphNode, GraphNode>();
  return nodes.map((node, index) => {
    const start = starts[index]!;
    const x = start.x + (node.x - start.x) * part;
    const y = start.y + (node.y - start.y) * part;
    const next = {
      ...node,
      x,
      y,
      angle: Math.atan2(y, x),
      radius: Math.hypot(x, y),
      parent: node.parent && (moved.get(node.parent) ?? node.parent),
    };
    moved.set(node, next);
    return next;
  });
}

function useGliding(nodes: ReadonlyArray<GraphNode>) {
  const [glide, setGlide] = useState({ to: nodes, nodes });
  const last = useRef(nodes);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- une animation : chaque image rapproche les nœuds de leur place
  useLayoutEffect(() => {
    const before = new Map(last.current.map((node) => [keyOf(node), node]));
    // Un nœud qui apparaît part de son dossier.
    const startOf = (node: GraphNode): GraphNode =>
      before.get(keyOf(node)) ?? (node.parent ? startOf(node.parent) : node);
    const starts = nodes.map(startOf);
    const show = (next: ReadonlyArray<GraphNode>) => {
      last.current = next;
      setGlide({ to: nodes, nodes: next });
    };
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      nodes.every(({ x, y }, index) => starts[index]!.x === x && starts[index]!.y === y)
    ) {
      show(nodes);
      return;
    }
    const begin = performance.now();
    let frame = 0;
    const move = (time: number) => {
      const part = Math.min(1, Math.max(0, time - begin) / GLIDE_MS);
      show(part === 1 ? nodes : between(nodes, starts, 1 - (1 - part) ** 3));
      if (part < 1) frame = requestAnimationFrame(move);
    };
    move(begin);
    return () => cancelAnimationFrame(frame);
  }, [nodes]);
  return glide.to === nodes ? glide.nodes : nodes;
}

export function FoldersCanvas({
  data,
  ...props
}: { readonly data: GraphData } & Omit<ComponentProps<typeof GraphCanvas>, "nodes" | "edges">) {
  const { pane, selected } = props;
  const view = useGraphView(pane);
  const expanded = expandedInside(pane.folder, view.expanded);
  const nodes = buildGraph(data.tree, view, { selected, expanded });
  const edges = view.showLinks ? folderEdges(data, nodes, view) : [];
  return (
    <>
      <GraphCanvas {...props} nodes={useGliding(nodes)} edges={edges} />
      {nodes.length === 1 ? (
        <NothingHere>
          {data.files.size === 0
            ? "This folder is empty. Choose another project at the top left."
            : "No file here for these filters."}
        </NothingHere>
      ) : null}
    </>
  );
}
