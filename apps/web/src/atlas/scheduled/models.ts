// [Atlas] A42 : quelle tâche planifiée tourne sur un ancien modèle, et sa version suivante dans la même famille.
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";
import {
  getProviderOptionCurrentValue,
  getProviderOptionDescriptors,
  normalizeSelectionOptions,
} from "@t3tools/shared/model";

/** `claude-opus-5-5` : famille `claude-opus-*`, version 5.5. `gpt-6.2-sol` : famille `gpt-*-sol`, version 6.2. */
function parse(slug: string) {
  const [, head, version, tail] = /^(\D*)(\d{1,2}(?:[.-]\d{1,2})*)(?!\d)(.*)$/.exec(slug) ?? [];
  return version === undefined
    ? null
    : { family: `${head}*${tail}`, version: version.split(/[.-]/).map(Number) };
}
const compare = (a: readonly number[], b: readonly number[]) => {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const gap = (a[index] ?? 0) - (b[index] ?? 0);
    if (gap !== 0) return gap;
  }
  return 0;
};

/** Le modèle le plus récent de la même famille, ou null si `slug` l'est déjà. */
export function newerModel(
  models: ReadonlyArray<ServerProviderModel>,
  slug: string,
): ServerProviderModel | null {
  const current = parse(slug);
  if (current === null) return null;
  let best: { model: ServerProviderModel; version: readonly number[] } | null = null;
  for (const model of models) {
    const other = parse(model.slug);
    if (model.isCustom || other?.family !== current.family) continue;
    if (compare(other.version, best?.version ?? current.version) > 0)
      best = { model, version: other.version };
  }
  return best?.model ?? null;
}

const EFFORTS = new Set(["effort", "reasoningEffort"]);

/** Le même réglage sur le nouveau modèle. Un effort jamais choisi garde celui de l'ancien : leurs défauts diffèrent. */
export function moveSelection(
  selection: ModelSelection,
  provider: Pick<ServerProvider, "driver" | "models">,
  next: ServerProviderModel,
): ModelSelection {
  const caps = provider.models.find(({ slug }) => slug === selection.model)?.capabilities;
  const options = [...(selection.options ?? [])];
  for (const descriptor of caps
    ? getProviderOptionDescriptors({ caps, selections: options })
    : []) {
    if (!EFFORTS.has(descriptor.id) || options.some(({ id }) => id === descriptor.id)) continue;
    const value = getProviderOptionCurrentValue(descriptor);
    if (value !== undefined) options.push({ id: descriptor.id, value });
  }
  return normalizeSelectionOptions(
    { instanceId: selection.instanceId, model: next.slug, options },
    provider.driver,
    next.capabilities,
  );
}

/** « Opus 5.5 » plutôt que « Claude Opus 5.5 ». */
export const shortModelName = (model: Pick<ServerProviderModel, "name" | "shortName">) =>
  model.shortName ?? model.name.replace(/^Claude /, "");
/** « 5.6 ». */
export const versionOf = (slug: string) => parse(slug)?.version.join(".") ?? slug;
