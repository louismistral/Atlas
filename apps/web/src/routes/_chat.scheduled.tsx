import { ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { createFileRoute } from "@tanstack/react-router";

import { ScheduledPanel } from "../atlas/scheduled/ScheduledPanel";

// [Atlas] A42 : le panneau d'une tâche planifiée, par-dessus la session ouverte comme les réglages. Sans tâche : une nouvelle.
export const Route = createFileRoute("/_chat/scheduled")({
  validateSearch: (raw: Record<string, unknown>): { taskId?: ScheduledTaskId | undefined } =>
    typeof raw.taskId === "string" && raw.taskId !== ""
      ? { taskId: ScheduledTaskId.make(raw.taskId) }
      : {},
  component: ScheduledPanel,
});
