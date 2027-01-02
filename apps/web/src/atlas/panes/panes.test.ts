// oxlint-disable effecttsgo/node-builtin-import -- lit les fichiers source de T3.
// [Atlas] A23 : zone des sessions divisée façon Blender.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";
import {
  addRight,
  closePane,
  contentKey,
  crossingSeparator,
  dragSeparator,
  equalRatios,
  frontPane,
  insertAt,
  isFrontLeaf,
  leaves,
  parsePanes,
  setLeaf,
  setRatio,
  setRatios,
  splitPane,
  withRecent,
} from "./panes";

const T = { environmentId: "e", threadId: "t" };

it("divise, ferme, et rend la place à la voisine", () => {
  let state = parsePanes("", T);
  state = splitPane(state, "main", "row", { split: "s1", leaf: "b" });
  expect(state.active).toBe("b");
  state = splitPane(state, "b", "col", { split: "s2", leaf: "c" });
  expect(leaves(state.root).map((leaf) => leaf.id)).toEqual(["main", "b", "c"]);
  state = setLeaf(state, "c", { thread: { environmentId: "e", threadId: "u" } });
  state = closePane(state, "b");
  expect(leaves(state.root).map((leaf) => leaf.id)).toEqual(["main", "c"]);
  expect(state.active).toBe("c");
  state = closePane(state, "c");
  expect(state.root).toEqual({ kind: "leaf", id: "main", thread: T });
  expect(state.active).toBe("main");
});

it("un graphe se met à droite de toutes les zones, et une session peut le remplacer", () => {
  let state = splitPane(parsePanes("", T), "main", "col", { split: "s", leaf: "b" });
  const before = state.root;
  state = addRight(state, { graph: "C:/a" }, { split: "g", leaf: "c" });
  expect(state).toMatchObject({ active: "c", root: { dir: "row", a: before } });
  const shown = () => leaves(state.root).map(contentKey);
  expect(shown()).toEqual(["e:t", null, "graph:C:/a"]);
  // Gardé tel quel d'un lancement à l'autre.
  expect(parsePanes(JSON.stringify(state), null)).toEqual(state);
  state = setLeaf(state, "c", { thread: null, draft: "d" });
  expect(shown()).toEqual(["e:t", null, "draft:d"]);
  state = setLeaf(state, "c", { thread: T });
  expect(shown()).toEqual(["e:t", null, "e:t"]);
});

it("un panneau ouvert par type : passer d'une session à un graphe ne ferme rien, à une autre session si", () => {
  let state = splitPane(parsePanes("", T), "main", "row", { split: "s1", leaf: "b" });
  state = setLeaf(state, "b", { thread: { environmentId: "e", threadId: "u" } });
  state = splitPane(state, "b", "row", { split: "s2", leaf: "g1" });
  state = setLeaf(state, "g1", { thread: null, graph: "C:/a" });
  state = splitPane(state, "g1", "row", { split: "s3", leaf: "g2" });
  state = setLeaf(state, "g2", { thread: null, graph: "C:/b" });
  const fronts = () =>
    leaves(state.root)
      .filter((leaf) => isFrontLeaf(state, leaf))
      .map(({ id }) => id);
  const click = (active: string) => (state = withRecent(state, { ...state, active }));
  click("main");
  expect(fronts()).toEqual(["main", "g2"]);
  click("g1");
  expect(fronts()).toEqual(["main", "g1"]);
  click("b");
  expect(fronts()).toEqual(["b", "g1"]);
  click("g2");
  expect(fronts()).toEqual(["b", "g2"]);
  // Fermée, une zone n'est plus la dernière de rien ; et la suite survit à un redémarrage.
  state = withRecent(state, closePane(state, "b"));
  expect(state.recent).not.toContain("b");
  expect(fronts()).toEqual(["main", "g2"]);
  state = parsePanes(JSON.stringify(state), T);
  expect(fronts()).toEqual(["main", "g2"]);
});

it("chaque zone garde les détails de sa session quand une autre a la main", () => {
  const read = (p: string) => NodeFS.readFileSync(new URL(p, import.meta.url), "utf8");
  expect(read("./AtlasPanes.tsx")).toContain("keepsDetails: true");
  const chat = read("../../components/ChatView.tsx");
  expect(chat).toContain("!embedded || parentPanel?.keepsDetails === true");
  expect(chat).toContain('keepsDetails ? "inline" : threadPanelPresentation');
  expect(read("../../components/chat/ThreadDetailsCard.tsx")).toContain(
    "(isLaidOver && popoverOpen)",
  );
});

it("la zone quittée garde la vue active jusqu'à l'arrivée de l'adresse de l'autre", () => {
  const thread = (threadId: string) => ({ environmentId: "e", threadId });
  let state = splitPane(parsePanes("", T), "main", "row", { split: "s1", leaf: "b" });
  state = setLeaf(state, "b", { thread: thread("u") });
  // On clique dans `b` : l'adresse est encore celle de `main`.
  expect(frontPane(state, "main", "e:t")).toBe("main");
  expect(frontPane(state, "main", "e:u")).toBe("b");
  // Une adresse choisie dans la barre, sans clic sur une zone : elle va dans celle qui a la main.
  expect(frontPane(state, null, "e:t")).toBe("b");
  expect(frontPane(state, "main", "e:autre")).toBe("b");
  // Une zone vide n'a pas d'adresse à attendre.
  const empty = splitPane(state, "b", "row", { split: "s2", leaf: "c" });
  expect(frontPane(empty, "b", "e:u")).toBe("c");
});

it("borne la taille d'une zone et relit un état abîmé comme une seule zone", () => {
  const state = splitPane(parsePanes("", T), "main", "row", { split: "s", leaf: "b" });
  const root = setRatio(state, "s", 2).root;
  expect(root.kind === "split" && root.ratio).toBe(0.98);
  expect(parsePanes("{oops", null).root).toEqual({ kind: "leaf", id: "main", thread: null });
  expect(parsePanes(JSON.stringify(state), null)).toEqual(state);
});

it("les séparations alignées bougent ensemble, Alt en bouge une seule, et elles s'accrochent", () => {
  // Quatre zones : une séparation verticale sur toute la hauteur, une horizontale de chaque côté.
  let state = splitPane(parsePanes("", T), "main", "row", { split: "v", leaf: "b" });
  state = splitPane(state, "main", "col", { split: "left", leaf: "c" });
  state = splitPane(state, "b", "col", { split: "right", leaf: "d" });
  const opts = { alone: false, snap: 0.01 };
  expect(dragSeparator(state, "left", 0.3, opts)).toEqual([
    { id: "left", ratio: 0.3 },
    { id: "right", ratio: 0.3 },
  ]);
  const alone = dragSeparator(state, "left", 0.3, { alone: true, snap: 0.01 });
  expect(alone).toEqual([{ id: "left", ratio: 0.3 }]);
  // Alt lâchée près d'une autre : elle s'y raccroche quand même.
  expect(dragSeparator(state, "left", 0.505, { alone: true, snap: 0.01 })).toEqual([
    { id: "left", ratio: 0.5 },
  ]);
  // À l'angle où elles se rejoignent, on prend aussi la séparation de l'autre sens.
  const tol = { x: 0.01, y: 0.01 };
  expect(crossingSeparator(state, "v", { x: 0.5, y: 0.495 }, tol)).toBe("left");
  expect(crossingSeparator(state, "left", { x: 0.495, y: 0.5 }, tol)).toBe("v");
  expect(crossingSeparator(state, "v", { x: 0.5, y: 0.2 }, tol)).toBeUndefined();
  // Désalignée, elle bouge seule, puis se raccroche à l'autre en passant près d'elle.
  state = setRatios(state, alone);
  expect(dragSeparator(state, "right", 0.7, opts)).toEqual([{ id: "right", ratio: 0.7 }]);
  expect(dragSeparator(state, "left", 0.495, opts)).toEqual([{ id: "left", ratio: 0.5 }]);
  expect(dragSeparator(state, "v", 0.25, opts)).toEqual([{ id: "v", ratio: 0.25 }]);
});

it("tirer d'un côté ou de l'autre comprime toutes les zones de ce côté, et Maj les remet à parts égales", () => {
  // Quatre sessions côte à côte, imbriquées vers la droite : a | (b | (c | d)).
  let state = splitPane(parsePanes("", T), "main", "row", { split: "1", leaf: "b" });
  state = splitPane(state, "b", "row", { split: "2", leaf: "c" });
  state = splitPane(state, "c", "row", { split: "3", leaf: "d" });
  const widths = (from: typeof state) => {
    const ratio = Object.fromEntries(
      JSON.stringify(from.root)
        .match(/"id":"\d","dir":"row","ratio":[\d.]+/g)!
        .map((text) => JSON.parse(`{${text}}`))
        .map((split) => [split.id, split.ratio]),
    );
    const rest = (1 - ratio[1]) * (1 - ratio[2]);
    return [ratio[1], (1 - ratio[1]) * ratio[2], rest * ratio[3], rest * (1 - ratio[3])].map(
      (width) => Math.round(width * 1000) / 1000,
    );
  };
  state = setRatios(state, equalRatios(state.root));
  expect(widths(state)).toEqual([0.25, 0.25, 0.25, 0.25]);
  const opts = { alone: false, snap: 0.01 };
  const pull = (id: string, pos: number) =>
    widths(setRatios(state, dragSeparator(state, id, pos, opts)));
  expect(pull("3", 0.3)).toEqual([0.1, 0.1, 0.1, 0.7]);
  expect(pull("1", 0.7)).toEqual([0.7, 0.1, 0.1, 0.1]);
  // Jusqu'au bord : chacune garde un reste, rien ne bloque avant.
  expect(pull("3", 0)).toEqual([0.04, 0.04, 0.04, 0.88]);
  expect(pull("1", 1)).toEqual([0.88, 0.04, 0.04, 0.04]);
  expect(pull("2", 0.5)).toEqual([0.25, 0.25, 0.25, 0.25]);
});

it("insère un lien à l'endroit du curseur, sans coller les mots ni doubler l'espace", () => {
  expect(insertAt("Lis et dis-moi", 3, "[a](b) ")).toEqual({
    value: "Lis [a](b) et dis-moi",
    at: 11,
  });
  expect(insertAt("Lis  et", 4, "[a](b) ")).toEqual({ value: "Lis [a](b) et", at: 11 });
  expect(insertAt("", 0, "[a](b) ")).toEqual({ value: "[a](b) ", at: 7 });
});

it("la vue des sessions passe par les zones", () => {
  const src = NodeFS.readFileSync(
    new URL("../../components/ThreadRouteView.tsx", import.meta.url),
    "utf8",
  );
  expect(src).toContain("<AtlasPanes");
  const controls = NodeFS.readFileSync(
    new URL("../../components/chat/PanelLayoutControls.tsx", import.meta.url),
    "utf8",
  );
  expect(controls).toContain("<AtlasPaneButtons />");
  const chat = NodeFS.readFileSync(
    new URL("../../components/ChatView.tsx", import.meta.url),
    "utf8",
  );
  expect(chat).toContain("<AtlasTopBarHeader");
});

it("une session à côté n'a pas de clé : un clic d'une zone à l'autre la garde au lieu de la refaire", () => {
  const panes = NodeFS.readFileSync(new URL("./AtlasPanes.tsx", import.meta.url), "utf8");
  const beside = /<ChatView\s+(\w+)=\{leaf\.thread\.environmentId/.exec(panes)?.[1];
  expect(beside).toBe("environmentId");
});
