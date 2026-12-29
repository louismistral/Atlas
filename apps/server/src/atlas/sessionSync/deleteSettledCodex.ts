// oxlint-disable effecttsgo/node-builtin-import -- lit les fichiers de session de Codex et le réglage de Claude.
// [Atlas] A37 : Codex n'efface jamais ses sessions. Atlas le fait par `codex delete`, quand la session est
// rangée en Settled depuis `cleanupPeriodDays` (~/.claude/settings.json, le même délai que pour Claude).
// Une session de script (`codex exec`) absente d'Atlas n'est jamais rangée : sa dernière activité compte.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as SqlClient from "effect/sql/SqlClient";
import { resolveSpawnCommand } from "@t3tools/shared/shell";

const DAY_MS = 24 * 60 * 60 * 1000;
const HEAD_BYTES = 512 * 1024;
const ROLLOUT = /^rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl(?:\.zst)?$/;

/** Le délai de Claude, ou null s'il n'est pas lisible : dans le doute, rien n'est effacé. */
export function cleanupPeriodDays(claudeHome: string): number | null {
  try {
    const settings = JSON.parse(
      NodeFS.readFileSync(NodePath.join(claudeHome, "settings.json"), "utf8"),
    ) as { readonly cleanupPeriodDays?: unknown };
    const days = settings.cleanupPeriodDays;
    return typeof days === "number" && days >= 1 ? days : null;
  } catch {
    return null;
  }
}

/** Les sessions Codex rangées avant `cutoff`. `codex delete` emporte les sous-agents : un fil encore
 * ouvert, ou rangé depuis, garde donc aussi tous ses parents. */
export const settledCodexSessionIds = Effect.fn("atlas.settledCodexSessionIds")(function* (
  cutoff: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly nativeId: string }>`
    WITH RECURSIVE kept(id, parent) AS (
      SELECT thread_id, json_extract(payload_json, '$.lineage.parentThreadId')
      FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL
        AND (json_extract(payload_json, '$.settledOverride') IS NOT 'settled'
          OR json_extract(payload_json, '$.settledAt') IS NULL
          OR json_extract(payload_json, '$.settledAt') >= ${cutoff})
      UNION
      SELECT t.thread_id, json_extract(t.payload_json, '$.lineage.parentThreadId')
      FROM orchestration_v2_projection_threads t JOIN kept ON t.thread_id = kept.parent
    )
    SELECT json_extract(pt.payload_json, '$.nativeThreadRef.nativeId') AS nativeId
    FROM orchestration_v2_projection_provider_threads pt
    JOIN orchestration_v2_projection_threads t ON t.thread_id = pt.thread_id
    WHERE pt.driver = 'codex' AND t.deleted_at IS NULL
      AND json_extract(pt.payload_json, '$.nativeThreadRef.nativeId') IS NOT NULL
    GROUP BY nativeId
    HAVING MAX(t.thread_id IN (SELECT id FROM kept)) = 0
  `;
  return rows.map((row) => row.nativeId);
});

/** Toutes les sessions Codex qu'Atlas connaît, supprimées comprises. */
export const knownCodexSessionIds = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly nativeId: string | null }>`
    SELECT json_extract(payload_json, '$.nativeThreadRef.nativeId') AS nativeId
    FROM orchestration_v2_projection_provider_threads WHERE driver = 'codex'
  `;
  return new Set(rows.map((row) => row.nativeId));
});

/** Lancée par `codex exec`, d'après la première ligne du fichier. Illisible : non, donc gardée. */
export function isCodexExec(file: string): boolean {
  try {
    const fd = NodeFS.openSync(file, "r");
    try {
      const buffer = Buffer.alloc(HEAD_BYTES);
      const read = buffer.subarray(0, NodeFS.readSync(fd, buffer, 0, HEAD_BYTES, 0));
      // Le début d'un fichier compressé suffit : `flush` accepte une suite manquante.
      const head = file.endsWith(".zst")
        ? NodeZlib.zstdDecompressSync(read, { finishFlush: NodeZlib.constants.ZSTD_e_flush })
        : read;
      const firstLine = head.toString("utf8").split("\n", 1)[0] ?? "";
      const meta = JSON.parse(firstLine) as {
        readonly payload?: { readonly originator?: unknown };
      };
      return meta.payload?.originator === "codex_exec";
    } finally {
      NodeFS.closeSync(fd);
    }
  } catch {
    return false;
  }
}

/** Les sessions, et leur fichier, dont rien n'a bougé depuis `cutoffMs` : une session reprise hors d'Atlas reste. */
export function idleCodexSessions(codexHome: string, cutoffMs: number): Map<string, string> {
  const idle = new Map<string, string>();
  const recent = new Set<string>();
  for (const root of ["sessions", "archived_sessions"]) {
    const folder = NodePath.join(codexHome, root);
    if (!NodeFS.existsSync(folder)) continue;
    for (const entry of NodeFS.readdirSync(folder, { recursive: true, encoding: "utf8" })) {
      const id = ROLLOUT.exec(NodePath.basename(entry))?.[1];
      if (id === undefined) continue;
      const file = NodePath.join(folder, entry);
      const stat = NodeFS.statSync(file, { throwIfNoEntry: false });
      if (stat === undefined) continue;
      if (stat.mtimeMs < cutoffMs) idle.set(id, file);
      else recent.add(id);
    }
  }
  for (const id of recent) idle.delete(id);
  return idle;
}

export const deleteSettledCodexSessions = Effect.fn("atlas.deleteSettledCodexSessions")(function* (
  claudeHome: string,
  codexHome: string,
) {
  const days = cleanupPeriodDays(claudeHome);
  if (days === null) return;
  const cutoffMs = (yield* Clock.currentTimeMillis) - days * DAY_MS;
  const settled = yield* settledCodexSessionIds(DateTime.formatIso(DateTime.makeUnsafe(cutoffMs)));
  const idle = idleCodexSessions(codexHome, cutoffMs);
  const known = yield* knownCodexSessionIds;
  const scripts = [...idle].filter(([id, file]) => !known.has(id) && isCodexExec(file));
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  for (const id of [...settled.filter((id) => idle.has(id)), ...scripts.map(([id]) => id)]) {
    const command = yield* resolveSpawnCommand("codex", ["delete", "--force", id]);
    const code = yield* spawner
      .exitCode(
        ChildProcess.make(command.command, command.args, {
          shell: command.shell,
          env: { CODEX_HOME: codexHome },
          extendEnv: true,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        }),
      )
      .pipe(Effect.timeout("1 minute"), Effect.option);
    // Un échec (session verrouillée, déjà emportée avec son parent) est repris le lendemain.
    yield* Effect.logInfo("atlas codex session cleanup", {
      id,
      deleted: code._tag === "Some" && code.value === 0,
    });
  }
});
