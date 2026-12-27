// [Atlas] A35 : ce que le serveur envoie au panneau Graph.

export type GraphFolder = readonly [
  name: string,
  folders: ReadonlyArray<GraphFolder>,
  files: ReadonlyArray<string>,
  /** À la demande : la naissance de chaque fichier, en minutes depuis 1970 ; 0, inconnue. */
  born?: ReadonlyArray<number>,
];
/** Ce que les markdown d'un dossier citent. */
export interface GraphLinks {
  /**
   * Du fichier qui cite au fichier cité. Chemins depuis le dossier, avec `/` ; absolu quand le fichier cité est
   * hors du dossier ; `notion:…` pour une page Notion.
   */
  readonly links: ReadonlyArray<readonly [from: string, to: string]>;
  readonly notion: Readonly<Record<string, GraphNotionPage>>;
  /** Liens écrits comme des liens qui ne mènent à aucun fichier. */
  readonly broken: number;
  /** Ce que chaque markdown lu coûte au modèle, par chemin : voir `graphTokens`. */
  readonly tokens: Readonly<Record<string, number>>;
}
export interface GraphNotionPage {
  readonly url: string;
  readonly title: string;
  readonly isDatabase: boolean;
}
export interface GraphScan {
  readonly tree: GraphFolder;
  /** Noms des dossiers techniques rencontrés et sautés. */
  readonly hidden: ReadonlyArray<string>;
  /** Dépôts de code dans le dossier : chemins depuis lui, avec `/`. */
  readonly repos: ReadonlyArray<string>;
  readonly unreadable: number;
  readonly truncated: boolean;
  readonly links: GraphLinks;
}

/** Extension en minuscules, point compris ; vide pour `Makefile` ou `.gitignore`. */
export function graphExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

export const graphIsMarkdown = (name: string) => /\.mdx?$/i.test(name);

/**
 * Les tokens d'un texte pour Claude, estimés. Les trois poids viennent de 98 vraies lectures de markdown, en français
 * et en anglais (décembre 2026) : 3 % d'écart au milieu, 10 % pour neuf fichiers sur dix ; compter seulement les
 * caractères en donne 6 et 16. Un signe ou un chiffre pèse quatre lettres, un accent neuf.
 */
export function graphTokens(text: string): number {
  let letters = 0;
  let marks = 0;
  let accents = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    const lower = code | 32;
    if (code > 127) accents += 1;
    else if (code === 32 || code === 10 || (lower > 96 && lower < 123)) letters += 1;
    else if (code !== 13) marks += 1;
  }
  return Math.round(letters * 0.285 + marks * 1.17 + accents * 2.53);
}
/** Le dossier de Louis au-dessus duquel le graphe ne remonte pas, et d'où part un lien vers un autre projet. */
export const GRAPH_SECOND_BRAIN = "00 - Second Brain";

// Un double-clic dans Windows exécute un script : seuls des fichiers qu'un logiciel affiche passent.
const OPENS_OUTSIDE = new Set(
  (
    ".psd .psb .ai .indd .3dm .skp .dwg .dxf .eps .blend .aep .prproj .drp " +
    ".png .jpg .jpeg .webp .gif .svg .ico .tif .tiff .bmp .mp4 .mov .mkv .webm .mp3 .wav .m4a " +
    ".ttf .otf .pdf .docx .xlsx .pptx .csv .txt .zip"
  ).split(" "),
);
export const graphOpensOutside = (name: string) => OPENS_OUTSIDE.has(graphExtension(name));
