// [Atlas] A8 : réglages de l'import des sessions nées ailleurs (Desktop, app Codex, terminal).
// T3 range tout import en « Settled » (c'est pensé pour un import d'historique en une fois) ; avec la
// synchro toutes les 3 min, une session active récemment doit arriver dans la liste active.
const RECENT_MS = 24 * 60 * 60 * 1000;

/** Rangée en Settled seulement si sa dernière activité date de plus de 24 h. */
export function atlasImportSettled(updatedAt: string, nowMs: number): boolean {
  const at = Date.parse(updatedAt);
  return Number.isNaN(at) || nowMs - at > RECENT_MS;
}
