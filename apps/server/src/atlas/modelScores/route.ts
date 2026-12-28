// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch, effecttsgo/global-date -- pages publiques, gardées dans un fichier d'Atlas.
// [Atlas] A38 : GET /api/atlas/model-scores?models=a,b : l'intelligence et le prix des modèles connus.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as ServerConfig from "../../config.ts";
import { authenticateRawRouteWithScope } from "../../http.ts";
import { requestUrl } from "../../requestUrl.ts";
import { createModelScores, type ScoresState } from "./modelScores.ts";

async function open(file: string) {
  const saved = await NodeFSP.readFile(file, "utf8")
    .then((text) => JSON.parse(text) as ScoresState)
    .catch((): ScoresState => ({ checkedAt: 0, models: {} }));
  return createModelScores(saved, {
    now: () => Date.now(),
    page: async (path) => {
      const response = await fetch(`https://artificialanalysis.ai/${path}`, {
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`Artificial Analysis ${response.status}`);
      return response.text();
    },
    save: async (state) => {
      await NodeFSP.writeFile(`${file}.new`, JSON.stringify(state));
      await NodeFSP.rename(`${file}.new`, file);
    },
  });
}

let opened: ReturnType<typeof open> | null = null;
const answer = async (file: string, slugs: ReadonlyArray<string>) =>
  JSON.stringify(await (await (opened ??= open(file)))(slugs));

export const layer = HttpRouter.add(
  "GET",
  "/api/atlas/model-scores",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const models = Option.getOrUndefined(requestUrl(request))?.searchParams.get("models") ?? "";
    const file = NodePath.join(stateDir, "atlas-model-scores.json");
    const body = yield* Effect.promise(() => answer(file, models.split(",")));
    return HttpServerResponse.text(body, { contentType: "application/json" });
  }),
);
