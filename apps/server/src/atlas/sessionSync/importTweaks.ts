// [Atlas] A8 : réglages de l'import des sessions nées ailleurs (Desktop, app Codex, terminal).
// T3 range tout import en « Settled » (c'est pensé pour un import d'historique en une fois) ; avec la
// synchro toutes les 3 min, une session active récemment doit arriver dans la liste active.
const RECENT_MS = 24 * 60 * 60 * 1000;

/** Rangée en Settled seulement si sa dernière activité date de plus de 24 h. */
export function atlasImportSettled(updatedAt: string, nowMs: number): boolean {
  const at = Date.parse(updatedAt);
  return Number.isNaN(at) || nowMs - at > RECENT_MS;
}

/**
 * Heure du dernier message s'il est postérieur à `sinceMs` (rangement ou dernière activité connue),
 * sinon null. Une transcription relue sans nouveau message (date du fichier touchée, lecture de T3
 * changée par une mise à jour) ne doit pas ressortir une session rangée.
 */
export function atlasContinuedAt(
  messages: ReadonlyArray<{ readonly createdAt: string }>,
  sinceMs: number,
): string | null {
  const last = messages.at(-1)?.createdAt;
  return last !== undefined && Date.parse(last) > sinceMs ? last : null;
}
