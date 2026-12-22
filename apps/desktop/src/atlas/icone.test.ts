// oxlint-disable effecttsgo/node-builtin-import -- lit les fichiers source de T3.
// [Atlas] A21 : échoue si l'icône Atlas disparaît de l'app de bureau.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

it("l'app de bureau prend l'icône Atlas", () => {
  const src = NodeFS.readFileSync(new URL("../app/DesktopAssets.ts", import.meta.url), "utf8");
  expect(src).toContain('"atlas.ico"');
  expect(NodeFS.existsSync(new URL("../../../../atlas/icone/atlas.ico", import.meta.url))).toBe(
    true,
  );
});
