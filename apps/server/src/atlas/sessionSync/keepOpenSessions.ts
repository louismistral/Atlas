// oxlint-disable effecttsgo/node-builtin-import -- change la date des fichiers de session de Claude.
// [Atlas] A37 : Claude Code efface les fichiers d'une session quand leur date a plus de
// `cleanupPeriodDays` (~/.claude/settings.json), sans savoir si elle est rangée. Atlas rafraîchit donc
// la date des sessions pas rangées en Settled ; les autres vieillissent et Claude les efface lui-même.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

const REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** Les sessions Claude des fils ni rangés en Settled ni supprimés. */
export const openClaudeSessionIds = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly nativeId: string }>`
    SELECT DISTINCT json_extract(pt.payload_json, '$.nativeThreadRef.nativeId') AS nativeId
    FROM orchestration_v2_projection_provider_threads pt
    JOIN orchestration_v2_projection_threads t ON t.thread_id = pt.thread_id
    WHERE pt.driver = 'claudeAgent' AND t.deleted_at IS NULL
      AND json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled'
      AND json_extract(pt.payload_json, '$.nativeThreadRef.nativeId') IS NOT NULL
  `;
  return rows.map((row) => row.nativeId);
});

function refresh(path: string, nowMs: number) {
  try {
    const stat = NodeFS.statSync(path);
    if (stat.isDirectory()) {
      for (const name of NodeFS.readdirSync(path)) refresh(NodePath.join(path, name), nowMs);
    }
    if (nowMs - stat.mtimeMs > REFRESH_AFTER_MS) {
      NodeFS.utimesSync(path, nowMs / 1000, nowMs / 1000);
    }
  } catch {
    // Absent ou verrouillé : repris au passage suivant, bien avant l'échéance.
  }
}

/** Claude juge chaque fichier sur sa propre date : la conversation, ses annexes, ses tâches, ses copies de fichiers. */
export function refreshSessionFiles(
  claudeHome: string,
  sessionIds: ReadonlyArray<string>,
  nowMs: number,
) {
  const projects = NodePath.join(claudeHome, "projects");
  if (!NodeFS.existsSync(projects)) return;
  const folders = NodeFS.readdirSync(projects);
  for (const id of sessionIds) {
    for (const folder of folders) {
      refresh(NodePath.join(projects, folder, `${id}.jsonl`), nowMs);
      refresh(NodePath.join(projects, folder, id), nowMs);
    }
    refresh(NodePath.join(claudeHome, "tasks", id), nowMs);
    refresh(NodePath.join(claudeHome, "file-history", id), nowMs);
  }
}
