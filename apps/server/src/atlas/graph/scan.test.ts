// oxlint-disable effecttsgo/node-builtin-import -- dossiers temporaires et fichiers source de T3.
// [Atlas] A35 : lecture d'un dossier pour le graphe, et fichiers que le graphe peut ouvrir dans leur logiciel.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { graphOpensOutside } from "@t3tools/contracts/atlas";
import { expect, it } from "vite-plus/test";
import { isMotherNote, listFolders, listRoots, scanFolder } from "./scan.ts";

async function folderWith(files: ReadonlyArray<string>) {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "atlas-graph-"));
  for (const file of files) {
    const path = NodePath.join(root, file);
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, "");
  }
  return { root, [Symbol.asyncDispose]: () => NodeFSP.rm(root, { recursive: true, force: true }) };
}

it("lit tous les niveaux, sans les dossiers techniques ni une jonction qui boucle", async () => {
  await using folder = await folderWith([
    "CLAUDE.md",
    "a/b/c/d/é # 100%.md",
    "node_modules/x/README.md",
    "a/.git/config",
  ]);
  // Une jonction vers la racine tournerait en boucle si elle était suivie.
  await NodeFSP.symlink(folder.root, NodePath.join(folder.root, "a", "boucle"), "junction");
  const scan = await scanFolder(folder.root);
  expect(scan).toEqual({
    tree: [
      NodePath.basename(folder.root),
      [["a", [["b", [["c", [["d", [], ["é # 100%.md"]]], []]], []]], []]],
      ["CLAUDE.md"],
    ],
    hidden: [".git", "node_modules"],
    repos: ["a"],
    unreadable: 0,
    truncated: false,
  });
});

it("suit une fois un dossier relié qui est ailleurs, pas un endroit du second brain", async () => {
  await using brain = await folderWith([
    "00 - Second Brain/Projet/a.md",
    "00 - Second Brain/Autre/b.md",
  ]);
  await using cloud = await folderWith(["annonce/published.md"]);
  const project = NodePath.join(brain.root, "00 - Second Brain", "Projet");
  const link = (target: string, ...name: ReadonlyArray<string>) =>
    NodeFSP.symlink(target, NodePath.join(...name), "junction");
  await link(cloud.root, project, "produits");
  await link(NodePath.join(project, "..", "Autre"), project, "voisin");
  await link(cloud.root, cloud.root, "annonce", "boucle");
  await link(brain.root, cloud.root, "retour");
  expect((await scanFolder(project)).tree).toEqual([
    "Projet",
    [["produits", [["annonce", [], ["published.md"]]], []]],
    ["a.md"],
  ]);
});

it("liste les dossiers du haut, sans leurs fichiers ni les dossiers cachés", async () => {
  await using folder = await folderWith([
    "A/p/x/1.md",
    "A/.git/config",
    "B/node_modules/x.md",
    "c",
  ]);
  expect((await listFolders(folder.root, 2))[1]).toEqual([
    ["A", [["p", [], []]], []],
    ["B", [], []],
  ]);
});

it("de `.claude`, montre ce qui est à Louis, et une mémoire par projet", async () => {
  await using folder = await folderWith([
    "Users/x/.claude/CLAUDE.md",
    "Users/x/.claude/.credentials.json",
    "Users/x/.claude/tokens/a.txt",
    "Users/x/.claude/plugins/cache/p/README.md",
    "Users/x/.claude/skills/un/SKILL.md",
    "Users/x/.claude/skills/un/plugins/garde.md",
    "Users/x/.claude/skills/.trash/vieux/SKILL.md",
    "Users/x/.claude/skills/synced/copie/SKILL.md",
    "Users/x/.claude/projects/C--Users-x-Projet/memory/MEMORY.md",
    "Users/x/.claude/projects/C--Users-x-Projet/session.jsonl",
    "Users/x/.claude/projects/C--Users-x-Vide/session.jsonl",
    "Users/x/Documents/00 - Second Brain/Domaine/Projet/a.md",
  ]);
  const home = NodePath.join(folder.root, "Users", "x");
  const claude = NodePath.join(home, ".claude");
  const memory = ["C--Users-x-Projet/memory", [], ["MEMORY.md"]];
  const scan = await scanFolder(claude);
  expect(scan.hidden).toEqual(["plugins", "skills/synced", "tokens"]);
  expect(scan.tree).toEqual([
    ".claude",
    [
      ["projects", [memory], []],
      ["skills", [["un", [["plugins", [], ["garde.md"]]], ["SKILL.md"]]], []],
    ],
    ["CLAUDE.md"],
  ]);
  expect((await scanFolder(NodePath.join(claude, "projects"))).tree[1]).toEqual([memory]);
  const project = await scanFolder(NodePath.join(claude, "projects", "C--Users-x-Projet"));
  expect(project.tree.slice(1)).toEqual([[["memory", [], ["MEMORY.md"]]], []]);

  const brain = NodePath.join(home, "Documents", "00 - Second Brain");
  const roots = await listRoots(claude, home);
  expect(roots.map(({ path }) => path)).toEqual([brain, claude]);
  expect(roots[0]!.tree[1]).toEqual([["Domaine", [["Projet", [], []]], []]]);
  expect(roots[1]!.tree[1].map(([name]) => name)).toEqual(["projects", "skills"]);
  expect((await listRoots(folder.root, home)).map(({ path }) => path)).toEqual([
    folder.root,
    brain,
    claude,
  ]);
});

it("laisse enregistrer une note déjà là d'un dossier mère, et rien d'autre", async () => {
  await using folder = await folderWith([
    "Users/x/.claude/CLAUDE.md",
    "Users/x/.claude/settings.json",
    "Users/x/.claude/hooks/lance.py",
    "Users/x/Documents/00 - Second Brain/Domaine/CLAUDE.md",
    "Users/x/Documents/ailleurs.md",
    "Users/y/.claude/CLAUDE.md",
  ]);
  const home = NodePath.join(folder.root, "Users", "x");
  const claude = NodePath.join(home, ".claude");
  const brain = NodePath.join(home, "Documents", "00 - Second Brain");
  await NodeFSP.symlink(
    NodePath.join(home, "Documents"),
    NodePath.join(claude, "sortie"),
    "junction",
  );
  expect(await isMotherNote(claude, "CLAUDE.md", home)).toBe(true);
  expect(await isMotherNote(brain, "Domaine/CLAUDE.md", home)).toBe(true);
  for (const path of ["settings.json", "hooks/lance.py", "nouveau.md", "sortie/ailleurs.md"])
    expect(await isMotherNote(claude, path, home)).toBe(false);
  expect(await isMotherNote(claude, "../../y/.claude/CLAUDE.md", home)).toBe(false);
  expect(await isMotherNote("//serveur/x/.claude", "CLAUDE.md", home)).toBe(false);
});

it("s'arrête à la limite et le dit", async () => {
  await using folder = await folderWith(["1.md", "a/2.md", "a/b/3.md"]);
  const scan = await scanFolder(folder.root, 3);
  expect(scan.truncated).toBe(true);
  expect(scan.tree[2]).toEqual(["1.md"]);
});

it("donne à la demande la naissance de chaque fichier, la plus ancienne de ses deux dates", async () => {
  await using folder = await folderWith(["nouveau.md", "a/copié.md", "a/archive.txt"]);
  const at = (date: string) => Date.parse(date) / 1000;
  const date = (name: string, day: string) =>
    NodeFSP.utimes(NodePath.join(folder.root, name), at(day), at(day));
  await date("a/copié.md", "2024-05-06T10:00Z");
  await date("a/archive.txt", "1980-01-01T00:00Z");
  const { birthtimeMs } = await NodeFSP.stat(folder.root);
  const before = Math.floor(birthtimeMs / 60_000);
  const { tree } = await scanFolder(folder.root, undefined, true);
  const [, [[, , names, born]]] = tree as unknown as [string, [[string, [], string[], number[]]]];
  expect(tree[3]![0]).toBeGreaterThanOrEqual(before);
  expect(born[names.indexOf("copié.md")]).toBe(at("2024-05-06T10:00Z") / 60);
  expect(born[names.indexOf("archive.txt")]).toBeGreaterThanOrEqual(before);
});

it("échoue quand le dossier n'existe pas, au lieu de montrer un graphe vide", async () => {
  await using folder = await folderWith([]);
  await expect(scanFolder(NodePath.join(folder.root, "absent"))).rejects.toThrow();
});

it("n'ouvre jamais un script ou un programme dans Windows", () => {
  for (const name of ["a.psd", "a.3DM", "a.pdf", "a.png"])
    expect(graphOpensOutside(name)).toBe(true);
  for (const name of ["a.py", "a.ps1", "a.bat", "a.exe", "a.js", "a.lnk", "a.html", "a.md", "psd"])
    expect(graphOpensOutside(name)).toBe(false);
});
