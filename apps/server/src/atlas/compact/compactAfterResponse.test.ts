// [Atlas] A24 : le seuil « Auto-compact after » agit après la réponse, pas dans Claude Code.
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ClaudeSettings } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { makeClaudeQueryOptions } from "../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { atlasCompactAfterTokens } from "./compactAfterResponse.ts";

const instanceId = ProviderInstanceId.make("claudeAgent");
const CLAUDE_500K = Schema.decodeSync(ClaudeSettings)({ autoCompactWindow: "500000" });

it("lit le seuil du compte, ou rien s'il est vide", () => {
  const settings = (config: unknown) =>
    ({ providerInstances: { [instanceId]: { driver: "claudeAgent", config } } }) as never;
  expect(atlasCompactAfterTokens(settings({ autoCompactWindow: "500000" }), instanceId)).toBe(
    500_000,
  );
  expect(atlasCompactAfterTokens(settings({}), instanceId)).toBeNull();
  expect(atlasCompactAfterTokens({ providerInstances: {} }, instanceId)).toBeNull();
});

it("Claude Code ne reçoit que sa limite maximale, pour ne pas compacter en plein travail", () => {
  const options = makeClaudeQueryOptions({
    modelSelection: { instanceId, model: "claude-opus-5-6" },
    nativeThreadId: "native",
    resume: false,
    cwd: "/workspace",
    settings: CLAUDE_500K,
  });
  expect(options.settings).toMatchObject({
    autoCompactWindow: 1_000_000,
    env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "1000000" },
  });
});
