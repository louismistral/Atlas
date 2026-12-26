// [Atlas] A36 : demande la carte du globe à `world.worker.ts`, qui la prépare hors de la fenêtre.
import type { World } from "./world";

let loaded: Promise<World | null> | null = null;
/** Une fois par fenêtre ; null si la carte n'a pas pu être lue, et la prochaine ouverture réessaie. */
export const loadWorld = () =>
  (loaded ??= new Promise<World | null>((resolve) => {
    const worker = new Worker(new URL("./world.worker.ts", import.meta.url), { type: "module" });
    const finish = (world: World | null) => {
      if (world === null) loaded = null;
      worker.terminate();
      resolve(world);
    };
    worker.addEventListener("message", (event: MessageEvent<World | null>) => finish(event.data));
    worker.addEventListener("error", () => finish(null));
  }));
