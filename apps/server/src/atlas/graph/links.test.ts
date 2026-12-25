// oxlint-disable effecttsgo/node-builtin-import -- dossiers temporaires.
// [Atlas] A35 : liens lus dans les markdown, et alerte quand l'un d'eux change.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { findCitations, findLinked, readLinks, watchMarkdown } from "./links.ts";
import { scanFolder } from "./scan.ts";

async function folderWith(files: Readonly<Record<string, string>>) {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "atlas-links-"));
  for (const [file, text] of Object.entries(files)) {
    const path = NodePath.join(root, file);
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, text);
  }
  return { root, [Symbol.asyncDispose]: () => NodeFSP.rm(root, { recursive: true, force: true }) };
}
const linksOf = async (root: string) => {
  const { links, ...rest } = await readLinks(root, (await scanFolder(root)).tree);
  return { ...rest, links: links.map(([from, to]) => `${from} > ${to}`).toSorted() };
};

it("lit ce qui est écrit comme un lien, et Notion, mais rien entre accents graves", async () => {
  const id = "3e048f000dbe80419dc7f65e24590ee1";
  await using folder = await folderWith({
    "CLAUDE.md": [
      "@AGENTS.md [[02 - Knowledge/sujet.md|le sujet]] ![[01 - Action/TASKS#En cours]]",
      "[plan](<03 - Travail/x (1)/PLAN.md>) [codé](03%20-%20Travail/y.md) [web](https://a.b/c.md)",
      "[[02 - Knowledge\\autre.md:12]], `02 - Knowledge/exemple.md`, `python 02/Tools/essai.py`",
      "Exemple : `[[02 - Knowledge/exemple.md]]`, [[absent.md]].",
      `[AI SYSTEM](https://app.notion.com/p/AI-${id}) puis https://www.notion.so/Autre-${id}?v=1`,
      "```bash",
      "python 02/Tools/essai.py",
      "[[02 - Knowledge/exemple.md]]",
      "```",
    ].join("\n"),
    "AGENTS.md": "",
    "01 - Action/TASKS.md": "",
    "02 - Knowledge/sujet.md": "",
    "02 - Knowledge/autre.md": "",
    "02 - Knowledge/exemple.md": "",
    "02/Tools/essai.py": "",
    "03 - Travail/x (1)/PLAN.md": "",
    "03 - Travail/y.md": "",
  });
  expect(await linksOf(folder.root)).toEqual({
    links: [
      "01 - Action/TASKS.md",
      "02 - Knowledge/autre.md",
      "02 - Knowledge/sujet.md",
      "03 - Travail/x (1)/PLAN.md",
      "03 - Travail/y.md",
      "AGENTS.md",
      `notion:${id}`,
    ].map((to) => `CLAUDE.md > ${to}`),
    notion: {
      [`notion:${id}`]: { url: `https://app.notion.com/p/AI-${id}`, title: "AI SYSTEM" },
    },
    broken: 1,
  });
});

it("cherche depuis le dossier du fichier, puis en remontant, puis par le nom quand il est seul", async () => {
  await using folder = await folderWith({
    "00 - Second Brain/B/autre.md": "",
    "00 - Second Brain/A/01/note.md":
      "[[02/x.md]] [[../02/y.md]] [[B/autre.md]] [[seul.md]] [[double.md]] [[ailleurs/nulle-part]] [[A/z.md]]",
    "00 - Second Brain/A/02/x.md": "[[x.md]]",
    "00 - Second Brain/A/02/y.md": "",
    "00 - Second Brain/A/z.md": "",
    "00 - Second Brain/A/zone/seul.md": "",
    "00 - Second Brain/A/zone/double.md": "",
    "00 - Second Brain/A/03/double.md": "",
  });
  const project = NodePath.join(folder.root, "00 - Second Brain", "A");
  const outside = `${folder.root.replaceAll("\\", "/")}/00 - Second Brain/B/autre.md`;
  expect(await linksOf(project)).toEqual({
    links: ["02/x.md", "02/y.md", outside, "z.md", "zone/seul.md"]
      .map((to) => `01/note.md > ${to}`)
      .toSorted(),
    notion: {},
    // `double.md` peut être l'un ou l'autre, `nulle-part` n'existe pas.
    broken: 2,
  });
});

it("suit les liens d'une mémoire hors du second brain, mais pas ceux d'un autre projet", async () => {
  await using folder = await folderWith({
    "00 - Second Brain/A/01/TASKS.md": "",
    "00 - Second Brain/A/seul.md": "",
    "00 - Second Brain/B/CLAUDE.md": "[[B/loin.md]]",
    "00 - Second Brain/B/loin.md": "",
    "memory/MEMORY.md": "- [Une](une.md) puis [[B/CLAUDE.md]]",
    "memory/une.md": "[[deux]] [[01/TASKS.md]]",
    "memory/deux.md": "[[une]] [[MEMORY]]",
    "memory/pas-citee.md": "[[une]]",
  });
  const root = folder.root.replaceAll("\\", "/");
  const project = `${root}/00 - Second Brain/A`;
  await NodeFSP.writeFile(`${project}/CLAUDE.md`, `[[${root}/memory/MEMORY.md]]`);
  const { links, broken } = await linksOf(project);
  const short = (link: string) => link.replaceAll(`${root}/`, "").replace("00 - Second Brain/", "");
  expect(broken).toBe(0);
  expect(links.map(short).toSorted()).toEqual([
    "CLAUDE.md > memory/MEMORY.md",
    "memory/MEMORY.md > B/CLAUDE.md",
    "memory/MEMORY.md > memory/une.md",
    "memory/deux.md > memory/MEMORY.md",
    "memory/deux.md > memory/une.md",
    "memory/une.md > 01/TASKS.md",
    "memory/une.md > memory/deux.md",
  ]);
});

it("trouve où mène un lien cliqué, comme le graphe", async () => {
  await using folder = await folderWith({
    "00 - Second Brain/A/01 - Action/TASKS.md": "",
    "00 - Second Brain/A/etsy/notes/n.md": "",
    "00 - Second Brain/B/seul.md": "",
    "projet/docs/a.md": "",
  });
  const root = folder.root.replaceAll("\\", "/");
  const from = async (path: string, target: string) =>
    (await findLinked(NodePath.join(folder.root, path), target))?.replace(`${root}/`, "");
  const notes = "00 - Second Brain/A/etsy/notes";
  expect(await from(notes, "01 - Action/TASKS.md")).toBe(
    "00 - Second Brain/A/01 - Action/TASKS.md",
  );
  expect(await from(notes, "B/seul")).toBe("00 - Second Brain/B/seul.md");
  expect(await from(notes, "seul")).toBe("00 - Second Brain/B/seul.md");
  expect(await from(notes, "../notes/n.md")).toBe(`${notes}/n.md`);
  expect(await from(notes, `${root}/projet/docs/a.md`)).toBe("projet/docs/a.md");
  expect(await from("projet/docs", "docs/a.md")).toBe("projet/docs/a.md");
  // Une mémoire qui cite le projet : le chemin part du dossier d'où on la lit.
  expect(await from("projet/docs", "B/seul.md")).toBeUndefined();
  expect(await findLinked(`${root}/projet/docs`, "B/seul.md", `${root}/00 - Second Brain`)).toBe(
    `${root}/00 - Second Brain/B/seul.md`,
  );
  expect(await from(notes, "absent.md")).toBeUndefined();
  expect(await findLinked(folder.root, "\\\\serveur\\partage\\x.md")).toBeNull();
});

it("ignore les chemins réseau, qui enverraient le compte Windows", async () => {
  await using folder = await folderWith({ "a.md": "[[\\\\serveur\\partage\\x.md]]" });
  expect(findCitations("[[\\\\serveur\\partage\\x.md]]").files).toHaveLength(1);
  expect(await linksOf(folder.root)).toMatchObject({ links: [], broken: 1 });
});

it("prévient quand un markdown est écrit, même profond", async () => {
  await using folder = await folderWith({ "a/b.md": "avant" });
  const changed = Promise.withResolvers<void>();
  const stop = watchMarkdown(folder.root, changed.resolve);
  try {
    await NodeFSP.writeFile(NodePath.join(folder.root, "a", "b.md"), "après [[c]]");
    await changed.promise;
  } finally {
    stop();
  }
});
