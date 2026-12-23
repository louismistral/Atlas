// [Atlas] A35 : état du panneau Graph. Le tri est gardé sur l'appareil ; ce qui est ouvert dans chaque
// dossier et le cadrage restent tant qu'Atlas est ouvert, pour retrouver le graphe en revenant sur l'onglet.
import type { GraphScan } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary/target";
import { resolveStorage } from "../../lib/storage";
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
export interface GraphRoot {
  readonly scan: GraphScan | null;
  readonly failed: boolean;
  readonly toggled: GraphView["toggled"];
  readonly expanded: GraphView["expanded"];
  readonly selected: string | null;
  /** Null : le graphe entier est cadré, et le reste quand le panneau change de taille. */
  readonly camera: GraphCamera | null;
}
const EMPTY_ROOT: GraphRoot = {
  scan: null,
  failed: false,
  toggled: {},
  expanded: [],
  selected: null,
  camera: null,
};

interface GraphStore {
  readonly filters: GraphFilters;
  readonly roots: Readonly<Record<string, GraphRoot>>;
}

export const useGraphStore = create<GraphStore>()(
  persist((): GraphStore => ({ filters: DEFAULT_GRAPH_FILTERS, roots: {} }), {
    name: "atlas:graph",
    version: 1,
    storage: createJSONStorage(() =>
      resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
    ),
    partialize: ({ filters }) => ({ filters }),
  }),
);

export const graphRoot = (state: GraphStore, root: string) => state.roots[root] ?? EMPTY_ROOT;

export function updateGraphRoot(root: string, change: Partial<GraphRoot>) {
  useGraphStore.setState((state) => ({
    roots: { ...state.roots, [root]: { ...graphRoot(state, root), ...change } },
  }));
}

export function setGraphFilters(change: Partial<GraphFilters>) {
  useGraphStore.setState((state) => ({
    filters: { ...state.filters, ...change },
    roots: Object.fromEntries(
      Object.entries(state.roots).map(([path, root]) => [path, { ...root, camera: null }]),
    ),
  }));
}

/** Ouvre ou ferme un dossier, ou déplie sa bulle, sans que le point cliqué bouge à l'écran. */
export function changeGraphFolder(
  root: string,
  node: GraphNode,
  camera: GraphCamera,
  change: "toggle" | "expand",
) {
  const state = useGraphStore.getState();
  const current = graphRoot(state, root);
  if (current.scan === null) return;
  const { path } = node;
  const next =
    change === "expand"
      ? { toggled: current.toggled, expanded: [...current.expanded, path] }
      : {
          toggled: { ...current.toggled, [path]: !node.open },
          expanded: current.expanded.filter((entry) => entry !== path),
        };
  const moved = buildGraph(current.scan.tree, { ...state.filters, ...next }).find(
    (entry) => entry.kind === "folder" && entry.path === path,
  );
  updateGraphRoot(root, {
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
    .then(async (response) => (response.ok ? ((await response.json()) as GraphScan) : null))
    .catch(() => null);
  if (latestLoad.get(root) !== load) return;
  updateGraphRoot(root, scan ? { scan, failed: false } : { failed: true });
}

/** Ouvre le fichier dans son logiciel, par l'explorateur Windows. */
export const openGraphFile = (path: string) =>
  graphRequest("/api/atlas/graph/open", path, { method: "POST" })
    .then((response) => response.ok)
    .catch(() => false);
