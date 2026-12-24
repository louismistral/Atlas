// oxlint-disable effecttsgo/node-builtin-import -- lit les fichiers source de T3.
// [Atlas] A35 : calcul du graphe des fichiers et branchement du panneau.
import * as NodeFS from "node:fs";
import type { GraphFolder } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import {
  buildGraph,
  childFolder,
  DEFAULT_GRAPH_FILTERS,
  extensionCounts,
  familyOf,
  type GraphView,
  parentFolder,
  pathFromTop,
  topFolder,
} from "./graph";
import { type GraphPane, setGraphFilters, updateGraphView, useGraphStore } from "./graphStore";

const names = (count: number, extension: string) =>
  Array.from({ length: count }, (_, index) => `${index}${extension}`);
const view = (over: Partial<GraphView> = {}): GraphView => ({
  ...DEFAULT_GRAPH_FILTERS,
  toggled: {},
  expanded: [],
  ...over,
});
const TREE: GraphFolder = [
  "Projet",
  [
    ["photos", [], ["a.png"]],
    ["docs", [["deep", [["deeper", [["last", [], ["règle.md", "x.py"]]], []]], []]], ["b.md"]],
  ],
  ["CLAUDE.md", "poster.psd", "Makefile"],
];
const shown = (over?: Partial<GraphView>) =>
  buildGraph(TREE, view(over)).map((node) => `${node.kind} ${node.path || "."} ${node.count}`);

it("montre les .md, même très profonds, et pas les dossiers qui n'en ont pas", () => {
  expect(shown()).toEqual([
    "folder . 3",
    "folder docs 2",
    "folder docs/deep 1",
    "folder docs/deep/deeper 1",
    "file docs/b.md 1",
    "file CLAUDE.md 1",
  ]);
  // Fermé à la profondeur 3, puis ouvert à la main.
  expect(shown({ toggled: { "docs/deep/deeper": true } })).toContain(
    "folder docs/deep/deeper/last 1",
  );
  expect(shown({ depth: 99 })).toContain("file docs/deep/deeper/last/règle.md 1");
});

it("trie par famille et par extension", () => {
  expect(["a.MD", "a.3dm", "a.png", "a.ps1", "Makefile", ".gitignore"].map(familyOf)).toEqual([
    "instructions",
    "work",
    "assets",
    "code",
    "other",
    "other",
  ]);
  expect(shown({ families: ["work"] })).toEqual(["folder . 1", "file poster.psd 1"]);
  expect(shown({ hiddenExtensions: [".md"] })).toEqual(["folder . 0"]);
  expect(extensionCounts(TREE).get(".md")).toBe(3);
});

it("remonte jusqu'au second brain, ou ailleurs jusqu'au dossier d'un projet, et pas plus haut", () => {
  const brain = "C:\\Users\\l\\Documents\\00 - Second Brain";
  expect(parentFolder(`${brain}\\Systems\\AI System`, [])).toBe(`${brain}\\Systems`);
  expect(parentFolder(`${brain}\\Systems\\`, [])).toBe(brain);
  expect(parentFolder(brain, [])).toBeNull();
  expect(parentFolder(`${brain} Temp\\x`, [])).toBeNull();
  expect(parentFolder("D:\\jeu\\src\\ui", ["d:/jeu/"])).toBe("D:\\jeu\\src");
  expect(parentFolder("D:\\jeu\\src", ["d:/jeu/"])).toBe("D:\\jeu");
  expect(parentFolder("D:\\jeu", ["d:/jeu/"])).toBeNull();
  expect(parentFolder("D:", ["D:"])).toBeNull();
  expect(topFolder(`${brain}\\Systems\\AI System`, ["C:/Users"])).toBe(brain);
  expect(topFolder(`${brain}\\Systems\\AI System`, [])).toBe(brain);
  expect(topFolder("E:\\seul\\x", [])).toBe("E:\\seul\\x");
  expect(pathFromTop(brain, `${brain}\\Systems\\AI System`)).toBe("Systems/AI System/");
  expect(pathFromTop(brain, brain)).toBe("");
  expect(childFolder(brain, "Systems/AI System")).toBe(`${brain}\\Systems\\AI System`);
});

it("regroupe les fichiers au-delà de 99 éléments, jusqu'à ce qu'on déplie", () => {
  const kinds = (count: number, expanded: string[] = []) =>
    buildGraph(["p", [], names(count, ".md")], view({ expanded })).map((node) => node.kind);
  expect(kinds(99)).toHaveLength(100);
  expect(kinds(100)).toEqual(["folder", "more"]);
  expect(kinds(100, [""])).toHaveLength(101);
});

it("ne superpose jamais deux points, même très nombreux ou très inégaux", () => {
  const trees: GraphFolder[] = [
    TREE,
    ["p", [["big", [], names(99, ".md")]], names(3, ".md")],
    ["p", names(60, "").map((name): GraphFolder => [name, [], names(40, ".md")]), []],
  ];
  for (const tree of trees) {
    const nodes = buildGraph(tree, view({ depth: 99 }));
    let closest = Number.POSITIVE_INFINITY;
    nodes.forEach((a, index) => {
      for (const b of nodes.slice(index + 1))
        closest = Math.min(closest, Math.hypot(a.x - b.x, a.y - b.y));
    });
    expect(closest).toBeGreaterThan(12.5);
  }
});

it("chaque graphe a sa vue ; un nouveau part de la dernière vue de son dossier, puis n'en dépend plus", () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => ({ id, folder: "C:/x" })) as [
    GraphPane,
    GraphPane,
    GraphPane,
  ];
  const families = ({ id, folder }: GraphPane) =>
    useGraphStore.getState().views[`${id}:${folder}`]?.families;
  updateGraphView(a);
  setGraphFilters(a, { families: ["assets"] });
  updateGraphView(b);
  expect(families(b)).toEqual(["assets"]);
  setGraphFilters(a, { families: ["code"] });
  expect([families(a), families(b)]).toEqual([["code"], ["assets"]]);
  // Un autre dossier reprend les derniers filtres choisis, pas la vue de celui-ci.
  updateGraphView(a, { expanded: ["photos"] });
  updateGraphView({ ...c, folder: "C:/y" });
  expect(useGraphStore.getState().views["c:C:/y"]).toMatchObject({
    families: ["code"],
    expanded: [],
  });
});

it("le graphe est branché", () => {
  const read = (path: string) => NodeFS.readFileSync(new URL(path, import.meta.url), "utf8");
  expect(read("../../components/Sidebar.tsx")).toContain("<GraphSidebarRow />");
  expect(read("../panes/AtlasPanes.tsx")).toContain("<AtlasGraphPane");
  expect(read("../../components/ThreadRouteView.tsx")).toContain("routeGraph={");
  expect(read("../../routes/_chat.tsx")).toContain("useShownGraph(modalOpen)");
  expect(read("../../../../server/src/server.ts")).toContain("AtlasGraphRoute.layer");
});
