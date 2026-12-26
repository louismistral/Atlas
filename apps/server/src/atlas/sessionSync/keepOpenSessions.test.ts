// oxlint-disable effecttsgo/node-builtin-import -- fichiers temporaires et source de la boucle.
// [Atlas] A37 : seules les sessions rangées en Settled vieillissent jusqu'au nettoyage de Claude.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../../persistence/Sqlite.ts";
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
      return () => Math.round((NOW - NodeFS.statSync(file).mtimeMs) / DAY);
    };
    const open = [
      write("projects/x/ouverte.jsonl", 55),
      write("projects/x/ouverte/tool-results/a.txt", 55),
      write("tasks/ouverte/1.json", 55),
      write("file-history/ouverte/f@v1", 55),
    ];
    const recent = write("projects/x/ouverte/subagents/b.jsonl", 3);
    const settled = write("projects/x/rangee.jsonl", 55);
    refreshSessionFiles(home, ids, NOW);
    expect(open.map((age) => age())).toEqual([0, 0, 0, 0]);
    expect(recent()).toBe(3);
    expect(settled()).toBe(55);
    NodeFS.rmSync(home, { recursive: true, force: true });
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it("la boucle d'Atlas garde le passage A37", () => {
  const loop = NodeFS.readFileSync(new URL("./sessionSync.ts", import.meta.url), "utf8");
  expect(loop).toContain("yield* openClaudeSessionIds");
});
