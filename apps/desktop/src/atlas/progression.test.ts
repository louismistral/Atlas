// oxlint-disable effecttsgo/node-builtin-import -- lance le vrai script PowerShell du lanceur.
// [Atlas] A0 : le temps restant du lanceur, et le code de sortie de la compilation qu'il ne doit pas perdre.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { afterAll, expect, it } from "vite-plus/test";

const script = NodeURL.fileURLToPath(new URL("../../../../atlas/progression.ps1", import.meta.url));
const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "atlas progression "));
afterAll(() => NodeFS.rmSync(dir, { recursive: true, force: true }));

// oxlint-disable-next-line t3code/no-global-process-runtime -- le lanceur est un script Windows.
it.skipIf(NodeOS.platform() !== "win32")("estime, garde les durées réussies, rend le code", () => {
  const [log, times] = [NodePath.join(dir, "journal.log"), NodePath.join(dir, "durees")];
  NodeFS.writeFileSync(times, "60\n100\n300\n");
  const step = (command: string) =>
    `"code=" + (Invoke-AtlasEtape 'Compilation' '${command}' '${log}' '${times}' 105)`;
  const run = NodeChildProcess.spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      `[Console]::OutputEncoding = [Text.Encoding]::UTF8; . '${script}'; ${step('"cmd" /c echo fait')}; ${step("exit 3")}`,
    ],
    { encoding: "utf8" },
  );
  expect(run.stdout).toContain("environ 1 min 40");
  expect(run.stdout).toContain("code=0");
  expect(run.stdout).toContain("code=3");
  expect(NodeFS.readFileSync(log, "utf8")).toContain("fait");
  // L'échec ne compte pas dans l'estimation.
  expect(NodeFS.readFileSync(times, "utf8").trim().split(/\r?\n/)).toHaveLength(4);
});
