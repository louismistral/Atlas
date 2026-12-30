// oxlint-disable effecttsgo/node-builtin-import -- un programme de NVIDIA et un canal de ce PC, sans rien d'autre à gérer.
// [Atlas] A40 : la carte graphique NVIDIA et la température du processeur. Une lecture coûte environ 0,1 s de processeur.
import * as NodeChildProcess from "node:child_process";
import * as NodeNet from "node:net";

export interface Gpu {
  readonly name: string;
  /** En pour cent. */
  readonly usage: number | null;
  /** En degrés Celsius. */
  readonly temperature: number | null;
  /** En octets. */
  readonly usedMemory: number | null;
  readonly totalMemory: number | null;
  /** En watts. */
  readonly power: number | null;
}

const FIELDS = "name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw";
const MIB = 1024 * 1024;

/** La première carte d'une réponse de nvidia-smi ; une mesure qu'elle ne donne pas (« [N/A] ») est `null`. */
export function parseGpu(csv: string): Gpu | null {
  const [name, ...values] = (csv.split("\n")[0] ?? "").split(",").map((value) => value.trim());
  if (!name || values.length !== FIELDS.split(",").length - 1) return null;
  const [usage, temperature, used, total, power] = values.map((value) => {
    const number = Number.parseFloat(value);
    return Number.isFinite(number) ? number : null;
  });
  return {
    name,
    usage: usage ?? null,
    temperature: temperature ?? null,
    usedMemory: used == null ? null : used * MIB,
    totalMemory: total == null ? null : total * MIB,
    power: power ?? null,
  };
}

const askGpu = () =>
  new Promise<Gpu | null>((resolve) => {
    NodeChildProcess.execFile(
      "nvidia-smi",
      [`--query-gpu=${FIELDS}`, "--format=csv,noheader,nounits"],
      { timeout: 4000, windowsHide: true },
      (error, output) => {
        // Pas de carte NVIDIA sur ce PC : ne plus demander.
        if (error?.code === "ENOENT") hasGpu = false;
        resolve(error ? null : parseGpu(output));
      },
    );
  });
let hasGpu = true;

/** La température du processeur, en degrés Celsius, donnée par `atlas/cpu/AtlasCpu.cs` ; `null` s'il n'est pas installé. */
export const askCpuTemperature = (pipe = "\\\\.\\pipe\\atlas-cpu") =>
  new Promise<number | null>((resolve) => {
    let answer = "";
    const socket = NodeNet.connect(pipe);
    socket.setTimeout(2000, () => socket.destroy());
    socket.setEncoding("utf8").on("data", (text: string) => (answer += text));
    socket.on("error", () => {});
    socket.on("close", () => resolve(parseTemperature(answer)));
  });

export function parseTemperature(answer: string) {
  const found = /^\{"temperature":(\d+(?:\.\d+)?)\}$/.exec(answer);
  return found ? Number(found[1]) : null;
}

const read = async () => {
  const [cpuTemperature, gpu] = await Promise.all([askCpuTemperature(), hasGpu ? askGpu() : null]);
  return { cpuTemperature, gpu };
};
let last: { readonly at: number; readonly hardware: ReturnType<typeof read> } | undefined;

/** Une seule lecture pour toutes les zones ouvertes. */
export function readHardware(now: number) {
  if (!last || now - last.at > 4000) last = { at: now, hardware: read() };
  return last.hardware;
}
