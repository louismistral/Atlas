// oxlint-disable effecttsgo/node-builtin-import -- lit la page de démarrage et son logo.
// [Atlas] A21 : échoue si le logo de T3 revient à l'écran de démarrage.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

it("l'écran de démarrage montre le logo d'Atlas", () => {
  const page = NodeFS.readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  expect(page).toContain('<img id="boot-shell-logo" src="/atlas/logo.png"');
  expect(NodeFS.existsSync(new URL("../../public/atlas/logo.png", import.meta.url))).toBe(true);
});
