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
  // Alt + clic, ou Alt + Tab, n'est pas un appui.
  for (const type of ["pointerdown", "blur"] as const) view.addEventListener(type, forget, options);
  return () => stop.abort();
}

/** Les sessions à l'écran ; celle qui a eu la main en dernier est la première, même si un graphe ou un globe l'a prise depuis. */
let sessions: ReadonlyArray<{ readonly view: Window; readonly answer: () => void }> = [];

/** `answer` répond au double Alt gauche de sa fenêtre quand sa session est la première ; renvoie de quoi arrêter. */
export function answerDoubleAlt(view: Window, answer: () => void) {
  const session = { view, answer };
  sessions = [...sessions, session];
  const stop = onDoubleAlt(view, () => {
    if (sessions.find((one) => one.view === view)?.answer === answer) answer();
  });
  return () => {
    stop();
    sessions = sessions.filter((one) => one !== session);
  };
}
/** La session de `answer` prend la main. */
export function leadDoubleAlt(answer: () => void) {
  sessions = sessions.toSorted((a, b) => Number(b.answer === answer) - Number(a.answer === answer));
}
