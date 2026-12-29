// oxlint-disable effecttsgo/node-builtin-import -- un seul appel à un programme de NVIDIA, sans rien d'autre à gérer.
// [Atlas] A40 : ce que la carte graphique NVIDIA dit d'elle. Une lecture coûte environ 0,1 s de processeur.
import * as NodeChildProcess from "node:child_process";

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

const ask = () =>
  new Promise<Gpu | null>((resolve) => {
    NodeChildProcess.execFile(
      "nvidia-smi",
      [`--query-gpu=${FIELDS}`, "--format=csv,noheader,nounits"],
      { timeout: 4000, windowsHide: true },
      (error, output) => {
        // Pas de carte NVIDIA sur ce PC : ne plus demander.
        if (error?.code === "ENOENT") last.at = Infinity;
        resolve(error ? null : parseGpu(output));
      },
    );
  });

const last: { at: number; gpu: Promise<Gpu | null> } = {
  at: -Infinity,
  gpu: Promise.resolve(null),
};

/** Une seule lecture pour toutes les zones ouvertes. */
export function readGpu(now: number) {
  if (now - last.at > 4000) {
    last.at = now;
    last.gpu = ask();
  }
  return last.gpu;
}
