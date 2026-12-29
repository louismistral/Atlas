// oxlint-disable effecttsgo/node-builtin-import -- fichiers temporaires et source de la boucle.
// [Atlas] A37 : seules les sessions rangées en Settled, depuis assez longtemps, sont effacées (Claude, Codex).
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import {
  cleanupPeriodDays,
  idleCodexSessions,
  isCodexExec,
  settledCodexSessionIds,
} from "./deleteSettledCodex.ts";
import { openClaudeSessionIds, refreshSessionFiles } from "./keepOpenSessions.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-26T12:00:00Z");

it.effect("rafraîchit les fichiers d'une session ouverte, jamais ceux d'une session rangée", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const at = "2026-09-01T00:00:00.000Z";
    const insert = (id: string, settledOverride: string | null, driver = "claudeAgent") =>
      Effect.all([
        sql`INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
            created_at, updated_at, deleted_at, payload_json
          ) VALUES (${id}, 'p', ${id}, 'x', 'full-access', 'default', ${at}, ${at},
            ${id === "supprimee" ? at : null}, ${JSON.stringify({ settledOverride })})`,
        sql`INSERT INTO orchestration_v2_projection_provider_threads (
            provider_thread_id, thread_id, provider, driver, status, updated_at, payload_json
          ) VALUES (${`pt-${id}`}, ${id}, ${driver}, ${driver}, 'idle', ${at},
            ${JSON.stringify({ nativeThreadRef: { nativeId: id } })})`,
      ]);
    yield* insert("ouverte", null);
    yield* insert("rangee", "settled");
    yield* insert("supprimee", null);
    yield* insert("codex", null, "codex");
    const ids = yield* openClaudeSessionIds;
    expect(ids).toEqual(["ouverte"]);

    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "atlas-a37-"));
    const write = (path: string, ageDays: number) => {
      const file = NodePath.join(home, path);
      NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
      NodeFS.writeFileSync(file, "contenu");
      const seconds = (NOW - ageDays * DAY) / 1000;
      NodeFS.utimesSync(file, seconds, seconds);
      return () => (NOW - NodeFS.statSync(file).mtimeMs) / DAY;
    };
    const open = [
      write("projects/x/ouverte.jsonl", 55),
      write("projects/x/ouverte/tool-results/a.txt", 55),
      write("tasks/ouverte/1.json", 55),
      write("file-history/ouverte/f@v1", 55),
    ];
    const recent = write("projects/x/ouverte/subagents/b.jsonl", 0.5);
    const settled = write("projects/x/rangee.jsonl", 55);
    refreshSessionFiles(home, ids, NOW);
    expect(open.map((age) => age())).toEqual([0, 0, 0, 0]);
    expect(recent()).toBe(0.5);
    expect(settled()).toBe(55);
    NodeFS.rmSync(home, { recursive: true, force: true });
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it("la boucle d'Atlas garde le passage A37", () => {
  const loop = NodeFS.readFileSync(new URL("./sessionSync.ts", import.meta.url), "utf8");
  expect(loop).toContain("yield* openClaudeSessionIds");
  expect(loop).toContain("yield* deleteSettledCodexSessions(");
});

it.effect("ne propose à l'effacement que les sessions Codex rangées depuis assez longtemps", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const old = "2026-09-01T00:00:00.000Z";
    const recent = "2026-12-20T00:00:00.000Z";
    const insert = (
      id: string,
      settledAt: string | null,
      { parent = null as string | null, nativeId = id, driver = "codex", deleted = false } = {},
    ) =>
      Effect.all([
        sql`INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
            created_at, updated_at, deleted_at, payload_json
          ) VALUES (${id}, 'p', ${id}, 'x', 'full-access', 'default', ${old}, ${old},
            ${deleted ? old : null}, ${JSON.stringify({
              settledOverride: settledAt === null ? null : "settled",
              settledAt,
              lineage: { parentThreadId: parent },
            })})`,
        sql`INSERT INTO orchestration_v2_projection_provider_threads (
            provider_thread_id, thread_id, provider, driver, status, updated_at, payload_json
          ) VALUES (${`pt-${id}`}, ${id}, ${driver}, ${driver}, 'idle', ${old},
            ${JSON.stringify({ nativeThreadRef: { nativeId } })})`,
      ]);
    yield* insert("rangee", old);
    yield* insert("ouverte", null);
    yield* insert("rangee-hier", recent);
    yield* insert("claude", old, { driver: "claudeAgent" });
    yield* insert("supprimee", old, { deleted: true });
    // Un petit-enfant ouvert protège toute sa lignée, pas ses cousins.
    yield* insert("aieul", old);
    yield* insert("parent", old, { parent: "aieul" });
    yield* insert("petit-enfant", null, { parent: "parent" });
    yield* insert("cousin", old, { parent: "aieul" });
    // La même session Codex dans deux fils, dont un ouvert.
    yield* insert("copie-a", old, { nativeId: "partagee" });
    yield* insert("copie-b", null, { nativeId: "partagee" });
    const ids = yield* settledCodexSessionIds("2026-09-27T12:00:00.000Z");
    expect(ids.toSorted()).toEqual(["cousin", "rangee"]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it("garde une session Codex reprise récemment, et n'efface rien sans délai lisible", () => {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "atlas-a37-"));
  const uuid = (n: number) => `01a2beb1-024a-7571-8bd5-00000000000${n}`;
  const write = (folder: string, id: string, ageDays: number, extension = "jsonl") => {
    const file = NodePath.join(home, folder, `rollout-2026-09-01T00-00-00-${id}.${extension}`);
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, "contenu");
    const seconds = (NOW - ageDays * DAY) / 1000;
    NodeFS.utimesSync(file, seconds, seconds);
  };
  write("sessions/2026/09/01", uuid(1), 120);
  write("sessions/2026/09/01", uuid(2), 120, "jsonl.zst");
  write("archived_sessions", uuid(3), 120);
  write("sessions/2026/09/01", uuid(4), 5);
  write("sessions/2026/09/01", uuid(5), 120, "jsonl.zst");
  write("sessions/2026/09/01", uuid(5), 5);
  expect([...idleCodexSessions(home, NOW - 90 * DAY).keys()].toSorted()).toEqual(
    [1, 2, 3].map(uuid),
  );

  expect(cleanupPeriodDays(home)).toBe(null);
  for (const [value, days] of [
    [90, 90],
    [0, null],
    ["90", null],
  ] as const) {
    NodeFS.writeFileSync(
      NodePath.join(home, "settings.json"),
      JSON.stringify({ cleanupPeriodDays: value }),
    );
    expect(cleanupPeriodDays(home)).toBe(days);
  }
  NodeFS.rmSync(home, { recursive: true, force: true });
});

it("ne reconnaît comme session de script que celles de codex exec, même compressées", () => {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "atlas-a37-"));
  const write = (name: string, content: string | Buffer) => {
    const file = NodePath.join(home, name);
    NodeFS.writeFileSync(file, content);
    return file;
  };
  const session = (originator: string) =>
    `${JSON.stringify({ type: "session_meta", payload: { originator, source: "exec" } })}\n{"suite":"codex_exec"}\n`;
  const long = session("codex_exec") + NodeCrypto.randomBytes(2 * 1024 * 1024).toString("hex");
  expect(isCodexExec(write("a.jsonl", session("codex_exec")))).toBe(true);
  expect(isCodexExec(write("b.jsonl.zst", NodeZlib.zstdCompressSync(long)))).toBe(true);
  expect(isCodexExec(write("c.jsonl", session("Codex Desktop")))).toBe(false);
  expect(isCodexExec(write("d.jsonl", "illisible"))).toBe(false);
  expect(isCodexExec(NodePath.join(home, "absent.jsonl"))).toBe(false);
  NodeFS.rmSync(home, { recursive: true, force: true });
});
