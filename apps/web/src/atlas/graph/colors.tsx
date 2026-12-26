// [Atlas] A35 : les couleurs des graphes, lues sur des éléments cachés : un canvas ne comprend pas les variables du
// thème. Un fichier a la couleur de son type ou de son âge.
import { type RefObject, useId } from "react";

import { FAMILY_COLORS } from "./families";
import type { GraphFilters, GraphNode } from "./graph";

/** Du plus récent au plus ancien ; entre deux âges, la couleur glisse. */
export const AGES = [
  { days: 0, label: "New", className: "text-[#590d1a] dark:text-[#ffe69e]" },
  { days: 3, label: "3 days", className: "text-[#bf2924] dark:text-[#ff9e40]" },
  { days: 14, label: "2 weeks", className: "text-[#e66b2e] dark:text-[#e64d2b]" },
  { days: 45, label: "6 weeks", className: "text-[#edb366] dark:text-[#a33b40]" },
  { days: 180, label: "6 months", className: "text-[#b8b8bf] dark:text-[#5b6480]" },
] as const;

const COLOR_CLASSES = {
  background: "text-background",
  foreground: "text-foreground",
  muted: "text-muted-foreground",
  border: "text-border",
  link: "text-[#7c3aed] dark:text-[#a78bfa]",
  accent: "text-[#d92d3a] dark:text-[#f0404a]",
  ...FAMILY_COLORS,
} as const;
export interface Colors extends Readonly<Record<keyof typeof COLOR_CLASSES, string>> {
  /** Une par âge, dans l'ordre d'`AGES`. */
  readonly ages: ReadonlyArray<string>;
}

export const ColorSwatches = ({ ref }: { readonly ref: RefObject<HTMLDivElement | null> }) => (
  <div ref={ref} hidden>
    {[...Object.values(COLOR_CLASSES), ...AGES.map(({ className }) => className)].map(
      (className) => (
        <span key={className} className={className} />
      ),
    )}
  </div>
);
/** `_theme` : quand il change, les mêmes éléments ont d'autres couleurs. */
export function readColors(swatches: HTMLElement, _theme: unknown): Colors {
  const { getComputedStyle } = swatches.ownerDocument.defaultView!;
  const read = [...swatches.children].map((swatch) => getComputedStyle(swatch).color);
  const names = Object.keys(COLOR_CLASSES);
  return {
    ...(Object.fromEntries(names.map((name, index) => [name, read[index]])) as Record<
      keyof typeof COLOR_CLASSES,
      string
    >),
    ages: read.slice(names.length),
  };
}

export type Rgb = readonly [number, number, number];
let probe: CanvasRenderingContext2D | null = null;
/** De 0 à 1, quelle que soit l'écriture de la couleur. */
export function rgbOf(css: string): Rgb {
  probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = css;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
  return [r! / 255, g! / 255, b! / 255];
}

/** Un jour compte plus au début qu'après six mois. */
export const AGE_STOPS = AGES.map(({ days }) => Math.log2(1 + days));
const LAST = AGES.length - 1;
/** Où tombe un âge en jours sur l'échelle : 0, le premier d'`AGES` ; 1, le second… */
export function agePlace(days: number) {
  const at = Math.log2(1 + Math.max(0, days));
  const next = AGE_STOPS.findIndex((stop) => stop > at);
  if (next === -1) return LAST;
  return next - (AGE_STOPS[next]! - at) / (AGE_STOPS[next]! - AGE_STOPS[next - 1]!);
}

/** Nuances d'un âge au suivant : une chaîne par fichier et par image coûterait trop cher. */
const SHADES = 12;
/** La couleur d'un fichier. `day` : la date d'où l'on compte son âge. */
export function createFileColor(colors: Colors, by: GraphFilters["color"], day: number) {
  if (by === "type") return ({ family }: GraphNode) => colors[family ?? "other"];
  const ages = colors.ages.map(rgbOf);
  const shades = Array.from({ length: LAST * SHADES + 1 }, (_, index) => {
    const from = ages[Math.floor(index / SHADES)]!;
    const to = ages[Math.min(LAST, Math.floor(index / SHADES) + 1)]!;
    const part = (index % SHADES) / SHADES;
    const mixed = from.map((value, axis) => Math.round((value + (to[axis]! - value) * part) * 255));
    return `rgb(${mixed.join(" ")})`;
  });
  return ({ born = 0 }: GraphNode) => shades[Math.round(agePlace(day - born) * SHADES)]!;
}

/** L'échelle des âges, à droite du graphe, comme celle du globe. */
export function AgeScale() {
  const gradient = useId();
  return (
    <div className="pointer-events-none absolute top-1/2 right-2 flex -translate-y-1/2 gap-2 rounded-xl bg-background/70 px-2.5 py-3 text-2xs text-muted-foreground tabular-nums">
      <div className="flex h-37 flex-col justify-between text-end leading-none">
        {AGES.map(({ label }) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      <svg className="h-37 w-2 rounded-full" aria-hidden>
        <linearGradient id={gradient} x2="0" y2="1">
          {AGES.map(({ label, className }, index) => (
            <stop
              key={label}
              offset={index / LAST}
              className={className}
              stopColor="currentColor"
            />
          ))}
        </linearGradient>
        <rect width="100%" height="100%" fill={`url(#${gradient})`} />
      </svg>
    </div>
  );
}
