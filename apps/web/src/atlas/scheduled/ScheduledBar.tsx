// [Atlas] A42 : la seconde barre, celle des tâches planifiées. Une horloge en haut de la barre des sessions l'ouvre.
import type { AtlasScheduledRun } from "@t3tools/contracts/atlas";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { reportedScheduledRunStatus } from "@t3tools/contracts/scheduledTask";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  ClockIcon,
  LoaderIcon,
  PauseIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import * as Schema from "effect/Schema";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { SidebarHeaderIconButton } from "../../components/sidebar/SidebarThreadHeader";
import { Button } from "../../components/ui/button";
import { CollapsibleSectionHeader } from "../../components/ui/collapsible-section-header";
import { ScrollArea } from "../../components/ui/scroll-area";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { useSidebar } from "../../components/ui/sidebar";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { resolveHour12 } from "../../timestampFormat";
import { AtlasSectionCard } from "../sidebar/AtlasSidebar";
import { shortModelName, versionOf } from "./models";
import {
  type Outdated,
  useFollowScheduled,
  useScheduled,
  useScheduledBarOpen,
  useUpdateModels,
} from "./store";
import {
  durationLabel,
  groupTasks,
  runsByTask,
  TASK_GROUPS,
  titleInProject,
  whenLabel,
} from "./tasks";

const KEYS = Schema.Array(Schema.String);
const NONE: ReadonlyArray<string> = [];
const RUNS_SHOWN = 5;

export function ScheduledBarButton() {
  const environmentId = usePrimaryEnvironmentId();
  return environmentId === null ? null : <BarButton environmentId={environmentId} />;
}

function BarButton({ environmentId }: { environmentId: EnvironmentId }) {
  const [isOpen, setOpen] = useScheduledBarOpen();
  const count = useScheduled(environmentId).outdated.size;
  const label = isOpen ? "Hide scheduled tasks" : "Show scheduled tasks";
  return (
    <SidebarHeaderIconButton
      data-atlas="A42"
      label={label}
      tooltip={count > 0 ? `${label} (${count} on an older model)` : label}
      aria-pressed={isOpen}
      onClick={() => setOpen(!isOpen)}
    >
      <ClockIcon className={isOpen ? "text-sidebar-foreground" : undefined} />
      {count > 0 ? (
        <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-warning" />
      ) : null}
    </SidebarHeaderIconButton>
  );
}

/** Toujours monté : c'est lui qui relit les sessions des tâches, même barre fermée. */
export function ScheduledBar() {
  const environmentId = usePrimaryEnvironmentId();
  const [isOpen] = useScheduledBarOpen();
  useFollowScheduled(environmentId);
  return isOpen && environmentId !== null ? <OpenBar environmentId={environmentId} /> : null;
}

function OpenBar({ environmentId }: { environmentId: EnvironmentId }) {
  const [, setOpen] = useScheduledBarOpen();
  const { open: isMainOpen } = useSidebar();
  const navigate = useNavigate();
  const { tasks, options, runs, threadById, outdated } = useScheduled(environmentId);
  const updateModels = useUpdateModels(environmentId);
  const [isUpdating, setUpdating] = useState(false);
  const [folded, setFolded] = useLocalStorage("atlas:scheduled-folded", NONE, KEYS);
  const [unfolded, setUnfolded] = useLocalStorage("atlas:scheduled-unfolded", NONE, KEYS);
  const groups = groupTasks(tasks, options);
  const runsOf = runsByTask(runs);
  const update = async (updates: ReadonlyArray<Outdated>) => {
    setUpdating(true);
    await updateModels(updates, threadById);
    setUpdating(false);
  };
  const flip = (keys: ReadonlyArray<string>, key: string) =>
    keys.includes(key) ? keys.filter((known) => known !== key) : [...keys, key];

  return (
    <aside
      data-atlas="A42"
      data-app-sidebar="" // les couleurs de la barre des sessions
      aria-label="Scheduled tasks"
      className="hidden h-dvh w-80 shrink-0 flex-col border-r border-sidebar-border bg-sidebar surface-grain text-sidebar-foreground md:flex"
    >
      <header
        className={cn(
          "drag-region flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 pr-2",
          isMainOpen ? "pl-4" : "pl-(--workspace-titlebar-content-left)",
        )}
      >
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">Scheduled</h2>
        <SidebarHeaderIconButton
          label="New scheduled task"
          className="[-webkit-app-region:no-drag]"
          onClick={() => void navigate({ to: "/scheduled", search: {} })}
        >
          <PlusIcon />
        </SidebarHeaderIconButton>
        <SidebarHeaderIconButton
          label="Hide scheduled tasks"
          className="[-webkit-app-region:no-drag]"
          onClick={() => setOpen(false)}
        >
          <XIcon />
        </SidebarHeaderIconButton>
      </header>
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col px-2 pb-3">
          {outdated.size > 0 ? (
            <UpdateCard
              outdated={[...outdated.values()]}
              isUpdating={isUpdating}
              onUpdate={update}
            />
          ) : null}
          <ul className="flex flex-col">
            {TASK_GROUPS.map(([group, label]) =>
              groups[group].length === 0 ? null : (
                <AtlasSectionCard key={group} plain={false}>
                  <li className="list-none">
                    <CollapsibleSectionHeader
                      expanded={!folded.includes(group)}
                      onClick={() => setFolded((keys) => flip(keys, group))}
                      accessory={
                        <span className="font-normal tabular-nums">{groups[group].length}</span>
                      }
                    >
                      {label}
                    </CollapsibleSectionHeader>
                  </li>
                  {folded.includes(group)
                    ? null
                    : groups[group].map((task) => (
                        <TaskRow
                          key={task.id}
                          environmentId={environmentId}
                          task={task}
                          isOnOrder={options[task.id]?.onOrder === true}
                          runs={(runsOf.get(task.id) ?? []).filter(({ threadId }) =>
                            threadById.has(threadId as never),
                          )}
                          threadById={threadById}
                          outdated={outdated.get(task.id)}
                          isUpdating={isUpdating}
                          onUpdate={update}
                          isUnfolded={unfolded.includes(task.id)}
                          onUnfold={() => setUnfolded((keys) => flip(keys, task.id))}
                        />
                      ))}
                </AtlasSectionCard>
              ),
            )}
          </ul>
          {tasks.length === 0 ? (
            <p className="px-2 py-3 text-xs text-sidebar-muted-foreground">
              No scheduled task here.
            </p>
          ) : null}
        </div>
      </ScrollArea>
    </aside>
  );
}

function UpdateCard(props: {
  outdated: ReadonlyArray<Outdated>;
  isUpdating: boolean;
  onUpdate: (updates: ReadonlyArray<Outdated>) => Promise<void>;
}) {
  const { outdated } = props;
  const moves = new Map<string, number>();
  for (const { provider, from, to } of outdated) {
    const old = provider.models.find(({ slug }) => slug === from);
    const move = `${old ? shortModelName(old) : from} → ${versionOf(to.slug)}`;
    moves.set(move, (moves.get(move) ?? 0) + 1);
  }
  return (
    <div className="mx-0.5 mb-2 flex items-center gap-2 rounded-xl border border-sidebar-border px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium">
          {outdated.length === 1 ? "1 task" : `${outdated.length} tasks`} on an older model
        </p>
        {[...moves].map(([move, count]) => (
          <p key={move} className="truncate text-2xs text-sidebar-muted-foreground tabular-nums">
            {move} ({count})
          </p>
        ))}
      </div>
      <Button size="xs" disabled={props.isUpdating} onClick={() => void props.onUpdate(outdated)}>
        {props.isUpdating ? "Updating…" : "Update all"}
      </Button>
    </div>
  );
}

const ROW =
  "flex h-8 w-full items-center gap-2 rounded-(--control-radius) px-2 text-left text-sm outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function TaskRow(props: {
  environmentId: EnvironmentId;
  task: ScheduledTask;
  isOnOrder: boolean;
  runs: ReadonlyArray<AtlasScheduledRun>;
  threadById: ReadonlyMap<string, EnvironmentThreadShell>;
  outdated: Outdated | undefined;
  isUpdating: boolean;
  onUpdate: (updates: ReadonlyArray<Outdated>) => Promise<void>;
  isUnfolded: boolean;
  onUnfold: () => void;
}) {
  const { environmentId, task, runs, outdated, isUnfolded } = props;
  const navigate = useNavigate();
  const project = useProjects().find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === task.projectId,
  );
  const [isLong, setLong] = useState(false);
  const shownRuns = isLong ? runs : runs.slice(0, RUNS_SHOWN);
  return (
    <li className="list-none">
      <div className="relative flex items-center">
        <SharedTooltipTrigger
          side="right"
          label={task.title}
          render={
            <button
              type="button"
              className={cn(ROW, "pl-7", !task.enabled && "opacity-55")}
              onClick={() => void navigate({ to: "/scheduled", search: { taskId: task.id } })}
            />
          }
        >
          {project ? (
            <ProjectFavicon project={project} className="pointer-events-none size-4 shrink-0" />
          ) : null}
          <span className="min-w-0 flex-1 truncate">
            {titleInProject(task.title, project?.title)}
          </span>
          {task.enabled && reportedScheduledRunStatus(task) === "failed" ? (
            <CircleAlertIcon
              role="img"
              aria-label={task.lastRunError ?? "Last run failed"}
              className="size-3 shrink-0 text-destructive"
            />
          ) : null}
          {/* La place du bouton de mise à jour, posé par-dessus : un bouton n'en contient pas un autre. */}
          {outdated ? <span aria-hidden className="w-9 shrink-0" /> : null}
          <TaskWhen task={task} isOnOrder={props.isOnOrder} />
        </SharedTooltipTrigger>
        {runs.length > 0 ? (
          <button
            type="button"
            aria-expanded={isUnfolded}
            aria-label={`Sessions of ${task.title}`}
            className="absolute left-1 flex size-6 items-center justify-center rounded-md text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={props.onUnfold}
          >
            <ChevronDownIcon
              aria-hidden
              className={cn("size-3 transition-transform", !isUnfolded && "-rotate-90")}
            />
          </button>
        ) : null}
        {outdated ? (
          <SharedTooltipTrigger
            label={`Update to ${outdated.to.name}`}
            render={
              <button
                type="button"
                disabled={props.isUpdating}
                aria-label={`Update ${task.title} to ${outdated.to.name}`}
                className="absolute right-19 h-5 rounded-md border border-warning/50 px-1 text-2xs text-warning tabular-nums outline-none hover:bg-warning/15 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50"
                onClick={() => void props.onUpdate([outdated])}
              />
            }
          >
            ↑ {versionOf(outdated.to.slug)}
          </SharedTooltipTrigger>
        ) : null}
      </div>
      {isUnfolded && runs.length > 0 ? (
        <ul className="flex flex-col">
          {shownRuns.map((run) => (
            <ScheduledRunRow
              key={run.threadId}
              run={run}
              thread={props.threadById.get(run.threadId)}
              environmentId={environmentId}
            />
          ))}
          {runs.length > RUNS_SHOWN ? (
            <li className="list-none">
              <button
                type="button"
                className={cn(ROW, "h-7 pl-13 text-xs text-sidebar-muted-foreground")}
                onClick={() => setLong(!isLong)}
              >
                {isLong ? "Show less" : `Show ${runs.length - RUNS_SHOWN} more`}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

function TaskWhen({ task, isOnOrder }: { task: ScheduledTask; isOnOrder: boolean }) {
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  const hour12 = resolveHour12(useClientSettings((settings) => settings.timestampFormat));
  const status = reportedScheduledRunStatus(task);
  const label = !task.enabled
    ? "Paused"
    : status === "running" || status === "queued"
      ? "Running"
      : isOnOrder
        ? "On order"
        : task.schedule.type === "webhook"
          ? "On call"
          : task.nextRunAt === null
            ? "Missed"
            : whenLabel(task.nextRunAt, nowMs, hour12);
  return (
    <span className="inline-flex w-16 shrink-0 items-center justify-end gap-1 text-xs text-sidebar-muted-foreground tabular-nums">
      {task.enabled ? null : <PauseIcon aria-hidden className="size-3" />}
      <span className="truncate">{label}</span>
    </span>
  );
}

const STATUS_ICON = {
  asks: [CircleAlertIcon, "text-warning", "Needs you"],
  works: [LoaderIcon, "text-info", "Working"],
  failed: [XIcon, "text-destructive", "Failed"],
  done: [CheckIcon, "text-success", "Done"],
} as const;

/** Une session d'une tâche : sa date, ce qu'elle a duré, son état. Aussi dans le panneau de réglages. */
export function ScheduledRunRow(props: {
  run: AtlasScheduledRun;
  thread: EnvironmentThreadShell | undefined;
  environmentId: EnvironmentId;
}) {
  const { run, thread } = props;
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  const hour12 = resolveHour12(useClientSettings((settings) => settings.timestampFormat));
  const isOpen = useParams({ strict: false, select: (params) => params.threadId }) === run.threadId;
  if (!thread) return null;
  const status = resolveThreadListStatus(thread);
  const state =
    status === "approval" || status === "input" || status === "request"
      ? "asks"
      : status === "working" || status === "preparing" || status === "waiting"
        ? "works"
        : status === "failed" ||
            status === "limited" ||
            run.status === "failed" ||
            run.status === "interrupted" ||
            run.status === "cancelled"
          ? "failed"
          : "done";
  const [Icon, tone, label] = STATUS_ICON[state];
  return (
    <li className="list-none">
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(scopeThreadRef(props.environmentId, thread.id))}
        title={thread.title}
        className={cn(ROW, "h-7 pl-8", isOpen && "bg-sidebar-row-selected")}
      >
        <Icon role="img" aria-label={label} className={cn("size-3 shrink-0", tone)} />
        <span className="min-w-0 flex-1 truncate text-sidebar-foreground/80">
          {whenLabel(run.startedAt, nowMs, hour12)}
        </span>
        <span className="shrink-0 text-xs text-sidebar-muted-foreground tabular-nums">
          {durationLabel(run)}
        </span>
      </Link>
    </li>
  );
}
