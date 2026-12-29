// oxlint-disable effecttsgo/node-builtin-import -- lit les fichiers source de T3.
// [Atlas] A35 : calcul du graphe des fichiers et branchement du panneau.
import * as NodeFS from "node:fs";
import type { GraphFolder, GraphScan } from "@t3tools/contracts/atlas";
import { expect, it, vi } from "vite-plus/test";
import { wordsHast } from "../../markdown/wordsHast";
import { fitCamera, fitRound, type GraphCamera, keepInPlace, zoomCamera } from "./camera";
import {
  carryDial,
  circlesOf,
  type Dial,
  type DialView,
  dragDial,
  frameDial,
  holdDial,
  isInHub,
  mostScale,
  placeDial,
  projectDial,
  spotAt,
  turnDial,
  wholeDial,
  wrap,
  zoomDial,
} from "./dial";
import { sortFolder } from "./families";
import {
  buildGraph,
  childFolder,
  deepestLevel,
  DEFAULT_GRAPH_FILTERS,
  filterCounts,
  folderTitle,
  folderToShow,
  firstRing,
  fullPath,
  type GraphFilters,
  parentFolder,
  pathInside,
  soloFilter,
  toggleDivision,
  toggleFamily,
  topFolder,
} from "./graph";
import {
  expandedInside,
  expandGraphFolder,
  graphPanelRef,
  newGraphTab,
  openInGraphPanel,
  setGraphCamera,
  setGraphFilters,
  updateGraphView,
  useGraphCameras,
  useGraphStore,
} from "./graphStore";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { folderEdges, followLinks, linkGraph, linkSide, missingFile, readScan } from "./links";
import { type GraphScene, moveScene, sceneOf } from "./motion";
import { noteLinkTarget, splitNoteLinks } from "./noteLinks";
import { placeConstellation } from "./looks/constellation";
import { placeCrown } from "./looks/crown";
import { placeLinkCircle } from "./looks/linkCircle";
import { branchesOf } from "./looks/look";
import { placeGalaxy } from "./looks/galaxy";
import { placeNerves, readModel } from "./looks/nerves";
import { placeOrbits } from "./looks/orbits";
import { placeShells } from "./looks/shells";
import { type SpaceLook, STROKE } from "./looks/space";
import { placeTokenCircle } from "./looks/tokenCircle";
import { placeWeb } from "./looks/web";
import { placeWheel } from "./looks/wheel";
import { highlight } from "./picture";
import { placeQuietNames, quietLength, quietNameAt } from "./quiet";
import { createSimulation } from "./simulation";
import { filesRead, layoutThread, placeSlices, weighThread } from "./thread";
import { birthsOf, createPast, firstCited, readDays } from "./time";
import { formatTokens } from "./tokens";
import { type Trail, visit } from "./trail";

const names = (count: number, extension: string) =>
  Array.from({ length: count }, (_, index) => `${index}${extension}`);
const view = (over: Partial<GraphFilters> = {}): GraphFilters => ({
  ...DEFAULT_GRAPH_FILTERS,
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
const EMPTY_SCAN: GraphScan = {
  tree: ["Projet", [], []],
  hidden: [],
  repos: [],
  unreadable: 0,
  truncated: false,
  links: { links: [], notion: {}, broken: 0, tokens: {} },
};
const shown = (over?: Partial<GraphFilters>, opened?: Parameters<typeof buildGraph>[2]) =>
  buildGraph(TREE, view(over), opened).map(
    (node) => `${node.kind} ${node.path || "."} ${node.count}`,
  );

it("montre les .md, même très profonds, et pas les dossiers qui n'en ont pas", () => {
  expect(shown()).toEqual([
    "folder . 3",
    "folder docs 2",
    "folder docs/deep 1",
    "folder docs/deep/deeper 1",
    "file docs/b.md 1",
    "file CLAUDE.md 1",
  ]);
  expect(shown({ depth: 99 })).toContain("file docs/deep/deeper/last/règle.md 1");
});

const kinds = (path: string, ...files: string[]) =>
  sortFolder(["x", [], files], path)[2].map(({ family, division }) =>
    division === null ? family : `${family}/${division}`,
  );

it("By folder V1 : le même écart entre tous les cercles", () => {
  const nodes = buildGraph(TREE, view(), undefined, firstRing);
  const gap = nodes.find(({ level }) => level === 1)!.radius;
  for (const { level, radius } of nodes) expect(radius).toBeCloseTo(level * gap, 6);
});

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
    readScan({ ...EMPTY_SCAN, tree: SCANNED }, "C:\\Projet").files.values(),
    view({ hiddenDivisions: ["otherNotes"] }),
  );
  // Une division éteinte garde son nombre, mais ses fichiers ne comptent plus dans les extensions.
  expect(families.get("notes")).toBe(3);
  expect(divisions.get("otherNotes")).toBe(2);
  expect(extensions).toEqual([{ extension: ".md", family: "notes", count: 1 }]);
});

it("range les extensions dans l'ordre des familles, et arrête Depth au fichier le plus profond", () => {
  const { files } = readScan(
    { ...EMPTY_SCAN, tree: ["x", [], ["a.py", "b.py", "README.md", "a.md", "a.psd"]] },
    "C:/x",
  );
  const all = view({ families: ["code", "notes", "documents", "design"] });
  // `README.md` est un document : l'extension garde la couleur des notes.
  expect(
    filterCounts(files.values(), all).extensions.map(
      ({ extension, family, count }) => `${extension} ${family} ${count}`,
    ),
  ).toEqual([".md notes 2", ".psd design 1", ".py code 2"]);
  const nested = readScan({ ...EMPTY_SCAN, tree: SCANNED }, "C:/Projet").files;
  expect(deepestLevel(nested, view())).toBe(5);
  expect(deepestLevel(nested, view({ families: ["assets"] }))).toBe(2);
  expect(deepestLevel(nested, view({ families: [] }))).toBe(1);
});

it("un nœud qui reste glisse, un nouveau sort de son dossier, un nœud en trop y rentre", () => {
  const sceneIn = (folder: string, over: Partial<GraphFilters>) => {
    const { tree } = readScan(
      { ...EMPTY_SCAN, tree: folder === "C:/Projet" ? SCANNED : SCANNED[1][1]! },
      folder,
    );
    return sceneOf(buildGraph(tree, view({ depth: 99, ...over })), folder);
  };
  const at = ({ nodes }: GraphScene, name: string) => nodes.find((node) => node.name === name)!;
  const place = ({ x, y }: { x: number; y: number }) => [x, y].map(Math.round);
  const notes = sceneIn("C:/Projet", {});
  const more = sceneIn("C:/Projet", { families: ["notes", "code"] });
  expect(moveScene(notes, sceneIn("C:/Projet", {}))).toBeNull();

  const adding = moveScene(notes, more)!;
  adding.moveTo(0);
  expect(place(at(adding.scene, "x.py"))).toEqual(place(at(notes, "last")));
  expect(at(adding.scene, "x.py").alpha).toBe(0);
  expect(adding.scene.nodes.slice(0, more.nodes.length).map(({ path }) => path)).toEqual(
    more.nodes.map(({ path }) => path),
  );
  const removing = moveScene(more, notes)!;
  removing.moveTo(1);
  expect(at(removing.scene, "x.py")).toMatchObject({ alpha: 0, leaving: true });
  expect(place(at(removing.scene, "x.py"))).toEqual(place(at(notes, "last")));

  // En entrant dans `docs`, il va au centre et le reste s'y replie ; interrompu, le mouvement repart de là où il est.
  const docs = sceneIn("C:/Projet/docs", {});
  const entering = moveScene(notes, docs)!;
  entering.moveTo(0);
  expect(place(at(entering.scene, "docs"))).toEqual(place(at(notes, "docs")));
  entering.moveTo(0.5);
  expect(at(entering.scene, "CLAUDE.md")).toMatchObject({ alpha: 0.5, leaving: true });
  const back = moveScene(entering.scene, notes)!;
  const halfway = place(at(entering.scene, "docs"));
  back.moveTo(0);
  expect(place(at(back.scene, "docs"))).toEqual(halfway);
  expect(at(back.scene, "CLAUDE.md")).toMatchObject({ alpha: 0.5, leaving: false });
  back.moveTo(1);
  expect(back.scene.nodes.map(place)).toEqual(notes.nodes.map(place));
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
  // `.claude` est l'autre dossier mère, même quand le compte entier est un projet ; pas celui d'un projet.
  const claude = "C:\\Users\\x\\.claude";
  expect(parentFolder(claude, ["C:\\Users\\x"])).toBeNull();
  expect(parentFolder(`${claude}\\skills\\un`, [])).toBe(`${claude}\\skills`);
  expect(parentFolder(`${claude}\\projects\\C--Users-x-Projet\\memory`, [])).toBe(
    `${claude}\\projects`,
  );
  expect(topFolder(`${brain}\\Systems\\.claude\\skills`, [])).toBe(brain);
  expect(pathInside(brain, `${brain.toLowerCase()}/Systems/AI System/`)).toBe("Systems/AI System");
  expect(pathInside(brain, brain)).toBe("");
  expect(pathInside(brain, `${brain} Temp\\x`)).toBeNull();
  expect(fullPath("C:\\x\\", "a/b.md")).toBe("C:/x/a/b.md");
  expect(fullPath("C:\\x", "")).toBe("C:/x");
  expect(fullPath("C:\\x", "C:/y/z.md")).toBe("C:/y/z.md");
  expect(childFolder(brain, "Systems/AI System")).toBe(`${brain}\\Systems\\AI System`);
});

it("choisit le dossier où montrer un fichier du chat : la session, son projet, ou le sien", () => {
  const brain = "C:\\Users\\l\\00 - Second Brain";
  const project = `${brain}\\Systems\\AI System`;
  const show = (path: string, session = "") =>
    folderToShow(path, session, ["D:\\", "D:\\jeu", `${brain}\\Systems`]);
  expect(show(`${project}\\01 - Action\\TASKS.md`)).toBe(project);
  expect(
    show(`${project}/01 - Action/x/a.md`.replaceAll("\\", "/"), `${project}\\01 - Action`),
  ).toBe(`${project}\\01 - Action`);
  expect(show(`${brain}/note.md`)).toBe(brain);
  expect(show(brain)).toBe(brain);
  expect(show("D:/jeu/src/a.ts", project)).toBe("D:\\jeu");
  expect(show("C:/Users/l/.claude/CLAUDE.md")).toBe("C:\\Users\\l\\.claude");
});

it("regroupe les fichiers au-delà du seuil, jusqu'à ce qu'on déplie ; le fichier regardé reste à part", () => {
  const drawn = (
    count: number,
    opened?: Parameters<typeof buildGraph>[2],
    over?: Partial<GraphFilters>,
  ) =>
    buildGraph(sortFolder(["p", [], names(count, ".md")], "p"), view(over), opened).map(
      (node) => node.name,
    );
  expect(drawn(99)).toHaveLength(100);
  expect(drawn(100)).toEqual(["p", "+100"]);
  expect(drawn(100, { expanded: [""] })).toHaveLength(101);
  expect(drawn(100, { selected: "7.md" })).toEqual(["p", "+99", "7.md"]);
  expect(drawn(5, {}, { bundle: 4 })).toEqual(["p", "+5"]);
});

it("montre toujours le fichier ou le dossier regardé, même au fond, éteint ou sans rien de visible", () => {
  const deep = "docs/deep/deeper/last/x.py";
  expect(shown({ depth: 1 }, { selected: deep })).toEqual([
    "folder . 4",
    "folder docs 3",
    "folder docs/deep 2",
    "folder docs/deep/deeper 2",
    "folder docs/deep/deeper/last 2",
    "file docs/deep/deeper/last/règle.md 1",
    `file ${deep} 1`,
    "file docs/b.md 1",
    "file CLAUDE.md 1",
  ]);
  expect(shown({ depth: 1 }, { selected: "photos" })).toContain("folder photos 0");
  expect(shown({ depth: 1 }, { selected: "C:/ailleurs/x.md" })).toEqual(shown({ depth: 1 }));
});

it("cache Temp et les dépôts, sauf quand le centre du graphe est dedans", () => {
  const folder: GraphFolder = [
    "P",
    [
      ["99 - Temp", [["repo", [], ["t.md"]]], ["t.md"]],
      ["00 - Repo", [["docs", [], ["r.md"]]], ["README.md", "r.md"]],
      ["99 - Tempo", [], ["m.md"]],
    ],
    ["a.md"],
  ];
  const scan = { ...EMPTY_SCAN, tree: folder, repos: ["00 - Repo", "99 - Temp/repo"] };
  const data = readScan(scan, "C:/99 - Temp/P");
  const paths = (places: GraphFilters["places"]) =>
    buildGraph(data.tree, view({ places, depth: 99 }))
      .filter((node) => node.kind === "file")
      .map((node) => node.path);
  expect(paths([])).toEqual(["99 - Tempo/m.md", "a.md"]);
  expect(paths(["temp"])).toEqual([
    "99 - Temp/repo/t.md",
    "99 - Temp/t.md",
    "99 - Tempo/m.md",
    "a.md",
  ]);
  expect(paths(["repos"])).toContain("00 - Repo/docs/r.md");
  const counts = filterCounts(data.files.values(), view());
  expect([...counts.places]).toEqual([
    ["temp", 2],
    ["repos", 3],
  ]);
  expect(counts.families.get("notes")).toBe(2);
  // Par liens aussi.
  expect(linkGraph(data, view()).nodes.map((node) => node.path)).toEqual([
    "a.md",
    "99 - Tempo/m.md",
  ]);
});

it("Ctrl+clic isole un filtre ; le même encore remet les autres", () => {
  const start = view({ families: ["notes", "design"], hiddenExtensions: [".psb"] });
  const next = (from: GraphFilters, ...args: [Parameters<typeof soloFilter>[1], string[]]) => ({
    ...from,
    ...soloFilter(from, ...args),
  });
  const design = { row: "families", id: "design" } as const;
  const notes = { row: "families", id: "notes" } as const;
  const alone = next(start, design, ["notes", "design"]);
  expect(alone.families).toEqual(["design"]);
  // Un autre à la suite : ce qu'il faudra remettre reste l'état du début.
  const other = next(alone, notes, ["design"]);
  expect(other.families).toEqual(["notes"]);
  expect(next(other, notes, ["notes"])).toEqual(start);
  // Seul depuis toujours : il n'y a rien à remettre, tout s'allume.
  expect(next(view(), notes, ["notes"]).families).toHaveLength(8);
  // Une division éteint aussi les familles sans division.
  const skills = { row: "divisions", id: "skills" } as const;
  const onlySkills = next(start, skills, ["instructions", "skills"]);
  expect(onlySkills.families).toEqual(["notes"]);
  expect(shownFiles(onlySkills, ["TASKS.md", "SKILL.md", "a.psd"], "C:/skills/x")).toEqual([
    "TASKS.md",
    "SKILL.md",
  ]);
  expect(shownFiles(onlySkills, ["TASKS.md", "a.psd"], "C:/x")).toEqual([]);
  expect(next(onlySkills, skills, ["skills"])).toEqual(start);
  // Une extension isolée le reste dans un dossier qui en a d'autres.
  const psd = { row: "extensions", id: ".psd" } as const;
  const onlyPsd = next(start, psd, [".md", ".psd"]);
  expect(shownFiles(onlyPsd, ["a.md", "b.psd", "c.ai", "d.psb"], "C:/x")).toEqual(["b.psd"]);
  expect(next(onlyPsd, psd, [".psd"])).toEqual(start);
});
const shownFiles = (filters: GraphFilters, files: string[], path: string) =>
  buildGraph(sortFolder(["x", [], files], path), filters)
    .slice(1)
    .map((node) => node.name);

it("une division s'allume et s'éteint avec sa famille", () => {
  const next = (from: GraphFilters, change: Partial<GraphFilters>) => ({ ...from, ...change });
  const files = ["CLAUDE.md", "TASKS.md", "a.md", ".env", "b.json"];
  const names = (filters: GraphFilters) => shownFiles(filters, files, "C:/x").toSorted();
  const start = view({ families: ["code"] });
  const tracking = next(start, toggleDivision(start, "tracking"));
  expect(names(tracking)).toEqual(["TASKS.md"]);
  const two = next(tracking, toggleDivision(tracking, "instructions"));
  expect(names(two)).toEqual(["CLAUDE.md", "TASKS.md"]);
  // La dernière éteinte éteint la famille, qui se rallume ensuite en entier.
  const none = next(tracking, toggleDivision(tracking, "tracking"));
  expect(none).toEqual(start);
  expect(names(next(none, toggleFamily(none, "notes")))).toEqual(["CLAUDE.md", "TASKS.md", "a.md"]);
  // Isoler une division éteint celles des autres familles : elles reviennent avec leur famille.
  const alone = next(start, soloFilter(start, { row: "divisions", id: "tracking" }, []));
  expect(names(next(alone, toggleFamily(alone, "data")))).toEqual([".env", "TASKS.md", "b.json"]);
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

const LINKED = readScan(
  {
    ...EMPTY_SCAN,
    tree: [
      "Projet",
      [
        ["a", [], ["CLAUDE.md", "TASKS.md"]],
        ["b", [], ["TASKS.md", "seul.md", "script.py", "pas cité.py"]],
      ],
      ["zebra.md", "CLAUDE.md"],
    ],
    links: {
      links: [
        ["CLAUDE.md", "a/TASKS.md"],
        ["a/TASKS.md", "CLAUDE.md"],
        ["CLAUDE.md", "b/script.py"],
        ["CLAUDE.md", "C:/ailleurs/CLAUDE.md"],
        ["a/CLAUDE.md", "notion:1"],
        ["b/TASKS.md", "a/TASKS.md"],
        ["b/TASKS.md", "a/CLAUDE.md"],
      ],
      notion: { "notion:1": { url: "https://app.notion.com/1", title: "Page", isDatabase: false } },
      broken: 0,
      tokens: {},
    },
  },
  "C:/Projet",
);

it("mode Links : tous les markdown, orphelins compris, et seulement les autres fichiers cités", () => {
  const drawn = (over: Partial<GraphFilters> = {}, extra: string | null = null) => {
    const { nodes, edges, main } = linkGraph(LINKED, view(over), extra);
    const name = (index: number) => nodes[index]!.name;
    return {
      main: nodes[main]?.path,
      names: nodes.map((node) => node.name).toSorted(),
      edges: edges.map(({ from, to, both }) => `${name(from)} ${both ? "<>" : ">"} ${name(to)}`),
    };
  };
  const both = drawn({ families: ["notes", "code"] });
  // Le `CLAUDE.md` le moins profond est au centre ; deux fichiers de même nom prennent celui de leur dossier.
  expect(both.main).toBe("CLAUDE.md");
  expect(both.names).toEqual(
    [
      "CLAUDE.md",
      "Page",
      "a/CLAUDE.md",
      "a/TASKS.md",
      "ailleurs/CLAUDE.md",
      "b/TASKS.md",
      "script.py",
      "seul.md",
      "zebra.md",
    ].toSorted(),
  );
  expect(both.edges).toContain("CLAUDE.md <> a/TASKS.md");
  expect(both.edges).toContain("CLAUDE.md > script.py");
  const notes = drawn({ notion: [] });
  expect(notes.names).not.toContain("script.py");
  expect(notes.names).not.toContain("Page");
  // Les pages et les bases de données de Notion se filtrent à part.
  expect(drawn({ notion: ["pages"] }).names).toContain("Page");
  expect(drawn({ notion: ["databases"] }).names).not.toContain("Page");
  // Sans les `CLAUDE.md`, le premier markdown du dossier prend le centre.
  expect(drawn({ hiddenDivisions: ["instructions"] }).main).toBe("zebra.md");
  // Un fichier regardé que rien ne montrerait s'ajoute, avec ses liens ; les autres ne changent rien.
  const missing = (path: string) => missingFile(LINKED, view(), path);
  expect(["zebra.md", "C:/ailleurs/CLAUDE.md", "absent.md"].map(missing)).toEqual([
    null,
    null,
    null,
  ]);
  expect(missing("b/pas cité.py")).toBe("b/pas cité.py");
  expect(drawn({}, "b/pas cité.py").names).toContain("pas cité.py");
  expect(missing("b/script.py")).toBe("b/script.py");
  expect(drawn({}, "b/script.py").edges).toContain("CLAUDE.md > script.py");
  // Du code seul : les notes qui le citent sont cachées, il reste.
  expect(drawn({ families: ["code"], notion: [] }).names).toEqual(["script.py"]);
  const { edges, main } = linkGraph(LINKED, view());
  expect(edges.flatMap((edge) => linkSide(edge, main) ?? [])).toMatchObject([
    { link: true, backlink: true },
    { link: true, backlink: false },
  ]);
});

it("montre une mémoire et ses notes quand le fichier qui la cite est caché", () => {
  const memory = "C:/.claude/projects/p/memory";
  const data = readScan(
    {
      ...EMPTY_SCAN,
      tree: ["Projet", [], ["CLAUDE.md"]],
      links: {
        links: [
          ["CLAUDE.md", `${memory}/MEMORY.md`],
          [`${memory}/MEMORY.md`, `${memory}/a.md`],
        ],
        notion: {},
        broken: 0,
        tokens: {},
      },
    },
    "C:/Projet",
  );
  const alone = soloFilter(view(), { row: "divisions", id: "memory" }, []);
  const { nodes, edges, main } = linkGraph(data, view(alone));
  expect(nodes.map(({ name }) => name).toSorted()).toEqual(["MEMORY.md", "a.md"]);
  expect(edges.map(({ from, to }) => [nodes[from]?.name, nodes[to]?.name])).toEqual([
    ["MEMORY.md", "a.md"],
  ]);
  expect(nodes[main]?.name).toBe("MEMORY.md");
});

it("revient en arrière et avance comme un navigateur", () => {
  const seen = ["a", "b", "b", "c"].reduce<Trail | undefined>(visit, undefined)!;
  expect(seen).toEqual({ paths: ["a", "b", "c"], at: 2 });
  const back = { ...seen, at: 0 };
  expect(visit(back, "a")).toBe(back);
  expect(visit(back, "d")).toEqual({ paths: ["a", "d"], at: 1 });
});

it("le « + » du panneau : le fichier cliqué ensuite a son onglet, et le suivant le remplace", () => {
  const pane = { id: "tabs", folder: "C:/x" };
  const ref = graphPanelRef(EnvironmentId.make("e"), pane.id, pane.folder);
  const panel = () => selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
  const tabs = () => panel().surfaces.map(({ id }) => id);
  openInGraphPanel(ref, pane, "C:/x/a.md");
  openInGraphPanel(ref, pane, "C:/x/b.md");
  expect(tabs()).toEqual(["file:b.md"]);
  newGraphTab(ref, pane, pane.folder);
  expect(tabs()).toEqual(["file:b.md", "files"]);
  // Rien n'est sélectionné en attendant le clic.
  expect(useGraphStore.getState().views[pane.id]!.cleared).toBe(panel());
  openInGraphPanel(ref, pane, "C:/x/c.md");
  expect(tabs()).toEqual(["file:b.md", "file:c.md"]);
  openInGraphPanel(ref, pane, "C:/x/d.md");
  expect(tabs()).toEqual(["file:b.md", "file:d.md"]);
});

it("mode Folders : un lien vers un fichier d'un dossier fermé mène à ce dossier, une seule fois", () => {
  const drawn = (over: Partial<GraphFilters>) => {
    const nodes = buildGraph(LINKED.tree, view(over));
    return folderEdges(LINKED, nodes, view(over))
      .map(({ from, to, both }) => `${nodes[from]!.path} ${both ? "<>" : ">"} ${nodes[to]!.path}`)
      .toSorted();
  };
  expect(drawn({})).toEqual([
    "CLAUDE.md <> a/TASKS.md",
    "b/TASKS.md > a/CLAUDE.md",
    "b/TASKS.md > a/TASKS.md",
  ]);
  expect(drawn({ depth: 1 })).toEqual(["CLAUDE.md <> a", "b > a"]);
  expect(drawn({ direction: "links" })).toEqual(["CLAUDE.md <> a/TASKS.md"]);
});

it("Links et Backlinks suivent les liens depuis le centre, de fichier en fichier", () => {
  const links = ["ab", "bc", "cb", "xb", "yz"].map((pair) => [pair[0]!, pair[1]!] as const);
  const followed = (direction: GraphFilters["direction"], start = "a") =>
    followLinks(links, start, direction).map((pair) => pair.join(""));
  expect(followed("both")).toEqual(["ab", "bc", "cb", "xb", "yz"]);
  expect(followed("links")).toEqual(["ab", "bc", "cb"]);
  expect(followed("backlinks")).toEqual([]);
  expect(followed("backlinks", "c")).toEqual(["ab", "bc", "cb", "xb"]);
});

it("trouve les [[liens]] d'un texte, avec leur titre et leur section", () => {
  const read = (text: string) =>
    splitNoteLinks(text)?.map((part) =>
      typeof part === "string" ? part : [noteLinkTarget(part.href), part.label],
    );
  expect(read("Voir [[01 - Action/TASKS.md]], [[~/.claude/é #1.md|le titre]].")).toEqual([
    "Voir ",
    ["01 - Action/TASKS.md", "01 - Action/TASKS.md"],
    ", ",
    ["~/.claude/é", "le titre"],
    ".",
  ]);
  expect(read("[[a.md#En cours]]")).toEqual([["a.md", "a.md#En cours"]]);
  expect(read("rien [ [ici]] [[]]")).toBeUndefined();
  expect(noteLinkTarget("#section")).toBeNull();
  // Mis en forme : deux `~` ne barrent pas le texte, et un exemple entre accents graves reste un exemple.
  const html = JSON.stringify(
    wordsHast("[[~/a.md]] et [[~/b.md]], `[[c.md]]`", {
      math: false,
      breaks: false,
      escapeHtml: false,
      insights: false,
      extensions: {},
    }),
  );
  expect(html.match(/#atlas-note:[^"]+/g)?.map(noteLinkTarget)).toEqual(["~/a.md", "~/b.md"]);
});

it("les forces s'arrêtent, gardent le principal au centre et ne superposent rien", () => {
  // Une étoile, une chaîne et des orphelins ; deux points partent du même endroit.
  const edges = [
    ...Array.from({ length: 60 }, (_, index) => ({ from: 3, to: index + 4, both: false })),
    ...Array.from({ length: 30 }, (_, index) => ({ from: index + 70, to: index + 71, both: true })),
  ];
  const start = Array.from({ length: 400 }, (_, index) =>
    index < 2 ? { x: 50, y: 50 } : undefined,
  );
  const settle = () => {
    const { forces } = DEFAULT_GRAPH_FILTERS;
    const simulation = createSimulation({ edges, pinned: 3, forces, start, heat: 1 });
    let steps = 0;
    for (; !simulation.isCold(); steps += 1) simulation.step();
    return { ...simulation, steps };
  };
  const { x, y, steps } = settle();
  expect(steps).toBeLessThan(400);
  expect([x[3], y[3]]).toEqual([0, 0]);
  let closest = Number.POSITIVE_INFINITY;
  x.forEach((left, a) => {
    for (let b = a + 1; b < x.length; b += 1)
      closest = Math.min(closest, Math.hypot(left - x[b]!, y[a]! - y[b]!));
  });
  expect(closest).toBeGreaterThan(9);
  expect(settle().x).toEqual(x);
});

it("le cadrage : la molette zoome sous le curseur, le panneau qui s'ouvre ne déplace rien", () => {
  const camera = { x: 10, y: -20, scale: 0.5 };
  const onScreen = (at: typeof camera, point: { x: number; y: number }, width: number) => [
    (point.x - at.x) * at.scale + width / 2,
    (point.y - at.y) * at.scale + 300,
  ];
  const under = { x: 10 + 120 / 0.5, y: -20 + 40 / 0.5 };
  expect(onScreen(zoomCamera(camera, 2, { x: 120, y: 40 }), under, 800)).toEqual([520, 340]);
  const [wide, narrow] = [
    { width: 800, height: 600 },
    { width: 400, height: 600 },
  ];
  const center = { x: 0, y: 0 };
  expect(onScreen(keepInPlace(camera, wide, narrow, undefined), center, 400)).toEqual(
    onScreen(camera, center, 800),
  );
  // Une ligne de filtres de plus, en haut : le centre reste à la même hauteur du bas.
  const lower = keepInPlace(camera, wide, { width: 800, height: 540 }, undefined);
  expect((0 - lower.y) * lower.scale + 270 - 540).toBe((0 - camera.y) * camera.scale + 300 - 600);
  // Un fichier sélectionné que le panneau cacherait revient juste au bord ; un fichier déjà hors de vue, non.
  const file = { x: 600, y: 0 };
  expect(onScreen(keepInPlace(camera, wide, narrow, file), file, 400)[0]).toBe(310);
  const far = { x: 5000, y: 0 };
  expect(keepInPlace(camera, wide, narrow, far)).toEqual(
    keepInPlace(camera, wide, narrow, undefined),
  );
  // Tout le graphe : au milieu, au-dessus de la barre flottante, quelle que soit son étendue.
  const fitted = (depth: number) => {
    const at = fitCamera(buildGraph(TREE, view({ depth })), { width: 1000, height: 600 });
    return onScreen(at, center, 1000).map(Math.round);
  };
  expect([fitted(1), fitted(99)]).toEqual([
    [500, 274],
    [500, 274],
  ]);
});

it("les réglages, les bulles et le cadrage sont au graphe, pas au dossier", () => {
  const [a, b] = [
    { id: "a", folder: "C:\\x" },
    { id: "b", folder: "C:\\x" },
  ];
  const state = (id: string) => useGraphStore.getState().views[id]!;
  updateGraphView(a);
  setGraphFilters(a, { families: ["assets"], depth: 2 });
  setGraphCamera(a, { x: 1, y: 2, scale: 3 });
  // Un nouveau graphe part des derniers réglages choisis, puis n'en dépend plus.
  updateGraphView(b);
  setGraphFilters(b, { families: ["code"] });
  expect([state("a").families, state("b").families]).toEqual([["assets"], ["code"]]);
  // Le même graphe, sur un autre dossier.
  updateGraphView({ ...a, folder: "C:\\x\\sub" });
  expect(state("a")).toMatchObject({ families: ["assets"], depth: 2 });
  expect(useGraphCameras.getState()).toEqual({ a: { x: 1, y: 2, scale: 3 } });
  // Une bulle dépliée le reste, vue depuis le dossier du dessus ou depuis elle-même.
  const scan = readScan(
    { ...EMPTY_SCAN, tree: ["x", [["sub", [], names(100, ".png")]], []] },
    a.folder,
  );
  useGraphStore.setState({ reads: { [a.folder]: { scan, failed: false } } });
  const sub = buildGraph(scan.tree, state("a")).find((node) => node.path === "sub")!;
  expandGraphFolder(a, sub, null);
  expect(expandedInside("C:\\x", state("a").expanded)).toEqual(["sub"]);
  expect(expandedInside("C:\\x\\sub", state("a").expanded)).toEqual([""]);
  expect(expandedInside("C:\\y", state("a").expanded)).toEqual([]);
  // Avant la version 10, Notion était montré ou non, et la roue n'avait pas de réglages.
  const { migrate } = useGraphStore.persist.getOptions();
  const filtersFrom = (filters: object) =>
    (migrate!({ filters }, 9) as { filters: GraphFilters }).filters;
  expect(filtersFrom({ notion: true })).toMatchObject({ notion: ["pages", "databases"], gap: 190 });
  expect(filtersFrom({ notion: false, depth: 2 })).toMatchObject({ notion: [], depth: 2 });
});

/** Un gros dossier entre deux petits ; chaque lettre fait 6 pixels. */
const CROWDED = buildGraph(
  sortFolder(
    [
      "Projet",
      [
        ["a", [], names(3, ".md")],
        ["b", [], names(300, ".md")],
      ],
      ["CLAUDE.md"],
    ],
    "C:/Projet",
  ),
  view({ depth: 9, bundle: 9999 }),
);
const LETTERS = {
  canvas: {},
  measureText: (text: string) => ({ width: text.length * 6 }),
} as CanvasRenderingContext2D;

it("le graphe entier tient toujours dans le panneau, noms compris", () => {
  for (const size of [
    { width: 1000, height: 800 },
    { width: 400, height: 900 },
  ]) {
    const { x, y, scale } = fitRound(CROWDED, size, quietLength);
    for (const node of CROWDED) {
      const far = node.level === 0 ? 0 : node.radius * scale + 12;
      const [left, top] = [Math.cos(node.angle) * far, Math.sin(node.angle) * far];
      expect(Math.abs(left - x * scale)).toBeLessThanOrEqual(size.width / 2);
      expect(Math.abs(top - y * scale)).toBeLessThanOrEqual(size.height / 2);
    }
  }
});

const WHEEL = placeDial(
  buildGraph(
    sortFolder(
      [
        "Projet",
        Array.from({ length: 8 }, (_, at): GraphFolder => [
          `dossier ${at}`,
          [["dedans", [], names(12 + at * 9, ".md")]],
          names(4, ".md"),
        ]),
        ["CLAUDE.md"],
      ],
      "C:/Projet",
    ),
    view({ depth: 9, bundle: 9999 }),
  ),
  0.75,
);
const PANEL = { width: 1200, height: 800 };
const WHOLE = wholeDial(WHEEL, PANEL, 190, quietLength);
/** Tourne la molette, un cran après l'autre, jusqu'à ce zoom. */
const zoomTo = (from: DialView, times: number, at: { x: number; y: number }) => {
  let next = from;
  const steps = 60;
  const step = ((WHOLE.scale * times) / from.scale) ** (1 / steps);
  for (let index = 0; index < steps; index += 1)
    next = zoomDial(WHEEL, next, WHOLE, next.scale * step, at);
  return next;
};
/** Un point de l'écran, depuis son milieu, à cet angle et cette distance du centre de la roue. */
const pointAt = (degrees: number, radius: number) => {
  const angle = (degrees * Math.PI) / 180;
  return { x: Math.cos(angle) * radius - WHOLE.x, y: Math.sin(angle) * radius - WHOLE.y };
};

it("la roue : zoomer garde sous le curseur ce qu'on vise, et le met à plat du côté où il était", () => {
  for (let degrees = 5; degrees < 360; degrees += 14) {
    const at = pointAt(degrees, 230);
    const before = spotAt(WHEEL, WHOLE, at);
    const close = zoomTo(WHOLE, 40, at);
    const after = spotAt(WHEEL, close, at);
    expect(after.level).toBeCloseTo(before.level, 6);
    expect(wrap(after.angle - before.angle)).toBeCloseTo(0, 6);
    // À gauche, il reste à gauche : jamais de demi-tour.
    expect(Math.sign(Math.cos(after.side))).toBe(Math.sign(Math.cos(before.side)));
    expect(Math.abs(Math.sin(after.side))).toBeLessThan(0.02);
    // Les cercles, eux, s'arrêtent à l'écart choisi.
    const { radiusAt } = circlesOf(WHEEL, close);
    expect(radiusAt(2) - radiusAt(1)).toBeCloseTo(190, 6);
    // Le plus fort zoom que donne la molette suffit pour finir à plat.
    const most = zoomTo(WHOLE, mostScale(WHEEL, WHOLE, WHOLE, at, PANEL) / WHOLE.scale, at);
    expect(Math.abs(Math.sin(spotAt(WHEEL, most, at).side))).toBeLessThan(0.02);
    // S'éloigner remet midi en haut, et les cercles à leur place.
    const back = zoomTo(close, 1, at);
    expect(back.turn).toBeCloseTo(0, 6);
    expect(circlesOf(WHEEL, back).hole).toBeCloseTo(0, 6);
  }
});

it("la roue : dans le premier cercle, zoomer mène à ses dossiers sans tourner, et glisser la tourne", () => {
  for (const degrees of [20, 130, 200, 300]) {
    const at = pointAt(degrees, 14);
    expect(isInHub(WHEEL, WHOLE, at)).toBe(true);
    const close = zoomTo(WHOLE, 30, at);
    // Le premier cercle reste où il était, au lieu de s'en aller et de laisser un grand vide.
    const { radiusAt } = circlesOf(WHEEL, close);
    const away = Math.hypot(at.x + close.x, at.y + close.y);
    expect(Math.abs(radiusAt(1) - away)).toBeLessThan(radiusAt(1));
    expect(Math.abs(radiusAt(1) - away)).toBeLessThan(200);
    expect(close.turn).toBe(0);
    expect(isInHub(WHEEL, close, at)).toBe(true);
  }
  // Un quart de tour autour du centre tourne la roue d'un quart de tour, sans la déplacer.
  let turned = WHOLE;
  for (let degrees = 0; degrees < 90; degrees += 1)
    turned = turnDial(turned, pointAt(degrees, 50), pointAt(degrees + 1, 50));
  expect(turned.turn).toBeCloseTo(Math.PI / 2, 2);
  expect([turned.x, turned.y]).toEqual([WHOLE.x, WHOLE.y]);
});

it("la roue : glisser tient ce qu'on a pris, et le garde à plat du même côté sur tout le tour", () => {
  for (const degrees of [30, 200]) {
    let camera = zoomTo(WHOLE, 40, pointAt(degrees, 230));
    const side = Math.sign(Math.cos(spotAt(WHEEL, camera, { x: 0, y: 0 }).side));
    let last = spotAt(WHEEL, camera, { x: 0, y: 0 }).angle;
    let travelled = 0;
    for (let step = 0; step < 4000; step += 1) {
      const [from, to] = [
        { x: 40, y: 200 - (step % 40) * 10 },
        { x: 40, y: 190 - (step % 40) * 10 },
      ];
      const held = spotAt(WHEEL, camera, from).angle;
      camera = dragDial(camera, WHOLE, from, to, PANEL);
      const spot = spotAt(WHEEL, camera, to);
      expect(wrap(spot.angle - held)).toBeCloseTo(0, 6);
      const middle = spotAt(WHEEL, camera, { x: 0, y: 0 });
      expect(Math.sign(Math.cos(middle.side))).toBe(side);
      if (step > 100) expect(Math.abs(Math.sin(middle.side))).toBeLessThan(0.1);
      travelled += wrap(middle.angle - last);
      last = middle.angle;
    }
    // Plus d'un demi-tour de roue a défilé.
    expect(Math.abs(travelled)).toBeGreaterThan(Math.PI);
  }
});

it("la roue : un clic cadre un dossier, et ce qu'on regarde garde sa place quand l'arbre change", () => {
  const folder = WHEEL.nodes.findIndex(({ path }) => path === "dossier 6/dedans");
  const framed = frameDial(WHEEL, WHOLE, WHOLE, folder, PANEL, () => 14)!;
  const files = WHEEL.nodes.filter(({ parent }) => parent === WHEEL.nodes[folder]);
  const radius = circlesOf(WHEEL, framed.view).radiusAt(3);
  expect(Math.sin(framed.angle + framed.view.turn)).toBeCloseTo(0, 6);
  expect(files[0]!.span! * radius).toBeGreaterThan(13.9);
  const shownAt = (dial: Dial, camera: DialView, path: string) => {
    const node = projectDial(dial, camera, PANEL).find((entry) => entry.path === path)!;
    return [node.x - camera.x, node.y - camera.y] as const;
  };
  // Trop de fichiers pour l'écran : il commence au premier.
  const [left, top] = shownAt(WHEEL, framed.view, files[0]!.path);
  expect(Math.abs(left)).toBeLessThan(PANEL.width / 2);
  expect(Math.abs(top)).toBeLessThan(PANEL.height / 2);
  // Le centre, lui, ramène à la roue entière.
  expect(frameDial(WHEEL, framed.view, WHOLE, 0, PANEL, () => 14)).toBeNull();

  const held = holdDial(WHEEL, framed.view, "C:/Projet", files[5]!);
  const equal = placeDial(WHEEL.nodes, 1);
  const before = shownAt(WHEEL, held, files[5]!.path);
  const after = shownAt(equal, carryDial(equal, held, 190), files[5]!.path);
  expect(after[0]).toBeCloseTo(before[0], 6);
  expect(after[1]).toBeCloseTo(before[1], 6);
  // Écarter les cercles garde ce qui est au milieu.
  const wider = carryDial(WHEEL, held, 300);
  const [was, is] = [held, wider].map((camera) => spotAt(WHEEL, camera, { x: 0, y: 0 }));
  expect(is!.level).toBeCloseTo(was!.level, 6);
  expect(wrap(is!.angle - was!.angle)).toBeCloseTo(0, 6);
});

it("survoler un fichier nomme ses voisins sans qu'ils se touchent, et chaque nom se vise", () => {
  vi.stubGlobal("getComputedStyle", () => ({ fontFamily: "sans" }));
  const size = { width: 1000, height: 800 };
  const camera = fitRound(CROWDED, size, quietLength);
  const hovered = CROWDED.findIndex(({ path }) => path === "b/150.md");
  const picture = { nodes: CROWDED, edges: [], view: view(), hovered, target: -1 };
  const place = (from: GraphCamera) =>
    placeQuietNames(LETTERS, picture, highlight(picture), from, size, hovered);
  const placed = place(camera);
  // Leur cercle au ras de la fenêtre : les noms en sortent, sans passer du côté des dossiers.
  const { x, y, angle: way } = CROWDED[hovered]!;
  const cut = place({ x: x - Math.cos(way) * 190, y: y - Math.sin(way) * 190, scale: 2 });
  vi.unstubAllGlobals();
  for (const { index, from, isAround } of cut.names)
    if (isAround) expect(from).toBeGreaterThan(CROWDED[index]!.radius * 2);
  const near = placed.names.filter(({ isAround }) => isAround);
  expect(near.length).toBeGreaterThan(10);
  expect(near.every(({ index }) => CROWDED[index]!.parent?.path === "b")).toBe(true);
  const angles = near.map(({ angle }) => angle).toSorted((a, b) => a - b);
  const inside = Math.min(...near.map(({ from }) => from));
  for (let at = 1; at < angles.length; at += 1)
    expect((angles[at]! - angles[at - 1]!) * inside).toBeGreaterThan(9);
  for (const { index, angle, from, to } of near) {
    const middle = (from + to) / 2;
    const found = quietNameAt(placed, Math.cos(angle) * middle, Math.sin(angle) * middle);
    expect(found?.index).toBe(index);
  }
});

it("survoler un nœud ne ramène pas près de lui ceux de l'autre côté du cercle", () => {
  vi.stubGlobal("getComputedStyle", () => ({ fontFamily: "sans" }));
  const few = buildGraph(
    sortFolder(
      [
        "Projet",
        [
          ["a", [], names(1, ".md")],
          ["b", [], names(1, ".md")],
          ["c", [], names(1, ".md")],
          ["d", [], names(10, ".md")],
          ["e", [], names(5, ".md")],
          ["f", [], names(100, ".md")],
          ["g", [], names(40, ".md")],
        ],
        ["1.md", "2.md"],
      ],
      "C:/Projet",
    ),
    view({ depth: 9, bundle: 9999 }),
  );
  const size = { width: 1000, height: 800 };
  const hovered = few.findIndex(({ path }) => path === "1.md");
  const picture = { nodes: few, edges: [], view: view(), hovered, target: -1 };
  const camera = { x: 0, y: 0, scale: 2 };
  const { names: shown } = placeQuietNames(
    LETTERS,
    picture,
    highlight(picture),
    camera,
    size,
    hovered,
  );
  vi.unstubAllGlobals();
  const isPlaced = (path: string) =>
    shown.every(({ index, turn }) => few[index]!.path !== path || Math.abs(turn) < 0.001);
  expect(["d", "e", "f", "g"].filter((path) => !isPlaced(path))).toEqual([]);
});

it("Tokens : les dossiers du plus lourd au plus léger, leurs fichiers aussi, et rien que des markdown", () => {
  const tokens = { "CLAUDE.md": 1200, "docs/b.md": 90, "docs/deep/deeper/last/règle.md": 40_000 };
  const data = readScan(
    { ...EMPTY_SCAN, tree: SCANNED, links: { links: [], notion: {}, broken: 0, tokens } },
    "C:/Projet",
  );
  const all = view({ families: ["notes", "code", "assets"] });
  const shown = placeTokenCircle(data, all).nodes;
  expect(shown.map(({ path }) => path)).toEqual([
    "docs/deep/deeper/last/règle.md",
    "docs/b.md",
    "CLAUDE.md",
  ]);
  expect(shown.map((node) => node.tokens)).toEqual([40_000, 90, 1200]);
  expect([0, 999, 1000, 3249, 9960, 48_400, 999_600].map(formatTokens)).toEqual([
    "0",
    "999",
    "1k",
    "3.2k",
    "10k",
    "48k",
    "1M",
  ]);
});

it("chaque style place tous les fichiers montrés, un parent avant ses enfants", () => {
  const all = view({ families: ["notes", "code", "design", "assets", "other"] });
  const data = readScan({ ...EMPTY_SCAN, tree: SCANNED }, "C:/Projet");
  for (const place of [placeCrown, placeConstellation, placeOrbits]) {
    const { nodes, sizeOf } = place(data, all);
    const paths = nodes.filter(({ kind }) => kind === "file").map(({ path }) => path);
    expect(paths.toSorted()).toEqual([...data.files.keys()].toSorted());
    nodes.forEach(({ parent }, index) => {
      if (index > 0) expect(nodes.indexOf(parent!)).toBeLessThan(index);
    });
    expect(nodes.every((node) => Number.isFinite(node.x + node.y + sizeOf(node)))).toBe(true);
    // Rien à montrer : le centre reste.
    expect(place(data, view({ families: [] })).nodes).toHaveLength(1);
  }
  expect(placeLinkCircle(data, all).nodes.map(({ path }) => path)).toContain("CLAUDE.md");
  // Un dossier trop petit ou trop profond donne ses fichiers à son parent.
  const small = branchesOf(data.tree, all, 1, 1);
  expect(small.folders.map(({ name, files }) => [name, files.length])).toEqual([["docs", 3]]);
  expect(small.files.map(({ path }) => path)).toContain("photos/a.png");
});

/** `SCANNED`, chaque fichier né un jour après le précédent ; `b.md` n'a pas de date. */
const DATED = readScan(
  {
    ...EMPTY_SCAN,
    tree: [
      "Projet",
      [
        [
          "docs",
          [["deep", [], ["règle.md", "x.py"], [20_001, 20_002].map((day) => day * 1440)]],
          ["b.md"],
          [0],
        ],
      ],
      ["CLAUDE.md", "poster.psd"],
      [20_003, 20_004].map((day) => day * 1440),
    ],
    links: {
      links: [["CLAUDE.md", "docs/b.md"]],
      notion: {},
      broken: 0,
      tokens: { "CLAUDE.md": 1200 },
    },
  },
  "C:/Projet",
);

it("les styles de l'espace placent tous les fichiers, dossier par dossier, autour du même centre", () => {
  const bytes = NodeFS.readFileSync(new URL("./looks/nerves.bin", import.meta.url));
  const model = readModel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  const all = view({ families: ["notes", "code", "design"] });
  const paths = [...DATED.files.keys()].toSorted();
  const looks: Record<string, (over: GraphFilters) => SpaceLook> = {
    shells: (over) => placeShells(DATED, over),
    galaxy: (over) => placeGalaxy(DATED, over),
    wheel: (over) => placeWheel(DATED, over),
    web: (over) => placeWeb(DATED, over),
    nerves: (over) => placeNerves(model, DATED, over),
  };
  for (const [name, place] of Object.entries(looks)) {
    const { points, spots, strokes, plots, names } = place(all);
    expect(points.map(({ path }) => path).toSorted(), name).toEqual(paths);
    expect([...spots, ...strokes].every(Number.isFinite), name).toBe(true);
    expect(strokes.length % STROKE).toBe(0);
    const { from, count } = plots.get("docs")!;
    expect(points.slice(from, from + count).every(({ path }) => path.startsWith("docs/"))).toBe(
      true,
    );
    // Un double-clic sur le centre remonte : son nom est toujours là, même sans aucun fichier.
    const centers = [names, place(view({ families: [] })).names].map((shown) =>
      shown.some(({ node }) => node?.level === 0),
    );
    expect(centers, name).toEqual([true, true]);
  }
});

it("à une date passée, un fichier attend dans son dossier, et un dossier attend son premier fichier", () => {
  const all = view({ families: ["notes", "code", "design"], depth: 99 });
  const nodes = buildGraph(DATED.tree, all);
  const past = createPast(nodes, birthsOf(nodes, [], DATED.files, all));
  const shownAt = (day: number, time: number) => {
    past.goTo(day, time);
    return past.nodes.flatMap(({ name, count, alpha }) => (alpha === 1 ? `${name} ${count}` : []));
  };
  // Sans date connue, un fichier est toujours là.
  expect(shownAt(20_000, 1)).toEqual(["Projet 1", "docs 1", "b.md 1"]);
  expect(past.goTo(20_001.5, 1000)).toHaveLength(1);
  for (let time = 1064; past.isMoving(); time += 64) past.goTo(20_001.5, time);
  expect(shownAt(20_001.5, 9000)).toEqual(["Projet 2", "docs 2", "deep 1", "règle.md 1", "b.md 1"]);
  // Lié à un fichier daté, il arrive avec lui.
  const [linked, unknown] = ["CLAUDE.md", "b.md"].map((name) =>
    nodes.findIndex((node) => node.name === name),
  );
  const cited = firstCited(nodes, [{ from: linked!, to: unknown!, both: false }]);
  expect([...cited]).toEqual([[unknown, nodes[linked!]!.born]]);
  expect(readDays([0, 20_001, 20_001.5, 20_004], 20_004.2)).toEqual({
    from: 19_997,
    counts: [0, 0, 0, 0, 2, 0, 0, 1],
  });
});

it("By thread : chaque lecture à sa place, ce qui précède un compactage est sorti du contexte", () => {
  const read = (path: string, tokens: number) => ({ path, at: 0, tokens, full: tokens });
  const entries = [
    read("C:/p/CLAUDE.md", 10),
    read("C:/p/a.ts", 50),
    { at: 1, before: 900, after: 30 },
    read("C:/p/CLAUDE.md", 10),
    read("C:/p/a.ts", 5),
    read("C:/p/b.ts", 20),
  ];
  const files = filesRead(entries);
  expect(files.size).toBe(3);
  const view = DEFAULT_GRAPH_FILTERS.thread;
  const lines = (over: Partial<typeof view> = {}) =>
    layoutThread(entries, files, { ...view, ...over }).items.map((item) =>
      item.kind === "read" ? `${item.isOut ? "out" : "in"} ${item.file.name}` : item.kind,
    );
  expect(lines()).toEqual([
    "out CLAUDE.md",
    "out a.ts",
    "edge",
    "in CLAUDE.md",
    "in a.ts",
    "in b.ts",
  ]);
  expect(lines({ families: ["notes"] })).toEqual(["out CLAUDE.md", "edge", "in CLAUDE.md"]);
  const { items, height } = layoutThread([...entries, entries[2]!], files, view);
  expect(items.map(({ kind }) => kind)).toEqual([
    "read",
    "read",
    "cut",
    "read",
    "read",
    "read",
    "edge",
  ]);
  // Mises bout à bout, les hauteurs font la liste.
  expect(items[0]!.fromEnd).toBe(height);
  for (const [index, item] of items.entries())
    expect(item.fromEnd - item.height).toBe(items[index + 1]?.fromEnd ?? 0);
});

it("la roue : dedans et dehors séparés, avec ce que les fichiers n'expliquent pas", () => {
  const read = (path: string, tokens: number) => ({ path, at: 0, tokens, full: tokens });
  const before = [read("C:/p/a.md", 100), { at: 1, before: 900, after: 300 }];
  const entries = [...before, read("C:/p/a.md", 10), read("C:/p/a.ts", 25), read("C:/p/a.ts", 5)];
  const { inside, outside, used, dropped } = weighThread(entries, filesRead(entries), 340);
  expect(inside).toEqual([
    { id: "code", tokens: 30, files: 1 },
    { id: "notes", tokens: 10, files: 1 },
    { id: "rest", tokens: 300, files: 0 },
  ]);
  expect(outside.map(({ id, tokens }) => [id, tokens])).toEqual([
    ["notes", 100],
    ["rest", 500],
  ]);
  expect([used, dropped]).toEqual([340, 600]);

  const slices = placeSlices(inside, outside);
  const turn = (isOut: boolean) =>
    slices.filter((slice) => slice.isOut === isOut).reduce((sum, { length }) => sum + length, 0);
  expect([turn(false), turn(true)]).toEqual([180, 180]);
  // Les deux moitiés partent du haut : la plus lourde famille y est, de chaque côté.
  expect(slices[0]).toMatchObject({ key: "in-code", start: 0 });
  expect(slices[3]!.start + slices[3]!.length).toBe(360);
  // Rien n'est encore sorti : un seul tour.
  const alone = placeSlices(inside, []);
  expect(alone.reduce((sum, { length }) => sum + length, 0)).toBeCloseTo(360);
});

it("nomme une mémoire d'après son projet", () => {
  expect(folderTitle("C--Users-x-Documents-00---Second-Brain-Domaine-Projet/memory")).toBe(
    "Domaine Projet",
  );
  expect(folderTitle("a/projects/C--Users-x-Autre-Projet/memory")).toBe("Autre Projet");
  expect(folderTitle("notes/memory")).toBe("memory");
});

it("le graphe est branché", () => {
  const read = (path: string) => NodeFS.readFileSync(new URL(path, import.meta.url), "utf8");
  expect(read("../../components/Sidebar.tsx")).toContain("<GraphSidebarRow />");
  expect(read("../panes/AtlasPanes.tsx")).toContain("<AtlasGraphPane");
  expect(read("../../components/ChatMarkdown.tsx")).toContain("MarkdownFileLinkWithGraph as ");
  expect(read("../../components/ChatMarkdown.tsx")).toContain("<NoteLink ");
  expect(read("../../components/ThreadRouteView.tsx")).toContain("routeGraph={");
  expect(read("../../components/RightPanelTabs.tsx")).toContain("{props.afterTabs}");
  expect(read("../../components/files/FilePreviewPanel.tsx")).toContain("<FileTokens");
  expect(read("../../routes/_chat.tsx")).toContain("useShownGraph(modalOpen)");
  expect(read("../../../../server/src/server.ts")).toContain("AtlasGraphRoute.layer");
});
