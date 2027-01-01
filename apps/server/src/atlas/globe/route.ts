// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch, effecttsgo/global-date -- clé et données du globe, sur le PC de Louis.
// [Atlas] A36 : routes du globe des commandes. Tout vient de Tracklog, dont l'adresse et la clé sont dans
// `~/.claude/atlas/tracklog.json` ({ url, token }), jamais dans le dépôt, qui est public.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { type GlobeData } from "@t3tools/contracts/atlas";
import { AuthFilesystemReadScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as ServerConfig from "../../config.ts";
import { authenticateRawRouteWithScope } from "../../http.ts";
import { requestUrl } from "../../requestUrl.ts";
import { announceOrder } from "../scheduled/options.ts";
import { createGlobe, EMPTY_STATE, type GlobeState } from "./globe.ts";
import { createEar } from "./live.ts";
import { locate } from "./places.ts";

const keyFile = NodePath.join(NodeOS.homedir(), ".claude", "atlas", "tracklog.json");
const OFF: GlobeData = {
  shops: [],
  orders: [],
  days: [],
  checkedAt: null,
  isChecking: false,
  problem: "off",
};

async function readKey() {
  const text = await NodeFSP.readFile(keyFile, "utf8").catch(() => null);
  if (text === null) return null;
  const { url, token } = JSON.parse(text) as { url?: unknown; token?: unknown };
  if (typeof url !== "string" || typeof token !== "string") return null;
  // La clé ne part jamais en clair sur le réseau.
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" || hostname === "127.0.0.1" ? { url, token } : null;
}

async function open(dir: string) {
  const file = NodePath.join(dir, "globe.json");
  const saved = await NodeFSP.readFile(file, "utf8")
    .then((text) => ({ ...EMPTY_STATE, ...(JSON.parse(text) as GlobeState) }))
    .catch(() => EMPTY_STATE);
  const globe = createGlobe(saved, {
    now: () => Date.now(),
    onOrder: announceOrder,
    locate: (addresses) => locate(NodePath.join(dir, "postal codes"), addresses),
    save: async (state) => {
      await NodeFSP.mkdir(dir, { recursive: true });
      await NodeFSP.writeFile(`${file}.new`, JSON.stringify(state));
      await NodeFSP.rename(`${file}.new`, file);
    },
    ask: async (body) => {
      const key = await readKey();
      if (key === null) throw new Error("no key");
      const response = await fetch(key.url, {
        method: "POST",
        headers: { authorization: `Bearer ${key.token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        // Une synchro de Tracklog relit Etsy et Gelato.
        signal: AbortSignal.timeout(150_000),
      });
      if (!response.ok) throw new Error(`tracklog ${response.status}`);
      return response.json();
    },
  });
  return { ...globe, ear: createEar(globe.listen) };
}

/** Le panneau attend sa réponse jusqu'à ce qu'une lecture commence : une alerte s'y voit tout de suite. */
const HOLD_MS = 25_000;
let opened: ReturnType<typeof open> | null = null;
const globeDir = (stateDir: string) => NodePath.join(stateDir, "atlas-globe");
export const canHearOrders = async () => (await readKey().catch(() => null)) !== null;
/** A42 : garde la ligne ouverte sans que le globe soit à l'écran. N'appelle pas Etsy. */
export async function hearOrders(stateDir: string) {
  if (!(await canHearOrders())) return;
  const globe = await (opened ??= open(globeDir(stateDir)));
  await globe.ear.keep();
}

async function answer(dir: string, isAsked: boolean, isWaiting: boolean) {
  if (!(await canHearOrders())) return JSON.stringify(OFF);
  const globe = await (opened ??= open(dir));
  void globe.ear.keep();
  if (globe.check(isAsked) === null && isWaiting) await globe.change(HOLD_MS);
  return JSON.stringify(globe.data());
}

const globeRoute = (method: "GET" | "POST") =>
  HttpRouter.add(
    method,
    "/api/atlas/globe",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(
        method === "POST" ? AuthOrchestrationOperateScope : AuthFilesystemReadScope,
      );
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const dir = globeDir(stateDir);
      const isWaiting =
        Option.getOrUndefined(requestUrl(request))?.searchParams.has("wait") === true;
      const body = yield* Effect.promise(() => answer(dir, method === "POST", isWaiting));
      return HttpServerResponse.text(body, { contentType: "application/json" });
    }),
  );

/** GET : les données, relues si c'est l'heure ; avec `wait`, seulement quand ça bouge. POST : relues tout de suite. */
export const layer = Layer.mergeAll(globeRoute("GET"), globeRoute("POST"));
