// [Atlas] A39 : les gestes de lecture qui s'ajoutent à ceux de T3 : recommencer, reculer, avancer, lire la dernière réponse.
import { readAloudSpeech } from "@t3tools/shared/read-aloud";

import { toastReadAloudError } from "../../components/chat/ReadAloudButton";
import { getClientSettings } from "../../hooks/useSettings";
import { readAloudController } from "../../speech/readAloud";
import { skipTarget } from "./skip";

// Le mot lu, en position du markdown ; ou l'arrivée du dernier saut, tant que le son n'a pas repris.
let place = { id: "", at: 0 };
readAloudController.subscribeHighlight(() => {
  const reading = readAloudController.getHighlight();
  if (reading) place = { id: reading.id, at: reading.word.start };
});

function readFrom(id: string, at: number) {
  place = { id, at };
  void readAloudController
    .seek(id, at)
    ?.then(() => toastReadAloudError(id, "Could not read aloud"));
  // Un saut relance la voix, même en pause.
  if (readAloudController.getSnapshot().status === "paused") void readAloudController.resume();
}

export const restartReading = (id: string) => readFrom(id, 0);

export function skipReading(id: string, seconds: number) {
  const markdown = readAloudController.getReadingMarkdown(id);
  if (markdown === undefined) return;
  const speech = readAloudSpeech(markdown, getClientSettings().readAloud.skipCodeBlocks);
  const at = skipTarget(speech, place.id === id ? place.at : 0, seconds);
  if (at === null) readAloudController.stop();
  else readFrom(id, at);
}

/** Met en pause la lecture en cours, ou la reprend ; faux quand rien n'est lu. */
export function pauseOrResumeReading() {
  const { status } = readAloudController.getSnapshot();
  if (status === "paused") void readAloudController.resume();
  else if (status === "playing" || status === "loading") readAloudController.pause();
  else return false;
  return true;
}
