// oxlint-disable effecttsgo/node-builtin-import -- chemins absolus de Windows et lancement de l'explorateur.
// [Atlas] A35 : routes du panneau Graph. GET lit un dossier, POST ouvre un fichier dans son logiciel.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  graphOpensOutside,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../../http.ts";
import { requestUrl } from "../../requestUrl.ts";
import { scanFolder } from "./scan.ts";

// Un chemin réseau enverrait le compte Windows au serveur nommé.
const absolutePathParam = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const path = Option.getOrUndefined(requestUrl(request))?.searchParams.get("path") ?? "";
  return NodePath.isAbsolute(path) && !isNetworkPath(path) ? path : null;
});

const scanJson = (path: string) =>
  scanFolder(path).then(
    (scan) => JSON.stringify(scan),
    () => null,
  );

const scanRoute = HttpRouter.add(
  "GET",
  "/api/atlas/graph",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthFilesystemReadScope);
    const path = yield* absolutePathParam;
    if (path === null) return HttpServerResponse.empty({ status: 400 });
    const body = yield* Effect.promise(() => scanJson(path));
    return body === null
      ? HttpServerResponse.empty({ status: 404 })
      : HttpServerResponse.text(body, { contentType: "application/json" });
  }),
);

async function openOutside(path: string) {
  const target = await NodeFSP.realpath(path);
  if (!graphOpensOutside(NodePath.basename(target)) || !(await NodeFSP.stat(target)).isFile())
    return false;
  // L'explorateur déjà ouvert lance le logiciel : il reste ouvert quand Atlas se ferme.
  NodeChildProcess.spawn(
    NodePath.join(process.env.SystemRoot ?? "C:\\Windows", "explorer.exe"),
    [`"${target}"`],
    { detached: true, stdio: "ignore", windowsVerbatimArguments: true },
  )
    .on("error", () => undefined)
    .unref();
  return true;
}

const openRoute = HttpRouter.add(
  "POST",
  "/api/atlas/graph/open",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const path = yield* absolutePathParam;
    if (path === null || (yield* HostProcess.Platform) !== "win32")
      return HttpServerResponse.empty({ status: 400 });
    const opened = yield* Effect.promise(() => openOutside(path).catch(() => false));
    return HttpServerResponse.empty({ status: opened ? 204 : 404 });
  }),
);

export const layer = Layer.mergeAll(scanRoute, openRoute);
