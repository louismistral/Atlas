// [Atlas] A35 : état des graphes. Chaque graphe a ses réglages, ses bulles dépliées et son cadrage, quel que soit le
// dossier au centre ; ils restent tant qu'Atlas est ouvert. Les derniers réglages choisis sont gardés sur l'appareil,
// pour les prochains graphes.
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type GraphRoot, type GraphScan, type GraphThreadEntry } from "@t3tools/contracts/atlas";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { resolveStorage } from "../../lib/storage";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { atlasRequest } from "../request";
import type { GraphCamera } from "./camera";
import { isDialView } from "./dial";
import { GRAPH_LOOKS } from "./looks/looks";
import { useGraphTimes } from "./time";
import {
  buildGraph,
  DEFAULT_GRAPH_FILTERS,
  fullPath,
  GRAPH_LIMITS,
  type GraphFilters,
  type GraphNode,
  pathInside,
} from "./graph";
import { type GraphData, readScan } from "./links";
import { type Trail, visit } from "./trail";

interface GraphPaneView extends GraphFilters {
  /** Dossiers dont la bulle « +N » est dépliée, en chemins complets. */
  readonly expanded: ReadonlyArray<string>;
  /** Le panneau latéral au moment où l'on a cliqué dans le vide : tant qu'il n'a pas changé, rien n'est sélectionné. */
  readonly cleared: unknown;
}
/** Un graphe à l'écran : sa zone et son dossier. */
export interface GraphPane {
  readonly id: string;
  readonly folder: string;
}
interface GraphRead {
  readonly scan: GraphData | null;
  readonly failed: boolean;
}
const NOT_READ: GraphRead = { scan: null, failed: false };

interface GraphStore {
  readonly filters: GraphFilters;
  readonly lastFolder: string;
  readonly lastSession: { readonly thread: ScopedThreadRef | null; readonly draft: DraftId | null };
  readonly reads: Readonly<Record<string, GraphRead>>;
  /** Par dossier du haut : où l'on peut aller, lui et les dossiers mères. */
  readonly roots: Readonly<Record<string, ReadonlyArray<GraphRoot>>>;
  /** Par graphe. */
  readonly views: Readonly<Record<string, GraphPaneView>>;
  /** Par panneau latéral : ce qu'on y a regardé. */
  readonly trails: Readonly<Record<string, Trail>>;
}

export const useGraphStore = create<GraphStore>()(
  persist(
    (): GraphStore => ({
      filters: DEFAULT_GRAPH_FILTERS,
      lastFolder: "",
      lastSession: { thread: null, draft: null },
      reads: {},
      roots: {},
      views: {},
      trails: {},
    }),
    {
      name: "atlas:graph",
      version: 10,
      // Version 1 : d'autres familles, les filtres repartent de zéro. Version 5 : Group above a un
      // curseur ; un seuil plus haut que son bout veut dire sans limite. Versions 6 à 9 : `showFolders`, `color`,
      // `thread`, `mono`. Version 10 : la roue, et ce qu'on montre de Notion n'est plus oui ou non.
      migrate: (saved, version) => {
        const kept = saved as Pick<GraphStore, "filters" | "lastFolder" | "lastSession">;
        const filters = { ...DEFAULT_GRAPH_FILTERS, ...(version > 1 && kept.filters) };
        if (!Array.isArray(filters.notion))
          filters.notion = filters.notion ? DEFAULT_GRAPH_FILTERS.notion : [];
        const { max, none } = GRAPH_LIMITS.bundle;
        return { ...kept, filters: filters.bundle > max ? { ...filters, bundle: none } : filters };
      },
      storage: createJSONStorage(() =>
        resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
      ),
      partialize: ({ filters, lastFolder, lastSession }) => ({ filters, lastFolder, lastSession }),
    },
  ),
);

export const useGraphRead = (folder: string) =>
  useGraphStore((state) => state.reads[folder]) ?? NOT_READ;

const newView = (filters: GraphFilters): GraphPaneView => ({
  ...filters,
  expanded: [],
  cleared: null,
});

export function useGraphView({ id }: GraphPane) {
  const saved = useGraphStore((state) => state.views[id]);
  const filters = useGraphStore((state) => state.filters);
  return saved ?? newView(filters);
}
/** Sans changement, donne au graphe ses propres réglages : il ne suit plus les derniers choisis ailleurs. */
export function updateGraphView({ id }: GraphPane, change: Partial<GraphPaneView> = {}) {
  useGraphStore.setState((state) => {
    const view = { ...(state.views[id] ?? newView(state.filters)), ...change };
    return { views: { ...state.views, [id]: view } };
  });
}
export function setGraphFilters(pane: GraphPane, change: Partial<GraphFilters>) {
  updateGraphView(pane, change);
  useGraphStore.setState((state) => ({ filters: { ...state.filters, ...change } }));
}

/**
 * Par graphe ; sans cadrage, le graphe entier est montré, et le reste quand le panneau change de taille. À part : le
 * cadrage change à chaque image d'un zoom, et chaque changement du reste s'écrit sur le disque.
 */
export const useGraphCameras = create<Readonly<Record<string, GraphCamera | null>>>()(() => ({}));
export const useGraphCamera = ({ id }: GraphPane) => useGraphCameras((state) => state[id]) ?? null;
/** Null : tout le graphe. */
export const setGraphCamera = ({ id }: GraphPane, camera: GraphCamera | null) =>
  useGraphCameras.setState({ [id]: camera });

/** Les bulles dépliées du dossier au centre, en chemins depuis lui. */
export const expandedInside = (folder: string, expanded: ReadonlyArray<string>) =>
  expanded.flatMap((path) => pathInside(folder, path) ?? []);

/** Déplie la bulle « +N » d'un dossier ; quand on a zoomé, ce dossier ne bouge pas à l'écran. */
export function expandGraphFolder(pane: GraphPane, node: GraphNode, selected: string | null) {
  const state = useGraphStore.getState();
  const view = state.views[pane.id];
  const scan = state.reads[pane.folder]?.scan;
  if (!view || !scan) return;
  const { path } = node;
  const expanded = [...view.expanded, fullPath(pane.folder, path)];
  updateGraphView(pane, { expanded });
  const camera = useGraphCameras.getState()[pane.id];
  const moved = buildGraph(scan.tree, view, {
    selected,
    expanded: expandedInside(pane.folder, expanded),
  }).find((entry) => entry.kind === "folder" && entry.path === path);
  // La roue retient elle-même la place du dossier.
  if (camera && moved && !isDialView(camera))
    setGraphCamera(pane, {
      x: camera.x + moved.x - node.x,
      y: camera.y + moved.y - node.y,
      scale: camera.scale,
    });
}

/** Les fichiers ouverts d'un graphe sont rangés dans le panneau latéral de T3 sous ce nom, puis sa zone. */
export const GRAPH_PANEL = "atlas-graph:";
export const graphPanelRef = (environmentId: EnvironmentId, id: string, top: string) =>
  scopeThreadRef(environmentId, ThreadId.make(`${GRAPH_PANEL}${id}:${top}`));
/** Montre un fichier, ou l'arborescence d'un dossier, dans le panneau latéral d'un graphe : il y est sélectionné. */
export function openInGraphPanel(
  panelRef: ScopedThreadRef,
  pane: GraphPane,
  path: string,
  line?: number,
) {
  const top = panelRef.threadId.slice(`${GRAPH_PANEL}${pane.id}:`.length);
  // Les fichiers ouverts partent du plus haut dossier ; plus haut encore, T3 les montre sans les modifier.
  const shown = pathInside(top, path) ?? path;
  useRightPanelStore.getState().openFile(panelRef, shown || ".", line, "preview");
  updateGraphView(pane, { cleared: null });
}

/** Un nouvel onglet, sur le contenu du plus haut dossier : le prochain fichier cliqué y prend place, les autres restent. */
export function newGraphTab(panelRef: ScopedThreadRef, pane: GraphPane, top: string) {
  const panel = () =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, panelRef);
  for (const surface of panel().surfaces)
    if (surface.kind === "file")
      useRightPanelStore.getState().keepFile(panelRef, surface.relativePath);
  openInGraphPanel(panelRef, pane, top);
  // Rien n'est sélectionné dans le graphe : il attend le clic.
  updateGraphView(pane, { cleared: panel() });
}

export const useGraphTrail = ({ threadId }: ScopedThreadRef) =>
  useGraphStore((state) => state.trails[threadId]);
export const visitInGraphPanel = ({ threadId }: ScopedThreadRef, path: string) =>
  useGraphStore.setState(({ trails }) => ({
    trails: { ...trails, [threadId]: visit(trails[threadId], path) },
  }));
/** Revient au fichier d'avant (-1), ou avance (1). */
export function moveInGraphTrail(panelRef: ScopedThreadRef, pane: GraphPane, step: -1 | 1) {
  const { threadId } = panelRef;
  const trail = useGraphStore.getState().trails[threadId];
  const path = trail?.paths[trail.at + step];
  if (!trail || path === undefined) return;
  useGraphStore.setState(({ trails }) => ({
    trails: { ...trails, [threadId]: { ...trail, at: trail.at + step } },
  }));
  openInGraphPanel(panelRef, pane, path);
}
export const folderName = (folder: string) => folder.split(/[\\/]/).findLast(Boolean) ?? "";

/** Dossier de la dernière session ouverte ; null : aucun, « No project », ou sur un autre ordinateur. */
export function useLastSessionFolder() {
  const environmentId = usePrimaryEnvironmentId();
  const { thread, draft } = useGraphStore((state) => state.lastSession);
  const shell = useQuietThreadShell(thread);
  const unsent = useComposerDraftStore((store) =>
    draft === null ? null : store.getDraftSession(draft),
  );
  const session = shell ?? unsent;
  const project = useProject(
    session === null ? null : scopeProjectRef(session.environmentId, session.projectId),
  );
  if (session?.environmentId !== environmentId || project === null || project.isScratch)
    return null;
  return session.worktreePath ?? project.workspaceRoot;
}
export function useFolderToOpen() {
  const lastFolder = useGraphStore((state) => state.lastFolder);
  return useLastSessionFolder() ?? lastFolder;
}

let isDated = false;
/** Lire l'âge de chaque fichier prend une seconde la première fois : seulement quand un graphe s'en sert. */
const wantsDates = () => {
  const { filters, views } = useGraphStore.getState();
  isDated ||=
    [filters, ...Object.values(views)].some(usesDates) ||
    Object.values(useGraphTimes.getState()).some((time) => time !== undefined);
  return isDated;
};
export const usesDates = ({ color, look }: GraphFilters) =>
  color === "age" || GRAPH_LOOKS.some(({ id, isDated }) => id === look && isDated);

/** Par dossier : le numéro que le serveur a donné à la version affichée. */
const versions = new Map<string, string>();
/** Par dossier, du plus ancien lu au plus récent : quand il pourra se relire de lui-même. */
const restUntil = new Map<string, number>();
/** Un agent qui écrit sans arrêt ne fait pas relire sans arrêt : un cinquième du temps au plus, ou toutes les 10 s. */
const restAfter = (ms: number) => Math.min(4 * ms, 10_000);

/** Les dossiers que des graphes montrent. */
const held = new Map<string, number>();
/** Les derniers quittés restent prêts ; au-delà, ils prenaient des dizaines de Mo chacun jusqu'à la fermeture d'Atlas. */
const KEPT_READS = 3;
/** Garde un dossier en mémoire tant qu'un graphe le montre. Rend de quoi le lâcher. */
export function holdGraph(root: string) {
  held.set(root, (held.get(root) ?? 0) + 1);
  return () => {
    held.set(root, held.get(root)! - 1);
    forgetOldReads();
  };
}
function forgetOldReads() {
  const { reads } = useGraphStore.getState();
  const old = [...restUntil.keys()]
    .filter((root) => reads[root] !== undefined && !held.get(root) && !reading.has(root))
    .slice(0, -KEPT_READS);
  if (old.length === 0) return;
  const kept = { ...reads };
  for (const root of old) {
    delete kept[root];
    versions.delete(root);
    restUntil.delete(root);
  }
  useGraphStore.setState({ reads: kept });
}

async function readGraph(root: string) {
  const known = versions.get(root);
  let scan: GraphData | null = null;
  versions.delete(root);
  try {
    const response = await atlasRequest("/api/atlas/graph", {
      path: root,
      ...(known && { known }),
      ...(wantsDates() && { dated: "1" }),
    });
    // Rien n'a changé : le graphe ne bouge pas.
    if (response.status === 204 && known) {
      versions.set(root, known);
      return;
    }
    if (response.ok) scan = readScan((await response.json()) as GraphScan, root);
    const version = response.headers.get("etag");
    if (scan && version) versions.set(root, version);
  } catch {
    // Le serveur ne répond pas : `failed`, plus bas.
  }
  useGraphStore.setState(({ reads }) => ({
    reads: {
      ...reads,
      [root]: scan ? { scan, failed: false } : { scan: reads[root]?.scan ?? null, failed: true },
    },
  }));
}

const reading = new Map<string, { isStale: boolean; readonly done: Promise<void> }>();
/** Une lecture à la fois par dossier ; demandée pendant une autre, elle suit : ce qui a changé entre-temps compte. */
export function loadGraph(root: string): Promise<void> {
  const current = reading.get(root);
  if (current) {
    current.isStale = true;
    return current.done;
  }
  const readAll = async () => {
    do {
      entry.isStale = false;
      const startedAt = Date.now();
      await readGraph(root);
      const now = Date.now();
      restUntil.delete(root);
      restUntil.set(root, now + restAfter(now - startedAt));
    } while (entry.isStale);
    reading.delete(root);
    forgetOldReads();
  };
  const entry = { isStale: false, done: Promise.resolve().then(readAll) };
  reading.set(root, entry);
  return entry.done;
}

const planned = new Map<string, Promise<void>>();
/** Quelque chose a pu changer : relit le dossier dès qu'il s'est reposé, une fois pour toutes les demandes. */
export function refreshGraph(root: string) {
  const known = planned.get(root);
  if (known) return known;
  const wait = async () => {
    await reading.get(root)?.done;
    const rest = Math.max(0, (restUntil.get(root) ?? 0) - Date.now());
    await new Promise((resolve) => setTimeout(resolve, rest));
    planned.delete(root);
    // Fenêtre cachée : elle relira à son retour.
    if (held.get(root) && !document.hidden) void loadGraph(root);
  };
  const soon = wait();
  planned.set(root, soon);
  return soon;
}

/** L'arborescence en haut à gauche. */
export async function loadRoots(top: string) {
  const response = await atlasRequest("/api/atlas/graph/folders", { path: top }).catch(() => null);
  if (!response?.ok) return;
  const found = (await response.json()) as ReadonlyArray<GraphRoot>;
  useGraphStore.setState(({ roots }) => ({ roots: { ...roots, [top]: found } }));
}

const RETRY_MS = 10_000;
/** Relit le dossier dès qu'un de ses markdown change, jusqu'à `signal`. */
export async function followGraph(root: string, signal: AbortSignal) {
  while (!signal.aborted) {
    const status = await atlasRequest("/api/atlas/graph/changes", { path: root }, { signal }).then(
      (response) => response.status,
      () => 0,
    );
    if (status === 200) await refreshGraph(root);
    else if (status !== 204 && !signal.aborted)
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
}

const LOOK_AGAIN_MS = 2_000;
/** Donne ce que la session a lu, puis de nouveau à chaque lecture de plus, jusqu'à `signal`. */
export const followThread = (
  id: string,
  signal: AbortSignal,
  onRead: (entries: ReadonlyArray<GraphThreadEntry>) => void,
) => followRoute("/api/atlas/graph/thread", id, signal, onRead);
/** Redemande à une route ce qu'elle sait d'une session ; `onRead` ne reçoit que ce qui a changé. */
export async function followRoute<Answer>(
  route: string,
  id: string,
  signal: AbortSignal,
  onRead: (answer: Answer) => void,
) {
  let known = "";
  while (!signal.aborted) {
    try {
      const response = await atlasRequest(route, { id, known }, { signal });
      if (response.status === 200) {
        const answer = (await response.json()) as Answer;
        known = response.headers.get("etag") ?? "";
        if (!signal.aborted) onRead(answer);
      }
    } catch {
      // Le serveur ne répond pas : on redemande.
    }
    do await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
    while (document.hidden && !signal.aborted);
  }
}

/** Où mène `[[target]]`, écrit dans un fichier du dossier `from` et lu depuis `root` ; chemin complet, avec `/`. */
export const findLinkedFile = (from: string, target: string, root: string) =>
  atlasRequest("/api/atlas/graph/link", { path: from, target, root })
    .then((response) => (response.status === 200 ? response.text() : null))
    .catch(() => null);

/** Ouvre le fichier dans son logiciel, par l'explorateur Windows. */
export const openGraphFile = (path: string) =>
  atlasRequest("/api/atlas/graph/open", { path }, { method: "POST" })
    .then((response) => response.ok)
    .catch(() => false);
