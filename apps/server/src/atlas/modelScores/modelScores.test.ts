// [Atlas] A38 : lecture des scores et moments où ils sont relus.
import { expect, it } from "vite-plus/test";
import { createModelScores, parseModelScores, type ScoresState } from "./modelScores.ts";

const HOUR = 60 * 60 * 1000;
let ids = 0;
/** Une entrée comme dans le classement (coût : un nombre) ou dans la page d'un modèle (coût : un détail). */
const entry = (slug: string, index: number | null, cost: unknown, output: number) => ({
  id: `00000000-0000-4000-8000-${String(ids++).padStart(12, "0")}`,
  release: { slug, name: slug },
  intelligenceIndex: index,
  ...(cost === null ? {} : { intelligenceIndexCostPerTask: cost }),
  price1mInputTokens: output / 5,
  price1mOutputTokens: output,
});
/** La page coupe ses données n'importe où entre deux scripts. */
const page = (...entries: ReadonlyArray<object>) => {
  const text = `1:${JSON.stringify(entries)}`;
  return [text.slice(0, 90), text.slice(90)]
    .map((part) => `<script>self.__next_f.push([1,${JSON.stringify(part)}])</script>`)
    .join("");
};

const board = page(
  entry("claude-opus-5-6", 61.2, 2.2, 20),
  entry("claude-opus-5-6", 65.2, 11.5, 20),
  entry("gpt-6-2-sol", 53.8, 1.1, 10),
);
const pages: Record<string, string> = {
  "leaderboards/models": board,
  "models/claude-opus-5-5": page(entry("claude-opus-5-5", 55.1, { cost: { total: 12.2 } }, 20)),
  "models/claude-fable-5": page(entry("claude-fable-5", null, null, 50)),
};

function setup(saved: ScoresState = { checkedAt: 0, models: {} }) {
  const world = { now: 100 * HOUR, asked: [] as string[], isDown: false };
  const scores = createModelScores(saved, {
    now: () => world.now,
    page: async (path) => {
      world.asked.push(path);
      if (world.isDown) throw new Error("offline");
      return pages[path] ?? null;
    },
    save: async () => {},
  });
  return { world, scores };
}

it("garde le meilleur effort de chaque modèle, avec son coût et son prix", () => {
  expect(parseModelScores(board).get("claude-opus-5-6")).toEqual({
    intelligence: 65.2,
    costPerTask: 11.5,
    inputPrice: 4,
    outputPrice: 20,
  });
});

it("cherche la page d'un modèle sorti du classement, et retient ceux sans score", async () => {
  const { world, scores } = setup();
  const known = await scores(["gpt-6.2-sol", "claude-opus-5-5", "claude-fable-5", "inconnu"]);
  expect(known["gpt-6.2-sol"]?.intelligence).toBe(53.8);
  expect(known["claude-opus-5-5"]).toMatchObject({ intelligence: 55.1, costPerTask: 12.2 });
  expect(known["claude-fable-5"]).toMatchObject({ intelligence: null, outputPrice: 50 });
  expect(known["inconnu"]?.intelligence).toBeNull();
  world.asked.length = 0;
  await scores(["claude-opus-5-5", "claude-fable-5", "inconnu"]);
  expect(world.asked).toEqual([]);
});

it("relit au bout d'un jour, et tout de suite pour un nouveau modèle, une fois pour deux demandes", async () => {
  const { world, scores } = setup();
  await scores(["claude-fable-5"]);
  world.asked.length = 0;
  await Promise.all([scores(["claude-opus-5-6"]), scores(["claude-opus-5-6"])]);
  expect(world.asked).toEqual(["leaderboards/models"]);
  world.now += 25 * HOUR;
  await scores(["claude-opus-5-6"]);
  expect(world.asked).toEqual(["leaderboards/models", "leaderboards/models"]);
});

it("garde les derniers scores si le site ne répond pas ou change de forme", async () => {
  const { world, scores } = setup();
  const before = await scores(["claude-opus-5-6"]);
  world.now += 25 * HOUR;
  world.isDown = true;
  expect(await scores(["claude-opus-5-6"])).toEqual(before);
  world.isDown = false;
  pages["leaderboards/models"] = "<html>autre chose</html>";
  world.now += HOUR;
  expect(await scores(["claude-opus-5-6"])).toEqual(before);
  pages["leaderboards/models"] = board;
});

it("n'envoie au site que des noms de modèles", async () => {
  const { world, scores } = setup();
  await scores(["../secret", "a/b", "", "Mon Modèle"]);
  expect(world.asked).toEqual(["leaderboards/models"]);
});
