// [Atlas] A40 : la carte graphique NVIDIA et la température du processeur.
import * as NodeNet from "node:net";

import { askGpu } from "./gpu.ts";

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
  const [cpuTemperature, gpu] = await Promise.all([askCpuTemperature(), askGpu()]);
  return { cpuTemperature, gpu };
};
let last: { readonly at: number; readonly hardware: ReturnType<typeof read> } | undefined;

/** Une seule lecture pour toutes les zones ouvertes. */
export function readHardware(now: number) {
  if (!last || now - last.at > 4000) last = { at: now, hardware: read() };
  return last.hardware;
}
