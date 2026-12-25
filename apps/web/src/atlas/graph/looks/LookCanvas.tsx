// [Atlas] A35 : le graphe dans un des styles.
import type { ComponentProps } from "react";

import { GraphCanvas } from "../GraphCanvas";
import { useGraphView } from "../graphStore";
import type { GraphData } from "../links";
import { NothingHere } from "../LinksCanvas";
import { placeConstellation } from "./constellation";
import { placeCrown } from "./crown";
import { placeLinkCircle } from "./linkCircle";
import type { PlaceLook } from "./look";
import type { GraphLookId } from "./looks";
import { placeOrbits } from "./orbits";

const PLACES: Record<GraphLookId, PlaceLook> = {
  crown: placeCrown,
  constellation: placeConstellation,
  orbits: placeOrbits,
  linkCircle: placeLinkCircle,
};

export default function LookCanvas({
  id,
  data,
  ...props
}: { readonly id: GraphLookId; readonly data: GraphData } & Omit<
  ComponentProps<typeof GraphCanvas>,
  "nodes" | "edges" | "look"
>) {
  // Seulement ce qui change les nœuds : un clic ne replace rien.
  const { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places, notion } =
    useGraphView(props.pane);
  const view = { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places, notion };
  const look = PLACES[id](data, view);
  return (
    <>
      <GraphCanvas {...props} nodes={look.nodes} edges={look.edges} look={look} />
      {look.nodes.some(({ kind }) => kind !== "folder") ? null : (
        <NothingHere>No file here for these filters.</NothingHere>
      )}
    </>
  );
}
