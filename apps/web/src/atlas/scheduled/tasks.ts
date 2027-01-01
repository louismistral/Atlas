// [Atlas] A42 : ranger les tâches planifiées (récurrentes, sur condition, une fois) et leurs sessions. Logique pure.
import type { AtlasScheduledOptions, AtlasScheduledRun } from "@t3tools/contracts/atlas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";

export type TaskGroup = "recurring" | "condition" | "once";
export const TASK_GROUPS: ReadonlyArray<readonly [TaskGroup, string]> = [
  ["recurring", "Recurring"],
  ["condition", "On condition"],
  ["once", "Once"],
];

type Task = Pick<ScheduledTask, "id" | "schedule" | "gateScript" | "nextRunAt" | "lastRunAt">;

/** Sur condition : un événement ou un script de contrôle décide, pas l'heure seule. */
export function groupOf(task: Task, options: AtlasScheduledOptions): TaskGroup {
  if (task.schedule.type === "once") return "once";
  return task.schedule.type === "webhook" ||
    task.gateScript !== undefined ||
    options[task.id]?.onOrder === true
    ? "condition"
    : "recurring";
}

/** Une tâche unique déjà partie : sa session est dans la liste normale. */
export const isSpent = (task: Task) =>
  task.schedule.type === "once" && task.nextRunAt === null && task.lastRunAt !== null;

const dueMs = (task: Task) =>
  task.nextRunAt === null ? Number.POSITIVE_INFINITY : Date.parse(task.nextRunAt);
export function groupTasks<T extends Task>(
  tasks: ReadonlyArray<T>,
  options: AtlasScheduledOptions,
): Record<TaskGroup, T[]> {
  const groups: Record<TaskGroup, T[]> = { recurring: [], condition: [], once: [] };
  for (const task of tasks) if (!isSpent(task)) groups[groupOf(task, options)].push(task);
  for (const group of Object.values(groups)) group.sort((a, b) => dueMs(a) - dueMs(b));
  return groups;
}

export function runsByTask(runs: ReadonlyArray<AtlasScheduledRun>) {
  const byTask = new Map<string, AtlasScheduledRun[]>();
  for (const run of runs) {
    const known = byTask.get(run.taskId) ?? [];
    // Une tâche qui reprend toujours la même session n'y apparaît qu'une fois.
    if (!known.some(({ threadId }) => threadId === run.threadId))
      byTask.set(run.taskId, [...known, run]);
  }
  return byTask;
}

const CALLS_LOUIS: ReadonlySet<ThreadListStatus> = new Set([
  "approval",
  "input",
  "request",
  "failed",
  "limited",
]);

interface ListedThread {
  readonly id: string;
  readonly pinnedAt: string | null;
  readonly latestUserAuthoredMessageAt?: string | null;
  readonly lineage: { readonly rootThreadId: string; readonly relationshipToParent: string | null };
}

/**
 * La liste normale, sans les sessions des tâches récurrentes : elles sont sous leur tâche. Y restent celles qui
 * attendent Louis ou ont échoué, celles où il a écrit, et celles qu'il a épinglées.
 */
export function withoutScheduledRuns<T extends ListedThread>(
  threads: ReadonlyArray<T>,
  tasks: ReadonlyArray<Pick<ScheduledTask, "id" | "schedule">>,
  runs: ReadonlyArray<AtlasScheduledRun>,
  statusOf: (thread: T) => ThreadListStatus,
): ReadonlyArray<T> {
  const repeating = new Set<string>(
    tasks.filter(({ schedule }) => schedule.type !== "once").map(({ id }) => id),
  );
  const launched = new Set(
    runs.filter(({ taskId }) => repeating.has(taskId)).map(({ threadId }) => threadId),
  );
  if (launched.size === 0) return threads;
  const hidden = new Set(
    threads
      .filter(
        (thread) =>
          launched.has(thread.id) &&
          thread.pinnedAt === null &&
          !thread.latestUserAuthoredMessageAt &&
          !CALLS_LOUIS.has(statusOf(thread)),
      )
      .map(({ id }) => id),
  );
  return threads.filter(
    ({ id, lineage }) =>
      !hidden.has(id) &&
      // Ses sous-agents partent avec elle.
      !(lineage.relationshipToParent === "subagent" && hidden.has(lineage.rootThreadId)),
  );
}

/** « Redline – bilan pub » sous l'icône de Redline Editions : « Bilan pub ». */
export function titleInProject(title: string, project: string | undefined) {
  const [, name, rest] = /^(.+?)\s*[:–—]\s*(.+)$/.exec(title) ?? [];
  if (!name || !rest || !project?.toLowerCase().includes(name.toLowerCase())) return title;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Court, pour une ligne : « 21:00 » aujourd'hui, « Sat 21:00 » dans la semaine, « 10 Jan » après. */
export function whenLabel(iso: string, nowMs: number, hour12: boolean) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12 });
  const midnight = new Date(nowMs).setHours(0, 0, 0, 0);
  const days = Math.round((new Date(iso).setHours(0, 0, 0, 0) - midnight) / 86_400_000);
  if (days === 0) return time;
  if (days > 0 && days < 7)
    return `${date.toLocaleDateString("en-GB", { weekday: "short" })} ${time}`;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** « 36 min », « 2 h 18 ». */
export function durationLabel(run: Pick<AtlasScheduledRun, "startedAt" | "completedAt">) {
  if (run.completedAt === null) return null;
  const minutes = Math.round((Date.parse(run.completedAt) - Date.parse(run.startedAt)) / 60_000);
  if (minutes < 1) return "< 1 min";
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}
