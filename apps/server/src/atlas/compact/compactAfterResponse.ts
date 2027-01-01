// [Atlas] A24 : « Auto-compact after » (réglage de chaque compte Claude) compacte après la réponse qui dépasse
// le seuil, jamais au milieu du travail. Claude Code ne reçoit que sa limite maximale, en filet de sécurité.
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ClaudeSettings, type ServerSettings } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Claude Code le ramène à la taille du contexte du modèle. */
export const ATLAS_CLAUDE_SAFETY_WINDOW = "1000000";

const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);

/** Le seuil du compte, en jetons ; null si le réglage est vide. */
export function atlasCompactAfterTokens(
  settings: Pick<ServerSettings, "providerInstances">,
  instanceId: ProviderInstanceId,
): number | null {
  const instance = Object.hasOwn(settings.providerInstances, instanceId)
    ? settings.providerInstances[instanceId]
    : undefined;
  const config = Option.getOrUndefined(decodeClaudeSettings(instance?.config ?? {}));
  return config === undefined || config.autoCompactWindow === ""
    ? null
    : Number(config.autoCompactWindow);
}
