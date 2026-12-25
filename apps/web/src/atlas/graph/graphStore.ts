// [Atlas] A35 : état des graphes. Chaque graphe a ses réglages, ses bulles dépliées et son cadrage, quel que soit le
// dossier au centre ; ils restent tant qu'Atlas est ouvert. Les derniers réglages choisis sont gardés sur l'appareil,
// pour les prochains graphes.
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type EnvironmentId,
  type GraphFolder,
  type GraphScan,
  type ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary/target";
import { resolveStorage } from "../../lib/storage";
import { useRightPanelStore } from "../../rightPanelStore";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import type { GraphCamera } from "./camera";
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
  /** Par dossier du haut : ses sous-dossiers, jusqu'aux projets. */
  readonly folders: Readonly<Record<string, GraphFolder>>;
  /** Par graphe. */
  readonly views: Readonly<Record<string, GraphPaneView>>;
  /** Par graphe ; sans cadrage, le graphe entier est montré, et le reste quand le panneau change de taille. */
  readonly cameras: Readonly<Record<string, GraphCamera | null>>;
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
      folders: {},
      views: {},
      cameras: {},
      trails: {},
    }),
    {
      name: "atlas:graph",
      version: 6,
      // Version 1 : d'autres familles, les filtres repartent de zéro. Version 5 : Group above a un
      // curseur ; un seuil plus haut que son bout veut dire sans limite. Version 6 : `showFolders`.
      migrate: (saved, version) => {
        const kept = saved as Pick<GraphStore, "filters" | "lastFolder" | "lastSession">;
        const filters = { ...DEFAULT_GRAPH_FILTERS, ...(version > 1 && kept.filters) };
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

export const useGraphCamera = ({ id }: GraphPane) =>
  useGraphStore((state) => state.cameras[id]) ?? null;
/** Null : tout le graphe. */
export const setGraphCamera = ({ id }: GraphPane, camera: GraphCamera | null) =>
  useGraphStore.setState(({ cameras }) => ({ cameras: { ...cameras, [id]: camera } }));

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
  const camera = state.cameras[pane.id];
  const moved = buildGraph(scan.tree, view, {
    selected,
    expanded: expandedInside(pane.folder, expanded),
  }).find((entry) => entry.kind === "folder" && entry.path === path);
  if (camera && moved)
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

async function graphRequest(
  route: string,
  params: { readonly path: string; readonly target?: string; readonly root?: string },
  init?: RequestInit,
) {
  const token = await readDesktopPrimaryBearerToken();
  const url = new URL(resolvePrimaryEnvironmentHttpUrl(route), window.location.href);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return fetch(url, {
    ...init,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    // Desktop sends its token without cookies, like A32: its CORS refuses credentials.
    credentials: token ? "omit" : "include",
  });
}

let loads = 0;
/** Par dossier : le numéro de la dernière lecture affichée, et son texte. */
const applied = new Map<string, { readonly load: number; readonly text: string | null }>();
export async function loadGraph(root: string) {
  loads += 1;
  const load = loads;
  const text = await graphRequest("/api/atlas/graph", { path: root })
    .then((response) => (response.ok ? response.text() : null))
    .catch(() => null);
  const last = applied.get(root);
  if (last && last.load > load) return;
  applied.set(root, { load, text });
  // Rien n'a changé : le graphe ne bouge pas.
  if (last && last.text === text) return;
  const scan = text === null ? null : readScan(JSON.parse(text) as GraphScan, root);
  useGraphStore.setState(({ reads }) => ({
    reads: {
      ...reads,
      [root]: scan ? { scan, failed: false } : { scan: reads[root]?.scan ?? null, failed: true },
    },
  }));
}

/** Les dossiers du second brain, jusqu'aux projets. */
export async function loadFolders(top: string) {
  const response = await graphRequest("/api/atlas/graph/folders", { path: top }).catch(() => null);
  if (!response?.ok) return;
  const folder = (await response.json()) as GraphFolder;
  useGraphStore.setState(({ folders }) => ({ folders: { ...folders, [top]: folder } }));
}

const RETRY_MS = 10_000;
/** Relit le dossier dès qu'un de ses markdown change, jusqu'à `signal`. */
export async function followGraph(root: string, signal: AbortSignal) {
  while (!signal.aborted) {
    const status = await graphRequest("/api/atlas/graph/changes", { path: root }, { signal }).then(
      (response) => response.status,
      () => 0,
    );
    if (status === 200) void loadGraph(root);
    else if (status !== 204 && !signal.aborted)
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
}

/** Où mène `[[target]]`, écrit dans un fichier du dossier `from` et lu depuis `root` ; chemin complet, avec `/`. */
export const findLinkedFile = (from: string, target: string, root: string) =>
  graphRequest("/api/atlas/graph/link", { path: from, target, root })
    .then((response) => (response.status === 200 ? response.text() : null))
    .catch(() => null);

/** Ouvre le fichier dans son logiciel, par l'explorateur Windows. */
export const openGraphFile = (path: string) =>
  graphRequest("/api/atlas/graph/open", { path }, { method: "POST" })
    .then((response) => response.ok)
    .catch(() => false);
