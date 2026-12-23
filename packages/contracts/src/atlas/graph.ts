// [Atlas] A35 : ce que le serveur envoie au panneau Graph.

export type GraphFolder = readonly [
  name: string,
  folders: ReadonlyArray<GraphFolder>,
  files: ReadonlyArray<string>,
];
export interface GraphScan {
  readonly tree: GraphFolder;
  /** Noms des dossiers techniques rencontrés et sautés. */
  readonly hidden: ReadonlyArray<string>;
  readonly unreadable: number;
  readonly truncated: boolean;
}

/** Extension en minuscules, point compris ; vide pour `Makefile` ou `.gitignore`. */
export function graphExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

// Un double-clic dans Windows exécute un script : seuls des fichiers qu'un logiciel affiche passent.
const OPENS_OUTSIDE = new Set(
  (
    ".psd .psb .ai .indd .3dm .skp .dwg .dxf .eps .blend .aep .prproj .drp " +
    ".png .jpg .jpeg .webp .gif .svg .ico .tif .tiff .bmp .mp4 .mov .mkv .webm .mp3 .wav .m4a " +
    ".ttf .otf .pdf .docx .xlsx .pptx .csv .txt .zip"
  ).split(" "),
);
export const graphOpensOutside = (name: string) => OPENS_OUTSIDE.has(graphExtension(name));
