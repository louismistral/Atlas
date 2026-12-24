// [Atlas] A35 : état des graphes. Chaque zone a son cadrage, ses dossiers ouverts et ses filtres ; ils restent
// tant qu'Atlas est ouvert. Les derniers filtres choisis sont gardés sur l'appareil, pour les prochains graphes.
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { GraphScan, ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary/target";
import { resolveStorage } from "../../lib/storage";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import {
  buildGraph,
  DEFAULT_GRAPH_FILTERS,
  type GraphFilters,
  type GraphNode,
  type GraphView,
} from "./graph";
import { type GraphData, readScan } from "./links";

/** Point du graphe au centre du panneau, et zoom. */
export interface GraphCamera {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}
interface GraphPaneView extends GraphView {
  /** Null : le graphe entier est cadré, et le reste quand le panneau change de taille. */
  readonly camera: GraphCamera | null;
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
  /** Par graphe, et par dossier : la dernière vue de ce dossier, d'où part un nouveau graphe. */
  readonly views: Readonly<Record<string, GraphPaneView>>;
}

export const useGraphStore = create<GraphStore>()(
  persist(
    (): GraphStore => ({
      filters: DEFAULT_GRAPH_FILTERS,
      lastFolder: "",
      lastSession: { thread: null, draft: null },
      reads: {},
      views: {},
    }),
    {
      name: "atlas:graph",
      version: 3,
      // Version 1 : d'autres familles, les filtres repartent de zéro. Version 2 : sans les liens.
      migrate: (saved, version) => {
        const kept = saved as Pick<GraphStore, "filters" | "lastFolder" | "lastSession">;
        const filters = { ...DEFAULT_GRAPH_FILTERS, ...(version === 2 && kept.filters) };
        return { ...kept, filters };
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

export const viewKey = ({ id, folder }: GraphPane) => `${id}:${folder}`;
const savedView = (state: GraphStore, pane: GraphPane) =>
  state.views[viewKey(pane)] ?? state.views[pane.folder];
const newView = (filters: GraphFilters): GraphPaneView => ({
  ...filters,
  expanded: [],
  camera: null,
});

export function useGraphView(pane: GraphPane) {
  const saved = useGraphStore((state) => savedView(state, pane));
  const filters = useGraphStore((state) => state.filters);
  return saved ?? newView(filters);
}
/** Sans changement, donne au graphe sa propre vue : il ne suit plus les autres graphes du même dossier. */
export function updateGraphView(pane: GraphPane, change: Partial<GraphPaneView> = {}) {
  useGraphStore.setState((state) => {
    const view = { ...(savedView(state, pane) ?? newView(state.filters)), ...change };
    return { views: { ...state.views, [viewKey(pane)]: view, [pane.folder]: view } };
  });
}
/** `camera` : le cadrage à garder quand le changement ne déplace pas les points. */
export function setGraphFilters(
  pane: GraphPane,
  change: Partial<GraphFilters>,
  camera: GraphCamera | null = null,
) {
  updateGraphView(pane, { ...change, camera });
  useGraphStore.setState((state) => ({ filters: { ...state.filters, ...change } }));
}

/** Déplie la bulle « +N » d'un dossier, sans que ce dossier bouge à l'écran. */
export function expandGraphFolder(pane: GraphPane, node: GraphNode, camera: GraphCamera) {
  const state = useGraphStore.getState();
  const view = savedView(state, pane);
  const scan = state.reads[pane.folder]?.scan;
  if (!view || !scan) return;
  const { path } = node;
  const next = { expanded: [...view.expanded, path] };
  const moved = buildGraph(scan.tree, { ...view, ...next }).find(
    (entry) => entry.kind === "folder" && entry.path === path,
  );
  updateGraphView(pane, {
    ...next,
    ...(moved && {
      camera: {
        x: camera.x + moved.x - node.x,
        y: camera.y + moved.y - node.y,
        scale: camera.scale,
      },
    }),
  });
}

/** Les fichiers ouverts d'un graphe sont rangés dans le panneau latéral de T3 sous ce nom, puis sa zone. */
export const GRAPH_PANEL = "atlas-graph:";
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
  params: { readonly path: string; readonly target?: string },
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

/** Où mène `[[target]]`, écrit dans un fichier du dossier `from` ; chemin complet, avec `/`. */
export const findLinkedFile = (from: string, target: string) =>
  graphRequest("/api/atlas/graph/link", { path: from, target })
    .then((response) => (response.status === 200 ? response.text() : null))
    .catch(() => null);

/** Ouvre le fichier dans son logiciel, par l'explorateur Windows. */
export const openGraphFile = (path: string) =>
  graphRequest("/api/atlas/graph/open", { path }, { method: "POST" })
    .then((response) => response.ok)
    .catch(() => false);
