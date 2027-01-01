// oxlint-disable effecttsgo/node-builtin-import -- un petit fichier de réglages, à côté de la base d'Atlas.
// [Atlas] A42 : ce qu'Atlas ajoute à une tâche planifiée de T3 : rattraper un passage manqué, partir à une commande
// Etsy. Gardé dans un fichier plutôt que dans la table de T3, dont les migrations sont numérotées.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { AtlasScheduledOptions } from "@t3tools/contracts/atlas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";

/** Le délai au-delà duquel T3 compte un passage comme manqué. */
const LATE_MS = 10 * 60_000;

export const optionsFile = (stateDir: string) => NodePath.join(stateDir, "atlas-scheduled.json");

/** Null sans fichier : T3 garde alors son propre comportement (ses tests, par exemple). */
export function readOptions(stateDir: string): AtlasScheduledOptions | null {
  try {
    return JSON.parse(NodeFS.readFileSync(optionsFile(stateDir), "utf8")) as AtlasScheduledOptions;
  } catch {
    return null;
  }
}

export function writeOptions(stateDir: string, options: AtlasScheduledOptions) {
  const file = optionsFile(stateDir);
  NodeFS.writeFileSync(`${file}.new`, JSON.stringify(options, null, 2));
  NodeFS.renameSync(`${file}.new`, file);
}

/**
 * Le passage à lancer, ou null s'il est manqué pour de bon. `t3Slot` est la réponse de T3, qui rattrape les tâches
 * uniques et les intervalles mais saute les heures fixes : ici, tout se rattrape sauf si Louis l'a coupé.
 */
export function slotToRun<Slot>(input: {
  readonly options: AtlasScheduledOptions | null;
  readonly task: Pick<ScheduledTask, "id" | "schedule">;
  readonly dueAt: Slot;
  readonly lateMs: number;
  readonly t3Slot: Slot | null;
}): Slot | null {
  const { options, task, dueAt, lateMs, t3Slot } = input;
  if (options === null || lateMs <= LATE_MS) return t3Slot;
  if (options[task.id]?.catchUp !== false) return t3Slot ?? dueAt;
  return task.schedule.type === "fixed_time" ? t3Slot : null;
}

/** Une commande vient d'être payée : ces tâches-là passent tout de suite, comme si c'était leur heure. */
const waiting = { isOrderHere: false };
export const announceOrder = () => {
  waiting.isOrderHere = true;
};
export function takeOrderTasks(stateDir: string): ReadonlyArray<string> {
  if (!waiting.isOrderHere) return [];
  waiting.isOrderHere = false;
  return orderTasks(readOptions(stateDir));
}
export const orderTasks = (options: AtlasScheduledOptions | null) =>
  Object.entries(options ?? {}).flatMap(([id, { onOrder }]) => (onOrder === true ? [id] : []));
