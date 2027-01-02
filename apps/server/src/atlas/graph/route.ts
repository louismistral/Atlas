// oxlint-disable effecttsgo/node-builtin-import -- chemins absolus de Windows et lancement de l'explorateur.
// [Atlas] A35 : routes du panneau Graph. Lire un dossier et ses liens, lister les dossiers du haut, attendre qu'un
// markdown change, trouver où mène un lien, suivre ce qu'une session lit, ouvrir un fichier dans son logiciel.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { graphOpensOutside, type GraphScan } from "@t3tools/contracts/atlas";
import { AuthFilesystemReadScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import { authenticateRawRouteWithScope } from "../../http.ts";
import { matchesIfNoneMatch } from "../../httpConditional.ts";
import { requestUrl } from "../../requestUrl.ts";
import { findLinked, keepNotes, readLinks, recallNotes } from "./links.ts";
import {
  findTranscript,
  followClaude,
  followItems,
  type KeptItem,
  loadedNow,
  type ThreadReads,
} from "./reads.ts";
import { listRoots, scanFolder } from "./scan.ts";
import { isStillCurrent, startReading, wasReplaced, watchMarkdown } from "./watch.ts";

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

async function readFolder(path: string, isDated: boolean, notes: string) {
  const reading = startReading(path, isDated);
  const [scan] = await Promise.all([
    scanFolder(path, undefined, isDated, reading.enter),
    recallNotes(notes),
  ]);
  const links = await readLinks(path, scan.tree);
  void keepNotes(notes);
  const body = JSON.stringify({ ...scan, links } satisfies GraphScan);
  const etag = `"${NodeCrypto.hash("sha1", body)}"`;
  // Un sous-dossier qui ne s'est pas laissé lire se retente à chaque fois.
  if (scan.unreadable === 0)
    reading.finish(
      etag,
      Object.keys(links.tokens).filter((note) => NodePath.isAbsolute(note)),
    );
  return { body, etag };
}

const scanRoute = HttpRouter.add(
  "GET",
  "/api/atlas/graph",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthFilesystemReadScope);
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const path = yield* absolutePathParam;
    if (path === null) return HttpServerResponse.empty({ status: 400 });
    // Le graphe donne la version qu'il montre : rien n'a changé, rien à renvoyer, ni même à lire.
    const known = yield* searchParam("known");
    const isDated = (yield* searchParam("dated")) !== "";
    if (yield* Effect.promise(() => isStillCurrent(path, known, isDated)))
      return HttpServerResponse.empty({ status: 204 });
    const notes = NodePath.join(stateDir, "atlas-graph-notes.json");
    const found = yield* Effect.promise(() => readFolder(path, isDated, notes).catch(() => null));
    if (found === null) return HttpServerResponse.empty({ status: 404 });
    const { body, etag } = found;
    return matchesIfNoneMatch(known, etag)
      ? HttpServerResponse.empty({ status: 204 })
      : HttpServerResponse.text(body, { contentType: "application/json", headers: { etag } });
  }),
);

const toJson = (value: unknown) => JSON.stringify(value);
const foldersRoute = HttpRouter.add(
  "GET",
  "/api/atlas/graph/folders",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthFilesystemReadScope);
    const path = yield* absolutePathParam;
    if (path === null) return HttpServerResponse.empty({ status: 400 });
    const body = yield* Effect.promise(() => listRoots(path).then(toJson));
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
    if (yield* Effect.promise(() => wasReplaced(path)))
      return HttpServerResponse.empty({ status: 200 });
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

interface Followed extends ThreadReads {
  readonly id: string;
  /** La lecture en cours : deux graphes de la même session ne lisent pas la même ligne deux fois. */
  busy: Promise<void>;
}
/** Par conversation, les dernières regardées : reprendre au milieu ne coûte rien, relire tout prend des secondes. */
const followed = new Map<string, Followed>();
/** Une conversation suivie pèse quelques Ko ; oubliée, elle se relit en entier, jusqu'à des centaines de Mo. */
const MAX_FOLLOWED = 60;
let lastFollowed = 0;
function follow(key: string, start: () => ThreadReads) {
  const known = followed.get(key);
  const entry = known ?? {
    ...start(),
    id: `${process.pid}-${(lastFollowed += 1)}`,
    busy: Promise.resolve(),
  };
  followed.delete(key);
  followed.set(key, entry);
  if (followed.size > MAX_FOLLOWED) followed.delete(followed.keys().next().value!);
  return entry;
}

/** En lettres. Codex coupe une sortie trop longue avant de la montrer au modèle ; T3 la garde entière. */
const MAX_OUTPUT = 40_000;
/** Null : rien n'est encore entré, ou cet agent ne laisse rien à lire. */
const readThread = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [conversation] = yield* sql<{
    readonly id: string;
    readonly driver: string;
    readonly nativeId: string | null;
    readonly folder: string | null;
  }>`
    SELECT pt.provider_thread_id AS id, pt.driver AS driver,
      json_extract(pt.payload_json, '$.nativeThreadRef.nativeId') AS nativeId,
      coalesce(json_extract(t.payload_json, '$.worktreePath'), p.workspace_root) AS folder
    FROM orchestration_v2_projection_threads t
    JOIN orchestration_v2_projection_provider_threads pt
      ON pt.provider_thread_id = t.active_provider_thread_id
    LEFT JOIN projection_projects p ON p.project_id = t.project_id
    WHERE t.thread_id = ${threadId}
  `;
  if (!conversation) return null;
  const { id, driver, nativeId, folder } = conversation;
  const context = yield* Effect.context<never>();
  let entry: Followed;
  if (driver === "claudeAgent") {
    if (nativeId === null) return null;
    const file = yield* Effect.promise(() => findTranscript(nativeId));
    if (file === null) return null;
    entry = follow(file, () => followClaude(file));
  } else {
    const readNew = (seen: ReadonlySet<string>) =>
      Effect.runPromiseWith(context)(
        Effect.gen(function* () {
          const items = yield* sql<{ readonly id: string }>`
            SELECT turn_item_id AS id FROM orchestration_v2_projection_turn_items
            WHERE thread_id = ${threadId} AND provider_thread_id = ${id}
              AND type IN ('command_execution', 'compaction') AND status = 'completed'
            ORDER BY ordinal
          `;
          const kept: KeptItem[] = [];
          for (const item of items) {
            if (seen.has(item.id)) continue;
            kept.push(
              ...(yield* sql<KeptItem>`
                SELECT turn_item_id AS id, type,
                  unixepoch(json_extract(payload_json, '$.startedAt')) * 1000 AS at,
                  coalesce(json_extract(payload_json, '$.input'), '') AS input,
                  substr(coalesce(json_extract(payload_json, '$.output'), ''), 1, ${MAX_OUTPUT}) AS output,
                  coalesce(json_extract(payload_json, '$.beforeTokenCount'), 0) AS before,
                  coalesce(json_extract(payload_json, '$.afterTokenCount'), 0) AS after
                FROM orchestration_v2_projection_turn_items WHERE turn_item_id = ${item.id}
              `),
            );
          }
          return kept;
        }),
      );
    entry = follow(id, () => followItems(folder ?? "", readNew));
  }
  entry.busy = entry.busy.then(entry.update).catch(() => undefined);
  yield* Effect.promise(() => entry.busy);
  return entry;
});

/** Ce qui est entré dans le contexte d'une session ; 204 quand le graphe a déjà tout. */
const threadRoute = HttpRouter.add(
  "GET",
  "/api/atlas/graph/thread",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthFilesystemReadScope);
    const threadId = yield* searchParam("id");
    const known = yield* searchParam("known");
    const found = yield* readThread(threadId).pipe(Effect.orElseSucceed(() => null));
    const etag = found === null ? '"none"' : `"${found.id}-${found.entries.length}"`;
    return matchesIfNoneMatch(known, etag)
      ? HttpServerResponse.empty({ status: 204 })
      : HttpServerResponse.text(toJson(found?.entries ?? []), {
          contentType: "application/json",
          headers: { etag },
        });
  }),
);

/** [Atlas] A41 : les plugins et les skills chargés, pour le détail de session ; 204 quand rien n'a changé. */
const loadedRoute = HttpRouter.add(
  "GET",
  "/api/atlas/graph/loaded",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthFilesystemReadScope);
    const threadId = yield* searchParam("id");
    const known = yield* searchParam("known");
    const found = yield* readThread(threadId).pipe(Effect.orElseSucceed(() => null));
    const body = toJson(loadedNow(found ?? { entries: [], plugins: new Set() }));
    const etag = `"${NodeCrypto.hash("sha1", body)}"`;
    return matchesIfNoneMatch(known, etag)
      ? HttpServerResponse.empty({ status: 204 })
      : HttpServerResponse.text(body, { contentType: "application/json", headers: { etag } });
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

export const layer = Layer.mergeAll(
  scanRoute,
  foldersRoute,
  changesRoute,
  linkRoute,
  threadRoute,
  loadedRoute,
  openRoute,
);
