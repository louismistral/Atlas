// [Atlas] A35 : range chaque fichier du graphe dans une famille selon ce que Louis en fait, puis dans une
// division. Seuls le nom et l'emplacement comptent : aucun fichier n'est ouvert.
import { graphExtension, type GraphFolder } from "@t3tools/contracts/atlas";

import { localDay } from "../globe/orders";

export type GraphFamily =
  | "notes"
  | "documents"
  | "design"
  | "assets"
  | "code"
  | "data"
  | "system"
  | "other";
export type GraphDivision =
  | "instructions"
  | "skills"
  | "memory"
  | "tracking"
  | "otherNotes"
  | "secrets"
  | "otherData";
/** Un dossier rangé à part : `99 - Temp`, ou un dépôt de code. */
export type GraphPlace = "temp" | "repos";

const EXTENSIONS: Record<Exclude<GraphFamily, "other">, string> = {
  notes: ".md .mdx .mdc .qmd .rst",
  documents:
    ".pdf .txt .rtf .doc .docx .odt .pages .epub .ppt .pptx .odp .xls .xlsx .xlsm .ods .numbers .eml .msg",
  design:
    ".psd .psb .ai .eps .indd .idml .afdesign .afphoto .afpub .fig .sketch .xd .xcf .kra .abr .atn .pat " +
    ".3dm .gh .ghx .skp .blend .c4d .max .ma .mb .dwg .dxf .ctb .rvt .rfa .ifc .pln .vwx .qgz " +
    ".obj .fbx .stl .step .stp .iges .igs .ply .3mf .glb .gltf .usd .usdz " +
    ".aep .prproj .drp .otio .fcpxml",
  assets:
    ".png .jpg .jpeg .webp .gif .svg .ico .icns .tif .tiff .bmp .avif .heic .raw .arw .dng .exr .hdr " +
    ".mp4 .mov .mkv .webm .avi .m4v .mp3 .wav .m4a .flac .aac .ogg .aif .aiff .srt .ass .vtt .cube " +
    ".ttf .otf .woff .woff2 .pfb",
  code:
    ".py .pyi .pyx .pxd .pyf .ipynb .ps1 .psm1 .sh .bat .cmd .vbs .ts .tsx .mts .cts .js .jsx .mjs .cjs " +
    ".css .scss .html .htm .astro .vue .svelte .sql .graphql .lua .swift .kt .kts .java .c .h .cc .cpp " +
    ".hpp .cs .m .mm .rs .go .rb .php .r .f .f90 .f95 .zig .qml .glsl .gradle .cmake .build .podspec .nsh .inc",
  data:
    ".json .jsonc .jsonl .ndjson .csv .tsv .xml .yaml .yml .toml .ini .cfg .conf .properties .plist " +
    ".example .template .sqlite .db .npy .npz .mat .sav .arff .dat .pkl .parquet .nc .fits " +
    ".geojson .gpx .kml .shp .shx .dbf .prj .cpg .patch .diff .entitlements .webmanifest .pbxproj .xcscheme " +
    ".env .pem .p12 .pfx .keystore",
  system:
    ".exe .msi .dll .so .dylib .pyd .pyc .a .lib .o .wasm .jar .whl .bin .dmg .iso .img .lnk .url " +
    ".zip .rar .7z .gz .tgz .tar .zst .skill .map .bcmap .tsbuildinfo .typed .lock .log .err .tmp .cache " +
    ".bak .3dmbak",
};
export const GRAPH_FAMILIES: ReadonlyArray<{ id: GraphFamily; label: string }> = [
  { id: "notes", label: "Notes" },
  { id: "documents", label: "Documents" },
  { id: "design", label: "Design" },
  { id: "assets", label: "Assets" },
  { id: "code", label: "Code" },
  { id: "data", label: "Data" },
  { id: "system", label: "System" },
  { id: "other", label: "Other" },
];
/** Un point de couleur par famille, le même dans le graphe et dans ses menus. */
export const FAMILY_COLORS: Record<GraphFamily, string> = {
  notes: "text-[#257de0] dark:text-[#338ced]",
  documents: "text-[#b3266f] dark:text-[#f9a6b5]",
  design: "text-[#f47230] dark:text-[#e76624]",
  assets: "text-[#00a37f] dark:text-[#00a888]",
  code: "text-[#d4bd08] dark:text-[#d4c508]",
  data: "text-[#3cc8ee] dark:text-[#30d6f8]",
  system: "text-muted-foreground",
  other: "text-[#b5b5b5] dark:text-[#5f5f5f]",
};
export const GRAPH_DIVISIONS: ReadonlyArray<{
  id: GraphDivision;
  family: GraphFamily;
  label: string;
}> = [
  { id: "instructions", family: "notes", label: "Instructions" },
  { id: "skills", family: "notes", label: "Skills" },
  { id: "memory", family: "notes", label: "Memory" },
  { id: "tracking", family: "notes", label: "Tracking" },
  { id: "otherNotes", family: "notes", label: "Other notes" },
  { id: "secrets", family: "data", label: "Secrets" },
  { id: "otherData", family: "data", label: "Other data" },
];
export const GRAPH_PLACES: ReadonlyArray<{ id: GraphPlace; label: string; hint: string }> = [
  { id: "temp", label: "Temp", hint: "Files in the 99 - Temp folders" },
  { id: "repos", label: "Repos", hint: "Files in code repositories" },
];
const FAMILY_BY_EXTENSION = new Map<string, GraphFamily>(
  (Object.keys(EXTENSIONS) as Array<keyof typeof EXTENSIONS>).flatMap((family) =>
    EXTENSIONS[family].split(" ").map((extension) => [extension, family] as const),
  ),
);

export interface GraphFile {
  readonly name: string;
  readonly extension: string;
  readonly family: GraphFamily;
  /** Null : cette famille n'a pas de divisions. */
  readonly division: GraphDivision | null;
  readonly place: GraphPlace | null;
  /** Sa naissance, en jours locaux ; 0, inconnue. */
  readonly born: number;
  /** Ce qu'un markdown coûte au modèle ; 0 : pas compté. */
  readonly tokens: number;
}
export type SortedFolder = readonly [
  name: string,
  folders: ReadonlyArray<SortedFolder>,
  files: ReadonlyArray<GraphFile>,
];

const INSTRUCTIONS = /^(claude|claude\.local|agents)\.md$/i;
const TRACKING = /^(tasks|journal|decisions|triggers|ideas|plan)\.md$/i;
const TEMP = /^99 - temp\b/i;
const SHIPPED_WITH_CODE = /^(readme|licen[sc]e|copying)(\..+)?$/i;
const SECRETS = /^\.env(?!\.(example|sample|template)$)|\.(env|pem|p12|pfx|keystore)$/i;

function familyOf(name: string, extension: string): GraphFamily {
  const family = FAMILY_BY_EXTENSION.get(extension);
  if ((family === undefined || family === "notes") && SHIPPED_WITH_CODE.test(name))
    return "documents";
  // `.gitignore`, `.env.local` : des réglages.
  return family ?? (name.startsWith(".") ? "data" : "other");
}
function divisionOf(name: string, family: GraphFamily, inMemory: boolean, inSkill: boolean) {
  if (family === "data") return SECRETS.test(name) ? "secrets" : "otherData";
  if (family !== "notes") return null;
  if (INSTRUCTIONS.test(name)) return "instructions";
  if (inMemory) return "memory";
  if (inSkill) return "skills";
  return TRACKING.test(name) ? "tracking" : "otherNotes";
}

/**
 * `path` : le chemin complet du dossier, car le centre du graphe peut être à l'intérieur d'un skill. Un centre pris
 * dans un `99 - Temp` ou un dépôt, lui, se montre : on y est entré exprès.
 */
export function sortFolder(
  folder: GraphFolder,
  path: string,
  repos: ReadonlyArray<string> = [],
  tokens: Readonly<Record<string, number>> = {},
): SortedFolder {
  const above = path.toLowerCase().split(/[\\/]/);
  const isRepo = new Set(repos);
  const sort = (
    [name, folders, files, born]: GraphFolder,
    prefix: string,
    parentMemory: boolean,
    parentSkill: boolean,
    place: GraphPlace | null,
  ): SortedFolder => {
    const lower = name.toLowerCase();
    const inMemory = parentMemory || /(?:^|\/)memory$/.test(lower);
    const inSkill =
      parentSkill || lower === "skills" || files.some((file) => file.toLowerCase() === "skill.md");
    return [
      name,
      folders.map((child) => {
        const inside = prefix + child[0];
        const own = TEMP.test(child[0]) ? "temp" : isRepo.has(inside) ? "repos" : null;
        return sort(child, `${inside}/`, inMemory, inSkill, place ?? own);
      }),
      files.map((file, index) => {
        const extension = graphExtension(file);
        const family = familyOf(file, extension);
        const division = divisionOf(file, family, inMemory, inSkill);
        const minutes = born?.[index] ?? 0;
        return {
          name: file,
          extension,
          family,
          division,
          place,
          born: minutes === 0 ? 0 : localDay(minutes * 60_000),
          tokens: tokens[prefix + file] ?? 0,
        };
      }),
    ];
  };
  return sort(folder, "", above.includes("memory"), above.includes("skills"), null);
}
