// oxlint-disable effecttsgo/global-timers -- appelle la bibliothèque du pilote NVIDIA.
// [Atlas] A40 : la carte graphique NVIDIA, lue par la bibliothèque de son pilote (NVML), celle dont se sert `nvidia-smi`.
// Une lecture prend 0,2 ms ; lancer `nvidia-smi` en prenait 94, dont 70 de processeur, toutes les 5 s tant que le
// détail d'une session est à l'écran.
import * as NodeModule from "node:module";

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

type Koffi = Pick<typeof import("koffi"), "load">;
interface NativeCall {
  readonly async: (...args: ReadonlyArray<unknown>) => void;
}
const NAME_BYTES = 96;
/** `nvmlMemory_v2_t` : sa taille et sa version, puis le total, le réservé, le libre et l'utilisé. */
const MEMORY_BYTES = 40;
const MEMORY_VERSION = MEMORY_BYTES | (2 << 24);

/**
 * Les appels passent par un fil à part : une carte endormie met du temps à répondre, et le serveur n'attend pas. Un seul
 * à la fois : Node n'a que quatre fils, qui lisent aussi ses fichiers, et un pilote bloqué les prendrait tous.
 */
function openNvml(koffi: Koffi) {
  const library = koffi.load("nvml.dll");
  const call = (name: string, ...types: string[]) => {
    const native = library.func(name, "int", types) as unknown as NativeCall;
    return (...args: ReadonlyArray<unknown>) =>
      new Promise<boolean>((resolve) =>
        native.async(...args, (error: unknown, code: number) => resolve(!error && code === 0)),
      );
  };
  const start = call("nvmlInit_v2");
  const stop = call("nvmlShutdown");
  const find = call("nvmlDeviceGetHandleByIndex_v2", "uint32", "void *");
  const readName = call("nvmlDeviceGetName", "uintptr_t", "void *", "uint32");
  const readUsage = call("nvmlDeviceGetUtilizationRates", "uintptr_t", "void *");
  const readTemperature = call("nvmlDeviceGetTemperature", "uintptr_t", "int", "void *");
  const readMemory = call("nvmlDeviceGetMemoryInfo_v2", "uintptr_t", "void *");
  const readPower = call("nvmlDeviceGetPowerUsage", "uintptr_t", "void *");

  /** Ce que l'appel écrit ; null : la carte ne donne pas cette mesure. */
  const filled = async (bytes: number, ask: (out: Buffer) => Promise<boolean>) => {
    const out = Buffer.alloc(bytes);
    return (await ask(out)) ? out : null;
  };
  const read = async (): Promise<Gpu | null> => {
    const device = (await filled(8, (out) => find(0, out)))?.readBigUInt64LE();
    const name = device && (await filled(NAME_BYTES, (out) => readName(device, out, NAME_BYTES)));
    if (!name) return null;
    const usage = await filled(8, (out) => readUsage(device, out));
    const temperature = await filled(4, (out) => readTemperature(device, 0, out));
    const memory = await filled(MEMORY_BYTES, (out) => {
      out.writeUInt32LE(MEMORY_VERSION);
      return readMemory(device, out);
    });
    const power = await filled(4, (out) => readPower(device, out));
    return {
      name: name.toString("latin1").split("\0", 1)[0]!,
      usage: usage?.readUInt32LE() ?? null,
      temperature: temperature?.readUInt32LE() ?? null,
      usedMemory: memory ? Number(memory.readBigUInt64LE(32)) : null,
      totalMemory: memory ? Number(memory.readBigUInt64LE(8)) : null,
      power: power ? power.readUInt32LE() / 1000 : null,
    };
  };
  return { start, stop, read };
}

/** Plus personne ne regarde depuis ce temps : la bibliothèque est refermée, la carte peut dormir. */
const REST_MS = 20_000;
/** Un pilote bloqué ne retient pas la réponse : sans ça, les demandes du panneau s'empileraient dans le navigateur. */
const PATIENCE_MS = 4_000;

/** `koffi` se charge au premier appel ; sans carte NVIDIA, la réponse est toujours `null`. */
export function createGpuReader(loadKoffi: () => Koffi) {
  let nvml: ReturnType<typeof openNvml> | null | undefined;
  let isStarted = false;
  let rest: NodeJS.Timeout | undefined;
  const close = () => {
    isStarted = false;
    void nvml?.stop();
  };
  const read = async (): Promise<Gpu | null> => {
    if (nvml === undefined) {
      try {
        nvml = openNvml(loadKoffi());
      } catch {
        nvml = null;
      }
    }
    if (nvml === null) return null;
    clearTimeout(rest);
    isStarted ||= await nvml.start();
    const gpu = isStarted ? await nvml.read() : null;
    // Un pilote mis à jour ou une carte perdue : tout rouvrir à la prochaine lecture.
    if (gpu === null && isStarted) close();
    if (isStarted) rest = setTimeout(close, REST_MS).unref();
    return gpu;
  };
  let reading: ReturnType<typeof read> | undefined;
  return () =>
    Promise.race([
      (reading ??= read().finally(() => (reading = undefined))),
      new Promise<null>((resolve) => setTimeout(resolve, PATIENCE_MS, null).unref()),
    ]);
}

// Comme T3 : un serveur en un seul fichier ne trouve ses paquets sur le disque que par `require`.
const requireForKoffi = NodeModule.createRequire(import.meta.url);
export const askGpu = createGpuReader(() => requireForKoffi("koffi") as Koffi);
