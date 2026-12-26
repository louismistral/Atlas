// [Atlas] A35 : le graphe rangé par dossiers.
import type { ComponentProps } from "react";

import { buildGraph } from "./graph";
import { GraphCanvas } from "./GraphCanvas";
import { expandedInside, useGraphView } from "./graphStore";
import { folderEdges, type GraphData } from "./links";
import { NothingHere } from "./LinksCanvas";

export function FoldersCanvas({
  data,
  ...props
}: { readonly data: GraphData } & Omit<
  ComponentProps<typeof GraphCanvas>,
  "data" | "nodes" | "edges"
>) {
  const { pane, selected } = props;
  const view = useGraphView(pane);
  const expanded = expandedInside(pane.folder, view.expanded);
  const nodes = buildGraph(data.tree, view, { selected, expanded });
  const edges = view.showLinks ? folderEdges(data, nodes, view) : [];
  return (
    <>
      <GraphCanvas {...props} data={data} nodes={nodes} edges={edges} />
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
