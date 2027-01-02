// oxlint-disable effecttsgo/node-builtin-import -- lit les fichiers source de T3.
// [Atlas] A40 : lecture de la carte graphique et du processeur, et branchement des lignes.
import * as NodeFS from "node:fs";
import { expect, it, vi } from "vite-plus/test";

import { createGpuReader } from "./gpu.ts";
import { askCpuTemperature, parseTemperature } from "./hardware.ts";

/**
 * Une fausse bibliothèque : chaque appel écrit sa valeur dans le tampon reçu ; absent, il échoue. Jamais deux à la fois :
 * un pilote bloqué prendrait tous les fils de Node, et le serveur ne lirait plus un fichier.
 */
const fakeNvml = (writes: Readonly<Record<string, (out: Buffer) => unknown>>) => () => {
  let isBusy = false;
  return {
    load: () => ({
      func: (name: string) => ({
        async: (...args: ReadonlyArray<unknown>) => {
          const answer = args.at(-1) as (error: null, code: number) => void;
          const out = args.find(Buffer.isBuffer);
          const write = writes[name];
          expect(isBusy).toBe(false);
          isBusy = true;
          queueMicrotask(() => {
            isBusy = false;
            if (out) write?.(out);
            answer(null, write ? 0 : 3);
          });
        },
      }),
    }),
  } as unknown as typeof import("koffi");
};
const MIB = 1024 * 1024;
const CARD = {
  nvmlInit_v2: () => undefined,
  nvmlShutdown: () => undefined,
  nvmlDeviceGetHandleByIndex_v2: (out: Buffer) => out.writeBigUInt64LE(7n),
  nvmlDeviceGetName: (out: Buffer) => out.write("NVIDIA GeForce RTX 4070 Laptop GPU"),
};

it("lit la carte graphique dans la bibliothèque de son pilote", async () => {
  const askGpu = createGpuReader(
    fakeNvml({
      ...CARD,
      nvmlDeviceGetUtilizationRates: (out) => out.writeUInt32LE(20),
      nvmlDeviceGetTemperature: (out) => out.writeUInt32LE(37),
      nvmlDeviceGetMemoryInfo_v2: (out) => {
        // Sans sa version, la bibliothèque refuse de répondre.
        expect(out.readUInt32LE()).toBe(0x2000028);
        out.writeBigUInt64LE(BigInt(8188 * MIB), 8);
        out.writeBigUInt64LE(BigInt(3685 * MIB), 32);
      },
      nvmlDeviceGetPowerUsage: (out) => out.writeUInt32LE(2650),
    }),
  );
  const card = {
    name: "NVIDIA GeForce RTX 4070 Laptop GPU",
    usage: 20,
    temperature: 37,
    usedMemory: 3685 * MIB,
    totalMemory: 8188 * MIB,
    power: 2.65,
  };
  expect(await Promise.all([askGpu(), askGpu()])).toEqual([card, card]);
  expect(await askGpu()).toEqual(card);
});

it("une mesure que la carte ne donne pas est vide, et un PC sans carte NVIDIA n'a rien", async () => {
  expect(await createGpuReader(fakeNvml(CARD))()).toMatchObject({ usage: null, power: null });
  expect(await createGpuReader(fakeNvml({}))()).toBeNull();
  const askWithoutDriver = createGpuReader(() => {
    throw new Error("nvml.dll introuvable");
  });
  expect(await askWithoutDriver()).toBeNull();
});

it("un pilote qui ne répond plus ne retient pas la réponse, et n'est appelé qu'une fois", async () => {
  const call = vi.fn();
  const blocked = { load: () => ({ func: () => ({ async: call }) }) } as unknown;
  const askGpu = createGpuReader(() => blocked as typeof import("koffi"));
  vi.useFakeTimers();
  try {
    const answers = Promise.all([askGpu(), askGpu()]);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await answers).toEqual([null, null]);
    expect(call).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("lit la température du processeur, et rien quand son programme n'est pas là", async () => {
  expect(parseTemperature('{"temperature":57.0}')).toBe(57);
  expect(parseTemperature('{"temperature":null}')).toBeNull();
  expect(parseTemperature("")).toBeNull();
  expect(await askCpuTemperature("\\\\.\\pipe\\atlas-cpu-absent")).toBeNull();
});

it("la route et les lignes sont branchées", () => {
  const read = (p: string) => NodeFS.readFileSync(new URL(p, import.meta.url), "utf8");
  expect(read("../../server.ts")).toContain("AtlasHardwareRoute.layer");
  const load = "../../../../web/src/components/chat/ThreadDetailsMachineLoad.tsx";
  expect(read(load)).toContain("<AtlasGpuRows");
  expect(read(load)).toContain("cpuTemperature(");
});
