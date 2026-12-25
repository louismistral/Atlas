// [Atlas] A35 : les styles du graphe, d'autres façons d'afficher les mêmes fichiers. Tout est dans ce dossier, chargé
// quand on en choisit un ; pour les enlever : ce dossier, puis chaque endroit qui dit `look`.
export const GRAPH_LOOKS = [
  { id: "crown", label: "Crown", mode: "folders" },
  { id: "constellation", label: "Constellation", mode: "folders" },
  { id: "orbits", label: "Orbits", mode: "folders" },
  { id: "linkCircle", label: "Link circle", mode: "links" },
] as const;
export type GraphLookId = (typeof GRAPH_LOOKS)[number]["id"];
