// [Atlas] A39 : double Alt gauche, deux appuis brefs sans aucune autre touche. T3 n'a que des combinaisons.
const [TAP_MS, DOUBLE_MS] = [300, 450];

/** Appelle `action` à chaque double Alt gauche dans `view` ; renvoie de quoi arrêter. */
export function onDoubleAlt(view: Window, action: () => void) {
  let pressedAt: number | null = null;
  let tappedAt = -Infinity;
  const forget = () => {
    pressedAt = null;
    tappedAt = -Infinity;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // AltGr est l'autre Alt : sur un clavier français, il sert à écrire.
    if (event.code !== "AltLeft" || event.ctrlKey || event.shiftKey || event.metaKey) forget();
    else if (!event.repeat) pressedAt = event.timeStamp;
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.code !== "AltLeft" || pressedAt === null) return;
    const isTap = event.timeStamp - pressedAt <= TAP_MS;
    const isDouble = isTap && pressedAt - tappedAt <= DOUBLE_MS;
    pressedAt = null;
    tappedAt = isTap && !isDouble ? event.timeStamp : -Infinity;
    if (!isDouble) return;
    event.preventDefault();
    action();
  };
  const stop = new AbortController();
  const options = { capture: true, signal: stop.signal };
  view.addEventListener("keydown", onKeyDown, options);
  view.addEventListener("keyup", onKeyUp, options);
  // Alt maintenu avec la souris ou la molette, ou Alt + Tab, n'est pas un appui.
  for (const type of ["pointerdown", "wheel", "blur"] as const)
    view.addEventListener(type, forget, { ...options, passive: true });
  return () => stop.abort();
}
