// [Atlas] A35 : le graphe rangé par dossiers : la roue, ou un de ses dessins précédents.
import type { ComponentProps } from "react";

import { DialCanvas } from "./DialCanvas";
import { buildGraph, firstRing } from "./graph";
import { GraphCanvas } from "./GraphCanvas";
import { expandedInside, useGraphView } from "./graphStore";
import { folderEdges, type GraphData } from "./links";
import { NothingHere } from "./LinksCanvas";

export function FoldersCanvas({
  data,
  ...props
}: { readonly data: GraphData } & Omit<
  ComponentProps<typeof DialCanvas>,
  "data" | "nodes" | "edges"
>) {
  const { pane, selected } = props;
  const { look, showLinks, direction, expanded: allExpanded, ...view } = useGraphView(pane);
  const { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places } = view;
  const { depth, bundle } = view;
  // Seulement ce qui change les nœuds : écarter les cercles ne replace rien.
  const filters = { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places };
  const expanded = expandedInside(pane.folder, allExpanded);
  const nodes = buildGraph(
    data.tree,
    { ...filters, depth, bundle },
    { selected, expanded },
    look === "folders1" ? firstRing : undefined,
  );
  const edges = showLinks ? folderEdges(data, nodes, { ...filters, direction }) : [];
  const Canvas = look ? GraphCanvas : DialCanvas;
  return (
    <>
      <Canvas {...props} data={data} nodes={nodes} edges={edges} />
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
