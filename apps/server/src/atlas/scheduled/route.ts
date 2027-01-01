// [Atlas] A42 : /api/atlas/scheduled, lu et réglé par la barre des tâches planifiées.
import type { AtlasScheduled } from "@t3tools/contracts/atlas";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as ServerConfig from "../../config.ts";
import { authenticateRawRouteWithScope } from "../../http.ts";
import { requestUrl } from "../../requestUrl.ts";
import { canHearOrders, hearOrders } from "../globe/route.ts";
import { orderTasks, readOptions, writeOptions } from "./options.ts";
import { readRuns } from "./runs.ts";

const toJson = (answer: AtlasScheduled) => JSON.stringify(answer);

const readRoute = HttpRouter.add(
  "GET",
  "/api/atlas/scheduled",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const body = toJson({
      options: readOptions(stateDir) ?? {},
      runs: yield* readRuns(),
      canHearOrders: yield* Effect.promise(canHearOrders),
    });
    return HttpServerResponse.text(body, { contentType: "application/json" });
  }),
);

/** `?task=<id>&catchUp=0|1` ou `&onOrder=0|1`. */
const writeRoute = HttpRouter.add(
  "POST",
  "/api/atlas/scheduled",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const params = Option.getOrUndefined(
      requestUrl(yield* HttpServerRequest.HttpServerRequest),
    )?.searchParams;
    const task = params?.get("task");
    const changes = (["catchUp", "onOrder"] as const).flatMap((name) => {
      const value = params?.get(name);
      return value === "0" || value === "1" ? [[name, value === "1"] as const] : [];
    });
    if (!task || changes.length === 0) return HttpServerResponse.empty({ status: 400 });
    yield* Effect.sync(() => {
      const options = readOptions(stateDir) ?? {};
      writeOptions(stateDir, {
        ...options,
        [task]: { ...options[task], ...Object.fromEntries(changes) },
      });
    });
    return HttpServerResponse.empty({ status: 204 });
  }),
);

/** Le fichier existe dès le premier démarrage (T3 rattrape alors tout), et la ligne d'Etsy reste ouverte si une tâche l'attend. */
const listener = Layer.effectDiscard(
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    yield* Effect.sync(() => {
      if (readOptions(stateDir) === null) writeOptions(stateDir, {});
    });
    yield* Effect.suspend(() =>
      orderTasks(readOptions(stateDir)).length === 0
        ? Effect.void
        : Effect.promise(() => hearOrders(stateDir).catch(() => undefined)),
    ).pipe(Effect.repeat(Schedule.spaced("1 minute")), Effect.forkScoped);
  }),
);

export const layer = Layer.mergeAll(readRoute, writeRoute, listener);
