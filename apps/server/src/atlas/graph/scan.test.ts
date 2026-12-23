// oxlint-disable effecttsgo/node-builtin-import -- dossiers temporaires et fichiers source de T3.
// [Atlas] A35 : lecture d'un dossier pour le graphe, et fichiers que le graphe peut ouvrir dans leur logiciel.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { graphOpensOutside } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { scanFolder } from "./scan.ts";

async function folderWith(files: ReadonlyArray<string>) {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "atlas-graph-"));
  for (const file of files) {
    const path = NodePath.join(root, file);
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, "");
  }
  return { root, [Symbol.asyncDispose]: () => NodeFSP.rm(root, { recursive: true, force: true }) };
}

it("lit tous les niveaux, sans les dossiers techniques ni les raccourcis de dossier", async () => {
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
    unreadable: 0,
    truncated: false,
  });
});

it("s'arrête à la limite et le dit", async () => {
  await using folder = await folderWith(["1.md", "a/2.md", "a/b/3.md"]);
  const scan = await scanFolder(folder.root, 3);
  expect(scan.truncated).toBe(true);
  expect(scan.tree[2]).toEqual(["1.md"]);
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
