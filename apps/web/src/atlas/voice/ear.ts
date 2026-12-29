// [Atlas] A39 : repère au micro la fin d'une phrase. T3 en donne le niveau 20 fois par seconde, de 0 à 1.
const PER_SECOND = 20;
/** Une voix dure au moins 0,3 s ; deux secondes de silence la terminent ; deux minutes sans voix : il n'y a personne. */
const VOICE = 0.3 * PER_SECOND;
const SILENCE = 2 * PER_SECOND;
const NOBODY = 120 * PER_SECOND;

/** Une oreille garde le bruit de la pièce d'une prise à l'autre ; chaque appel commence une prise. */
export function createEar() {
  let noise = 0.02;
  return () => {
    let voiced = 0;
    let silent = 0;
    return (level: number): "wait" | "end" | "nobody" => {
      // Le bruit de la pièce : le niveau le plus bas entendu, qui remonte lentement pour suivre un ventilateur.
      noise = level < noise ? level : noise + (level - noise) * 0.002;
      if (level > noise + Math.max(0.02, noise)) {
        voiced++;
        silent = 0;
      } else silent++;
      if (silent >= SILENCE) {
        if (voiced >= VOICE) return "end";
        // Un clic ou une porte n'est pas une voix.
        voiced = 0;
      }
      return silent >= NOBODY ? "nobody" : "wait";
    };
  };
}
