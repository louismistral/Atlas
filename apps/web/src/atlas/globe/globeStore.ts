// [Atlas] A36 : les données du globe, relues tant qu'il est ouvert, et ses réglages, gardés sur l'appareil.
import type { GlobeData } from "@t3tools/contracts/atlas";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../../lib/storage";
import { atlasRequest } from "../request";
import type { GlobeOptions } from "./engine";

interface GlobeSettings extends GlobeOptions {
  /** Le globe est en petit dans la barre des sessions, pas dans une zone. */
  readonly isInSidebar: boolean;
}
export const useGlobeOptions = create<GlobeSettings>()(
  persist(
    (): GlobeSettings => ({
      isInSidebar: false,
      hiddenShops: [],
      measure: "revenue",
      isTotal: true,
      isSpinning: true,
      isSoundOn: true,
      isFading: true,
      fadeDays: 30,
      barHeight: 5,
    }),
    {
      name: "atlas:globe",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
      ),
    },
  ),
);

export const useGlobeData = create<{
  readonly data: GlobeData | null;
  /** Le serveur d'Atlas n'a pas répondu. */
  readonly isLost: boolean;
}>()(() => ({ data: null, isLost: false }));

/** C'est le serveur qui décide quand interroger Tracklog : ces lectures-ci n'appellent pas Etsy. */
const EVERY_MS = 60_000;
const CHECKING_MS = 1000;
let hurry = () => {};
let shown: string | null = null;

async function read(method: "GET" | "POST", params: Readonly<Record<string, string>> = {}) {
  const text = await atlasRequest("/api/atlas/globe", params, { method })
    .then((response) => (response.ok ? response.text() : null))
    .catch(() => null);
  if (text === null) useGlobeData.setState({ isLost: true });
  // Rien n'a changé : le globe ne se redessine pas.
  else if (text !== shown || useGlobeData.getState().isLost)
    useGlobeData.setState({ data: JSON.parse(text) as GlobeData, isLost: false });
  shown = text;
}

export async function followGlobe(signal: AbortSignal) {
  let isSettled = false;
  while (!signal.aborted) {
    // Au repos, le serveur garde la question jusqu'à ce qu'une commande arrive : elle s'affiche tout de suite.
    await read("GET", isSettled ? { wait: "1" } : {});
    const { data, isLost } = useGlobeData.getState();
    isSettled = !isLost && data?.isChecking === false && data.problem !== "off";
    const isIdle = isLost ? data !== null : data?.problem === "off";
    await new Promise<void>((resolve) => {
      hurry = resolve;
      setTimeout(resolve, isIdle ? EVERY_MS : CHECKING_MS);
    });
  }
}
/** Relit les commandes tout de suite. */
export const checkGlobe = () => read("POST").then(() => hurry());
