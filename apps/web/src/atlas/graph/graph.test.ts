// oxlint-disable effecttsgo/node-builtin-import -- lit les fichiers source de T3.
// [Atlas] A35 : calcul du graphe des fichiers et branchement du panneau.
import * as NodeFS from "node:fs";
import type { GraphFolder } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { sortFolder } from "./families";
import {
  buildGraph,
  childFolder,
  DEFAULT_GRAPH_FILTERS,
  filterCounts,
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
const SCANNED: GraphFolder = [
  "Projet",
  [
    ["photos", [], ["a.png"]],
    ["docs", [["deep", [["deeper", [["last", [], ["règle.md", "x.py"]]], []]], []]], ["b.md"]],
  ],
  ["CLAUDE.md", "poster.psd", "Makefile"],
];
const TREE = sortFolder(SCANNED, "C:\\Projet");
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

const kinds = (path: string, ...files: string[]) =>
  sortFolder(["x", [], files], path)[2].map(({ family, division }) =>
    division === null ? family : `${family}/${division}`,
  );

it("range par famille selon l'extension, et selon le nom quand elle ne dit rien", () => {
  expect(kinds("C:/x", "a.PDF", "a.3dm", "a.png", "a.ps1", "a.log", "Makefile")).toEqual([
    "documents",
    "design",
    "assets",
    "code",
    "system",
    "other",
  ]);
  expect(kinds("C:/x", "README.md", "LICENSE", "license.txt", "README.webp")).toEqual([
    "documents",
    "documents",
    "documents",
    "assets",
  ]);
  expect(kinds("C:/x", "a.json", ".gitignore", ".env.example")).toEqual(
    Array(3).fill("data/otherData"),
  );
  expect(kinds("C:/x", ".env", ".env.local", "prod.env", "a.pem")).toEqual(
    Array(4).fill("data/secrets"),
  );
});

it("divise les notes par leur nom et leur emplacement, même au-dessus du centre", () => {
  const files = ["CLAUDE.md", "TASKS.md", "a.md"];
  expect(kinds("C:/x", ...files)).toEqual([
    "notes/instructions",
    "notes/tracking",
    "notes/otherNotes",
  ]);
  expect(kinds("C:\\p\\Skills\\atlas", ...files)).toEqual([
    "notes/instructions",
    "notes/skills",
    "notes/skills",
  ]);
  expect(kinds("C:/p/memory", "a.md")).toEqual(["notes/memory"]);
  // Un skill hors d'un dossier `skills` : tout ce qui est sous son SKILL.md.
  const skill = sortFolder(["s", [["sub", [], ["b.md"]]], ["SKILL.md"]], "C:/s");
  expect(skill[1][0]![2][0]!.division).toBe("skills");
});

it("filtre sur trois niveaux : famille, division, extension", () => {
  expect(shown({ families: ["design"] })).toEqual(["folder . 1", "file poster.psd 1"]);
  expect(shown({ hiddenExtensions: [".md"] })).toEqual(["folder . 0"]);
  expect(shown({ hiddenDivisions: ["otherNotes"] })).toEqual(["folder . 1", "file CLAUDE.md 1"]);
  const { families, divisions, extensions } = filterCounts(
    TREE,
    view({ hiddenDivisions: ["otherNotes"] }),
  );
  // Une division éteinte garde son nombre, mais ses fichiers ne comptent plus dans les extensions.
  expect(families.get("notes")).toBe(3);
  expect(divisions.get("otherNotes")).toBe(2);
  expect([...extensions]).toEqual([[".md", 1]]);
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
  const drawn = (count: number, expanded: string[] = []) =>
    buildGraph(sortFolder(["p", [], names(count, ".md")], "p"), view({ expanded })).map(
      (node) => node.kind,
    );
  expect(drawn(99)).toHaveLength(100);
  expect(drawn(100)).toEqual(["folder", "more"]);
  expect(drawn(100, [""])).toHaveLength(101);
});

it("ne superpose jamais deux points, même très nombreux ou très inégaux", () => {
  const trees: GraphFolder[] = [
    SCANNED,
    ["p", [["big", [], names(99, ".md")]], names(3, ".md")],
    ["p", names(60, "").map((name): GraphFolder => [name, [], names(40, ".md")]), []],
  ];
  for (const tree of trees) {
    const nodes = buildGraph(sortFolder(tree, "p"), view({ depth: 99 }));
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
