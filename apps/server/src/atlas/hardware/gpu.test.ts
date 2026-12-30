// oxlint-disable effecttsgo/node-builtin-import -- lit les fichiers source de T3.
// [Atlas] A40 : lecture de la carte graphique et branchement de sa ligne.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

import { parseGpu } from "./gpu.ts";

it("lit la réponse de nvidia-smi", () => {
  expect(parseGpu("NVIDIA GeForce RTX 4070 Laptop GPU, 20, 37.62, 3685, 8188, 2.65\r\n")).toEqual({
    name: "NVIDIA GeForce RTX 4070 Laptop GPU",
    usage: 20,
    temperature: 37.62,
    usedMemory: 3685 * 1024 * 1024,
    totalMemory: 8188 * 1024 * 1024,
    power: 2.65,
  });
});

it("une mesure absente est vide, une réponse inattendue est écartée", () => {
  expect(parseGpu("Tesla, [N/A], 40, [Not Supported], 8188, [N/A]")).toMatchObject({
    usage: null,
    temperature: 40,
    usedMemory: null,
    power: null,
  });
  expect(parseGpu("NVIDIA-SMI has failed")).toBeNull();
  expect(parseGpu("")).toBeNull();
});

it("la route et la ligne sont branchées", () => {
  const read = (p: string) => NodeFS.readFileSync(new URL(p, import.meta.url), "utf8");
  expect(read("../../server.ts")).toContain("AtlasGpuRoute.layer");
  const load = "../../../../web/src/components/chat/ThreadDetailsMachineLoad.tsx";
  expect(read(load)).toContain("<AtlasGpuRow");
});
