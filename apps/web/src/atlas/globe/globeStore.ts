// [Atlas] A36 : les données du globe, relues tant qu'il est ouvert, et ses réglages, gardés sur l'appareil.
import type { GlobeData } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../../lib/storage";
import { atlasRequest } from "../request";
import type { GlobeOptions } from "./engine";

export const useGlobeOptions = create<GlobeOptions>()(
  persist(
    (): GlobeOptions => ({
      hiddenShops: [],
      measure: "revenue",
      isTotal: true,
      isSpinning: true,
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
const CHECKING_MS = 2000;
let hurry = () => {};
let shown: string | null = null;

async function read(method: "GET" | "POST") {
  const text = await atlasRequest("/api/atlas/globe", {}, { method })
    .then((response) => (response.ok ? response.text() : null))
    .catch(() => null);
  if (text === null) useGlobeData.setState({ isLost: true });
  // Rien n'a changé : le globe ne se redessine pas.
  else if (text !== shown || useGlobeData.getState().isLost)
    useGlobeData.setState({ data: JSON.parse(text) as GlobeData, isLost: false });
  shown = text;
}

export async function followGlobe(signal: AbortSignal) {
  while (!signal.aborted) {
    await read("GET");
    // Sans réponse encore, ou pendant une lecture : on redemande vite.
    const isSettled = useGlobeData.getState().data?.isChecking === false;
    await new Promise<void>((resolve) => {
      hurry = resolve;
      setTimeout(resolve, isSettled ? EVERY_MS : CHECKING_MS);
    });
  }
}
/** Relit les commandes tout de suite. */
export const checkGlobe = () => read("POST").then(() => hurry());
