// [Atlas] A35 : les styles du graphe, d'autres façons d'afficher les mêmes fichiers. Tout est dans ce dossier, chargé
// quand on en choisit un ; pour les enlever : ce dossier, puis chaque endroit qui dit `look`.
/**
 * `hint` : ce qu'on voit, dit au survol dans le menu. `isSpace` : placé dans l'espace et dessiné par la carte
 * graphique. `isDated` : ne se place pas sans la naissance des fichiers.
 */
export const GRAPH_LOOKS = [
  {
    id: "folders2",
    label: "By folder V2",
    mode: "folders",
    isSpace: false,
    isDated: false,
    hint: "By folder before the wheel. Zooming spreads everything, and the graph never turns.",
  },
  {
    id: "folders1",
    label: "By folder V1",
    mode: "folders",
    isSpace: false,
    isDated: false,
    hint: "The very first By folder. One circle per level, and names beside the points.",
  },
  {
    id: "crown",
    label: "Crown",
    mode: "folders",
    isSpace: false,
    isDated: false,
    hint: "Folders in the center, one square per file around them. Where the crown is thick, there are many files.",
  },
  {
    id: "constellation",
    label: "Constellation",
    mode: "folders",
    isSpace: false,
    isDated: false,
    hint: "Folders are the red points, joined by lines. Their files are the dust around them, notes brighter.",
  },
  {
    id: "orbits",
    label: "Orbits",
    mode: "folders",
    isSpace: false,
    isDated: false,
    hint: "One ring per level. A bigger circle holds more files. Red marks the instructions your agents read.",
  },
  {
    id: "linkCircle",
    label: "Link circle",
    mode: "links",
    isSpace: false,
    isDated: false,
    hint: "Every note on one ring, grouped by folder, with its links across the middle. A longer bar means more links.",
  },
  {
    id: "tokens",
    label: "Tokens",
    mode: "links",
    isSpace: false,
    isDated: false,
    hint: "What your notes cost an agent to read. A longer bar means more tokens; folders and files go from the heaviest to the lightest.",
  },
  {
    id: "wheel",
    label: "Wheel",
    mode: "folders",
    isSpace: true,
    isDated: true,
    hint: "Which project, on which day. One ring per folder, one slice per day, and in each cell the files made that day. The bars outside count them all.",
  },
  {
    id: "shells",
    label: "Shells",
    mode: "folders",
    isSpace: true,
    isDated: false,
    hint: "By folder, as a globe. The folder is in the center, each level is a sphere around it, and files line the piece of sphere of their folder.",
  },
  {
    id: "web",
    label: "Web",
    mode: "links",
    isSpace: true,
    isDated: false,
    hint: "By link, in space. Linked notes pull each other, and the most linked end up big and in the middle. Files without links float around as dust.",
  },
  {
    id: "galaxy",
    label: "Galaxy",
    mode: "folders",
    isSpace: true,
    isDated: true,
    hint: "The age of your files. Each one is a star: the newest are in the core, the oldest on the rim, with one arm per big folder.",
  },
  {
    id: "nerves",
    label: "Nerves",
    mode: "folders",
    isSpace: true,
    isDated: false,
    hint: "The brain holds what your agents read: notes, documents, code, data. The nerves hold the matter: images and design files. A folder keeps to one place in both.",
  },
] as const;
export type GraphLookId = (typeof GRAPH_LOOKS)[number]["id"];
export type SpaceLookId = Extract<(typeof GRAPH_LOOKS)[number], { readonly isSpace: true }>["id"];
/** Les dessins précédents de By folder : le même arbre, avec les mêmes réglages. */
export type FolderLookId = "folders1" | "folders2";
export type FlatLookId = Exclude<GraphLookId, SpaceLookId | FolderLookId>;
export const isFolderLook = (look: GraphLookId): look is FolderLookId =>
  look === "folders1" || look === "folders2";
export const isSpaceLook = (look: GraphLookId): look is SpaceLookId =>
  GRAPH_LOOKS.some(({ id, isSpace }) => id === look && isSpace);
