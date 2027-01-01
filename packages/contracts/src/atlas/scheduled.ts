// [Atlas] A42 : ce que le serveur envoie à la barre des tâches planifiées.

/** Par tâche. `catchUp` absent : oui. */
export type AtlasScheduledOptions = Readonly<
  Record<string, { readonly catchUp?: boolean; readonly onOrder?: boolean }>
>;

/** Une session lancée par une tâche. */
export interface AtlasScheduledRun {
  readonly taskId: string;
  readonly threadId: string;
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly status: string;
}
export interface AtlasScheduled {
  readonly options: AtlasScheduledOptions;
  readonly runs: ReadonlyArray<AtlasScheduledRun>;
  /** Les commandes Etsy arrivent sur ce PC (clé de Tracklog, A36). */
  readonly canHearOrders: boolean;
}
