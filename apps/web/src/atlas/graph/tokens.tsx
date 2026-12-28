// [Atlas] A35 : combien un markdown coûte au modèle, écrit court ; et son étiquette en haut du panneau de fichier de T3.
import { graphTokens } from "@t3tools/contracts/atlas";

import { Badge } from "../../components/ui/badge";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";

/** `950`, `3.2k`, `48k`, `1.2M`. */
export function formatTokens(tokens: number) {
  if (tokens < 1000) return String(tokens);
  const [value, unit] = tokens < 999_500 ? [tokens / 1000, "k"] : [tokens / 1_000_000, "M"];
  return `${value < 9.95 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)}${unit}`;
}

/** `text` : ce qui est lu du fichier, et `bytes` sa taille : T3 ne lit que le début d'un très gros fichier. */
export function FileTokens(props: { readonly text: string; readonly bytes: number | null }) {
  const { text, bytes } = props;
  const read = graphTokens(text);
  const tokens = bytes === null ? read : Math.round((read * bytes) / Math.max(1, text.length));
  const exact = tokens.toLocaleString("en-US");
  return (
    <SharedTooltipTrigger
      render={<Badge variant="secondary" size="sm" className="mx-1" />}
      label={`About ${exact} tokens for Claude, within a few percent`}
      side="bottom"
    >
      {formatTokens(tokens)} tokens
    </SharedTooltipTrigger>
  );
}
