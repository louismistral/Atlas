// oxlint-disable effecttsgo/node-builtin-import -- un dossier temporaire pour les options.
// [Atlas] A42 : protège le rattrapage d'un passage manqué et le départ à une commande, dans le vrai service de T3.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { AtlasScheduledOptions } from "@t3tools/contracts/atlas";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import {
  makeScheduledTaskServiceLayer,
  makeStubLaunchResult,
} from "../../../testkit/ScheduledTaskHarness.ts";
import { announceOrder, readOptions, slotToRun, writeOptions } from "./options.ts";
import { taskOfMessage } from "./runs.ts";

const decodeUpsertInput = Schema.decodeUnknownEffect(ScheduledTaskUpsertInput);

/** Crée une tâche à 8 h, ferme Atlas, le rouvre à `backAt`, et compte les départs. */
const launchesAfter = (input: {
  readonly schedule: object;
  readonly options: (taskId: string) => AtlasScheduledOptions;
  readonly backAt: readonly [hour: number, minute: number];
  readonly onBack?: () => void;
}) =>
  Effect.gen(function* () {
    const baseDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "atlas-scheduled-"));
    const layerConfig = ServerConfig.layerTest("/repo", baseDir).pipe(
      Layer.provide(NodeServices.layer),
    );
    const { stateDir } = yield* ServerConfig.ServerConfig.pipe(Effect.provide(layerConfig));
    NodeFS.mkdirSync(stateDir, { recursive: true });
    const at = (hour: number, minute = 0) =>
      DateTime.toEpochMillis(
        DateTime.makeZonedUnsafe(
          { year: 2026, month: 7, day: 1, hour, minute, second: 0, millisecond: 0 },
          { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
        ),
      );
    yield* TestClock.setTime(at(8));
    const launches = yield* Ref.make(0);
    const sql = yield* SqlClient.SqlClient;
    const withServer = <A, E>(
      effect: Effect.Effect<A, E, ScheduledTaskService.ScheduledTaskService>,
    ) =>
      effect.pipe(
        Effect.provide(
          Layer.fresh(
            makeScheduledTaskServiceLayer({
              sql,
              decorateLaunch: (real) => ({
                ...real,
                isNonGitProject: () => Effect.succeed(false),
                launch: (launch) =>
                  Ref.update(launches, (count) => count + 1).pipe(
                    Effect.as(makeStubLaunchResult(ThreadId.make("thread-atlas"), launch)),
                  ),
              }),
            }).pipe(Layer.provide(layerConfig)),
          ),
        ),
      );
    const taskId = yield* withServer(
      Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const { task } = yield* service.upsert(
          yield* decodeUpsertInput({
            title: "Lot du jour",
            prompt: "Publie.",
            enabled: true,
            schedule: input.schedule,
            projectId: "project-atlas",
            workspaceStrategy: { type: "root" },
            modelSelection: { instanceId: "codex", model: "gpt-5.4" },
            runtimeMode: "full-access",
            interactionMode: "default",
          }),
        );
        return task.id;
      }),
    );
    writeOptions(stateDir, input.options(taskId));
    yield* TestClock.setTime(at(...input.backAt));
    input.onBack?.();
    yield* withServer(TestClock.adjust("6 seconds"));
    NodeFS.rmSync(baseDir, { recursive: true, force: true });
    return yield* Ref.get(launches);
  }).pipe(Effect.provide(Layer.fresh(SqlitePersistence.layerMemory)));

const NINE = { type: "fixed_time", timeOfDay: "09:00" };

it.effect("un passage manqué se rattrape à la réouverture, une fois", () =>
  Effect.gen(function* () {
    expect(yield* launchesAfter({ schedule: NINE, options: () => ({}), backAt: [15, 0] })).toBe(1);
  }),
);
it.effect("sauf si la tâche a coupé le rattrapage", () =>
  Effect.gen(function* () {
    const options = (id: string) => ({ [id]: { catchUp: false } });
    expect(yield* launchesAfter({ schedule: NINE, options, backAt: [15, 0] })).toBe(0);
  }),
);
it.effect("une commande fait partir la tâche qui l'attend avant son heure, et elle seule", () =>
  Effect.gen(function* () {
    const hourly = { type: "interval", everyMs: 3_600_000 };
    const launch = (onOrder: boolean) =>
      launchesAfter({
        schedule: hourly,
        options: (id) => ({ [id]: { onOrder } }),
        backAt: [8, 5],
        onBack: announceOrder,
      });
    expect(yield* launch(true)).toBe(1);
    expect(yield* launch(false)).toBe(0);
  }),
);

it("coupé, un intervalle et une tâche unique ne se rattrapent pas non plus", () => {
  const slot = (type: string, lateMs: number, catchUp?: boolean) =>
    slotToRun({
      options: catchUp === undefined ? {} : { a: { catchUp } },
      task: { id: "a", schedule: { type } } as never,
      dueAt: "due",
      lateMs,
      t3Slot: type === "fixed_time" ? null : "due",
    });
  const HOUR = 3_600_000;
  expect(slot("once", HOUR)).toBe("due");
  expect(slot("once", HOUR, false)).toBeNull();
  expect(slot("interval", HOUR, false)).toBeNull();
  expect(slot("interval", 60_000, false)).toBe("due");
  expect(readOptions("nulle-part")).toBeNull();
});

it("retrouve la tâche d'une session", () => {
  const id = "scheduled-task:aad95a06-b811-4090-a603-7cbc003bbc58";
  expect(taskOfMessage(`scheduled-task-message:${id}:1798747201762:scheduled`)).toBe(id);
  expect(taskOfMessage(`scheduled-task-message:${id}:webhook:x`)).toBe(id);
  expect(taskOfMessage("autre")).toBeNull();
});
