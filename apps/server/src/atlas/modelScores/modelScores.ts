// [Atlas] A38 : intelligence et prix des modèles, lus dans les pages publiques d'Artificial Analysis.
// Relus une fois par jour, et dès qu'un modèle inconnu arrive (nouveau modèle, provider mis à jour).
// shortcut: lit les données embarquées dans les pages ; si le site change de forme, les derniers scores restent. Passer à leur API (clé gratuite) si ça casse souvent.
import type { ModelScore, ModelScores } from "@t3tools/contracts/atlas";

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const PAGES_AT_ONCE = 6;
const NO_SCORE: ModelScore = {
  intelligence: null,
  costPerTask: null,
  inputPrice: null,
  outputPrice: null,
};

export interface ScoresState {
  readonly checkedAt: number;
  readonly models: ModelScores;
}

export interface ScoresIo {
  readonly now: () => number;
  /** Le texte d'une page d'artificialanalysis.ai, ou null si elle n'existe pas. */
  readonly page: (path: string) => Promise<string | null>;
  readonly save: (state: ScoresState) => Promise<void>;
}

/** Leur nom d'un modèle : `gpt-6.2-sol` y est `gpt-6-2-sol`. */
const theirSlug = (slug: string) =>
  slug === "claude-haiku-4-5" ? "claude-4-5-haiku" : slug.replaceAll(".", "-");

/** Les modèles d'une page, par leur nom. Chaque niveau d'effort y est une entrée ; le meilleur est gardé. */
export function parseModelScores(html: string): ReadonlyMap<string, ModelScore> {
  const text = html
    .split("self.__next_f.push([1,")
    .slice(1)
    .map((chunk) => JSON.parse(chunk.slice(0, chunk.indexOf("])</script>"))) as string)
    .join("");
  const found = new Map<string, ModelScore>();
  for (const entry of text.split(/(?=\{"id":"[0-9a-f-]{36}")/)) {
    const slug = /"release":\{"slug":"([^"]+)"/.exec(entry)?.[1];
    if (slug === undefined || !entry.includes('"intelligenceIndex":')) continue;
    const read = (pattern: RegExp) => {
      const value = pattern.exec(entry)?.[1];
      return value === undefined ? null : Number(value);
    };
    const score: ModelScore = {
      intelligence: read(/"intelligenceIndex":([\d.]+)/),
      // Un nombre dans le classement, un détail dans la page d'un modèle.
      costPerTask: read(/"intelligenceIndexCostPerTask":(?:\{"cost":\{"total":)?([\d.]+)/),
      inputPrice: read(/"price1mInputTokens":([\d.]+)/),
      outputPrice: read(/"price1mOutputTokens":([\d.]+)/),
    };
    const best = found.get(slug);
    if (!best || (score.intelligence ?? -1) > (best.intelligence ?? -1)) found.set(slug, score);
  }
  return found;
}

export function createModelScores(saved: ScoresState, io: ScoresIo) {
  let state = saved;
  let failedAt = Number.NEGATIVE_INFINITY;
  let running: Promise<void> | null = null;

  const refresh = async (slugs: ReadonlyArray<string>) => {
    const board = parseModelScores((await io.page("leaderboards/models")) ?? "");
    if (![...board.values()].some((score) => score.intelligence !== null))
      throw new Error("Artificial Analysis: no score in the leaderboard");
    const models: Record<string, ModelScore> = { ...state.models };
    const elsewhere: string[] = [];
    for (const slug of new Set([...Object.keys(models), ...slugs])) {
      const score = board.get(theirSlug(slug));
      if (score) models[slug] = score;
      // Un modèle remplacé quitte le classement et garde sa page. Sans score, il n'en aura plus : lu une fois.
      else if (!models[slug] || models[slug].intelligence !== null) elsewhere.push(slug);
    }
    for (let start = 0; start < elsewhere.length; start += PAGES_AT_ONCE) {
      await Promise.all(
        elsewhere.slice(start, start + PAGES_AT_ONCE).map(async (slug) => {
          const theirs = theirSlug(slug);
          // undefined : page injoignable, redemandée la prochaine fois.
          const html = await io.page(`models/${theirs}`).catch(() => undefined);
          if (html === undefined) return;
          models[slug] = parseModelScores(html ?? "").get(theirs) ?? models[slug] ?? NO_SCORE;
        }),
      );
    }
    state = { checkedAt: io.now(), models };
    await io.save(state);
  };

  /** Tous les scores connus, relus d'abord si l'un de `asked` manque ou si le relevé a plus d'un jour. */
  return async (asked: ReadonlyArray<string>): Promise<ModelScores> => {
    const slugs = asked.filter((slug) => /^[a-z0-9][a-z0-9.-]{0,79}$/.test(slug)).slice(0, 100);
    while (running !== null) await running;
    const now = io.now();
    const isStale =
      now - state.checkedAt > DAY_MS || slugs.some((slug) => !Object.hasOwn(state.models, slug));
    if (isStale && now - failedAt > RETRY_MS) {
      // Seul un échec fait attendre : un autre modèle inconnu se cherche tout de suite.
      running = refresh(slugs)
        .catch(() => {
          failedAt = now;
        })
        .finally(() => {
          running = null;
        });
    }
    await running;
    return state.models;
  };
}
