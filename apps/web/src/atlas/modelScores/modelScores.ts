// [Atlas] A38 : scores des modèles, demandés au serveur et gardés sur l'appareil pour s'afficher tout de suite.
import { sortModelsForProviderInstance } from "@t3tools/client-runtime/model-ordering";
import type { ModelScores } from "@t3tools/contracts/atlas";
import { useEffect, useSyncExternalStore } from "react";

import { atlasRequest } from "../request";

const STORAGE_KEY = "atlas:model-scores";
const ASK_AGAIN_MS = 60 * 60 * 1000;

function readSaved(): ModelScores {
  try {
    return (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as ModelScores | null) ?? {};
  } catch {
    return {};
  }
}

let scores: ModelScores | undefined;
const currentScores = () => (scores ??= readSaved());
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const askedAt = new Map<string, number>();
async function ask(models: string) {
  const now = Date.now();
  if (models === "" || now - (askedAt.get(models) ?? 0) < ASK_AGAIN_MS) return;
  askedAt.set(models, now);
  try {
    const response = await atlasRequest("/api/atlas/model-scores", { models });
    if (!response.ok) throw new Error(`model scores ${response.status}`);
    const next = (await response.json()) as ModelScores;
    if (JSON.stringify(next) === JSON.stringify(currentScores())) return;
    scores = next;
    for (const listener of listeners) listener();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    askedAt.delete(models);
  }
}

export const useKnownModelScores = () => useSyncExternalStore(subscribe, currentScores);

/** Les scores connus, après avoir demandé ceux de ces modèles. */
export function useModelScores(
  models: ReadonlyArray<{ readonly slug: string; readonly isCustom: boolean }>,
): ModelScores {
  // Un modèle ajouté à la main garde son nom pour lui.
  const slugs = new Set(models.flatMap((model) => (model.isCustom ? [] : [model.slug])));
  const asked = [...slugs].toSorted().join(",");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- demande les scores au serveur
  useEffect(() => void ask(asked), [asked]);
  return useKnownModelScores();
}

/** Du plus au moins intelligent ; les modèles sans score suivent, dans leur ordre d'avant. */
export function sortByIntelligence<T extends { readonly slug: string }>(
  models: ReadonlyArray<T>,
  known: ModelScores,
): T[] {
  const rank = (model: T) => known[model.slug]?.intelligence ?? -1;
  return models.toSorted((a, b) => rank(b) - rank(a));
}

/** L'ordre des réglages, le même que celui du sélecteur ; null tant qu'aucun modèle n'a de score. */
export function intelligenceOrder<T extends { readonly slug: string }>(
  models: ReadonlyArray<T>,
  savedOrder: ReadonlyArray<string>,
  known: ModelScores,
): ReadonlyArray<string> | null {
  if (!models.some((model) => (known[model.slug]?.intelligence ?? null) !== null)) return null;
  const saved = sortModelsForProviderInstance(models, { modelOrder: savedOrder });
  return sortByIntelligence(saved, known).map((model) => model.slug);
}
