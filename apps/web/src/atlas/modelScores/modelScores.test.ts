// oxlint-disable effecttsgo/node-builtin-import -- lit les fichiers source de T3.
// [Atlas] A38 : ordre par intelligence, et branchement dans les deux listes de T3.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";
import { intelligenceOrder, sortByIntelligence } from "./modelScores";

const score = (intelligence: number | null) => ({
  intelligence,
  costPerTask: null,
  inputPrice: 1,
  outputPrice: 5,
});
const known = { fable: score(62), opus: score(65), old: score(null) };
const models = ["old", "older", "fable", "opus"].map((slug) => ({ slug }));

it("met le plus intelligent en premier, les modèles sans score après, dans leur ordre", () => {
  expect(sortByIntelligence(models, known).map(({ slug }) => slug)).toEqual([
    "opus",
    "fable",
    "old",
    "older",
  ]);
});

it("passe avant l'ordre enregistré dans les réglages, qui sert encore sans score", () => {
  expect(intelligenceOrder(models, ["older", "old", "fable"], known)).toEqual([
    "opus",
    "fable",
    "older",
    "old",
  ]);
  expect(intelligenceOrder(models, [], {})).toBeNull();
});

it.each([
  ["chat/ModelPickerContent.tsx", "return sortByIntelligence(out, modelScores)"],
  ["chat/ModelListRow.tsx", "<AtlasModelBars slug={props.slug} />"],
  ["settings/ProviderModelsSection.tsx", "modelOrder: scoreOrder ?? modelOrder"],
  ["settings/ProviderModelsSection.tsx", "<AtlasModelBars slug={model.slug} />"],
])("%s garde son branchement", (file, line) => {
  const source = NodeFS.readFileSync(new URL(`../../components/${file}`, import.meta.url), "utf8");
  expect(source).toContain(line);
});
