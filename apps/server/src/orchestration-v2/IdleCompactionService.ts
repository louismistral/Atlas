import { CommandId, MessageId, type RunId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { IDLE_COMPACTION_TEXT } from "@t3tools/contracts/orchestrationV2";
import {
  atlasCacheMode, // [Atlas] A24 : compacter / garder chaud / rien, par session
  ATLAS_CACHE_WARM_TEXT,
  atlasWarmCount,
  atlasWarmQuietHour,
  atlasWarmTag,
} from "@t3tools/contracts/atlas";
import { type ScheduledTask, scheduledTaskThreadMode } from "@t3tools/contracts/scheduledTask";
import { resolveProjectProviderInstanceEnabled } from "@t3tools/contracts/settings"; // [Atlas] A24 : sans resolveIdleCompaction
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { atlasCompactAfterTokens } from "../atlas/compact/compactAfterResponse.ts"; // [Atlas] A24
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { BackgroundCompactions } from "./BackgroundCompactionService.ts";
import { idleCompactionWindow } from "./IdleCompaction.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";

function continuesThread(task: ScheduledTask, threadId: ThreadId): boolean {
  return task.enabled && task.threadId === threadId && scheduledTaskThreadMode(task) === "continue";
}

/** When this task next continues the thread's conversation, or null. */
function nextRunInThreadMs(task: ScheduledTask, threadId: ThreadId): number | null {
  if (!continuesThread(task, threadId) || task.nextRunAt === null) return null;
  const nextRunMs = Date.parse(task.nextRunAt);
  return Number.isFinite(nextRunMs) ? nextRunMs : null;
}

/**
 * Sends `/compact` to an idle Claude thread shortly before its prompt cache expires, or right
 * away after a scheduled run when the next task to continue it runs after expiry (Codex's cache
 * never expires). Timers live in memory, so a restart skips compactions still waiting
 * ([Atlas] A24: except the threads to keep warm).
 */
export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const backgroundCompactions = yield* BackgroundCompactions;
  const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;

  /** When the task behind this message next continues the thread, or null to not compact for it. */
  const scheduledContinuation = Effect.fn("IdleCompactionService.scheduledContinuation")(function* (
    threadId: ThreadId,
    userMessageId: MessageId,
  ) {
    const message = (yield* projections.getMessagesById(threadId, [userMessageId])).get(
      userMessageId,
    );
    if (message?.scheduledTaskId === undefined) return null;
    const task = yield* scheduledTasks.findSettled(message.scheduledTaskId);
    // A one-time task can already be gone when its turn completes.
    if (task === null) return { nextRunMs: null };
    if (!continuesThread(task, threadId)) return null;
    const nextRunMs = nextRunInThreadMs(task, threadId);
    // Only a one-time task is finished without a next run; a webhook can fire again at any time.
    return nextRunMs === null && task.schedule.type !== "once" ? null : { nextRunMs };
  });

  const compactWhenDue = Effect.fn("IdleCompactionService.compactWhenDue")(
    function* (
      threadId: ThreadId,
      completedRun: {
        readonly id: RunId;
        readonly userMessageId: MessageId;
        readonly freshContext?: boolean | undefined;
      },
    ) {
      let run = completedRun;
      // Loops after the wait or a retarget: the thread may have moved on.
      while (true) {
        const current = yield* settings.getSettings;
        const thread = yield* projections.getThread(threadId);
        const claudeInstance = Object.hasOwn(current.providerInstances, thread.providerInstanceId)
          ? current.providerInstances[thread.providerInstanceId]?.driver === "claudeAgent"
          : thread.providerInstanceId === "claudeAgent";
        // [Atlas] A24 : le mode de la session (tag) remplace le réglage global ; par défaut on compacte
        const mode = atlasCacheMode(thread.tags);
        // [Atlas] A24 : au-delà du seuil du compte, on compacte dès la fin de la réponse, dans tous les modes
        const compactAfter = atlasCompactAfterTokens(current, thread.providerInstanceId);
        if (
          !claudeInstance ||
          (mode === "off" && compactAfter === null) ||
          !resolveProjectProviderInstanceEnabled(
            current,
            thread.projectId,
            thread.providerInstanceId,
          )
        )
          return;
        const scheduled = run.freshContext
          ? null
          : yield* scheduledContinuation(threadId, run.userMessageId);
        const activeProviderThreadIds =
          thread.activeProviderThreadId === null ? [] : [thread.activeProviderThreadId];
        const records = yield* projections.getThreadRecords(
          threadId,
          [
            "runs",
            "messages",
            "providerThreads",
            "providerTurns",
            "runtimeRequests",
            "turnItems",
            "contextTransfers",
          ],
          {
            messageRunIds: [run.id],
            turnItemTypes: ["command_execution", "dynamic_tool", "subagent"],
            turnItemStatuses: ["pending", "running", "waiting"],
            // The latest run, active runs that hold background work, and rolled-back runs whose
            // items it ignores.
            runStatuses: ["preparing", "starting", "running", "rolled_back"],
            includeLatestRun: true,
            // Without an active provider thread there is no session to compact.
            providerThreadIds: activeProviderThreadIds,
            providerTurnThreadIds: activeProviderThreadIds,
            latestProviderTurnUsageOnly: true,
            runtimeRequestStatuses: ["pending"],
            contextTransferStatuses: ["pending"],
          },
        );
        if (
          atlasCacheMode(records.thread.tags) !== mode || // [Atlas] A24
          !resolveProjectProviderInstanceEnabled(
            current,
            records.thread.projectId,
            records.thread.providerInstanceId,
          )
        )
          return;
        const latestRun = records.runs
          .filter((run) => run.status !== "cancelled" || run.startedAt !== null)
          .reduce<(typeof records.runs)[number] | undefined>(
            (latest, run) => (latest === undefined || run.ordinal > latest.ordinal ? run : latest),
            undefined,
          );
        // A late update for an earlier run replaced the latest run's timer, so take it over.
        if (latestRun?.status === "completed" && latestRun.id !== run.id) {
          run = latestRun;
          continue;
        }
        // [Atlas] A24 : un tour qui ne vient pas du maintien du cache remet le compteur de relances à zéro
        let warmCount = atlasWarmCount(records.thread.tags);
        const userText = records.messages.find(
          (message) => message.id === latestRun?.userMessageId,
        )?.text;
        if (warmCount > 0 && userText !== undefined && userText !== ATLAS_CACHE_WARM_TEXT) {
          yield* orchestrator.dispatch({
            type: "thread.tag.set",
            commandId: CommandId.make(`server:atlas-warm-reset:${threadId}:${run.id}`),
            threadId,
            tag: atlasWarmTag(warmCount),
            tagged: false,
          });
          warmCount = 0;
        }
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        // [Atlas] A24 : compacter seulement au-delà de 200K de contexte ; garder chaud quelle que soit la taille
        const overLimit =
          compactAfter === null ? null : idleCompactionWindow(records, nowMs, compactAfter);
        const window =
          overLimit ??
          (mode === "off"
            ? null
            : idleCompactionWindow(records, nowMs, mode === "warm" ? 0 : 200_000));
        if (window?.runId !== run.id) return;
        // [Atlas] A24 : un travail de fond encore en cours relancera l'agent ; on attend sa réponse
        const afterResponse = overLimit !== null && !window.hasNativeBackgroundWork;
        // The next scheduled run would miss the cache, so compact while it is warm, unless
        // this run's own native background work is still running.
        let compactNow =
          mode === "compact" && // [Atlas] A24
          scheduled !== null &&
          (scheduled.nextRunMs === null || scheduled.nextRunMs > window.endMs) &&
          !window.hasNativeBackgroundWork;
        if (compactNow) {
          // Another task may still reuse the warm cache, or be the only one left to continue.
          const { tasks } = yield* scheduledTasks.list();
          const nextRuns = tasks.flatMap((task) => nextRunInThreadMs(task, threadId) ?? []);
          compactNow = nextRuns.length > 0 && nextRuns.every((runMs) => runMs > window.endMs);
        }
        if (!afterResponse && !compactNow && nowMs < window.startMs) {
          yield* Effect.sleep(Duration.millis(window.startMs - nowMs));
          continue;
        }
        // Dispatch treats the run as busy until its turn-end capture commits, and that commit
        // reports the run again, with its checkpoint, before the capture effect settles.
        if (
          !latestRun?.checkpointId &&
          (yield* orchestrator.hasUnsettledCheckpointCapture(threadId))
        )
          return;
        // A copy still being prepared answers this /compact once ready; a second compaction now
        // would discard it. If it is dropped instead, the next pass sends a plain /compact.
        // Past the cache expiry the window closes, so a copy that never settles sends nothing.
        if (records.thread.activeProviderThreadId !== null) {
          const waited = yield* backgroundCompactions
            .settled(records.thread.activeProviderThreadId)
            .pipe(Effect.timeoutOption(Duration.millis(window.endMs - nowMs)));
          if (Option.isNone(waited) || waited.value) continue;
        }
        // An owed wake is about to start its own run; a /compact now would get ahead of it.
        if (window.hasNativeBackgroundWork) {
          const providerThread = records.providerThreads.find(
            (candidate) => candidate.id === records.thread.activeProviderThreadId,
          );
          const session =
            providerThread?.providerSessionId == null
              ? Option.none()
              : yield* providerSessions.get(providerThread.providerSessionId);
          if (
            providerThread !== undefined &&
            Option.isSome(session) &&
            session.value.owesBackgroundWake !== undefined &&
            (yield* session.value.owesBackgroundWake(providerThread))
          )
            return;
        }
        // [Atlas] A24 : garder chaud = un petit message qui relance le cache, au lieu de /compact
        if (mode === "warm" && overLimit === null) {
          // La nuit (00h-08h), on laisse le cache expirer ; il ne repart pas tout seul le matin.
          if (atlasWarmQuietHour(nowMs)) return;
          // Compteur de relances d'affilée, affiché à la place de la flamme
          for (const [tag, tagged] of [
            ...(warmCount > 0 ? [[atlasWarmTag(warmCount), false] as const] : []),
            [atlasWarmTag(warmCount + 1), true] as const,
          ]) {
            yield* orchestrator.dispatch({
              type: "thread.tag.set",
              commandId: CommandId.make(`server:atlas-warm-count:${threadId}:${run.id}:${tag}`),
              threadId,
              tag,
              tagged,
            });
          }
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`server:atlas-warm:${threadId}:${run.id}`),
            messageId: MessageId.make(`atlas-warm:${threadId}:${run.id}`),
            threadId,
            text: ATLAS_CACHE_WARM_TEXT,
            attachments: [],
            createdBy: "agent",
            creationSource: "server",
            dispatchMode: { type: "start_immediately" },
          });
          return;
        }
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          // One compaction per completed run, even across duplicate events.
          commandId: CommandId.make(`server:idle-compact:${threadId}:${run.id}`),
          messageId: MessageId.make(`idle-compact:${threadId}:${run.id}`),
          threadId,
          text: IDLE_COMPACTION_TEXT,
          attachments: [],
          createdBy: "agent",
          creationSource: "server",
          idleCompaction: "beforeCacheExpires",
          dispatchMode: { type: "start_immediately" },
        });
        return;
      }
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) => Effect.logWarning("idle compaction skipped", { threadId, cause })),
      ),
  );

  // [Atlas] A24 : la minuterie part à la fin d'un tour, selon le mode du moment. Choisir un mode après, ou
  // relancer Atlas, la remet pour le dernier tour ; compactWhenDue relit tout, un tour en cours n'arme rien.
  const watchLatestRun = Effect.fn("IdleCompactionService.watchLatestRun")(
    function* (threadId: ThreadId) {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
        runStatuses: [],
        includeLatestRun: true,
      });
      const run = runs.at(-1);
      if (run !== undefined) yield* compactWhenDue(threadId, run);
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) => Effect.logWarning("idle compaction skipped", { threadId, cause })),
      ),
  );

  const start = Effect.fn("IdleCompactionService.start")(function* () {
    // Keyed by thread: a newer completed run replaces the waiting timer.
    const timers = yield* FiberMap.make<ThreadId>();
    yield* forkParked(
      Stream.runForEach(orchestrator.streamReactorEvents("lifecycle"), (event) =>
        event.type === "run.updated" && event.payload.status === "completed"
          ? FiberMap.run(timers, event.threadId, compactWhenDue(event.threadId, event.payload))
          : event.type === "thread.tags-updated" && atlasCacheMode(event.payload.tags) !== "off"
            ? // [Atlas] A24 : une minuterie déjà en place relira le mode ; la remplacer couperait la relance
              // en cours, qui pose elle-même un tag (le compteur).
              FiberMap.run(timers, event.threadId, watchLatestRun(event.threadId), {
                onlyIfMissing: true,
              })
            : Effect.void,
      ),
    );
    // [Atlas] A24 : après un redémarrage, les sessions à garder chaudes dont le cache peut encore vivre (1 h)
    yield* forkParked(
      Effect.gen(function* () {
        const hourAgo = DateTime.toEpochMillis(yield* DateTime.now) - 60 * 60_000;
        for (const thread of yield* projections.listActiveThreads()) {
          if (thread.settledAt !== null || DateTime.toEpochMillis(thread.updatedAt) < hourAgo)
            continue;
          const { tags } = yield* projections.getThread(thread.id);
          if (atlasCacheMode(tags) !== "warm") continue;
          yield* FiberMap.run(timers, thread.id, watchLatestRun(thread.id), {
            onlyIfMissing: true,
          });
        }
      }).pipe(
        Effect.catch((cause) => Effect.logWarning("keep-warm timers not restored", { cause })),
      ),
    );
  });
  return { start };
});
