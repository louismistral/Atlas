// [Atlas] A39 : l'orbe à l'écran. Elle suit le micro quand Louis parle, et la voix quand Claude lit.
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useTheme } from "../../../hooks/useTheme";
import { cn } from "../../../lib/utils";
import { readBands } from "../sound";
import { ORB_LOOKS } from "./looks";
import { BANDS, createOrbPainter, type OrbLook } from "./painter";

export type OrbState = "rest" | "listen" | "think" | "speak";
type OrbLookId = OrbLook["id"];

/** Sans carte graphique, pas d'orbe : T3 garde ses propres niveaux. */
export const HAS_ORB = typeof WebGL2RenderingContext !== "undefined";

const LOOK_SCHEMA = Schema.Literals(["bars", "nested", "shards"]);
export const useOrbLook = () =>
  useLocalStorage<OrbLookId, OrbLookId>("atlas:orb", "bars", LOOK_SCHEMA);

/** `from` rejoint `to`, vite en montant, plus doucement en descendant : les durées sont en secondes. */
const ease = (from: number, to: number, elapsed: number, rise: number, fall: number) =>
  from + (to - from) * (1 - Math.exp(-elapsed / (to > from ? rise : fall)));

/** Dessine l'orbe dans `host` tant qu'il est à l'écran ; son état et son style sont lus dans ses attributs. */
function attachOrb(host: HTMLElement | null) {
  if (!host) return;
  const view = host.ownerDocument.defaultView ?? window;
  const canvas = host.ownerDocument.createElement("canvas");
  canvas.className = "absolute inset-0 size-full";
  const gl = canvas.getContext("webgl2", { antialias: true, powerPreference: "low-power" });
  if (!gl) return;
  host.append(canvas);
  const painter = createOrbPainter(
    gl,
    ORB_LOOKS.find(({ id }) => id === host.dataset.orbLook) ?? ORB_LOOKS[0],
  );
  const isStill = view.matchMedia("(prefers-reduced-motion: reduce)");
  const heard = new Float32Array(BANDS);
  const loudest = new Float32Array(BANDS);
  const bands = new Float32Array(BANDS);
  const states = { listen: 0, think: 0, speak: 0 };
  let [time, level, last] = [0, 0, view.performance.now()];
  let request = view.requestAnimationFrame(function paint(now) {
    request = view.requestAnimationFrame(paint);
    // 60 images par seconde suffisent, même sur un écran plus rapide.
    if (now - last < 15) return;
    // Après une pause de l'onglet, l'orbe reprend au lieu de rattraper ; jamais de temps négatif.
    const elapsed = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    const state = host.dataset.orbState;
    for (const name of ["listen", "think", "speak"] as const)
      states[name] = ease(states[name], state === name ? 1 : 0, elapsed, 0.16, 0.22);
    readBands(state === "listen" ? "louis" : state === "speak" ? "claude" : null, heard);
    let sum = 0;
    for (let band = 0; band < BANDS; band++) {
      // Chaque hauteur se mesure à ce qu'elle a donné de plus fort récemment : une voix faible bouge autant.
      loudest[band] = Math.max(heard[band]!, loudest[band]! * Math.exp(-elapsed / 6));
      const value = Math.min(1, heard[band]! / (0.3 + 0.7 * loudest[band]!));
      bands[band] = ease(bands[band]!, value, elapsed, 0.025, 0.14);
      sum += value;
    }
    level = ease(level, Math.min(1, (sum / BANDS) * 2), elapsed, 0.04, 0.18);
    if (!isStill.matches) time += elapsed * (1 + 0.8 * states.think + 0.5 * level);
    const ratio = Math.min(2, view.devicePixelRatio || 1);
    const [width, height] = [canvas.clientWidth * ratio, canvas.clientHeight * ratio].map(
      Math.round,
    );
    if (!width || !height) return;
    if (canvas.width !== width || canvas.height !== height)
      [canvas.width, canvas.height] = [width, height];
    const dots = Math.max(0.55, Math.min(1, canvas.clientHeight / 260));
    const ink = host.dataset.orbInk === "true";
    painter.draw({ time, level, bands, ink, ...states }, width, height, ratio * dots);
  });
  return () => {
    view.cancelAnimationFrame(request);
    painter.dispose();
    canvas.remove();
  };
}

export function VoiceOrb({
  state,
  look: shown,
  className,
}: {
  readonly state: OrbState;
  /** Celui de Réglages › Voice, sauf s'il est donné. */
  readonly look?: OrbLookId;
  readonly className?: string;
}) {
  const [chosen] = useOrbLook();
  const look = shown ?? chosen;
  const { resolvedTheme } = useTheme();
  return (
    <div
      key={look}
      ref={attachOrb}
      aria-hidden
      data-orb-look={look}
      data-orb-state={state}
      data-orb-ink={resolvedTheme === "light"}
      className={cn("relative", className)}
    />
  );
}
