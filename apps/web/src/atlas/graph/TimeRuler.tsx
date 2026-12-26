// [Atlas] A35 : la règle du temps d'un graphe, avec l'allure et les gestes de celle du globe : glisser, molette,
// flèches, clic sur un jour. C'est elle qui fait avancer la date pendant une lecture.
import { XIcon } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import { FileSurfaceAction } from "../../components/files/fileSurfaceChrome";
import { Button } from "../../components/ui/button";
import { useTheme } from "../../hooks/useTheme";
import { observeResize } from "../../lib/observeResize";
import { coast, turn } from "../globe/motion";
import { formatDay } from "../globe/orders";
import { DAY_PX, drawRuler, RULER_HEIGHT } from "../globe/ruler";
import { type GraphPane, useGraphView } from "./graphStore";
import type { GraphData } from "./links";
import {
  birthsIn,
  countUntil,
  type GraphTime,
  readDays,
  setGraphTime,
  timeOf,
  today,
  useGraphTimes,
} from "./time";

/** Un jour avec des fichiers se regarde. */
const DAYS_PER_S = 5;
/** Des jours vides se traversent d'autant plus vite que le prochain fichier est loin. */
const RUSH = 4;
const SPEED_MS = 220;
const FADE = "linear-gradient(90deg, transparent, black 28% 72%, transparent)";
const LONG: Intl.DateTimeFormatOptions = {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
};
const filesCount = (count: number) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? "file" : "files"}`;

interface Hint {
  readonly day: number;
  readonly x: number;
}
interface Timeline {
  readonly births: ReadonlyArray<number>;
  readonly from: number;
  readonly counts: ReadonlyArray<number>;
  /** Les naissances sont lues : avant, la lecture attend. */
  readonly isReady: boolean;
}

/** La règle hors de React : elle se redessine à chaque image d'une lecture. */
function createRuler(canvas: HTMLCanvasElement, id: string, onHint: (hint: Hint | null) => void) {
  const stop = new AbortController();
  const { signal } = stop;
  const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let line: Timeline = { births: [], from: 0, counts: [], isReady: false };
  let frame = 0;
  let last = 0;
  let speed = DAYS_PER_S;
  let hovered: number | null = null;
  let glide:
    | { kind: "coast"; speed: number; since: number; from: number }
    | { kind: "turn"; from: number; to: number; since: number }
    | null = null;
  let grip: { x: number; day: number; isMoving: boolean; trail: [t: number, x: number][] } | null =
    null;

  const shownDay = () => Math.min(timeOf(id)?.day ?? Infinity, today());
  const setDay = (to: number, isPlaying = false) => {
    const isNow = to >= today() - 0.02;
    setGraphTime(id, {
      day: isNow ? Infinity : Math.max(line.from, to),
      isPlaying: isPlaying && !isNow,
    });
  };
  const slideTo = (to: number) => {
    const from = shownDay();
    glide = isStill ? null : { kind: "turn", from, to, since: performance.now() };
    setDay(isStill ? to : from);
  };

  const move = (time: number, elapsed: number) => {
    const state = timeOf(id);
    if (state?.isPlaying) {
      glide = null;
      if (!line.isReady) return;
      if (state.day === Infinity) {
        setDay(line.from + 0.5, true);
        return;
      }
      const here = Math.floor(state.day) - line.from;
      const next = line.counts.findIndex((count, index) => index >= here && count > 0);
      const empty = (next === -1 ? line.counts.length : next) - here - 1;
      const goal = Math.max(DAYS_PER_S, empty * RUSH);
      speed += (goal - speed) * Math.min(1, elapsed / SPEED_MS);
      setDay(state.day + (elapsed / 1000) * speed, true);
    } else if (glide?.kind === "coast") {
      const { angle, done } = coast(glide.speed, time - glide.since);
      setDay(glide.from + angle);
      if (done || timeOf(id)?.day === Infinity) glide = null;
    } else if (glide) {
      const { from, to, since } = glide;
      const { part, done } = turn(time - since, Math.min(1.6, Math.abs(to - from) / 30));
      setDay(done ? to : from + (to - from) * part);
      if (done) glide = null;
    }
  };
  const tick = (time: number) => {
    frame = 0;
    if (signal.aborted) return;
    move(time, Math.min(64, time - last));
    last = time;
    const day = shownDay();
    const heights = line.counts.map(Math.sqrt);
    const { color, fontFamily } = getComputedStyle(canvas);
    drawRuler(canvas, {
      width: canvas.clientWidth,
      day,
      today: Math.floor(today()),
      hovered,
      // En racine carrée : un jour de mille fichiers n'écrase pas les autres.
      series: { from: line.from, values: heights, high: Math.max(1, ...heights), low: 0 },
      isTotal: false,
      ink: color,
      accent: "#ff3b30",
      fontFamily,
    });
    canvas.ariaValueMin = String(line.from);
    canvas.ariaValueMax = String(Math.floor(today()));
    canvas.ariaValueNow = String(Math.floor(day));
    canvas.ariaValueText = formatDay(day, LONG);
    if ((timeOf(id)?.isPlaying && line.isReady) || glide) wake();
  };
  const wake = () => {
    if (frame === 0) frame = requestAnimationFrame(tick);
  };

  const listen = <K extends keyof HTMLElementEventMap>(
    names: ReadonlyArray<K>,
    act: (event: HTMLElementEventMap[K]) => void,
  ) => {
    for (const name of names) canvas.addEventListener(name, act, { signal, passive: false });
  };
  const dayAt = (event: PointerEvent) =>
    Math.floor(shownDay() + (event.offsetX - canvas.clientWidth / 2) / DAY_PX);
  const hover = (hint: Hint | null) => {
    if (hovered === (hint?.day ?? null)) return;
    hovered = hint?.day ?? null;
    onHint(hint);
    wake();
  };
  listen(["pointerdown"], (event) => {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    glide = null;
    grip = { x: event.clientX, day: shownDay(), isMoving: false, trail: [] };
    hover(null);
  });
  listen(["pointermove"], (event) => {
    if (grip === null) {
      const day = dayAt(event);
      hover(day < line.from || day > today() ? null : { day, x: event.offsetX });
      return;
    }
    const moved = event.clientX - grip.x;
    grip.isMoving ||= Math.abs(moved) > 3;
    if (!grip.isMoving) return;
    grip.trail = [...grip.trail.slice(-11), [event.timeStamp, event.clientX]];
    setDay(grip.day - moved / DAY_PX);
  });
  listen(["pointerup", "pointercancel"], (event) => {
    if (grip === null) return;
    const { isMoving, trail } = grip;
    grip = null;
    if (!isMoving) {
      if (event.type === "pointerup") slideTo(dayAt(event) + 0.999);
      return;
    }
    const recent = trail.filter(([t]) => event.timeStamp - t < 90);
    const [start, end] = [recent[0], recent.at(-1)];
    if (!start || !end || end[0] - start[0] < 8 || isStill) return;
    const pace = -(end[1] - start[1]) / (end[0] - start[0]) / DAY_PX;
    if (Math.abs(pace) > 0.004)
      glide = { kind: "coast", speed: pace, since: performance.now(), from: shownDay() };
    wake();
  });
  listen(["pointerleave"], () => hover(null));
  listen(["wheel"], (event) => {
    event.preventDefault();
    glide = null;
    const by = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    setDay(shownDay() + by / 40);
  });
  listen(["keydown"], (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -30, PageDown: 30 }[event.key];
    if (step !== undefined) {
      glide = null;
      setDay(Math.floor(shownDay()) + step + 0.999);
    } else if (event.key === "Home") slideTo(line.from);
    else if (event.key === "End") slideTo(today());
    else return;
    event.preventDefault();
  });
  const stopResize = observeResize(canvas, wake);
  const stopTime = useGraphTimes.subscribe(wake);
  return {
    wake,
    slideTo,
    setLine: (next: Timeline) => {
      line = next;
      wake();
    },
    dispose: () => {
      stop.abort();
      cancelAnimationFrame(frame);
      stopResize();
      stopTime();
    },
  };
}

export function TimeRuler({ pane, data }: { readonly pane: GraphPane; readonly data: GraphData }) {
  const { id } = pane;
  const time = useGraphTimes((times) => times[id]);
  return time ? <OpenRuler key={id} pane={pane} data={data} time={time} /> : null;
}

function OpenRuler(props: {
  readonly pane: GraphPane;
  readonly data: GraphData;
  readonly time: GraphTime;
}) {
  const { pane, data, time } = props;
  const { id } = pane;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ruler, setRuler] = useState<ReturnType<typeof createRuler> | null>(null);
  const [hint, setHint] = useState<Hint | null>(null);
  const { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places } =
    useGraphView(pane);
  const births = birthsIn(data.files.values(), {
    families,
    hiddenDivisions,
    hiddenExtensions,
    onlyExtensions,
    places,
  });
  const now = Math.floor(today());
  const { from, counts } = readDays(births, now);
  useTheme();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- la règle vit hors de React, le temps qu'elle est ouverte
  useEffect(() => {
    const made = createRuler(canvas.current!, id, setHint);
    setRuler(made);
    return () => made.dispose();
  }, [id]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- donne à la règle les jours à dessiner
  useEffect(
    () => ruler?.setLine({ births, from, counts, isReady: data.isDated }),
    [ruler, births, from, counts, data.isDated],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- le canvas ne suit pas les couleurs du thème : il se redessine
  useEffect(() => ruler?.wake());

  const day = Math.min(time.day, today());
  return (
    <div className="relative shrink-0 pt-2" role="group" aria-label="Timeline">
      <output className="block text-center text-sm font-medium tabular-nums">
        {formatDay(day, LONG)}
        <span className="block text-xs font-normal text-muted-foreground">
          {data.isDated ? filesCount(countUntil(births, time.day)) : "Reading the dates"}
        </span>
      </output>
      <canvas
        ref={canvas}
        tabIndex={0}
        role="slider"
        aria-label="Date"
        className="block w-full cursor-ew-resize touch-none rounded-lg text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        style={{ height: RULER_HEIGHT, maskImage: FADE } as CSSProperties}
      />
      <div className="absolute top-2 right-2 flex items-center gap-1">
        {time.day === Infinity ? null : (
          <Button size="compact" variant="ghost-muted" onClick={() => ruler?.slideTo(today())}>
            Today
          </Button>
        )}
        <FileSurfaceAction label="Hide the timeline" onPress={() => setGraphTime(id, undefined)}>
          <XIcon className="size-3.5" />
        </FileSurfaceAction>
      </div>
      {hint ? (
        <div
          className="dropdown-glass pointer-events-none absolute top-full left-0 z-10 -translate-x-1/2 rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg/10"
          style={{ left: hint.x }}
        >
          <span className="font-medium">
            {formatDay(hint.day, { weekday: "short", month: "short", day: "numeric" })}
          </span>
          <span className="block text-muted-foreground tabular-nums">
            {filesCount(counts[hint.day - from] ?? 0)}
          </span>
        </div>
      ) : null}
    </div>
  );
}
