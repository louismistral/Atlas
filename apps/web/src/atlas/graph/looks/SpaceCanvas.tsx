// [Atlas] A35 : le graphe dans un style de l'espace. Les gestes et le dessin sont dans `spaceEngine` ; ici, ce qu'on lui
// donne et ce que React montre par-dessus.
import {
  type Dispatch,
  type SetStateAction,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useTheme } from "../../../hooks/useTheme";
import { ColorSwatches, readColors } from "../colors";
import type { GraphNode } from "../graph";
import { useGraphView } from "../graphStore";
import { linkSide } from "../links";
import { NothingHere } from "../LinksCanvas";
import { type NodeActions, NodeHint, useNodeClicks } from "../nodeClicks";
import type { SpaceLookId } from "./looks";
import type { SpaceLook } from "./space";
import { createSpaceEngine, type SpaceEngine } from "./spaceEngine";

interface SpaceProps extends NodeActions {
  readonly style: SpaceLookId;
  /** Null : pas encore prêt, ce qui est à l'écran y reste. */
  readonly look: SpaceLook | null;
  /** Pourquoi. */
  readonly missing: string;
}

export function SpaceCanvas(props: SpaceProps) {
  const [restarts, setRestarts] = useState(0);
  return <Space key={restarts} {...props} restart={setRestarts} />;
}

function Space(props: SpaceProps & { readonly restart: Dispatch<SetStateAction<number>> }) {
  const { pane, selected, style, look, missing, restart } = props;
  const { id, folder } = pane;
  const host = useRef<HTMLDivElement>(null);
  const swatches = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<SpaceEngine | null>();
  const [hovered, setHovered] = useState<{ node: GraphNode; point: number } | null>(null);
  const { color, direction } = useGraphView(pane);
  const theme = useTheme();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- le moteur vit hors de React, le temps que le graphe est là
  useEffect(() => {
    const made = createSpaceEngine(
      host.current!,
      id,
      (node, point) => setHovered(node && { node, point }),
      () => restart((count) => count + 1),
    );
    setEngine(made);
    return () => made?.dispose();
  }, [id, restart]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- le canvas ne suit pas les couleurs du thème
  useEffect(
    () => engine?.dress(readColors(swatches.current!, theme), color),
    [engine, theme, color],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- donne au moteur les fichiers placés
  useEffect(() => {
    if (look) engine?.show(look, style, folder);
  }, [engine, look, style, folder]);
  // Avant que le panneau latéral ne prenne sa place : un fichier qu'il cacherait reste en vue.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- donne au moteur le fichier ouvert à côté
  useLayoutEffect(() => engine?.select(selected), [engine, selected]);

  const { onClick, onContextMenu } = useNodeClicks(
    props,
    (event) => engine?.nodeAt(event) ?? null,
    () => engine?.leave(),
  );
  const sides = hovered
    ? (look?.edges.flatMap((edge) => linkSide(edge, hovered.point) ?? []) ?? [])
    : [];
  return (
    <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden select-none">
      <ColorSwatches ref={swatches} />
      <div
        ref={host}
        className="absolute inset-0 cursor-grab"
        onClick={(event) => {
          if (!engine?.wasDragged()) onClick(event);
        }}
        onContextMenu={onContextMenu}
      />
      {engine === null ? (
        <NothingHere>This computer cannot draw this style (WebGL2).</NothingHere>
      ) : look === null ? (
        <NothingHere>{missing}</NothingHere>
      ) : look.points.length === 0 ? (
        <NothingHere>No file here for these filters.</NothingHere>
      ) : null}
      {style === "nerves" ? (
        <a
          href="https://github.com/Z-Anatomy/Models-of-human-anatomy"
          target="_blank"
          rel="noreferrer"
          className="absolute bottom-3 left-3 hidden text-3xs text-muted-foreground/60 hover:text-foreground @5xl:block"
        >
          Model: Z-Anatomy, BodyParts3D, CC BY-SA 4.0
        </a>
      ) : null}
      {hovered ? <NodeHint node={hovered.node} sides={sides} direction={direction} /> : null}
    </div>
  );
}
