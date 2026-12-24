// [Atlas] A35 : le graphe placé par les liens. Les points bougent jusqu'à leur place, puis plus rien ne tourne.
import { type ComponentProps, useEffect, useState } from "react";

import type { GraphNode } from "./graph";
import { GraphCanvas } from "./GraphCanvas";
import { type GraphPane, useGraphView, viewKey } from "./graphStore";
import { followLinks, type GraphData, joinEdges, linkGraph } from "./links";
import { createSimulation } from "./simulation";

/** Temps de calcul avant le premier dessin : le graphe apparaît déjà presque en place. */
const HEAD_START_MS = 250;
/** Puis à chaque image. Un petit graphe s'installe en une seconde, un très grand reste fluide. */
const STEPS_PER_FRAME = 3;
const FRAME_MS = 8;

/** Dernière place des points de chaque graphe : une relecture ou un retour ne remet pas tout à zéro. */
const places = new Map<string, ReadonlyMap<string, GraphNode>>();

function usePlacedGraph(pane: GraphPane, data: GraphData) {
  const { families, hiddenDivisions, hiddenExtensions, notion, forces } = useGraphView(pane);
  const key = viewKey(pane);
  const [placed, setPlaced] = useState<{
    nodes: ReadonlyArray<GraphNode>;
    links: ReturnType<typeof linkGraph>["links"];
    main: number;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- une animation : les forces avancent à chaque image, jusqu'à l'équilibre
  useEffect(() => {
    const graph = linkGraph(data, { families, hiddenDivisions, hiddenExtensions, notion });
    const known = places.get(key);
    const simulation = createSimulation({
      edges: graph.edges,
      pinned: graph.main,
      forces,
      start: graph.nodes.map(({ path }) => known?.get(path)),
      heat: known ? 0.4 : 1,
    });
    let frame = 0;
    const show = () => {
      const nodes = graph.nodes.map((node, index) => {
        const x = simulation.x[index]!;
        const y = simulation.y[index]!;
        return { ...node, x, y, angle: Math.atan2(y, x), radius: Math.hypot(x, y) };
      });
      places.set(key, new Map(nodes.map((node) => [node.path, node])));
      setPlaced({ nodes, links: graph.links, main: graph.main });
      if (!simulation.isCold()) frame = requestAnimationFrame(move);
    };
    const move = () => {
      const end = performance.now() + FRAME_MS;
      for (let step = 0; step < STEPS_PER_FRAME && performance.now() < end; step += 1)
        simulation.step();
      show();
    };
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const end = performance.now() + (still ? Infinity : known ? 0 : HEAD_START_MS);
    while (!simulation.isCold() && performance.now() < end) simulation.step();
    show();
    return () => cancelAnimationFrame(frame);
  }, [key, data, families, hiddenDivisions, hiddenExtensions, notion, forces]);
  return placed;
}

export function LinksCanvas({
  data,
  ...props
}: { readonly data: GraphData } & Omit<ComponentProps<typeof GraphCanvas>, "nodes" | "edges">) {
  const { direction } = useGraphView(props.pane);
  const placed = usePlacedGraph(props.pane, data);
  const edges = placed ? joinEdges(followLinks(placed.links, placed.main, direction)) : [];
  if (placed === null) return null;
  return (
    <>
      <GraphCanvas {...props} nodes={placed.nodes} edges={edges} />
      {placed.nodes.length === 0 ? (
        <NothingHere>No file here for these filters.</NothingHere>
      ) : null}
    </>
  );
}

export function NothingHere({ children }: { readonly children: string }) {
  return (
    <p className="pointer-events-none absolute inset-x-0 top-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}
