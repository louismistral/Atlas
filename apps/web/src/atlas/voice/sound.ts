// [Atlas] A39 : le son que l'orbe montre, en 32 hauteurs des graves aux aigus, comme un égaliseur.
import { BANDS } from "./orb/painter";

type Speaker = "louis" | "claude";
const analysers: Partial<Record<Speaker, AnalyserNode>> = {};

/** L'analyseur de ce qui parle ; il s'arrête de lui-même quand son contexte se ferme. */
export function hear(speaker: Speaker, analyser: AnalyserNode) {
  // L'orbe lisse elle-même : ici, le son du moment.
  analyser.smoothingTimeConstant = 0;
  analysers[speaker] = analyser;
}

/** Le micro de la dictée de T3, écouté sans rien changer à ce qui est transcrit. */
export function hearMicrophone(context: AudioContext, microphone: MediaStream) {
  try {
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(microphone).connect(analyser);
    hear("louis", analyser);
  } catch {
    // Sans le son, l'orbe reste calme ; la dictée, elle, continue.
  }
}

const [LOWEST, HIGHEST] = [90, 7200];
const EDGES = Array.from(
  { length: BANDS + 1 },
  (_, edge) => LOWEST * (HIGHEST / LOWEST) ** (edge / BANDS),
);
let decibels = new Float32Array(0);

/** Écrit dans `bands` ce que dit `speaker`, de 0 (rien) à 1 par hauteur. */
export function readBands(speaker: Speaker | null, bands: Float32Array) {
  const analyser = speaker && analysers[speaker];
  if (!analyser || analyser.context.state !== "running") {
    bands.fill(0);
    return;
  }
  if (decibels.length !== analyser.frequencyBinCount)
    decibels = new Float32Array(analyser.frequencyBinCount);
  analyser.getFloatFrequencyData(decibels);
  bandsOf(decibels, analyser.context.sampleRate / analyser.fftSize, bands);
}

/** Range un spectre (`spectrum`, en décibels, une valeur tous les `step` hertz) dans les 32 hauteurs. */
export function bandsOf(spectrum: Float32Array, step: number, bands: Float32Array) {
  for (let band = 0; band < BANDS; band++) {
    const from = EDGES[band]! / step;
    const to = EDGES[band + 1]! / step;
    let peak = -Infinity;
    for (let bin = Math.ceil(from); bin < to; bin++) peak = Math.max(peak, spectrum[bin]!);
    if (peak === -Infinity) {
      // Dans les graves, une hauteur est plus fine qu'une mesure : entre les deux voisines.
      const middle = (from + to) / 2;
      const low = Math.floor(middle);
      peak = spectrum[low]! + (spectrum[low + 1]! - spectrum[low]!) * (middle - low);
    }
    // Les aigus portent moins d'énergie : on les relève, jusqu'à 14 décibels.
    const value = (peak + (14 * band) / (BANDS - 1) + 70) / 44;
    bands[band] = value > 0 ? Math.min(1, value) : 0;
  }
}
