// [Atlas] A35 : l'onglet Graph dans le panneau de droite de T3 (lanceur, menu +, titre d'onglet).
import { WaypointsIcon } from "lucide-react";

export const ATLAS_GRAPH_SURFACE = { label: "Graph", icon: WaypointsIcon } as const;

export const atlasGraphSurfaceAction = (onClick: (() => void) | undefined, available: boolean) =>
  onClick
    ? [
        {
          ...ATLAS_GRAPH_SURFACE,
          shortcut: "G",
          available,
          disabledReason: "Open a project to see its files.",
          onClick,
        },
      ]
    : [];
