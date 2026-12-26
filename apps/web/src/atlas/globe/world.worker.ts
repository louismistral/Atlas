// [Atlas] A36 : lit et prépare la carte du globe hors de la fenêtre. Un seul message en retour : la carte, ou null.
import type { World } from "./world";
import { buildWorld, type WorldFile } from "./worldBuild";
import worldUrl from "./world.topojson?url";

const say = (world: World | null, given: Transferable[] = []) =>
  self.postMessage(world, { transfer: given });
void fetch(worldUrl)
  .then(async (response) => buildWorld((await response.json()) as WorldFile))
  .then(
    (world) =>
      say(world, [
        world.outlines.buffer,
        world.points.buffer,
        ...world.contours.flat().map(({ indices }) => indices.buffer),
        ...world.fill.flatMap(({ corners, indices }) => [corners.buffer, indices.buffer]),
      ] as ArrayBuffer[]),
    () => say(null),
  );
