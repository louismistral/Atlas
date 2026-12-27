// [Atlas] A23 : zone des sessions divisée façon Blender. Un arbre binaire : chaque division coupe une
// zone en deux (à droite ou en bas) ; fermer une zone rend sa place à sa voisine. Logique pure.

import { extendReplacementRangeForTrailingSpace, replaceTextRange } from "../../composer-logic";
import { leadingBoundary } from "@t3tools/client-runtime/composer-editor/inline-context-references";

export interface PaneThread {
  readonly environmentId: string;
  readonly threadId: string;
}
/** Ce qu'une zone montre : une session, une nouvelle session pas encore envoyée, un graphe (A35) ou le globe (A36). */
export interface PaneContent {
  readonly thread: PaneThread | null;
  readonly draft?: string;
  /** Le dossier du graphe. */
  readonly graph?: string;
  readonly globe?: true;
}
export type Pane =
  | ({ readonly kind: "leaf"; readonly id: string } & PaneContent)
  | {
      readonly kind: "split";
      readonly id: string;
      readonly dir: "row" | "col";
      readonly ratio: number;
      readonly a: Pane;
      readonly b: Pane;
    };
export interface PanesState {
  readonly root: Pane;
  readonly active: string;
  /** Les zones, de la dernière active à la plus ancienne : voir `isFrontLeaf`. */
  readonly recent?: ReadonlyArray<string>;
}

export const sameThread = (a: PaneThread | null, b: PaneThread | null) =>
  a !== null && b !== null && a.environmentId === b.environmentId && a.threadId === b.threadId;

export function leaves(pane: Pane): Array<Extract<Pane, { kind: "leaf" }>> {
  return pane.kind === "leaf" ? [pane] : [...leaves(pane.a), ...leaves(pane.b)];
}

function mapPane(pane: Pane, id: string, change: (pane: Pane) => Pane): Pane {
  if (pane.id === id) return change(pane);
  if (pane.kind === "leaf") return pane;
  return { ...pane, a: mapPane(pane.a, id, change), b: mapPane(pane.b, id, change) };
}

/** Coupe la zone en deux ; la nouvelle zone, vide, devient active. */
export function splitPane(
  state: PanesState,
  leafId: string,
  dir: "row" | "col",
  ids: { split: string; leaf: string },
): PanesState {
  const root = mapPane(state.root, leafId, (leaf) => ({
    kind: "split",
    id: ids.split,
    dir,
    ratio: 0.5,
    a: leaf,
    b: { kind: "leaf", id: ids.leaf, thread: null },
  }));
  return { root, active: ids.leaf };
}

/** Ferme la zone ; sa voisine prend toute la place (et devient active si c'était la zone active). */
export function closePane(state: PanesState, leafId: string): PanesState {
  const remove = (pane: Pane): Pane => {
    if (pane.kind === "leaf") return pane;
    if (pane.a.id === leafId) return pane.b;
    if (pane.b.id === leafId) return pane.a;
    return { ...pane, a: remove(pane.a), b: remove(pane.b) };
  };
  const root = remove(state.root);
  const active = leaves(root).some((leaf) => leaf.id === state.active)
    ? state.active
    : leaves(root)[0]!.id;
  return { root, active };
}

export const setLeaf = (state: PanesState, id: string, content: PaneContent): PanesState => ({
  ...state,
  root: mapPane(state.root, id, () => ({ kind: "leaf", id, ...content })),
});
const typeOf = ({ graph, globe }: PaneContent) =>
  graph !== undefined ? "graph" : globe ? "globe" : "session";
/**
 * La zone qui garde ses panneaux ouverts, une par type : la dernière active parmi les sessions, et la dernière parmi
 * les graphes. Passer d'une session à un graphe ne ferme donc rien ; d'une session à une autre, si.
 */
export function isFrontLeaf(state: PanesState, leaf: Pane & { readonly kind: "leaf" }) {
  const same = leaves(state.root).filter((other) => typeOf(other) === typeOf(leaf));
  const last = [state.active, ...(state.recent ?? [])].find((id) =>
    same.some((other) => other.id === id),
  );
  return leaf.id === (last ?? same[0]?.id);
}
/** `next`, avec sa zone active en tête des récentes. */
export function withRecent(state: PanesState, next: PanesState): PanesState {
  const known = new Set(leaves(next.root).map(({ id }) => id));
  const order = [next.active, ...(next.recent ?? []), state.active, ...(state.recent ?? [])];
  return { ...next, recent: [...new Set(order)].filter((id) => known.has(id)) };
}
/** Nom de ce qu'une zone montre ; null : rien. */
export const contentKey = ({ thread, draft, graph, globe }: PaneContent) =>
  thread !== null
    ? `${thread.environmentId}:${thread.threadId}`
    : draft !== undefined
      ? `draft:${draft}`
      : graph !== undefined
        ? `graph:${graph}`
        : globe
          ? "globe"
          : null;

/** [Atlas] A35, A36 : ajoute un graphe ou le globe à droite de toutes les zones, sur toute la hauteur ; il devient actif. */
export const addRight = (
  { root }: PanesState,
  content: Pick<PaneContent, "graph" | "globe">,
  ids: { split: string; leaf: string },
): PanesState => ({
  root: {
    kind: "split",
    id: ids.split,
    dir: "row",
    ratio: 0.5,
    a: root,
    b: { kind: "leaf", id: ids.leaf, thread: null, ...content },
  },
  active: ids.leaf,
});

export function setRatio(state: PanesState, splitId: string, ratio: number): PanesState {
  const clamped = clampRatio(ratio);
  return {
    ...state,
    root: mapPane(state.root, splitId, (pane) => ({ ...pane, ratio: clamped })),
  };
}

interface Separator {
  readonly id: string;
  readonly dir: "row" | "col";
  /** Le long de son axe, en fraction de la mosaïque : la séparation, puis le début et la taille de sa division. */
  readonly pos: number;
  readonly start: number;
  readonly size: number;
  /** Ses deux bouts, sur l'autre axe. */
  readonly from: number;
  readonly to: number;
  /** Les divisions qui la contiennent : elle bouge quand l'une d'elles bouge. */
  readonly inside: ReadonlyArray<string>;
}

function separators(
  pane: Pane,
  box = { x: 0, y: 0, w: 1, h: 1 },
  inside: ReadonlyArray<string> = [],
): Separator[] {
  if (pane.kind === "leaf") return [];
  const row = pane.dir === "row";
  const start = row ? box.x : box.y;
  const size = row ? box.w : box.h;
  const cut = size * pane.ratio;
  const a = row ? { ...box, w: cut } : { ...box, h: cut };
  const b = row
    ? { ...box, x: box.x + cut, w: box.w - cut }
    : { ...box, y: box.y + cut, h: box.h - cut };
  const within = [...inside, pane.id];
  return [
    {
      id: pane.id,
      dir: pane.dir,
      pos: start + cut,
      start,
      size,
      from: row ? box.y : box.x,
      to: row ? box.y + box.h : box.x + box.w,
      inside,
    },
    ...separators(pane.a, a, within),
    ...separators(pane.b, b, within),
  ];
}

const clampRatio = (ratio: number) => Math.min(0.9, Math.max(0.1, ratio));
const ALIGNED = 0.002;

/**
 * Tirer une séparation jusqu'à `pos` : celles qui sont alignées avec elle suivent, et l'ensemble
 * s'accroche aux autres séparations de même sens à moins de `snap`. `alone` (Maj) : elle seule.
 */
export function dragSeparator(
  state: PanesState,
  id: string,
  pos: number,
  opts: { readonly alone: boolean; readonly snap: number },
): Array<{ readonly id: string; readonly ratio: number }> {
  const all = separators(state.root);
  const own = all.find((sep) => sep.id === id);
  if (own === undefined) return [];
  const same = all.filter((sep) => sep.dir === own.dir);
  // shortcut: alignées suffit, même sans se toucher ; exiger qu'elles se touchent si ça gêne.
  const group = opts.alone ? [own] : same.filter((sep) => Math.abs(sep.pos - own.pos) < ALIGNED);
  const moving = new Set(group.map((sep) => sep.id));
  const anchors = same
    .filter((sep) => !moving.has(sep.id) && !sep.inside.some((parent) => moving.has(parent)))
    .filter((sep) => Math.abs(sep.pos - pos) < opts.snap)
    .toSorted((x, y) => Math.abs(x.pos - pos) - Math.abs(y.pos - pos));
  const target = anchors[0]?.pos ?? pos;
  return group.map((sep) => ({ id: sep.id, ratio: clampRatio((target - sep.start) / sep.size) }));
}

/** La séparation de l'autre sens qui rejoint celle-ci au point `at` : là, on tire les deux (un angle). */
export function crossingSeparator(
  state: PanesState,
  id: string,
  at: { readonly x: number; readonly y: number },
  tol: { readonly x: number; readonly y: number },
): string | undefined {
  const all = separators(state.root);
  const own = all.find((sep) => sep.id === id);
  if (own === undefined) return undefined;
  const row = own.dir === "row";
  const along = row ? at.y : at.x;
  const near = row ? tol.y : tol.x;
  const reach = row ? tol.x : tol.y;
  return all.find(
    (sep) =>
      sep.dir !== own.dir &&
      Math.abs(sep.pos - along) < near &&
      own.pos > sep.from - reach &&
      own.pos < sep.to + reach,
  )?.id;
}

export function setRatios(
  state: PanesState,
  ratios: ReadonlyArray<{ readonly id: string; readonly ratio: number }>,
): PanesState {
  return ratios.reduce((next, { id, ratio }) => setRatio(next, id, ratio), state);
}

/** Relit l'état gardé ; n'importe quel texte invalide redonne une seule zone. */
export function parsePanes(text: string, thread: PaneThread | null): PanesState {
  try {
    const state = JSON.parse(text) as PanesState;
    const all = leaves(state.root);
    if (all.some((leaf) => leaf.id === state.active)) return state;
  } catch {}
  return { root: { kind: "leaf", id: "main", thread }, active: "main" };
}

/** [Atlas] A35 : `text` inséré dans un brouillon comme le fait la saisie de T3, et la place du curseur derrière. */
export function insertAt(prompt: string, at: number, text: string): { value: string; at: number } {
  const end = extendReplacementRangeForTrailingSpace(prompt, at, text);
  const next = replaceTextRange(prompt, at, end, `${leadingBoundary(prompt, at)}${text}`);
  return { value: next.text, at: next.cursor };
}
