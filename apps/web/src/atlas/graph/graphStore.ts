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
import { type SortedFolder, sortFolder } from "./families";
import {
  buildGraph,
  DEFAULT_GRAPH_FILTERS,
  type GraphFilters,
  type GraphNode,
  type GraphView,
} from "./graph";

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
  readonly scan: (Omit<GraphScan, "tree"> & { readonly tree: SortedFolder }) | null;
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
      version: 2,
      // Version 1 : d'autres familles. Les filtres repartent de zéro, le reste est gardé.
      migrate: (saved) => ({
        ...(saved as Pick<GraphStore, "lastFolder" | "lastSession">),
        filters: DEFAULT_GRAPH_FILTERS,
      }),
      storage: createJSONStorage(() =>
        resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
      ),
      partialize: ({ filters, lastFolder, lastSession }) => ({ filters, lastFolder, lastSession }),
    },
  ),
);

export const useGraphRead = (folder: string) =>
  useGraphStore((state) => state.reads[folder]) ?? NOT_READ;

const viewKey = ({ id, folder }: GraphPane) => `${id}:${folder}`;
const savedView = (state: GraphStore, pane: GraphPane) =>
  state.views[viewKey(pane)] ?? state.views[pane.folder];
const newView = (filters: GraphFilters): GraphPaneView => ({
  ...filters,
  toggled: {},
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
export function setGraphFilters(pane: GraphPane, change: Partial<GraphFilters>) {
  updateGraphView(pane, { ...change, camera: null });
  useGraphStore.setState((state) => ({ filters: { ...state.filters, ...change } }));
}

/** Ouvre ou ferme un dossier, ou déplie sa bulle, sans que le point cliqué bouge à l'écran. */
export function changeGraphFolder(
  pane: GraphPane,
  node: GraphNode,
  camera: GraphCamera,
  change: "toggle" | "expand",
) {
  const state = useGraphStore.getState();
  const view = savedView(state, pane);
  const scan = state.reads[pane.folder]?.scan;
  if (!view || !scan) return;
  const { path } = node;
  const next =
    change === "expand"
      ? { toggled: view.toggled, expanded: [...view.expanded, path] }
      : {
          toggled: { ...view.toggled, [path]: !node.open },
          expanded: view.expanded.filter((entry) => entry !== path),
        };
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

async function graphRequest(route: string, path: string, init?: RequestInit) {
  const token = await readDesktopPrimaryBearerToken();
  const url = new URL(resolvePrimaryEnvironmentHttpUrl(route), window.location.href);
  url.searchParams.set("path", path);
  return fetch(url, {
    ...init,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    // Desktop sends its token without cookies, like A32: its CORS refuses credentials.
    credentials: token ? "omit" : "include",
  });
}

const latestLoad = new Map<string, symbol>();
export async function loadGraph(root: string) {
  const load = Symbol(root);
  latestLoad.set(root, load);
  const scan = await graphRequest("/api/atlas/graph", root)
    .then(async (response) => {
      if (!response.ok) return null;
      const scan = (await response.json()) as GraphScan;
      // Rangé une fois ici : le graphe est recalculé à chaque déplacement.
      return { ...scan, tree: sortFolder(scan.tree, root) };
    })
    .catch(() => null);
  if (latestLoad.get(root) !== load) return;
  useGraphStore.setState(({ reads }) => ({
    reads: {
      ...reads,
      [root]: scan ? { scan, failed: false } : { scan: reads[root]?.scan ?? null, failed: true },
    },
  }));
}

/** Ouvre le fichier dans son logiciel, par l'explorateur Windows. */
export const openGraphFile = (path: string) =>
  graphRequest("/api/atlas/graph/open", path, { method: "POST" })
    .then((response) => response.ok)
    .catch(() => false);
