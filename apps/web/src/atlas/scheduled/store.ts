// [Atlas] A42 : ce que la barre des tâches planifiées sait : les tâches (T3, en direct), leurs options et leurs sessions (Atlas).
import { useAtomValue } from "@effect/atom-react";
import type { AtlasScheduled } from "@t3tools/contracts/atlas";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ScheduledTask, reportedScheduledRunStatus } from "@t3tools/contracts/scheduledTask";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import * as Schema from "effect/Schema";
import { useEffect } from "react";
import { create } from "zustand";

import { stackedThreadToast, toastManager } from "../../components/ui/toast";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { useQuietThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useAtlasModeFilter } from "../modes/AtlasModes";
import { atlasVisibleThreads } from "../modes/modes";
import { atlasRequest } from "../request";
import { moveSelection, newerModel } from "./models";
import { isSpent, withoutScheduledRuns } from "./tasks";

const EMPTY: AtlasScheduled = { options: {}, runs: [], canHearOrders: false };
const useAnswer = create<AtlasScheduled>()(() => EMPTY);

/** `_cause` : ce qui a bougé, pour que React relance la lecture. */
async function load(_cause?: string) {
  const answer = await atlasRequest("/api/atlas/scheduled")
    .then((response) => (response.ok ? (response.json() as Promise<AtlasScheduled>) : null))
    .catch(() => null);
  if (answer !== null) useAnswer.setState(answer);
}

/** Un réglage d'Atlas d'une tâche, enregistré tout de suite. */
export async function setTaskOption(task: string, name: "catchUp" | "onOrder", value: boolean) {
  const response = await atlasRequest(
    "/api/atlas/scheduled",
    { task, [name]: value ? "1" : "0" },
    { method: "POST" },
  ).catch(() => null);
  if (!response?.ok)
    toastManager.add(stackedThreadToast({ type: "error", title: "Could not save this option" }));
  await load();
}

export const useScheduledBarOpen = () =>
  useLocalStorage("atlas:scheduled-bar", false, Schema.Boolean);

const NO_TASKS: ReadonlyArray<ScheduledTask> = [];
const useTasks = (environmentId: EnvironmentId | null) =>
  useEnvironmentQuery(
    environmentId === null
      ? null
      : serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  ).data?.tasks ?? NO_TASKS;

/** Relit les sessions des tâches chaque fois qu'un passage commence ou finit. Un seul appelant : la barre, toujours montée. */
export function useFollowScheduled(environmentId: EnvironmentId | null) {
  const key = useTasks(environmentId)
    .map(
      (task) => `${task.id} ${task.lastRunAt} ${task.runCount} ${reportedScheduledRunStatus(task)}`,
    )
    .join();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- relit la route d'Atlas quand une tâche a bougé
  useEffect(() => void load(key), [key]);
}

/** Sidebar : la liste normale sans les sessions des tâches récurrentes. Une recherche les trouve toutes. */
export function useWithoutScheduledRuns(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  isSearching: boolean,
) {
  const tasks = useTasks(usePrimaryEnvironmentId());
  const runs = useAnswer((answer) => answer.runs);
  return isSearching
    ? threads
    : withoutScheduledRuns(threads, tasks, runs, resolveThreadListStatus);
}

/** Une session lancée par une tâche porte une horloge dans la liste normale. */
export const useIsScheduledRun = (threadId: string) =>
  useAnswer((answer) => answer.runs.some((run) => run.threadId === threadId));

export interface Outdated {
  readonly task: ScheduledTask;
  readonly provider: ServerProvider;
  readonly from: string;
  readonly to: NonNullable<ReturnType<typeof newerModel>>;
}

/** Tout ce que la barre et le panneau montrent, sans les projets que le mode cache (A34). */
export function useScheduled(environmentId: EnvironmentId) {
  const { options, runs, canHearOrders } = useAnswer();
  const { hiddenRefs } = useAtlasModeFilter(useSidebarProjectGroups());
  const all = useTasks(environmentId);
  const shells = useQuietThreadShells();
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const shown = new Set(
    atlasVisibleThreads(
      all.map(({ id, projectId }) => ({ id, projectId, environmentId })),
      hiddenRefs,
    ).map(({ id }) => id),
  );
  const tasks = all.filter(({ id }) => shown.has(id));
  const threadById = new Map(
    shells
      .filter((shell) => shell.environmentId === environmentId)
      .map((shell) => [shell.id, shell]),
  );
  const outdated = new Map<string, Outdated>();
  for (const task of tasks) {
    if (isSpent(task)) continue;
    // Une tâche attachée à une session tourne sur le modèle de cette session.
    const selection =
      (task.threadId === null ? undefined : threadById.get(task.threadId)?.modelSelection) ??
      task.modelSelection;
    const provider = providers?.find(({ instanceId }) => instanceId === selection.instanceId);
    const to = provider && newerModel(provider.models, selection.model);
    if (provider && to) outdated.set(task.id, { task, provider, from: selection.model, to });
  }
  return { tasks, options, runs, canHearOrders, threadById, outdated };
}

/** Passe des tâches au dernier modèle de leur famille : même compte, même effort, même horaire. */
export function useUpdateModels(environmentId: EnvironmentId) {
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "scheduled task model update",
  });
  const setThreadModel = useOrchestrationCommand(threadEnvironment.setModelSelection, {
    label: "scheduled task thread model update",
  });
  return async (
    updates: ReadonlyArray<Outdated>,
    threadById: ReadonlyMap<string, EnvironmentThreadShell>,
  ) => {
    let failure: string | null = null;
    for (const { task, provider, to } of updates) {
      const { schedule } = task;
      const results: Array<AtomCommandResult<unknown, unknown>> = [
        await upsert({
          environmentId,
          input: {
            id: task.id,
            requireExisting: true,
            title: task.title,
            prompt: task.prompt,
            enabled: task.enabled,
            // Sans eux, le serveur garde les filtres et le secret d'un webhook.
            schedule:
              schedule.type === "webhook"
                ? {
                    type: "webhook",
                    signature: schedule.signature,
                    maxDeliveryAgeMinutes: schedule.maxDeliveryAgeMinutes ?? null,
                  }
                : schedule,
            projectId: task.projectId,
            workspaceStrategy: task.workspaceStrategy,
            modelSelection: moveSelection(task.modelSelection, provider, to),
            runtimeMode: task.runtimeMode,
            interactionMode: task.interactionMode,
            creationSource: task.creationSource,
          },
        }),
      ];
      const thread = task.threadId === null ? undefined : threadById.get(task.threadId);
      if (thread)
        results.push(
          await setThreadModel({
            environmentId,
            input: {
              threadId: thread.id,
              modelSelection: moveSelection(thread.modelSelection, provider, to),
            },
          }),
        );
      for (const result of results)
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          failure = `${task.title}: ${error instanceof Error ? error.message : String(error)}`;
        }
    }
    toastManager.add(
      stackedThreadToast(
        failure === null
          ? {
              type: "success",
              title:
                updates.length === 1
                  ? "Task moved to the latest model"
                  : `${updates.length} tasks moved to their latest model`,
            }
          : { type: "error", title: "Could not update every model", description: failure },
      ),
    );
  };
}
