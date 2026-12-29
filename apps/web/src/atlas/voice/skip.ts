// [Atlas] A39 : où tombe un saut de quelques secondes dans une réponse lue.
import type { ReadAloudSpeech } from "@t3tools/shared/read-aloud";

// shortcut: le débit moyen d'Estelle, mesuré sur une longue réponse, donc un saut juste à une ou deux secondes près ;
// prendre les vraies durées dans le calage des mots de T3 si ça s'entend.
const LETTERS_PER_SECOND = 20;

/** La position du markdown lue `seconds` après `from` (avant, si c'est négatif) ; `null` une fois la fin passée. */
export function skipTarget(
  { text, sources }: Pick<ReadAloudSpeech, "text" | "sources">,
  from: number,
  seconds: number,
) {
  const spoken = sources.findIndex((source) => source >= from);
  const target = (spoken === -1 ? text.length : spoken) + seconds * LETTERS_PER_SECOND;
  return sources.slice(Math.max(0, target)).find((source) => source >= 0) ?? null;
}
