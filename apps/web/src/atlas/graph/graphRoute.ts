// [Atlas] A35 : le graphe que l'adresse montre.
import { useMatch } from "@tanstack/react-router";
import { useState } from "react";

export const useRouteGraph = () =>
  useMatch({
    from: "/_chat/graph",
    shouldThrow: false,
    select: (match) => match.search.folder,
  }) ?? null;

/** Comme `useShownThreadRouteTarget` : sous les réglages, le graphe d'où on les a ouverts reste affiché. */
export function useShownGraph(modalOpen: boolean) {
  const folder = useRouteGraph();
  const [background, setBackground] = useState(folder);
  if (!modalOpen && background !== folder) setBackground(folder);
  const shown = modalOpen ? background : folder;
  return shown === null ? null : { kind: "graph" as const, folder: shown };
}
