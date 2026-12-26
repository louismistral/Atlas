// [Atlas] A35 : les styles du graphe, d'autres façons d'afficher les mêmes fichiers. Tout est dans ce dossier, chargé
// quand on en choisit un ; pour les enlever : ce dossier, puis chaque endroit qui dit `look`.
/** `hint` : ce qu'on voit, dit au survol dans le menu. */
export const GRAPH_LOOKS = [
  {
    id: "crown",
    label: "Crown",
    mode: "folders",
    hint: "Folders in the center, one square per file around them. Where the crown is thick, there are many files.",
  },
  {
    id: "constellation",
    label: "Constellation",
    mode: "folders",
    hint: "Folders are the red points, joined by lines. Their files are the dust around them, notes brighter.",
  },
  {
    id: "orbits",
    label: "Orbits",
    mode: "folders",
    hint: "One ring per level. A bigger circle holds more files. Red marks the instructions your agents read.",
  },
  {
    id: "linkCircle",
    label: "Link circle",
    mode: "links",
    hint: "Every note on one ring, grouped by folder, with its links across the middle. A longer bar means more links.",
  },
] as const;
export type GraphLookId = (typeof GRAPH_LOOKS)[number]["id"];
