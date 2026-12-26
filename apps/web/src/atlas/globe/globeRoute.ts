// [Atlas] A36 : le globe, quand c'est lui que l'adresse montre.
import { useMatch } from "@tanstack/react-router";
import { useState } from "react";

export const useRouteGlobe = () =>
  useMatch({ from: "/_chat/globe", shouldThrow: false, select: () => true }) ?? false;

/** Comme `useShownGraph` : sous les réglages, le globe d'où on les a ouverts reste affiché. */
export function useShownGlobe(modalOpen: boolean) {
  const isGlobe = useRouteGlobe();
  const [background, setBackground] = useState(isGlobe);
  if (!modalOpen && background !== isGlobe) setBackground(isGlobe);
  return (modalOpen ? background : isGlobe) ? { kind: "globe" as const } : null;
}
