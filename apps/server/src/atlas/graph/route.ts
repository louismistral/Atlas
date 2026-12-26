// oxlint-disable effecttsgo/node-builtin-import -- chemins absolus de Windows et lancement de l'explorateur.
// [Atlas] A35 : routes du panneau Graph. Lire un dossier et ses liens, lister les dossiers du haut, attendre qu'un
// markdown change, trouver où mène un lien, ouvrir un fichier dans son logiciel.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  graphOpensOutside,
  type GraphScan,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../../http.ts";
import { matchesIfNoneMatch } from "../../httpConditional.ts";
import { requestUrl } from "../../requestUrl.ts";
import { findLinked, readLinks, watchMarkdown } from "./links.ts";
import { listFolders, scanFolder } from "./scan.ts";

const searchParam = Effect.fnUntraced(function* (name: string) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  return Option.getOrUndefined(requestUrl(request))?.searchParams.get(name) ?? "";
});
// Un chemin réseau enverrait le compte Windows au serveur nommé.
const folderParam = Effect.fnUntraced(function* (name: string) {
  const path = yield* searchParam(name);
  return NodePath.isAbsolute(path) && !isNetworkPath(path) ? path : null;
});
const absolutePathParam = folderParam("path");

const scanJson = (path: string, isDated: boolean) =>
  scanFolder(path, undefined, isDated)
    .then(async (scan) => {
      const links = await readLinks(path, scan.tree);
      return JSON.stringify({ ...scan, links } satisfies GraphScan);
    })
    .catch(() => null);

const scanRoute = HttpRouter.add(
  "GET",
  "/api/atlas/graph",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthFilesystemReadScope);
    const path = yield* absolutePathParam;
    if (path === null) return HttpServerResponse.empty({ status: 400 });
    const known = yield* searchParam("known");
    const dated = yield* searchParam("dated");
    const body = yield* Effect.promise(() => scanJson(path, dated !== ""));
    if (body === null) return HttpServerResponse.empty({ status: 404 });
    // Le graphe donne la version qu'il montre : rien n'a changé, rien à renvoyer.
    const etag = `"${NodeCrypto.hash("sha1", body)}"`;
    return matchesIfNoneMatch(known, etag)
      ? HttpServerResponse.empty({ status: 204 })
      : HttpServerResponse.text(body, { contentType: "application/json", headers: { etag } });
  }),
);

const FOLDER_LEVELS = 2;
const toJson = (value: unknown) => JSON.stringify(value);
const foldersRoute = HttpRouter.add(
  "GET",
  "/api/atlas/graph/folders",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthFilesystemReadScope);
    const path = yield* absolutePathParam;
    if (path === null) return HttpServerResponse.empty({ status: 400 });
    const body = yield* Effect.promise(() => listFolders(path, FOLDER_LEVELS).then(toJson));
    return HttpServerResponse.text(body, { contentType: "application/json" });
  }),
);

/** Répond dès qu'un markdown du dossier change (200), ou sans rien après un moment (204) : le graphe redemande. */
const changesRoute = HttpRouter.add(
  "GET",
  "/api/atlas/graph/changes",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthFilesystemReadScope);
    const path = yield* absolutePathParam;
    if (path === null) return HttpServerResponse.empty({ status: 400 });
    const changed = yield* Effect.callback<boolean>((resume) => {
      try {
        const stop = watchMarkdown(path, () => resume(Effect.succeed(true)));
        return Effect.sync(stop);
      } catch {
        resume(Effect.succeed(false));
      }
    }).pipe(Effect.timeoutOption("20 seconds"));
    if (Option.isNone(changed)) return HttpServerResponse.empty({ status: 204 });
    return HttpServerResponse.empty({ status: changed.value ? 200 : 404 });
  }),
);

const linkRoute = HttpRouter.add(
  "GET",
  "/api/atlas/graph/link",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthFilesystemReadScope);
    const folder = yield* absolutePathParam;
    const root = yield* folderParam("root");
    const target = yield* searchParam("target");
    if (folder === null) return HttpServerResponse.empty({ status: 400 });
    const path = yield* Effect.promise(() =>
      findLinked(folder, target, root ?? folder).catch(() => null),
    );
    return path === null
      ? HttpServerResponse.empty({ status: 404 })
      : HttpServerResponse.text(path);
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

export const layer = Layer.mergeAll(scanRoute, foldersRoute, changesRoute, linkRoute, openRoute);
