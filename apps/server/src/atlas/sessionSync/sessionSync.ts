// oxlint-disable effecttsgo/node-builtin-import -- lit les transcriptions et la correspondance des comptes.
// [Atlas] A8 : sessions partagées avec le Desktop et l'app ChatGPT/Codex, sans les états.
// Tous les quarts d'heure (Louis ouvre rarement les autres apps) :
//  0. chaque dossier d'une session humaine récente devient un projet T3 (voir projectFolders.ts) ;
//  1. ce qui est né ailleurs (Desktop, app Codex, terminal) entre dans T3 par l'import de T3 lui-même,
//     pour chaque projet de T3 (les sessions nées dans T3 sont écartées, voir t3Born.ts) ;
//  2. chaque session Claude née dans T3 reçoit une fiche Desktop, si son compte est dans
//     ~/.claude/atlas/desktop-comptes.json ({ "<instance T3>": "<uuid du compte Desktop>" }).
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";

import * as AgentSessionImporter from "../../project/AgentSessionImporter.ts";
import * as AgentSessionScanner from "../../project/AgentSessionScanner.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ServerConfig from "../../config.ts";
import { CommandId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { deleteSettledCodexSessions } from "./deleteSettledCodex.ts";
import { createDesktopRecord, knownCliSessionIds } from "./desktopRecords.ts";
import { openClaudeSessionIds, refreshSessionFiles } from "./keepOpenSessions.ts";
import {
  humanSessionFolders,
  isLiveHome,
  pickProjectFolders,
  readAdded,
  writeAdded,
} from "./projectFolders.ts";
import { cwdIn, readStart } from "./t3Born.ts";

const home = NodeOS.homedir();
const desktopSessionsRoot = NodePath.join(
  process.env.APPDATA ?? NodePath.join(home, "AppData", "Roaming"),
  "Claude",
  "claude-code-sessions",
);
const accountsFile = NodePath.join(home, ".claude", "atlas", "desktop-comptes.json");
const claudeProjects = NodePath.join(home, ".claude", "projects");
const transcriptRoots = [
  { path: claudeProjects, depth: 1 },
  { path: NodePath.join(home, ".codex", "sessions"), depth: 3 }, // un dossier par année, mois, jour
];
const addedFile = NodePath.join(home, ".claude", "atlas", "projets-ajoutes.json");

function readAccounts(): Record<string, string> {
  try {
    return JSON.parse(NodeFS.readFileSync(accountsFile, "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

/** Le dossier de travail d'une session Claude, d'après sa transcription ; null : pas encore écrite. */
async function findCwd(sessionId: string): Promise<string | null> {
  for (const dir of await NodeFSP.readdir(claudeProjects).catch(() => [])) {
    const start = await readStart(
      NodePath.join(claudeProjects, dir, `${sessionId}.jsonl`),
      256 * 1024,
    ).catch(() => null);
    if (start !== null) return cwdIn(start);
  }
  return null;
}

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    if (!isLiveHome((yield* ServerConfig.ServerConfig).baseDir, home)) return;
    const scanner = yield* AgentSessionScanner.AgentSessionScanner;
    const importer = yield* AgentSessionImporter.AgentSessionImporter;
    const projects = yield* ProjectService.ProjectService;
    const sql = yield* SqlClient.SqlClient;

    const random = yield* SecureRandom.SecureRandom;

    const addProjectFolders = Effect.gen(function* () {
      const snapshot = yield* projects.snapshot;
      const alreadyAdded = readAdded(addedFile);
      const now = yield* Clock.currentTimeMillis;
      const folders = pickProjectFolders({
        cwds: yield* Effect.promise(() => humanSessionFolders(transcriptRoots, now)),
        projectRoots: snapshot.projects.map((project) => project.workspaceRoot),
        alreadyAdded,
        home,
        tmp: NodeOS.tmpdir(),
        exists: (path) => NodeFS.existsSync(path),
      });
      for (const workspaceRoot of folders) {
        const id = yield* random.uuidV4();
        const added = yield* projects
          .bootstrap({
            commandId: CommandId.make(`atlas-project:${id}`),
            projectId: ProjectId.make(id),
            title: NodePath.basename(workspaceRoot),
            workspaceRoot,
          })
          .pipe(Effect.option);
        if (added._tag === "Some") alreadyAdded.push(workspaceRoot);
      }
      if (folders.length > 0) writeAdded(addedFile, alreadyAdded);
    });

    const importFromOutside = Effect.gen(function* () {
      yield* addProjectFolders;
      yield* scanner.scan; // relit les dossiers : sans lui, l'import garde la liste du démarrage
      const snapshot = yield* projects.snapshot;
      for (const project of snapshot.projects) {
        if (project.archivedAt) continue;
        yield* importer.importRecentAgentThreads({ projectId: project.id }).pipe(Effect.ignore);
      }
    });

    /** Les sessions qui ont déjà leur fiche, ou pour qui il n'y a pas de modèle. */
    const recorded = new Set<string>();
    const exportToDesktop = Effect.gen(function* () {
      const accounts = readAccounts();
      if (Object.keys(accounts).length === 0) return;
      const rows = yield* sql<{
        readonly title: string;
        readonly createdAt: string;
        readonly instance: string | null;
        readonly nativeId: string | null;
      }>`
        SELECT t.title AS title, t.created_at AS createdAt, pt.provider_instance_id AS instance,
          json_extract(pt.payload_json, '$.nativeThreadRef.nativeId') AS nativeId
        FROM orchestration_v2_projection_provider_threads pt
        JOIN orchestration_v2_projection_threads t ON t.thread_id = pt.thread_id
        WHERE pt.driver = 'claudeAgent' AND instr(pt.thread_id, ':') = 0
          AND t.deleted_at IS NULL AND t.archived_at IS NULL
      `;
      const isMissing = ({ nativeId, instance }: (typeof rows)[number]) =>
        nativeId !== null &&
        instance !== null &&
        accounts[instance] !== undefined &&
        !recorded.has(nativeId);
      // Une fiche connue l'est pour de bon : elles ne sont relues que s'il en manque une.
      if (!rows.some(isMissing)) return;
      const now = yield* Clock.currentTimeMillis;
      for (const id of yield* Effect.promise(() => knownCliSessionIds(desktopSessionsRoot)))
        recorded.add(id);
      for (const row of rows) {
        if (!isMissing(row)) continue;
        const cliSessionId = row.nativeId!;
        const cwd = yield* Effect.promise(() => findCwd(cliSessionId));
        if (cwd === null) continue; // pas encore de conversation écrite
        createDesktopRecord({
          sessionsRoot: desktopSessionsRoot,
          accountUuid: accounts[row.instance!]!,
          cliSessionId,
          cwd,
          title: row.title,
          createdAt: Date.parse(row.createdAt) || now,
          now,
        });
        recorded.add(cliSessionId);
      }
    });

    const syncOnce = Effect.all([importFromOutside, exportToDesktop], { discard: true }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("atlas session sync failed", { cause })),
    );
    yield* syncOnce.pipe(
      Effect.delay("2 minutes"), // laisse Atlas s'ouvrir
      Effect.repeat(Schedule.spaced("15 minutes")),
      Effect.forkScoped,
    );

    // [Atlas] A37 : sans attente au démarrage, pour passer avant le nettoyage que lance Claude.
    yield* Effect.gen(function* () {
      const nowMs = yield* Clock.currentTimeMillis;
      refreshSessionFiles(NodePath.join(home, ".claude"), yield* openClaudeSessionIds, nowMs);
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("atlas keep open sessions failed", { cause })),
      Effect.repeat(Schedule.spaced("1 day")),
      Effect.forkScoped,
    );

    // [Atlas] A37 : après la première synchronisation, qui rouvre une session continuée ailleurs.
    yield* deleteSettledCodexSessions(
      NodePath.join(home, ".claude"),
      NodePath.join(home, ".codex"),
    ).pipe(
      Effect.catchCause((cause) => Effect.logWarning("atlas codex cleanup failed", { cause })),
      Effect.delay("10 minutes"),
      Effect.repeat(Schedule.spaced("1 day")),
      Effect.forkScoped,
    );
  }),
);
