// [Atlas] A35 : le graphe dans un des styles.
import { type ComponentProps, use } from "react";

import { GraphCanvas } from "../GraphCanvas";
import { useGraphView } from "../graphStore";
import { NothingHere } from "../LinksCanvas";
import { placeConstellation } from "./constellation";
import { placeCrown } from "./crown";
import { placeGalaxy } from "./galaxy";
import { placeLinkCircle } from "./linkCircle";
import type { PlaceLook } from "./look";
import {
  type FlatLookId,
  type FolderLookId,
  GRAPH_LOOKS,
  type GraphLookId,
  isSpaceLook,
  type SpaceLookId,
} from "./looks";
import { loadNerves, placeNerves } from "./nerves";
import { placeOrbits } from "./orbits";
import { placeShells } from "./shells";
import type { PlaceSpace } from "./space";
import { SpaceCanvas } from "./SpaceCanvas";
import { placeTokenCircle } from "./tokenCircle";
import { placeWeb } from "./web";
import { placeWheel } from "./wheel";

const FLAT: Record<FlatLookId, PlaceLook> = {
  crown: placeCrown,
  constellation: placeConstellation,
  orbits: placeOrbits,
  linkCircle: placeLinkCircle,
  tokens: placeTokenCircle,
};
const SPACE: Record<Exclude<SpaceLookId, "nerves">, PlaceSpace> = {
  wheel: placeWheel,
  shells: placeShells,
  web: placeWeb,
  galaxy: placeGalaxy,
};

export default function LookCanvas({
  id,
  ...props
}: { readonly id: Exclude<GraphLookId, FolderLookId> } & Omit<
  ComponentProps<typeof GraphCanvas>,
  "nodes" | "edges" | "look"
>) {
  const { data, pane } = props;
  // Seulement ce qui change les nœuds : un clic ne replace rien.
  const { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places, notion } =
    useGraphView(pane);
  const view = { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places, notion };
  if (!isSpaceLook(id)) {
    const look = FLAT[id](data, view);
    return (
      <>
        <GraphCanvas {...props} nodes={look.nodes} edges={look.edges} look={look} />
        {look.nodes.some(({ kind }) => kind !== "folder") ? null : (
          <NothingHere>No file here for these filters.</NothingHere>
        )}
      </>
    );
  }
  if (id === "nerves") {
    const model = use(loadNerves());
    const look = model && placeNerves(model, data, view);
    return <SpaceCanvas {...props} style={id} look={look} missing="The model could not be read." />;
  }
  const isReady = data.isDated || !GRAPH_LOOKS.some((look) => look.id === id && look.isDated);
  const look = isReady ? SPACE[id](data, view) : null;
  return <SpaceCanvas {...props} style={id} look={look} missing="Reading the dates" />;
}
