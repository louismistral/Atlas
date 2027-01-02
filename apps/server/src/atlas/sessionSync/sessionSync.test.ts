// oxlint-disable effecttsgo/node-builtin-import -- fichiers temporaires et sources de T3.
// [Atlas] A8 : protège le partage des sessions (filtre de l'import, fiches Desktop, raccordements).
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { expect, it } from "vite-plus/test";
import { createDesktopRecord, knownCliSessionIds } from "./desktopRecords.ts";
import { atlasSkipsTranscript, isSkippedHead, startOf } from "./t3Born.ts";
import { atlasContinuedAt, atlasImportSettled } from "./importTweaks.ts";
import { humanSessionFolders, isLiveHome, pickProjectFolders } from "./projectFolders.ts";

it("écarte les sessions nées dans T3 et celles des scripts, garde le Desktop et le terminal", () => {
  expect(isSkippedHead('{"type":"user","entrypoint":"t3-code"}')).toBe(true);
  expect(isSkippedHead('{"entrypoint":"sdk-cli"}')).toBe(true);
  expect(isSkippedHead('{"payload":{"originator":"codex_exec"}}')).toBe(true);
  expect(isSkippedHead('{"payload":{"originator":"T3 Code"}}')).toBe(true);
  expect(isSkippedHead('{"entrypoint":"claude-desktop"}')).toBe(false);
  expect(isSkippedHead('{"entrypoint":"cli"}')).toBe(false);
  expect(isSkippedHead('{"payload":{"originator":"Codex Desktop"}}')).toBe(false);
});

it("crée une fiche Desktop d'après la plus récente du compte, sans toucher aux autres", async () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "atlas-a8-"));
  const org = NodePath.join(root, "acct", "org");
  NodeFS.mkdirSync(org, { recursive: true });
  const model = NodePath.join(org, "local_old.json");
  NodeFS.writeFileSync(
    model,
    JSON.stringify({ cliSessionId: "old", model: "opus", isStarred: true, gitAnchors: [1] }),
  );
  const file = createDesktopRecord({
    sessionsRoot: root,
    accountUuid: "acct",
    cliSessionId: "new",
    cwd: "C:\\p",
    title: "Titre",
    createdAt: 1,
    now: 2,
  });
  const record = JSON.parse(NodeFS.readFileSync(file!, "utf8"));
  expect(record).toMatchObject({
    cliSessionId: "new",
    cwd: "C:\\p",
    title: "Titre",
    model: "opus",
  });
  expect(record.isStarred).toBeUndefined();
  expect(record.gitAnchors).toBeUndefined();
  expect(JSON.parse(NodeFS.readFileSync(model, "utf8")).cliSessionId).toBe("old");
  // Une fiche peut commencer par plus de 4 Ko d'autre chose.
  NodeFS.writeFileSync(
    NodePath.join(org, "local_long.json"),
    JSON.stringify({ note: "x".repeat(9000), cliSessionId: "late" }),
  );
  expect([...(await knownCliSessionIds(root))].toSorted()).toEqual(["late", "new", "old"]);
  // Une fiche qui ne se lit pas n'est pas une fiche absente : elle serait créée une deuxième fois.
  const unreadable = NodePath.join(org, "local_unreadable.json");
  NodeFS.mkdirSync(unreadable);
  await expect(knownCliSessionIds(root)).rejects.toThrow();
  NodeFS.rmdirSync(unreadable);
  expect(
    createDesktopRecord({
      sessionsRoot: root,
      accountUuid: "absent",
      cliSessionId: "x",
      cwd: "",
      title: "",
      createdAt: 1,
      now: 2,
    }),
  ).toBeNull();
  NodeFS.rmSync(root, { recursive: true, force: true });
});

it("le serveur et l'import gardent les raccordements A8", () => {
  const read = (p: string) => NodeFS.readFileSync(new URL(p, import.meta.url), "utf8");
  expect(read("../../server.ts")).toContain("AtlasSessionSync.layer");
  // Dans le scanner, avant la lecture : dans l'import, chaque passage relirait des Go de sessions pour rien.
  const scanner = read("../../project/AgentSessionScanner.ts");
  const skip = scanner.indexOf("atlasSkipsTranscript(transcript.filePath)");
  expect(skip).toBeGreaterThan(0);
  expect(skip).toBeLessThan(scanner.indexOf("const snapshot = yield* readTranscript("));
});

it("reconnaît une session à son début, même compressée, et ne retient pas un début incomplet", async () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "atlas-a8-"));
  const write = (name: string, text: string | Uint8Array) => {
    const file = NodePath.join(root, name);
    NodeFS.writeFileSync(file, text);
    return file;
  };
  const desktop = '{"cwd":"C:\\\\p","entrypoint":"claude-desktop"}\n';
  expect(await startOf(write("a.jsonl", desktop))).toEqual({ isSkipped: false, cwd: "C:\\p" });
  // Compressée, elle dépasse encore le début qu'on lit.
  const rest = NodeCrypto.randomBytes(200_000).toString("base64");
  const codex = `{"payload":{"originator":"T3 Code","cwd":"C:\\\\p"}}\n${rest}`;
  expect(await atlasSkipsTranscript(write("b.jsonl.zst", NodeZlib.zstdCompressSync(codex)))).toBe(
    true,
  );
  const growing = write("c.jsonl", '{"type":"summary"}\n');
  expect(await atlasSkipsTranscript(growing)).toBe(false);
  NodeFS.appendFileSync(growing, '{"cwd":"C:\\\\p","entrypoint":"t3-code"}\n');
  expect(await atlasSkipsTranscript(growing)).toBe(true);
  expect(await atlasSkipsTranscript(NodePath.join(root, "absent.jsonl"))).toBe(false);
  const { mtimeMs } = NodeFS.statSync(growing);
  expect(await humanSessionFolders([{ path: root, depth: 0 }], mtimeMs)).toEqual(["C:\\p"]);
  NodeFS.rmSync(root, { recursive: true, force: true });
});

it("ajoute en projet les dossiers des sessions humaines, sauf temporaires, couverts ou déjà ajoutés", () => {
  const D = NodePath.join("C:", "Users", "l", "Documents");
  const picked = pickProjectFolders({
    cwds: [
      NodePath.join(D, "Redline"),
      NodePath.join(D, "Redline"),
      NodePath.join(D, "Redline", "sous"),
      NodePath.join(D, "Atlas", "x"),
      NodePath.join(D, "atlas-test", "tmpab12"),
      NodePath.join(D, "Supprime"),
      NodePath.join("C:", "Users", "l"),
      NodePath.join("C:", "Temp", "y"),
      NodePath.join(D, "Absent"),
    ],
    projectRoots: [NodePath.join(D, "atlas")],
    alreadyAdded: [NodePath.join(D, "Supprime")],
    home: NodePath.join("C:", "Users", "l"),
    tmp: NodePath.join("C:", "Temp"),
    exists: (path) => !path.endsWith("Absent"),
  });
  expect(picked).toEqual([NodePath.resolve(NodePath.join(D, "Redline"))]);
});

it("range en Settled seulement ce qui est inactif depuis plus de 24 h", () => {
  const now = Date.parse("2026-11-14T12:00:00Z");
  expect(atlasImportSettled("2026-11-14T08:00:00Z", now)).toBe(false);
  expect(atlasImportSettled("2026-11-12T08:00:00Z", now)).toBe(true);
});

it("ne ressort une session rangée que pour un message postérieur au rangement", () => {
  const settledAt = Date.parse("2026-11-20T10:00:00Z");
  const old = [{ createdAt: "2026-11-11T21:57:13Z" }];
  expect(atlasContinuedAt(old, settledAt)).toBeNull();
  expect(atlasContinuedAt([], settledAt)).toBeNull();
  expect(atlasContinuedAt([...old, { createdAt: "2026-12-01T09:00:00Z" }], settledAt)).toBe(
    "2026-12-01T09:00:00Z",
  );
});

it("l'import garde les réglages A8 (récentes actives, mise à jour, projets ajoutés)", () => {
  const read = (p: string) => NodeFS.readFileSync(new URL(p, import.meta.url), "utf8");
  const importer = read("../../project/AgentSessionImporter.ts");
  expect(importer).toContain("atlasImportSettled(");
  expect(importer).toContain("A8 : continuée ailleurs → revient dans la liste active");
  expect(importer).toContain("atlasContinuedAt(");
  expect(read("./sessionSync.ts")).toContain("yield* addProjectFolders;");
});

it("ne synchronise que depuis l'Atlas de Louis, jamais depuis une version de test", () => {
  expect(isLiveHome("C:/Users/lloui/.t3", "C:/Users/lloui")).toBe(true);
  expect(isLiveHome("c:/users/lloui/.t3/", "C:/Users/lloui")).toBe(true);
  expect(isLiveHome("C:/Users/lloui/.t3/worktrees/atlas/maj-t3/.t3", "C:/Users/lloui")).toBe(false);
});
