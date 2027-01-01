// [Atlas] A42 : les sessions sorties de chaque tâche, retrouvées par l'identifiant que T3 donne à leur premier message.
import type { AtlasScheduledRun } from "@t3tools/contracts/atlas";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** `scheduled-task-message:<tâche>:<heure>:<scheduled | manual>` ; les livraisons webhook finissent autrement. */
export const taskOfMessage = (messageId: string) =>
  /^scheduled-task-message:(scheduled-task:[^:]+):/.exec(messageId)?.[1] ?? null;

export const readRuns = Effect.fn("AtlasScheduled.readRuns")(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Les conditions reprennent celles de l'index de T3 (migration 127), sinon toute la table est lue.
  const rows = yield* sql<{
    readonly threadId: string;
    readonly messageId: string;
    readonly startedAt: string;
    readonly completedAt: string | null;
    readonly status: string;
  }>`
    SELECT r.thread_id AS threadId,
      json_extract(r.payload_json, '$.userMessageId') AS messageId,
      r.requested_at AS startedAt, r.completed_at AS completedAt, r.status AS status
    FROM orchestration_v2_projection_runs r
    WHERE json_valid(r.payload_json)
      AND json_extract(r.payload_json, '$.userMessageId') GLOB 'scheduled-task-message:*'
    ORDER BY r.requested_at DESC
  `;
  return rows.flatMap(({ messageId, ...run }): AtlasScheduledRun[] => {
    const taskId = taskOfMessage(messageId);
    return taskId === null ? [] : [{ ...run, taskId }];
  });
});
