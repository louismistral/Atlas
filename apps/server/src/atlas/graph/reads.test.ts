// oxlint-disable effecttsgo/node-builtin-import -- dossiers temporaires.
// [Atlas] A35 : ce qui entre dans le contexte d'une session, par l'outil de lecture, la console ou d'office.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { graphTokens } from "@t3tools/contracts/atlas";
import { expect, it } from "vite-plus/test";
import { followClaude, shareOutput } from "./reads.ts";
import { findShellReads } from "./shellReads.ts";

async function folderWith(files: Readonly<Record<string, string>>) {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "atlas-reads-"));
  for (const [file, text] of Object.entries(files)) {
    const path = NodePath.join(root, file);
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, text);
  }
  return {
    root: root.replaceAll("\\", "/"),
    [Symbol.asyncDispose]: () => NodeFSP.rm(root, { recursive: true, force: true }),
  };
}

it("trouve les fichiers qu'une commande affiche, dans bash et dans PowerShell", () => {
  const read = (script: string) => {
    const { reads, isOnly } = findShellReads(script, "C:\\p", "C:/Users/x");
    const text = reads.map(({ path, lines, last, isFiltered }) =>
      [path.replace("C:/p/", ""), lines?.join("-"), last && `-${last}`, isFiltered && "?"]
        .filter(Boolean)
        .join(" "),
    );
    return isOnly ? text : [...text, "+"];
  };
  expect(read(`cat a.md 'b c.md'; echo ok`)).toEqual(["a.md", "b c.md"]);
  expect(read(`cd "/c/q" && cat ~/n.md ../p/a.md 2>/dev/null | head -30`)).toEqual([
    "C:/Users/x/n.md ?",
    "a.md ?",
  ]);
  expect(read("sed -n '10,60p' a.ts; head -5 b.ts; tail -n 3 c.ts; tail -n +7 d.ts")).toEqual([
    "a.ts 10-60",
    "b.ts 1-5",
    "c.ts -3",
    `d.ts 7-${Number.MAX_SAFE_INTEGER}`,
  ]);
  expect(read("cat a.md | grep mot; cat b.md | sed -n 2,4p")).toEqual(["a.md ?", "b.md 2-4"]);
  expect(read('D="C:/q"; for f in a b; do cat "$D/$f.md"; done')).toEqual([
    "C:/q/a.md",
    "C:/q/b.md",
  ]);
  expect(read('cat "$(cygpath "$X")/a.md"; git log; cat b.md')).toEqual(["b.md", "+"]);
  // Écrire, chercher, ou lire ce qu'un script dit n'est pas lire un fichier.
  expect(read("cat > a.md <<'E'\ncat b.md\nE\ngrep mot c.md; ls | cat")).toEqual(["+"]);
  expect(read("cat \\\\\\\\serveur\\\\x\\\\a.md /dev/null")).toEqual([]);
  expect(
    read(
      `"C:\\\\W\\\\powershell.exe" -Command "Get-Content -Encoding UTF8 'a.md', 'b.md'; gc c.md -TotalCount 9"`,
    ),
  ).toEqual(["a.md", "b.md", "c.md 1-9"]);
  expect(
    read(
      "foreach ($s in 'a','b') { Get-Content -LiteralPath \"q/$s.md\" | Select-Object -Skip 4 -First 2 }",
    ),
  ).toEqual(["q/a.md 5-6", "q/b.md 5-6"]);
});

it("partage une sortie entre ses fichiers, et dit quelle part de chacun est entrée", async () => {
  const line = `${"mot ".repeat(20)}\n`;
  await using folder = await folderWith({ "a.md": line.repeat(100), "b.md": line.repeat(300) });
  const { root } = folder;
  const at = { cwd: root, at: 5 };
  const all = graphTokens(line.repeat(100));
  const share = async (script: string, output: string) =>
    (await shareOutput(script, output, at)).map(({ path, tokens, full, lines }) => [
      path.replace(`${root}/`, ""),
      Math.round((tokens / all) * 100),
      Math.round((full / all) * 100),
      ...(lines ? [lines] : []),
    ]);
  expect(await share("cat a.md", line.repeat(100))).toEqual([["a.md", 100, 100]]);
  expect(await share("cat a.md b.md", line.repeat(400))).toEqual([
    ["a.md", 100, 100],
    ["b.md", 300, 300],
  ]);
  expect(await share("sed -n 11,40p b.md", line.repeat(30))).toEqual([["b.md", 30, 300, [11, 40]]]);
  expect(await share("tail -20 a.md", line.repeat(20))).toEqual([["a.md", 20, 100, [81, 100]]]);
  expect(await share("cat a.md | grep mot", line.repeat(10))).toEqual([["a.md", 10, 100]]);
  // Une sortie coupée ; ce qu'une autre commande a écrit ; un fichier supprimé depuis ; un autre jamais trouvé.
  expect(await share("cat b.md", line.repeat(30))).toEqual([["b.md", 30, 300]]);
  expect(await share("git log; cat a.md", line.repeat(150))).toEqual([["a.md", 100, 100]]);
  expect(await share("cat a.md parti.md", line.repeat(150))).toEqual([
    ["a.md", 100, 100],
    ["parti.md", 50, 50],
  ]);
  expect(await share("cat non.md", "cat: non.md: No such file or directory")).toEqual([]);
  expect((await share("cat *.md", line.repeat(400))).map(([path]) => path)).toEqual([
    "a.md",
    "b.md",
  ]);
});

it("suit une transcription de Claude au fur et à mesure qu'elle s'écrit", async () => {
  await using folder = await folderWith({ "a.md": "un\ndeux\n", "s.jsonl": "" });
  const { root } = folder;
  const file = `${root}/s.jsonl`;
  const follower = followClaude(file);
  const timestamp = "2026-01-02T03:04:05Z";
  const line = (entry: object) =>
    `${JSON.stringify({ parentUuid: null, timestamp, cwd: root, ...entry })}\n`;
  const write = async (...lines: ReadonlyArray<string>) => {
    await NodeFSP.appendFile(file, lines.join(""));
    await follower.update();
    return follower.entries.map((entry) =>
      "path" in entry
        ? [entry.path.replace(`${root}/`, ""), entry.lines?.join("-"), entry.isLoaded && "auto"]
            .filter(Boolean)
            .join(" ")
        : `${entry.before} > ${entry.after}`,
    );
  };
  const use = (id: string, name: string, input: object) =>
    line({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
  const result = (id: string, content: unknown, more: object = {}) =>
    line({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, content }] },
      ...more,
    });
  const text = "des mots en nombre suffisant pour compter comme une lecture";
  const instructions = line({
    type: "attachment",
    attachment: { type: "instructions", files: [{ path: `${root}/CLAUDE.md`, content: text }] },
  });
  const skill = line({
    type: "user",
    isMeta: true,
    message: {
      content: [{ type: "text", text: `Base directory for this skill: ${root}/k\n\n${text}` }],
    },
  });

  expect(await write(instructions, instructions, skill)).toEqual([
    "CLAUDE.md auto",
    "k/SKILL.md auto",
  ]);
  const numbered = `    10\t${text}\n    11\t${text}`;
  const image = [{ type: "image", source: {} }];
  const size = { file: { dimensions: { displayWidth: 750, displayHeight: 200 } } };
  const half = result("1", numbered, {
    toolUseResult: { type: "text", file: { startLine: 10, numLines: 2, totalLines: 40 } },
  });
  const before = await write(
    use("1", "Read", { file_path: `${root}/a.md` }),
    use("2", "Bash", { command: "cat b.md" }),
    use("3", "Read", { file_path: `${root}/i.png` }),
    // Coupée au milieu : la suite n'est pas encore écrite.
    half.slice(0, 90),
  );
  expect(before).toHaveLength(2);
  expect(
    await write(half.slice(90), result("2", text), result("3", image, { toolUseResult: size })),
  ).toEqual(["CLAUDE.md auto", "k/SKILL.md auto", "a.md 10-11", "b.md", "i.png"]);
  const read = follower.entries[2] as { tokens: number; full: number };
  expect(read.full).toBe(read.tokens * 20);
  expect(follower.entries[4]).toMatchObject({ tokens: 200, full: 200, at: Date.parse(timestamp) });

  // Après un compactage, les consignes reviennent ; un sous-agent lit pour lui, pas pour la session.
  const compacted = line({
    type: "system",
    subtype: "compact_boundary",
    compactMetadata: { preTokens: 900, postTokens: 30 },
  });
  const side = { isSidechain: true, type: "assistant", message: { content: [] } };
  expect((await write(compacted, line(side), instructions)).slice(5)).toEqual([
    "900 > 30",
    "CLAUDE.md auto",
  ]);
});
