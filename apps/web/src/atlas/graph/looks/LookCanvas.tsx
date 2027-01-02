// [Atlas] A35 : le graphe dans un des styles.
import { type ComponentProps, use } from "react";

import { GraphCanvas } from "../GraphCanvas";
import { useGraphView } from "../graphStore";
import type { GraphData } from "../links";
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
import { loadNerves, type NerveModel, placeNerves } from "./nerves";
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

type LookId = Exclude<GraphLookId, FolderLookId>;
type CanvasProps = Omit<ComponentProps<typeof GraphCanvas>, "nodes" | "edges" | "look">;
type View = Parameters<PlaceLook>[1];
type Look<Id> = CanvasProps & { readonly id: Id; readonly view: View };

export default function LookCanvas(props: CanvasProps & { readonly id: LookId }) {
  const { id, pane } = props;
  // Seulement ce qui change les nœuds : un clic ne replace rien.
  const { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places, notion } =
    useGraphView(pane);
  const view = { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places, notion };
  // Chaque sorte dans son composant : le compilateur de React y garde les places d'un rendu à l'autre.
  if (isSpaceLook(id)) return <InSpace {...props} id={id} view={view} />;
  return <FlatLook {...props} id={id} view={view} />;
}

function FlatLook(props: Look<FlatLookId>) {
  const { id, data, view } = props;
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

function placeInSpace(id: SpaceLookId, model: NerveModel | null, data: GraphData, view: View) {
  if (id === "nerves") return model && placeNerves(model, data, view);
  const isReady = data.isDated || !GRAPH_LOOKS.some((look) => look.id === id && look.isDated);
  return isReady ? SPACE[id](data, view) : null;
}
/** Le même composant pour tous : d'un style à l'autre, les points glissent au lieu de repartir de rien. */
function InSpace(props: Look<SpaceLookId>) {
  const { id, data, view } = props;
  const isNerves = id === "nerves";
  const model = isNerves ? use(loadNerves()) : null;
  const look = placeInSpace(id, model, data, view);
  const missing = isNerves ? "The model could not be read." : "Reading the dates";
  return <SpaceCanvas {...props} style={id} look={look} missing={missing} />;
}
