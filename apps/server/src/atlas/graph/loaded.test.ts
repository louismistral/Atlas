// oxlint-disable effecttsgo/node-builtin-import -- dossiers temporaires.
// [Atlas] A41 : plugins et skills chargés, vidés par un compactage, puis ce que Claude Code remet.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { followClaude, loadedNow } from "./reads.ts";

it("liste les plugins et les skills de la session, et les vide au compactage", async () => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "atlas-loaded-"));
  const file = NodePath.join(root, "s.jsonl");
  const follower = followClaude(file);
  const write = async (...lines: ReadonlyArray<object>) => {
    const text = lines.map((line) => `${JSON.stringify({ parentUuid: null, ...line })}\n`);
    await NodeFSP.appendFile(file, text.join(""));
    await follower.update();
    return loadedNow(follower);
  };
  const listing = (...names: ReadonlyArray<string>) => ({
    type: "attachment",
    attachment: { type: "skill_listing", names },
  });
  const text = "des mots en nombre suffisant pour compter comme un skill";
  const skillText = (name: string) => `Base directory for this skill: C:\\k\\${name}\n\n${text}`;
  const skill = (name: string) => ({
    type: "user",
    isMeta: true,
    message: { content: [{ type: "text", text: skillText(name) }] },
  });
  /** Lu à la main, en entier ou les dix premières lignes sur cent. */
  const read = (name: string, totalLines: number) => [
    {
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: name,
            name: "Read",
            input: { file_path: `C:\\k\\${name}\\SKILL.md` },
          },
        ],
      },
    },
    {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: name, content: text }] },
      toolUseResult: { type: "text", file: { startLine: 1, numLines: 10, totalLines } },
    },
  ];
  try {
    expect(
      await write(
        listing("atlas", "superpowers:tdd", "superpowers:plans", "ponytail:audit", "a/b:local"),
        skill("deux"),
        skill("un"),
        skill("deux"),
        ...read("lu", 10),
        ...read("survole", 100),
      ),
    ).toEqual({
      plugins: ["superpowers", "ponytail"],
      skills: ["C:/k/deux/SKILL.md", "C:/k/un/SKILL.md", "C:/k/lu/SKILL.md"],
    });
    expect(await write({ type: "system", subtype: "compact_boundary" })).toEqual({
      plugins: [],
      skills: [],
    });
    expect(
      await write(listing("ponytail:audit"), {
        type: "attachment",
        attachment: { type: "invoked_skills", skills: [{ content: skillText("un") }] },
      }),
    ).toEqual({ plugins: ["ponytail"], skills: ["C:/k/un/SKILL.md"] });
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});

it("les deux listes sont branchées dans le détail de session", () => {
  const panel = "../../../../web/src/components/chat/ThreadDetailsPanel.tsx";
  const source = NodeFS.readFileSync(new URL(panel, import.meta.url), "utf8");
  expect(source).toContain('<AtlasLoaded kind="plugins"');
  expect(source).toContain('<AtlasLoaded kind="skills"');
  const list = NodeFS.readFileSync(
    new URL("../../../../web/src/atlas/loaded/AtlasLoaded.tsx", import.meta.url),
    "utf8",
  );
  expect(list).toContain(".openFile(threadRef");
});
