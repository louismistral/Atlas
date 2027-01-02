// oxlint-disable effecttsgo/node-builtin-import -- dossiers temporaires.
// [Atlas] A35 : liens lus dans les markdown, et alerte quand l'un d'eux change.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { expect, it, vi } from "vite-plus/test";
import { findCitations, findLinked, keepNotes, readLinks } from "./links.ts";
import { nameNotionPages } from "./notion.ts";
import { scanFolder } from "./scan.ts";
import { isStillCurrent, startReading, wasReplaced, watchMarkdown } from "./watch.ts";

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
  const { links, tokens: _tokens, ...rest } = await readLinks(root, (await scanFolder(root)).tree);
  return { ...rest, links: links.map(([from, to]) => `${from} > ${to}`).toSorted() };
};

it("lit ce qui est écrit comme un lien, et Notion, mais rien entre accents graves", async () => {
  const id = "0123456789abcdef0123456789abcdef";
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
      [`notion:${id}`]: {
        url: `https://app.notion.com/p/AI-${id}`,
        title: "AI SYSTEM",
        isDatabase: false,
      },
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

it("hors du dossier, suit les liens deux pas, d'un dossier mère à l'autre et nulle part ailleurs", async () => {
  const claude = "Users/x/.claude";
  await using folder = await folderWith({
    "00 - Second Brain/A/01/TASKS.md": "",
    "00 - Second Brain/A/loin/dedans.md": "[[loin/encore.md]]",
    "00 - Second Brain/A/loin/encore.md": "",
    "00 - Second Brain/B/CLAUDE.md": "[[B/trop-loin.md]] [[A/CLAUDE.md]]",
    "00 - Second Brain/B/trop-loin.md": "",
    "00 - Second Brain/C/CLAUDE.md": "[[B/CLAUDE.md]]",
    [`${claude}/CLAUDE.md`]: "",
    [`${claude}/projects/C--A/memory/MEMORY.md`]: "- [Une](une.md)",
    [`${claude}/projects/C--A/memory/une.md`]: "[[deux]] [[01/TASKS.md]] [[MEMORY]]",
    [`${claude}/projects/C--A/memory/deux.md`]: "",
    "ailleurs/x.md": "",
  });
  const root = folder.root.replaceAll("\\", "/");
  const brain = `${root}/00 - Second Brain`;
  const write = (path: string, text: string) => NodeFSP.writeFile(`${root}/${path}`, text);
  await write(
    "00 - Second Brain/A/CLAUDE.md",
    [
      "[[loin/dedans.md]]",
      `[[${root}/${claude}/CLAUDE.md]]`,
      `[[${root}/${claude}/projects/C--A/memory/MEMORY.md]]`,
      `[[${root}/ailleurs/x.md]]`,
    ].join(" "),
  );
  await write(`${claude}/CLAUDE.md`, `[[${brain}/B/CLAUDE.md]] [[${brain}/C/CLAUDE.md]]`);
  const { links, broken } = await linksOf(`${brain}/A`);
  const short = (link: string) =>
    link
      .replaceAll(`${root}/`, "")
      .replaceAll("00 - Second Brain/", "")
      .replaceAll(`${claude}/projects/C--A/`, "")
      .replaceAll(claude, "general");
  expect(broken).toBe(0);
  expect(links.map(short).toSorted()).toEqual([
    // Le deuxième pas mène encore à un fichier déjà là, plus à un nouveau.
    "B/CLAUDE.md > CLAUDE.md",
    "C/CLAUDE.md > B/CLAUDE.md",
    "CLAUDE.md > general/CLAUDE.md",
    "CLAUDE.md > loin/dedans.md",
    "CLAUDE.md > memory/MEMORY.md",
    "general/CLAUDE.md > B/CLAUDE.md",
    "general/CLAUDE.md > C/CLAUDE.md",
    "loin/dedans.md > loin/encore.md",
    "memory/MEMORY.md > memory/une.md",
    "memory/une.md > 01/TASKS.md",
    "memory/une.md > memory/MEMORY.md",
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

it("une lecture reste bonne jusqu'à ce que quelque chose qu'elle montre change", async () => {
  await using folder = await folderWith({ "a.md": "", "b/c.txt": "" });
  await using elsewhere = await folderWith({ "cited.md": "", "products/e.txt": "" });
  const { root } = folder;
  const cited = NodePath.join(elsewhere.root, "cited.md");
  const linked = NodePath.join(root, "linked");
  await NodeFSP.symlink(NodePath.join(elsewhere.root, "products"), linked, "junction");
  const version = '"v"';
  const read = async () => {
    const reading = startReading(root, false);
    await scanFolder(root, undefined, false, reading.enter);
    reading.finish(version, [cited]);
  };
  const isCurrent = () => isStillCurrent(root, version, false);
  const expires = () => vi.waitFor(async () => expect(await isCurrent()).toBe(false), 5_000);
  const noteChanged = Promise.withResolvers<void>();
  const stop = watchMarkdown(root, () => undefined);
  const stopNotes = watchMarkdown(root, noteChanged.resolve);
  try {
    await read();
    expect(await isCurrent()).toBe(true);
    // Comme la renvoie une réponse compressée.
    expect(await isStillCurrent(root, `W/${version}`, false)).toBe(true);
    expect(await isStillCurrent(root, version, true)).toBe(false);
    expect(await isStillCurrent(root, "", false)).toBe(false);

    await NodeFSP.writeFile(NodePath.join(root, "b", "image.png"), "");
    await expires();
    // Un dossier relié, puis une note citée : ce qui y change ne se voit pas depuis le dossier.
    await read();
    await NodeFSP.writeFile(NodePath.join(linked, "image.png"), "");
    await expires();
    await read();
    await NodeFSP.writeFile(cited, "changé");
    await expires();

    // Commencée avant le changement, une lecture a pu le manquer.
    const reading = startReading(root, false);
    await NodeFSP.writeFile(NodePath.join(root, "a.md"), "changé");
    await noteChanged.promise;
    reading.finish(version, []);
    expect(await isCurrent()).toBe(false);
  } finally {
    stop();
    stopNotes();
  }
  // Un dossier absent ne se surveille pas : rien ne dit que sa lecture est encore bonne.
  const absent = NodePath.join(root, "absent");
  startReading(absent, false).finish(version, []);
  expect(await isStillCurrent(absent, version, false)).toBe(false);
});

it("la surveillance suit le dossier qui est à cet endroit, et s'arrête quand il n'y est plus", async () => {
  await using folder = await folderWith({ "shown/a.md": "" });
  const shown = NodePath.join(folder.root, "shown");
  const wait = () => {
    const changed = Promise.withResolvers<void>();
    return { changed: changed.promise, stop: watchMarkdown(shown, changed.resolve) };
  };
  const first = wait();
  expect(await wasReplaced(shown)).toBe(false);
  await NodeFSP.rename(shown, NodePath.join(folder.root, "old"));
  await NodeFSP.mkdir(shown);
  expect(await wasReplaced(shown)).toBe(true);
  await first.changed;

  // Le nouveau est bien celui qu'on écoute.
  const second = wait();
  await NodeFSP.writeFile(NodePath.join(shown, "b.md"), "");
  await second.changed;

  // Supprimé : Windows le redirait sans fin à une surveillance restée ouverte.
  const third = wait();
  await NodeFSP.rm(shown, { recursive: true });
  await third.changed;
  expect(wait).toThrow();
});

it("garde les notes lues d'un démarrage à l'autre, et ne relit que celles qui ont changé", async () => {
  const notes = Object.fromEntries(Array.from({ length: 50 }, (_, n) => [`${n}.md`, "[[0.md]]"]));
  await using folder = await folderWith({ "notes/0.md": "", ...notes });
  const { root } = folder;
  const saved = NodePath.join(root, "saved.json");
  const { tree } = await scanFolder(root);
  await readLinks(root, tree);
  await keepNotes(saved);
  const path = (name: string) => `${root.replaceAll("\\", "/")}/${name}`;
  const file = JSON.parse(await NodeFSP.readFile(saved, "utf8"));
  // Un compte impossible : s'il ressort, c'est que le fichier n'a pas été rouvert.
  for (const [name, note] of file.notes)
    if (name === path("1.md") || name === path("2.md")) note.citations.tokens = 777;
  await NodeFSP.writeFile(saved, JSON.stringify(file));
  await NodeFSP.writeFile(path("2.md"), "changé depuis");
  vi.resetModules();
  const restarted = await import("./links.ts");
  await restarted.recallNotes(saved);
  const { tokens } = await restarted.readLinks(root, tree);
  expect(tokens["1.md"]).toBe(777);
  expect(tokens["2.md"]).toBeLessThan(777);
});

it("compte les tokens de chaque markdown : un accent ou un signe pèse plus qu'une lettre", async () => {
  await using folder = await folderWith({
    "lettres.md": "a".repeat(1000),
    "a/signes.md": "|".repeat(1000),
    "a/accents.md": "é".repeat(1000),
    "a/script.py": "a".repeat(1000),
  });
  const { tokens } = await readLinks(folder.root, (await scanFolder(folder.root)).tree);
  expect(tokens).toEqual({ "lettres.md": 285, "a/signes.md": 1170, "a/accents.md": 2530 });
});

it("nomme les pages d'après la base locale de l'app Notion, et s'en passe quand elle n'est pas là", async () => {
  await using folder = await folderWith({});
  const file = NodePath.join(folder.root, "notion.db");
  const uuid = (digit: string) => [8, 4, 4, 4, 12].map((size) => digit.repeat(size)).join("-");
  const id = (digit: string) => digit.repeat(32);
  const database = new NodeSqlite.DatabaseSync(file);
  database.exec("create table block (id text, type text, properties text, collection_id text)");
  database.exec("create table collection (id text, name text)");
  const block = database.prepare("insert into block values (?, ?, ?, ?)");
  block.run(uuid("1"), "page", '{"title":[["Une "],["page",[["b"]]]]}', null);
  block.run(uuid("2"), "collection_view_page", null, uuid("3"));
  block.run(uuid("4"), "page", null, null);
  database.prepare("insert into collection values (?, ?)").run(uuid("3"), '[["Une base"]]');
  database.close();
  const absent = await nameNotionPages([id("a")], NodePath.join(folder.root, "absent.db"));
  expect(absent.get(id("a"))).toBeNull();
  const names = await nameNotionPages([..."12345"].map(id), file);
  expect([..."12345"].map((digit) => names.get(id(digit)))).toEqual([
    { title: "Une page", isDatabase: false },
    { title: "Une base", isDatabase: true },
    { title: "Une base", isDatabase: true },
    { title: "", isDatabase: false },
    null,
  ]);
});
