// [Atlas] A42 : les réglages d'une tâche planifiée dans un panneau central, de la taille des réglages : le formulaire
// de T3 à gauche, ce qu'Atlas ajoute (rattrapage, commande Etsy, sessions) à droite.
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useSearch } from "@tanstack/react-router";
import { PlayIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { AppRouteModal, AppRouteModalClose } from "../../components/AppRouteModal";
import { ScheduledTaskEditorForm } from "../../components/settings/ScheduledTasksSettings";
import { SettingsScopeProvider } from "../../components/settings/SettingsScopeContext";
import { useCloseAppModal } from "../../components/sidebar/mainAppLocation";
import { Button } from "../../components/ui/button";
import { ScrollArea } from "../../components/ui/scroll-area";
import { Switch } from "../../components/ui/switch";
import { requestConfirmDialog } from "../../confirmDialog";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ScheduledRunRow } from "./ScheduledBar";
import { setTaskOption, useScheduled } from "./store";
import { runsByTask } from "./tasks";

const NO_SCOPE = {};
const ignoreScope = () => undefined;

export function ScheduledPanel() {
  const environmentId = usePrimaryEnvironmentId();
  return (
    <SettingsScopeProvider search={NO_SCOPE} onChange={ignoreScope}>
      {/* Un clic à côté perdrait ce qui n'est pas enregistré. */}
      <AppRouteModal label="Scheduled task" keepsOnOutsideClick>
        {environmentId === null ? null : <PanelContent environmentId={environmentId} />}
      </AppRouteModal>
    </SettingsScopeProvider>
  );
}

function PanelContent({ environmentId }: { environmentId: EnvironmentId }) {
  const { taskId } = useSearch({ from: "/_chat/scheduled" });
  const { tasks } = useScheduled(environmentId);
  const close = useCloseAppModal();
  const [saving, setSaving] = useState(false);
  const task = taskId === undefined ? null : tasks.find(({ id }) => id === taskId);
  return (
    <div data-atlas="A42" className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b ps-6 pe-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {task === null ? "New scheduled task" : (task?.title ?? "Scheduled task")}
        </span>
        <AppRouteModalClose />
      </header>
      {task === undefined ? (
        <p className="p-6 text-sm text-muted-foreground">This task is not here.</p>
      ) : (
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col [&_textarea]:min-h-48">
            <ScheduledTaskEditorForm
              key={task?.id ?? "new"}
              initialEnvironmentId={environmentId}
              task={task}
              saving={saving}
              onSavingChange={setSaving}
              onClose={() => void close()}
            />
          </div>
          {task === null ? null : <TaskSide environmentId={environmentId} task={task} />}
        </div>
      )}
    </div>
  );
}

function TaskSide({ environmentId, task }: { environmentId: EnvironmentId; task: ScheduledTask }) {
  const { options, runs, canHearOrders, threadById } = useScheduled(environmentId);
  const close = useCloseAppModal();
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled task run now",
    reportFailure: true,
  });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled task delete",
    reportFailure: true,
  });
  const [isBusy, setBusy] = useState(false);
  const own = options[task.id];
  const isTimed = task.schedule.type !== "webhook";
  const taskRuns = (runsByTask(runs).get(task.id) ?? []).filter(({ threadId }) =>
    threadById.has(threadId as never),
  );
  const start = async () => {
    setBusy(true);
    await runNow({ environmentId, input: { id: task.id } });
    setBusy(false);
  };
  const askAndDelete = async () => {
    const isSure = await requestConfirmDialog(
      `Delete "${task.title}"?\nIts sessions stay. This cannot be undone.`,
      { variant: "destructive" },
    );
    if (isSure !== true) return;
    setBusy(true);
    const result = await remove({ environmentId, input: { id: task.id } });
    setBusy(false);
    if (result._tag === "Success") void close();
  };
  return (
    <aside className="flex min-h-0 shrink-0 flex-col border-l max-md:border-t md:w-80">
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-6 p-5">
          {isTimed ? (
            <Option
              label="Catch up"
              isOn={own?.catchUp !== false}
              onChange={(value) => void setTaskOption(task.id, "catchUp", value)}
            >
              If Atlas was closed at the time of a run, it starts when Atlas opens again. Several
              missed runs start once.
            </Option>
          ) : null}
          {isTimed && task.schedule.type !== "once" && (canHearOrders || own?.onOrder) ? (
            <Option
              label="Start on a new Etsy order"
              isOn={own?.onOrder === true}
              onChange={(value) => void setTaskOption(task.id, "onOrder", value)}
            >
              Checks as soon as Etsy reports a paid order, on top of its schedule. With a gate
              script, the agent starts only if the script finds something to do.
            </Option>
          ) : null}
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Sessions</h3>
            {taskRuns.length === 0 ? (
              <p className="text-xs text-muted-foreground">None yet.</p>
            ) : (
              <ul className="-mx-2 flex flex-col">
                {taskRuns.map((run) => (
                  <ScheduledRunRow
                    key={run.threadId}
                    run={run}
                    thread={threadById.get(run.threadId as never)}
                    environmentId={environmentId}
                  />
                ))}
              </ul>
            )}
          </section>
        </div>
      </ScrollArea>
      <div className="flex justify-between gap-2 border-t bg-muted/72 px-5 py-4">
        <Button
          size="sm"
          variant="destructive-outline"
          disabled={isBusy}
          onClick={() => void askAndDelete()}
        >
          <Trash2Icon />
          Delete
        </Button>
        {isTimed ? (
          <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void start()}>
            <PlayIcon />
            Run now
          </Button>
        ) : null}
      </div>
    </aside>
  );
}

function Option(props: {
  label: string;
  isOn: boolean;
  onChange: (value: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">{props.label}</p>
        <p className="text-xs text-muted-foreground">{props.children}</p>
      </div>
      <Switch checked={props.isOn} aria-label={props.label} onCheckedChange={props.onChange} />
    </div>
  );
}
