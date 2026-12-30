// [Atlas] A40 : GET /api/atlas/hardware, lu par le détail de session tant qu'il est à l'écran.
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { authenticateRawRouteWithScope } from "../../http.ts";
import { readHardware } from "./hardware.ts";

const reportJson = async (now: number) => JSON.stringify(await readHardware(now));

export const layer = HttpRouter.add(
  "GET",
  "/api/atlas/hardware",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    const now = yield* Clock.currentTimeMillis;
    const body = yield* Effect.promise(() => reportJson(now));
    return HttpServerResponse.text(body, { contentType: "application/json" });
  }),
);
