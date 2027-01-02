// [Atlas] A36 : le globe en mouvement, hors de React : caméra, temps, traits, commandes en direct et gestes. React lit
// `view` pour les textes et les boutons ; ce qui bouge à chaque image s'écrit directement dans la page.
import type { GlobeData } from "@t3tools/contracts/atlas";
import { createStore } from "zustand/vanilla";

import { observeResize } from "../../lib/observeResize";
import {
  type Camera,
  CLOSEST,
  FARTHEST,
  focalOf,
  HOME,
  type Lens,
  rowsOf,
  toGround,
  toScreen,
  turnBy,
  wayTo,
  zoomOf,
} from "./camera";
import { type Cell, cellOf, EDGE, FINENESS, putCell } from "./cells";
import { playOrderSound } from "./orderSound";
import { arrive, ARRIVE_MS, coast, follow, redden, strike, STRIKE_MS, turn } from "./motion";
import {
  type Cluster,
  clusterOrders,
  type DayTotals,
  formatDay,
  formatMeasure,
  formatMoney,
  freshness,
  highest,
  localDay,
  type Measure,
  MEASURES,
  type Placed,
  placeOrders,
  readDays,
  readSeries,
  remaining,
  strength,
  sumsAt,
} from "./orders";
import { createPainter, EMPTY, RED, type Rgb } from "./painter";
import { DAY_PX, drawRuler, RULER_HEIGHT } from "./ruler";
import {
  cross,
  EARTH_KM,
  mix,
  RAD,
  regionAt,
  scale,
  toDegrees,
  unit,
  type Vec,
  type World,
} from "./world";

export interface GlobeOptions {
  readonly hiddenShops: ReadonlyArray<string>;
  readonly measure: Measure;
  readonly isTotal: boolean;
  readonly isSpinning: boolean;
  /** Une commande en direct sonne. */
  readonly isSoundOn: boolean;
  /** Les barres redescendent en `fadeDays` jours ; sinon elles restent, et celles d'un même lieu s'additionnent. */
  readonly isFading: boolean;
  readonly fadeDays: number;
  /** La hauteur d'une commande quand les barres restent, de 1 à `HIGHEST_BAR`. */
  readonly barHeight: number;
}
export const HIGHEST_BAR = 20;
export interface GlobeHint {
  readonly title: string;
  readonly lines: ReadonlyArray<string>;
  /** Ce qu'un clic fera. */
  readonly action: string | null;
  readonly x: number;
  readonly y: number;
  readonly isLeft: boolean;
  readonly isAbove: boolean;
}
export interface GlobeView {
  readonly day: number;
  readonly firstDay: number;
  readonly today: number;
  readonly isLive: boolean;
  readonly isPlaying: boolean;
  readonly detail: number;
  readonly isAuto: boolean;
  /** Boutiques affichées seulement. */
  readonly days: ReadonlyArray<DayTotals>;
  /** L'échelle des couleurs : la zone la plus forte, et son dégradé. */
  readonly most: { readonly count: number; readonly name: string; readonly colors: string };
  readonly hint: GlobeHint | null;
  /** La zone survolée, en part de la plus forte. */
  readonly share: number | null;
  /** La dernière commande arrivée. */
  readonly news: { readonly place: string; readonly shop: string; readonly value: number } | null;
}

/** Pays, régions, puis un cran par finesse d'hexagones. */
export const DETAILS = FINENESS.length + 2;
const cellsAt = (detail: number) => FINENESS[detail - 2] ?? null;
export function detailName(detail: number) {
  const cells = cellsAt(detail);
  if (cells === null) return detail === 0 ? "Countries" : "Regions";
  return `Hexagons ${Math.round(((EDGE / cells) * EARTH_KM) / 10) * 10} km`;
}

/** Place prise par la règle du temps en haut et par la barre en bas. */
const TOP = 172;
const BOTTOM = 52;
/** De chaque côté au moins, pour l'échelle des couleurs. */
const SIDE = 56;
/** Le petit globe, en part de son carré : autour, la place des barres et de la lueur. */
const MINI_RADIUS = 0.38;
/** Plus haut, ses barres seraient coupées au bord. */
const MINI_CEILING = 0.36;
export const FULL_DATE: Intl.DateTimeFormatOptions = {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
};
const PINK: Rgb = [0.95, 0.56, 0.68];
const WHITE: Rgb = [1, 1, 1];
/** Le cœur du faisceau, presque blanc. */
const GLOW: Rgb = [1, 0.9, 0.886];
/** Le faisceau du jour même monte plus haut que la barre qui le remplacera le lendemain. */
const BEAM = 1.75;
/** La longueur d'une branche de la croix d'une commande finie, en pixels. */
const CROSS = 2.9;
const SPIN_MS = 180_000;
const SPIN_FRAME_MS = 44;
/** Le petit globe avance de 0,4 pixel en ce temps : plus d'images ne se verraient pas, et il tourne toute la journée. */
const MINI_SPIN_FRAME_MS = 100;
const PLAY_DAYS_PER_S = 8;
const REGROUP_MS = 260;
const GROUP_KM = 200;
/** Une case se montre toute seule à partir de cette largeur, en pixels. */
const CELL_PX = 40;
/** Une unité de `barHeight`, en rayons de la Terre. */
const BAR_UNIT = 0.003;
/** Un appui qui bouge moins est un clic. */
const CLICK_PX = 4;
/** L'étiquette de la dernière commande, sauf si une autre arrive avant. */
const NEWS_MS = 180_000;
/** Commandes arrivées ensemble : les dernières seulement, une par une, à cet écart. */
const NEXT_MS = 5200;
const NEWS_AT_ONCE = 5;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const now = () => localDay(Date.now());
const inked = (color: Rgb, alpha: number) => [...scale(color, alpha), alpha];
const plural = (count: number) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? "order" : "orders"}`;

interface Trail {
  readonly t: number;
  readonly x: number;
  readonly y: number;
}
/** La vitesse du doigt au lâcher, en pixels par milliseconde. */
function speedOf(trail: ReadonlyArray<Trail>, t: number) {
  const recent = trail.filter((point) => t - point.t < 90);
  const [from, to] = [recent[0], recent.at(-1)];
  if (!from || !to || to.t - from.t < 8) return { x: 0, y: 0 };
  return { x: (to.x - from.x) / (to.t - from.t), y: (to.y - from.y) / (to.t - from.t) };
}
interface Theme {
  readonly css: string;
  readonly ink: Rgb;
  /** La couleur des zones. */
  readonly fill: Rgb;
  readonly isDark: boolean;
}
interface Spike extends Cluster {
  /** Pendant un regroupement : d'où vient le trait. */
  from: { readonly p: Vec; readonly height: number } | null;
  readonly since: number;
  height: number;
  /** Jusqu'où il se dessine : sa hauteur, ou celle de son faisceau. */
  top: number;
  at: Vec;
  /** Les commandes déjà passées à la date affichée. */
  count: number;
}
/** La commande visée par le curseur, et sa part de la barre : de 0, au sol, à 1. */
interface Aim {
  readonly order: Placed;
  readonly from: number;
  readonly to: number;
}

export type GlobeEngine = NonNullable<ReturnType<typeof createEngine>>;

/** Null si la carte graphique ne sait pas faire. `onRestored` : elle a redémarré, il faut un moteur neuf. */
export function createEngine(
  world: World,
  elements: {
    /** Tout le panneau. */
    readonly box: HTMLElement;
    /** Là où le globe se dessine. */
    readonly stage: HTMLElement;
    readonly ruler: HTMLCanvasElement;
    readonly news: HTMLElement;
  },
  onRestored: () => void,
  onOpen: (url: string) => void,
  /** Le petit globe de la barre des sessions : il tourne sous la main, rien d'autre. */
  isMini = false,
) {
  /** Ce qui se mesure en pixels s'affine avec lui. */
  const thin = isMini ? 0.6 : 1;
  const { box, stage, ruler, news } = elements;
  const canvas = document.createElement("canvas");
  canvas.className = "absolute inset-0 size-full cursor-grab touch-none";
  canvas.setAttribute(
    "aria-label",
    isMini
      ? "Globe of orders: drag to turn it"
      : "Globe of orders: drag to turn it, scroll to zoom",
  );
  const painter = createPainter(canvas, world);
  if (painter === null) return null;
  stage.append(canvas);

  const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const stop = new AbortController();
  const { signal } = stop;
  const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const readColor = (css: string): Rgb => {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = css;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    return [r! / 255, g! / 255, b! / 255];
  };

  let options: GlobeOptions | null = null;
  let camera = HOME;
  let altGoal = HOME.alt;
  let day = now();
  let isLive = true;
  let isPlaying = false;
  let isAuto = true;
  let detail = 0;
  let opened: number | null = isStill ? -ARRIVE_MS : null;
  let size = { width: 0, height: 0 };
  let theme: Theme | null = null;

  let last: GlobeData | null = null;
  const known = new Map<string, Placed | null>();
  let allOrders: ReadonlyArray<Placed> = [];
  /** Arrivées, pas encore montrées. */
  let waiting: ReadonlyArray<Placed> = [];
  /** Son déjà joué, fenêtre cachée : le globe ne se dessine qu'à son retour. */
  const heard = new WeakSet<Placed>();
  /** Celles des boutiques affichées. */
  let orders: ReadonlyArray<Placed> = [];
  let days: ReadonlyArray<DayTotals> = [];
  let firstDay = Math.floor(now()) - 30;
  let change = 0;

  let spikes: Spike[] = [];
  let spikesKey = "";
  let highestSum = 1;
  let zones = new Map<string | number, number>();
  let zonesKey = "";
  let series = readSeries([], "revenue", true, 0, 0);
  let seriesKey = "";
  let rulerKey = "";
  let marks = new Float32Array();
  let marksKey = "";
  let [shownClear, shownUi] = [NaN, NaN];
  const strikes = new Map<Placed, number>();
  let arrival: { readonly order: Placed; readonly since: number } | null = null;
  let glide:
    | { kind: "coast"; speed: number; since: number; done: number; lon: number; lat: number }
    | { kind: "turn"; from: Camera; way: ReturnType<typeof wayTo>; since: number }
    | null = null;
  let dayGlide:
    | { kind: "coast"; speed: number; since: number; from: number }
    | { kind: "turn"; from: number; to: number; since: number }
    | null = null;
  let held: { x: number; y: number; moved: number; trail: Trail[] } | null = null;
  let aim: Aim | null = null;
  let grip: { x: number; day: number; isMoving: boolean; trail: Trail[] } | null = null;
  /** Le curseur, quand il est sur le globe. */
  let pointer: { readonly x: number; readonly y: number } | null = null;
  let isShown = true;
  let hoveredDay: number | null = null;
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastFrame = 0;

  const view = createStore<GlobeView>(() => ({
    day: Math.floor(day),
    firstDay,
    today: Math.floor(day),
    isLive,
    isPlaying,
    detail,
    isAuto,
    days,
    most: { count: 0, name: "", colors: "" },
    hint: null,
    share: null,
    news: null,
  }));
  const publish = () => {
    const next = {
      day: Math.floor(day),
      firstDay,
      today: Math.floor(now()),
      isLive,
      isPlaying,
      detail,
      isAuto,
      days,
    };
    const shown = view.getState();
    if (Object.entries(next).every(([name, value]) => shown[name as keyof typeof next] === value))
      return;
    view.setState(next);
    ruler.ariaValueMin = String(firstDay);
    ruler.ariaValueMax = String(next.today);
    ruler.ariaValueNow = String(next.day);
    ruler.ariaValueText = formatDay(day, FULL_DATE);
  };
  /** Le curseur vise une commande qu'un clic ouvrirait, ou plus aucune. */
  const setAim = (next: Aim | null) => {
    if (next?.order === aim?.order) return;
    aim = next;
    if (held === null) canvas.style.cursor = aim === null ? "" : "pointer";
    wake();
  };
  const clearHint = () => {
    setAim(null);
    const { hint, share } = view.getState();
    if (hint !== null || share !== null) view.setState({ hint: null, share: null });
  };
  const showHint = (
    title: string,
    lines: ReadonlyArray<string>,
    x: number,
    y: number,
    { share = null, action = null }: { share?: number | null; action?: string | null } = {},
  ) => {
    const [isLeft, isAbove] = [x > size.width / 2, y > size.height * 0.7];
    view.setState({ share, hint: { title, lines, action, x, y, isLeft, isAbove } });
  };

  const wake = () => {
    if (frame === 0) frame = requestAnimationFrame(tick);
  };
  const radius = () => {
    const { width, height } = size;
    if (isMini) return Math.min(width, height) * MINI_RADIUS;
    return Math.max(80, Math.min(width * 0.41, width / 2 - SIDE, (height - TOP - BOTTOM) * 0.44));
  };
  const lens = (grow = 1): Lens => ({
    ...size,
    focal: focalOf(radius()) * grow,
    shift: isMini ? 0 : (TOP - BOTTOM) / 2,
  });
  const regionName = (order: Placed) => world.regions[order.region]!.name;
  const countryName = (region: number) => world.countries[world.regions[region]!.country]![1];
  /** Le pays sans son outre-mer, ou le territoire d'outre-mer. */
  const landName = (region: number) => world.countries[world.regions[region]!.land]![1];

  const readTheme = () => {
    const { color } = getComputedStyle(box);
    if (color === theme?.css) return theme;
    const ink = readColor(color);
    const isDark = ink[0] + ink[1] + ink[2] > 1.5;
    theme = { css: color, ink, isDark, fill: readColor(isDark ? "#3b82f6" : "#2563eb") };
    return theme;
  };

  const goLive = () => {
    day = now();
    isLive = true;
    isPlaying = false;
    dayGlide = null;
  };
  const setDay = (to: number) => {
    day = clamp(to, firstDay, now());
    isLive = day >= now() - 0.02;
    isPlaying = false;
  };
  const slideTo = (to: number) => {
    dayGlide = null;
    if (isStill) return setDay(to);
    isPlaying = false;
    isLive = false;
    dayGlide = {
      kind: "turn",
      from: day,
      to: clamp(to, firstDay, now()),
      since: performance.now(),
    };
  };
  const look = (to: Pick<Camera, "lon" | "lat">) => {
    const way = wayTo(camera, to);
    if (isStill) camera = turnBy(camera, way.dlon, way.dlat);
    else glide = { kind: "turn", from: camera, way, since: performance.now() };
  };
  const skipIntro = () => {
    if (opened !== null && lastFrame - opened < ARRIVE_MS) opened = lastFrame - ARRIVE_MS;
  };

  /** Ce que les boutiques affichées ont comme commandes et comme totaux. */
  const select = () => {
    const isOn = ({ shop }: { readonly shop: string }) => !options?.hiddenShops.includes(shop);
    orders = allOrders.filter((order) => isOn(order) && !waiting.includes(order));
    days = readDays(last?.days ?? []).filter(isOn);
    const first = Math.min(allOrders[0]?.day ?? Infinity, ...(last?.days ?? []).map(startOf));
    firstDay = Number.isFinite(first) ? Math.floor(first) - 1 : Math.floor(now()) - 30;
    change += 1;
  };
  const startOf = (entry: GlobeData["days"][number]) => readDays([entry])[0]!.day;

  const isFresh = (t: number) => arrival !== null && t - arrival.since < NEXT_MS;
  /** La commande suivante : le globe se tourne vers elle s'il est au repos, puis elle frappe. */
  const announce = (t: number) => {
    if (waiting.length === 0) return;
    if (!isLive || isPlaying) {
      waiting = [];
      select();
      return;
    }
    if (isFresh(t) || held !== null || glide !== null || t - (opened ?? t) < ARRIVE_MS) return;
    const [order, ...others] = waiting as [Placed, ...Placed[]];
    // De face, un trait n'est qu'un point : le globe place la commande un peu de côté, et l'Atlantique de l'autre.
    const front = rowsOf(camera)[2].reduce((sum, value, axis) => sum + value * order.p[axis]!, 0);
    const isSeen = front > 0.45 && front < 0.93;
    const [lon, lat] = toDegrees(order.p);
    const side = Math.sign(wayTo({ ...HOME, lon }, HOME).dlon) || 1;
    const goal = { lon: lon + 34 * side, lat: clamp(lat - 16, -50, 50) };
    if (!isSeen && zoomOf(camera) < 1.2 && wayTo(camera, goal).angle > 0.01) return look(goal);
    waiting = others;
    select();
    if (options?.hiddenShops.includes(order.shop)) return;
    if (!heard.has(order) && options?.isSoundOn) playOrderSound();
    strikes.set(order, t);
    arrival = { order, since: t };
    view.setState({
      news: {
        place: `${regionName(order)}, ${countryName(order.region)}`,
        shop: last?.shops.find(({ id }) => id === order.shop)?.label ?? "",
        value: order.value,
      },
    });
  };

  const autoDetail = () => {
    const zoom = zoomOf(camera);
    if (zoom < 1.7) return 0;
    // Les régions, tant qu'aucune case n'est assez large.
    const wanted = (EDGE * lens().focal) / (camera.alt * CELL_PX);
    return 2 + FINENESS.findLastIndex((cells) => cells <= wanted);
  };

  /** Colore les zones : combien de commandes depuis le début, jusqu'à la date affichée. */
  const tint = ({ ink, fill, css }: Theme) => {
    const passed = orders.findLastIndex((order) => order.day <= day) + 1;
    const key = [change, passed, detail, css].join();
    if (key === zonesKey) return false;
    zonesKey = key;
    const cells = cellsAt(detail);
    const found = new Map<
      string | number,
      { count: number; readonly name: string; readonly cell: Cell | null }
    >();
    for (const order of orders.slice(0, passed)) {
      const { land } = world.regions[order.region]!;
      const cell = cells === null ? null : cellOf(order.p, cells);
      const id = cell?.id ?? (detail === 0 ? land : order.region);
      const zone = found.get(id) ?? {
        count: 0,
        name: detail === 0 ? landName(order.region) : regionName(order),
        cell,
      };
      zone.count += 1;
      found.set(id, zone);
    }
    let most = { count: 0, name: "" };
    for (const zone of found.values()) if (zone.count > most.count) most = zone;
    zones = new Map([...found].map(([id, { count }]) => [id, count]));

    const colorOf = (part: number): [color: Rgb, alpha: number] =>
      part === 0 ? [ink, EMPTY] : [fill, part * 0.92];
    const bytes = (count: number) =>
      inked(...colorOf(strength(count, most.count))).map((value) => Math.round(value * 255));
    if (cells === null) {
      world.regions.forEach(({ land }, region) =>
        painter.zones.data.set(bytes(zones.get(detail === 0 ? land : region) ?? 0), region * 4),
      );
      painter.upload(painter.zones);
    } else {
      const { data } = painter.cells;
      data.fill(0);
      for (const { count, cell } of found.values())
        if (cell !== null)
          putCell(data, cell, new Uint32Array(new Uint8Array(bytes(count)).buffer)[0]!);
      painter.upload(painter.cells);
    }
    const cssOf = (part: number) => {
      const [color, alpha] = colorOf(part);
      return `rgb(${color.map((value) => Math.round(value * 255)).join(" ")} / ${alpha})`;
    };
    const steps = [0.002, 0.05, 0.12, 0.25, 0.4, 0.6, 0.8, 1].map(
      (at) => `${cssOf(strength(at, 1))} ${at * 100}%`,
    );
    const colors = `linear-gradient(to top, ${cssOf(0)} 0%, ${steps.join(", ")})`;
    view.setState({ most: { count: most.count, name: most.name, colors } });
    return true;
  };

  /** Combien de jours une barre met à redescendre. */
  const life = () => (options?.isFading === false ? Infinity : (options?.fadeDays ?? 30));
  /** De loin, les commandes d'un pays à moins de 200 km partagent un trait ; de plus en plus près, elles se séparent. */
  const regroup = (t: number) => {
    const step = Math.round(2 * Math.log2(zoomOf(camera)));
    const key = [change, step, life()].join();
    if (key === spikesKey) return;
    spikesKey = key;
    const before = new Map(spikes.flatMap((spike) => spike.orders.map((o) => [o.key, spike])));
    const clusters = clusterOrders(world, orders, GROUP_KM / 2 ** (step / 2));
    highestSum = life() === Infinity ? 1 : highest(clusters, life());
    spikes = clusters.map((cluster): Spike => {
      const old = before.get(cluster.orders[0]!.key);
      const from = old ? { p: old.at, height: old.height } : null;
      return {
        ...cluster,
        from,
        since: t,
        height: old?.height ?? 0,
        top: 0,
        at: cluster.p,
        count: 0,
      };
    });
  };

  const buildMarks = (t: number, grow: number, ink: Rgb) => {
    const marks: number[] = [];
    const line = (a: Vec, b: Vec, from: number[], to: number[], width: number, end = width) =>
      marks.push(...a, ...b, ...from, ...to, width * thin, end * thin);
    const shrink = Math.min(1.1, camera.alt / HOME.alt) ** 0.9;
    const lasts = life();
    /** Au-delà, un trait passerait derrière la caméra. */
    const ceiling = isMini ? MINI_CEILING : 0.8 * camera.alt;
    /** Sans baisse, chaque commande a sa hauteur. */
    const heightOf = (sum: number) =>
      lasts === Infinity
        ? Math.min(ceiling, sum * shrink * BAR_UNIT * (options?.barHeight ?? 1))
        : 0.4 * shrink * (sum / highestSum) ** 0.65;
    const pixel = (camera.alt / lens().focal) * thin;
    /** Le sol autour d'un lieu : tant de pixels vers l'est, tant vers le nord. */
    const groundAt = (p: Vec) => {
      const east = unit(cross([0, 1, 0], p));
      const north = cross(p, east);
      return (x: number, y: number) => {
        const on = (axis: 0 | 1 | 2) => p[axis] + (east[axis] * x + north[axis] * y) * pixel;
        return scale(unit([on(0), on(1), on(2)]), 1.0016);
      };
    };
    for (const spike of spikes) {
      let [sum, heat, newest] = [0, 0, 0];
      spike.count = 0;
      for (const order of spike.orders) {
        if (order.day > day) break;
        const since = strikes.get(order);
        const hit = since === undefined ? null : strike(t - since);
        spike.count += 1;
        newest = order.day;
        sum += remaining(day - order.day, lasts) * (hit?.height ?? 1);
        heat = Math.max(heat, hit?.heat ?? 0);
      }
      if (spike.count === 0) {
        spike.height = spike.top = 0;
        continue;
      }
      const goal = heightOf(sum) * grow;
      const part = clamp((t - spike.since) / REGROUP_MS, 0, 1);
      if (part === 1 || isStill) spike.from = null;
      const ease = 1 - (1 - part) ** 3;
      const { from } = spike;
      spike.at = from ? unit(mix(from.p, spike.p, ease)) : spike.p;
      spike.height = from ? from.height + (goal - from.height) * ease : goal;
      const color = mix(mix(PINK, RED, freshness(day - newest, lasts)), WHITE, heat * 0.6);
      const base = scale(spike.at, 1.0015);
      if (sum > 0) {
        const dot = inked(color, 0.95 * grow);
        line(base, base, dot, dot, 4.2);
      } else {
        // Le trait a fini de descendre : une croix à plat sur le sol, orientée au nord.
        const [at, red] = [groundAt(spike.at), inked(RED, 0.95 * grow)];
        // Trois traits fins côte à côte : l'épaisseur aussi est couchée, un trait large ferait face à l'écran.
        for (const side of [-0.6, 0, 0.6]) {
          line(at(-CROSS, side), at(CROSS, side), red, red, 1.1);
          line(at(side, -CROSS), at(side, CROSS), red, red, 1.1);
        }
      }
      // En lecture, un jour passe trop vite : le faisceau ne ferait que clignoter.
      const isToday = Math.floor(newest) === Math.floor(day) && !isPlaying;
      spike.top = isToday ? Math.min(ceiling, spike.height * BEAM) : spike.height;
      const upTo = (part: number) => scale(spike.at, 1 + spike.top * part);
      if (isToday) {
        line(base, upTo(1), inked(RED, 0.8 * grow), inked(RED, 0), 5, 18);
        line(base, upTo(0.8), inked(GLOW, grow), inked(RED, 0), 1.8);
      } else if (spike.height > 1e-4) line(base, upTo(1), inked(color, 0.55), inked(color, 1), 2.2);
      if (aim !== null && spike.orders.includes(aim.order)) {
        // Ce qu'un clic ouvrira : sa part de la barre, ou son point, s'allume.
        const [low, high] = [aim.from, aim.to].map((part) =>
          scale(spike.at, 1.0015 + spike.height * part),
        ) as [Vec, Vec];
        const [halo, core] = [inked(RED, 0.45), inked(ink, 1)];
        line(low, high, halo, halo, 12);
        line(low, high, core, core, 4.5);
      }
    }
    for (const [order, since] of strikes) {
      const { dot, rings } = strike(t - since);
      const { p } = order;
      const base = scale(p, 1.0016);
      const flash = inked(RED, dot);
      line(base, base, flash, flash, 9);
      const ground = groundAt(p);
      for (const { radius: part, alpha } of rings) {
        const color = inked(RED, alpha);
        const reach = part * 30;
        const at = (step: number) => {
          const angle = (step / 40) * 2 * Math.PI;
          return ground(Math.cos(angle) * reach, Math.sin(angle) * reach);
        };
        for (let step = 0; step < 40; step += 1) line(at(step), at(step + 1), color, color, 1.6);
      }
    }
    return new Float32Array(marks);
  };
  /** Pendant que le globe tourne, ses traits ne changent pas : ils ne se refont qu'au besoin. */
  const marksAt = (t: number, grow: number, { css, ink }: Theme) => {
    const isMoving = grow < 1 || strikes.size > 0 || spikes.some(({ from }) => from !== null);
    const kept = [
      spikesKey,
      camera.alt,
      lens().focal,
      day.toFixed(3),
      css,
      options?.barHeight,
      aim?.order.key,
      isPlaying,
    ];
    const key = isMoving ? "" : kept.join();
    if (isMoving || key !== marksKey) marks = buildMarks(t, grow, ink);
    marksKey = key;
    return marks;
  };

  const waveAt = (t: number) => {
    if (arrival === null || isStill || !isLive) return null;
    const red = redden(t - arrival.since);
    return red && { from: arrival.order.p, ...red };
  };

  const placeNews = (t: number) => {
    if (arrival === null) return;
    const { order, since } = arrival;
    if (t - since > NEWS_MS) {
      arrival = null;
      news.style.opacity = "";
      return;
    }
    const spike = spikes.find((entry) => entry.orders.some(({ key }) => key === order.key));
    // À une date passée, ou sa boutique cachée.
    if (!spike || !isLive) {
      news.style.opacity = "";
      return;
    }
    news.style.opacity = "1";
    // Sous le petit globe, l'étiquette a sa place fixe.
    if (isMini) return;
    const at = toScreen(camera, lens(), scale(spike.at, 1 + spike.height));
    const { offsetWidth, offsetHeight } = news;
    // Caché derrière la Terre, le lieu se lit quand même, sous la règle.
    const x = at.isFront ? at.x + 12 : (size.width - offsetWidth) / 2;
    const y = at.isFront ? at.y - offsetHeight - 6 : TOP + 8;
    news.style.transform = `translate(${clamp(x, 4, size.width - offsetWidth - 4)}px, ${clamp(y, 4, size.height - 80)}px)`;
  };

  const paintRuler = (ink: Rgb) => {
    const { measure = "revenue", isTotal = true } = options ?? {};
    const today = Math.floor(now());
    const wanted = [change, measure, isTotal, today].join();
    if (wanted !== seriesKey) {
      seriesKey = wanted;
      series = readSeries(days, measure, isTotal, firstDay, today);
    }
    const key = [wanted, day.toFixed(3), hoveredDay, size.width, theme?.css].join();
    if (key === rulerKey) return;
    rulerKey = key;
    drawRuler(ruler, {
      width: size.width,
      day,
      today,
      hovered: hoveredDay,
      series,
      isTotal,
      ink: `rgb(${ink.map((value) => Math.round(value * 255)).join(" ")})`,
      accent: "#ff3b30",
      fontFamily: getComputedStyle(ruler).fontFamily,
    });
  };

  /** Le temps avance : lecture, élan de la règle, ou direct. */
  const moveDay = (t: number, elapsed: number) => {
    const before = day;
    if (isPlaying) {
      day += (elapsed / 1000) * PLAY_DAYS_PER_S;
      if (day >= now()) goLive();
    } else if (dayGlide?.kind === "coast") {
      const { angle, done } = coast(dayGlide.speed, t - dayGlide.since);
      setDay(dayGlide.from + angle);
      if (done || isLive) dayGlide = null;
    } else if (dayGlide) {
      const { from, to, since } = dayGlide;
      const { part, done } = turn(t - since, Math.min(1.6, Math.abs(to - from) / 30));
      day = from + (to - from) * part;
      if (done) {
        dayGlide = null;
        setDay(to);
      }
    } else if (isLive) day = now();
    for (const [order, since] of strikes)
      if (t - since >= STRIKE_MS || order.day > day) strikes.delete(order);
    // Les commandes que la date vient de franchir frappent, sauf après un grand saut.
    if (day > before && day - before < 4)
      for (const order of orders)
        if (order.day > before && order.day <= day && !strikes.has(order)) strikes.set(order, t);
  };
  const moveCamera = (t: number, elapsed: number) => {
    if (glide?.kind === "turn") {
      const { part, done } = turn(t - glide.since, glide.way.angle);
      const { alt } = camera;
      camera = { ...turnBy(glide.from, glide.way.dlon * part, glide.way.dlat * part), alt };
      if (done) glide = null;
    } else if (glide) {
      const { angle, done } = coast(glide.speed, t - glide.since);
      const step = angle - glide.done;
      glide.done = angle;
      camera = turnBy(camera, glide.lon * step, glide.lat * step);
      if (done) glide = null;
    }
    camera = { ...camera, alt: isStill ? altGoal : follow(camera.alt, altGoal, elapsed) };
    const isTurning =
      options?.isSpinning === true &&
      !held &&
      !glide &&
      pointer === null &&
      waveAt(t) === null &&
      zoomOf(camera) < 1.6 &&
      !isStill &&
      document.hasFocus();
    if (isTurning) camera = turnBy(camera, (elapsed / SPIN_MS) * 360, 0);
    return isTurning;
  };

  function tick(t: number) {
    frame = 0;
    clearTimeout(timer);
    if (size.width === 0 || signal.aborted) return;
    const elapsed = clamp(t - lastFrame, 0, isMini ? 160 : 64);
    lastFrame = t;
    opened ??= t;
    const intro = arrive(t - opened);
    const colors = readTheme();
    const { ink, isDark } = colors;
    announce(t);
    moveDay(t, elapsed);
    const isTurning = moveCamera(t, elapsed);
    if (isAuto) detail = autoDetail();
    regroup(t);
    const isTinted = tint(colors);

    const zoom = zoomOf(camera);
    const cells = cellsAt(detail);
    const near = clamp((zoom - 1) / 2.2, 0, 1);
    /** 0 de loin, 1 de près : la carte passe sous la règle du temps et l'échelle des couleurs. */
    const clear = clamp((zoom - 1.15) * 4, 0, 1);
    const rows = rowsOf(camera);
    const { focal, shift } = lens(intro.scale);
    const wave = waveAt(t);
    painter!.draw({
      ...size,
      rotation: ([0, 1, 2] as const).flatMap((axis) => rows.map((row) => row[axis])),
      distance: camera.alt + 1,
      focal,
      shift,
      light: intro.light,
      ink,
      cells,
      isNear: zoom > 1.7,
      borders: [
        [1.35 * thin, isDark ? 0.92 : 0.8],
        [thin, isDark ? 0.55 : 0.5],
        [0.8 * thin, cells !== null ? 0.14 : detail === 1 ? 0.3 : 0.08 + 0.16 * near],
      ],
      marks: marksAt(t, intro.spikes, colors),
      fade: isMini ? [-2, -1] : [90 + clear * 75, 215 + clear * 55],
      wave,
      isMini,
    });
    if (clear !== shownClear) box.style.setProperty("--globe-near", String((shownClear = clear)));
    if (intro.ui !== shownUi) box.style.setProperty("--globe-ui", String((shownUi = intro.ui)));
    if (isTinted && pointer !== null && view.getState().hint !== null) hover(pointer);
    placeNews(t);
    paintRuler(ink);
    publish();

    const isBusy =
      t - opened < ARRIVE_MS ||
      isPlaying ||
      dayGlide !== null ||
      glide !== null ||
      strikes.size > 0 ||
      isFresh(t) ||
      waiting.length > 0 ||
      camera.alt !== altGoal ||
      spikes.some(({ from }) => from !== null);
    if (isBusy) wake();
    else if ((isTurning || wave !== null) && isShown)
      timer = setTimeout(wake, isMini && wave === null ? MINI_SPIN_FRAME_MS : SPIN_FRAME_MS);
    else if (arrival !== null)
      timer = setTimeout(wake, Math.min(30_000, arrival.since + NEWS_MS - t + 1));
    else if (isLive) timer = setTimeout(wake, 30_000);
  }

  /** Les commandes d'une barre s'empilent, la plus ancienne en bas : celle qui est à cette hauteur. */
  const aimAt = ({ height }: Spike, seen: ReadonlyArray<Placed>, reached: number) => {
    const parts = seen.map((order) => remaining(day - order.day, life()));
    const sum = parts.reduce((total, part) => total + part, 0);
    let [order, from, to] = [seen.at(-1)!, 0, 0];
    if (height > 1e-4 && sum > 0)
      for (const [index, part] of parts.entries()) {
        if (part === 0) continue;
        [order, from, to] = [seen[index]!, to, to + part / sum];
        if (to >= reached) break;
      }
    setAim(order.url === null ? null : { order, from, to });
    return order;
  };
  const hover = ({ x, y }: { readonly x: number; readonly y: number }) => {
    let nearest: Spike | null = null;
    let gap = 9;
    /** À quelle hauteur de la barre est le curseur, de 0 à 1. */
    let reached = 0;
    for (const spike of spikes) {
      if (spike.count === 0) continue;
      const foot = toScreen(camera, lens(), spike.at);
      if (!foot.isFront) continue;
      const tip = toScreen(camera, lens(), scale(spike.at, 1 + spike.top));
      const [dx, dy] = [tip.x - foot.x, tip.y - foot.y];
      const along = ((x - foot.x) * dx + (y - foot.y) * dy) / (dx * dx + dy * dy || 1);
      const part = clamp(along, 0, 1);
      const distance = Math.hypot(foot.x + part * dx - x, foot.y + part * dy - y);
      if (distance < gap)
        [nearest, gap, reached] = [spike, distance, (part * spike.top) / (spike.height || 1)];
    }
    if (nearest) {
      const seen = nearest.orders.slice(0, nearest.count);
      const order = aimAt(nearest, seen, reached);
      // Les plus fournies d'abord : un groupe peut être à cheval sur plusieurs régions, jamais sur deux pays.
      const counts = new Map<string, number>();
      for (const one of seen) counts.set(regionName(one), (counts.get(regionName(one)) ?? 0) + 1);
      const places = [...counts].toSorted((a, b) => b[1] - a[1]).map(([name]) => name);
      const others = places.length > 2 ? ` +${places.length - 2}` : "";
      const labelOf = ({ day: at, value }: Placed) =>
        `${formatDay(at, { month: "short", day: "numeric" })}, ${formatMoney(value)}`;
      const isAlone = seen.length === 1;
      showHint(
        places.slice(0, 2).join(", ") + others,
        [
          countryName(order.region),
          isAlone ? labelOf(order) : `${plural(seen.length)}, last ${labelOf(seen.at(-1)!)}`,
        ],
        x,
        y,
        order.url === null
          ? {}
          : { action: isAlone ? "Open on Etsy" : `Open on Etsy: ${labelOf(order)}` },
      );
      return;
    }
    setAim(null);
    const ground = toGround(camera, lens(), x, y);
    const region = ground === null ? -1 : regionAt(world, toDegrees(ground));
    if (ground === null || region < 0) return clearHint();
    const { land, name } = world.regions[region]!;
    const cells = cellsAt(detail);
    const zone = cells === null ? (detail === 0 ? land : region) : cellOf(ground, cells).id;
    const count = zones.get(zone) ?? 0;
    const lines = detail === 0 ? [plural(count)] : [countryName(region), plural(count)];
    showHint(detail === 0 ? landName(region) : name, lines, x, y, {
      share: count / (view.getState().most.count || 1),
    });
  };

  const listen = <K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    names: ReadonlyArray<K>,
    act: (event: HTMLElementEventMap[K]) => void,
  ) => {
    for (const name of names) target.addEventListener(name, act, { signal, passive: false });
  };
  const follows = (trail: Trail[], event: PointerEvent) => {
    trail.push({ t: event.timeStamp, x: event.clientX, y: event.clientY });
    if (trail.length > 12) trail.shift();
  };
  /** Degrés par pixel au centre du globe ; plus de longitude près des pôles. */
  const degreesPerPixel = () => camera.alt / lens().focal / RAD;
  const stretch = () => Math.max(0.2, Math.cos(camera.lat * RAD));

  listen(canvas, ["pointerdown"], (event) => {
    if (event.button !== 0) return;
    skipIntro();
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = "grabbing";
    held = { x: event.clientX, y: event.clientY, moved: 0, trail: [] };
    glide = null;
    wake();
  });
  listen(canvas, ["pointermove"], (event) => {
    pointer = { x: event.offsetX, y: event.offsetY };
    if (held === null) {
      if (!isMini) hover(pointer);
      return;
    }
    held.moved += Math.hypot(event.clientX - held.x, event.clientY - held.y);
    if (held.moved > CLICK_PX) clearHint();
    const step = degreesPerPixel();
    camera = turnBy(
      camera,
      (-(event.clientX - held.x) * step) / stretch(),
      (event.clientY - held.y) * step,
    );
    held.x = event.clientX;
    held.y = event.clientY;
    follows(held.trail, event);
    wake();
  });
  listen(canvas, ["pointerup", "pointercancel"], (event) => {
    if (held === null) return;
    const { x, y } = speedOf(held.trail, event.timeStamp);
    const url = event.type === "pointerup" && held.moved <= CLICK_PX ? aim?.order.url : null;
    const step = degreesPerPixel();
    const speed = Math.hypot(x, y) * step;
    held = null;
    canvas.style.cursor = aim === null ? "" : "pointer";
    if (url) onOpen(url);
    if (speed > 0.004 && !isStill)
      glide = {
        kind: "coast",
        speed,
        since: performance.now(),
        done: 0,
        lon: (-x * step) / speed / stretch(),
        lat: (y * step) / speed,
      };
    wake();
  });
  listen(canvas, ["pointerleave"], () => {
    pointer = null;
    clearHint();
    wake();
  });
  listen(canvas, ["wheel"], (event) => {
    if (isMini) return;
    event.preventDefault();
    skipIntro();
    // Un pincement du pavé tactile arrive comme une molette avec Ctrl, dix fois plus petite.
    const by = clamp(event.deltaY * (event.ctrlKey ? 5 : 1), -120, 120);
    altGoal = clamp(altGoal * Math.exp(by * 0.0022), CLOSEST, FARTHEST);
    clearHint();
    wake();
  });

  const dayAt = (event: PointerEvent) =>
    Math.floor(day + (event.offsetX - size.width / 2) / DAY_PX);
  listen(ruler, ["pointerdown"], (event) => {
    if (event.button !== 0) return;
    skipIntro();
    ruler.setPointerCapture(event.pointerId);
    dayGlide = null;
    grip = { x: event.clientX, day, isMoving: false, trail: [] };
    clearHint();
  });
  listen(ruler, ["pointermove"], (event) => {
    if (grip) {
      const moved = event.clientX - grip.x;
      grip.isMoving ||= Math.abs(moved) > 3;
      if (!grip.isMoving) return;
      setDay(grip.day - moved / DAY_PX);
      follows(grip.trail, event);
      wake();
      return;
    }
    const at = dayAt(event);
    if (at !== hoveredDay) {
      hoveredDay = at;
      wake();
    }
    if (at < firstDay || at > now()) return clearHint();
    const sums = sumsAt(days, at, options?.isTotal ?? true);
    showHint(
      formatDay(at, { weekday: "short", month: "short", day: "numeric" }),
      MEASURES.map(({ id, label }) => `${label} ${formatMeasure(id, sums[id])}`),
      event.offsetX,
      ruler.offsetTop + RULER_HEIGHT,
    );
  });
  listen(ruler, ["pointerup", "pointercancel"], (event) => {
    if (grip === null) return;
    const { isMoving, trail } = grip;
    grip = null;
    if (!isMoving) {
      const at = dayAt(event);
      slideTo(at >= Math.floor(now()) ? now() : at + 0.999);
    } else {
      const speed = -speedOf(trail, event.timeStamp).x / DAY_PX;
      if (Math.abs(speed) > 0.004 && !isStill)
        dayGlide = { kind: "coast", speed, since: performance.now(), from: day };
    }
    wake();
  });
  listen(ruler, ["pointerleave"], () => {
    hoveredDay = null;
    clearHint();
    wake();
  });
  listen(ruler, ["wheel"], (event) => {
    event.preventDefault();
    dayGlide = null;
    const by = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    setDay(day + by / 40);
    clearHint();
    wake();
  });
  listen(ruler, ["keydown"], (event) => {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      PageUp: -30,
      PageDown: 30,
    };
    const step = steps[event.key];
    if (step !== undefined) {
      dayGlide = null;
      setDay(Math.floor(day) + step + 0.999);
    } else if (event.key === "Home") slideTo(firstDay);
    else if (event.key === "End") slideTo(now());
    else return;
    event.preventDefault();
    wake();
  });

  // La carte graphique peut redémarrer (veille, pilote) : tout ce qu'on lui avait donné est perdu.
  canvas.addEventListener("webglcontextlost", (event) => event.preventDefault(), { signal });
  canvas.addEventListener("webglcontextrestored", onRestored, { signal });
  window.addEventListener("focus", wake, { signal });
  document.addEventListener("visibilitychange", wake, { signal });
  const stopResize = observeResize(box, () => {
    size = { width: box.clientWidth, height: box.clientHeight };
    wake();
  });
  const seen = new IntersectionObserver(([entry]) => {
    isShown = entry!.isIntersecting;
    wake();
  });
  seen.observe(box);

  /** Une action d'un bouton : l'ouverture se termine, et une image suit. */
  const act =
    <A extends ReadonlyArray<unknown>>(work: (...args: A) => void) =>
    (...args: A) => {
      skipIntro();
      work(...args);
      wake();
    };
  return {
    view,
    wake,
    setOptions: (next: GlobeOptions) => {
      const isSelection = next.hiddenShops !== options?.hiddenShops;
      options = next;
      if (isSelection) select();
      wake();
    },
    setData: (next: GlobeData) => {
      const before = new Set(allOrders.map(({ key }) => key));
      allOrders = placeOrders(world, next.orders, known);
      // Jamais à la première lecture, ni pour l'historique d'une boutique qu'on vient de relier.
      const fresh =
        last === null || last.checkedAt === null
          ? []
          : allOrders.filter((order) => !before.has(order.key) && now() - order.day < 1);
      last = next;
      const missed = fresh.filter(({ shop }) => !options?.hiddenShops.includes(shop));
      if (document.hidden && isLive && !isPlaying && missed.length > 0) {
        if (options?.isSoundOn) playOrderSound();
        for (const order of missed) heard.add(order);
      }
      const present = new Set(allOrders);
      waiting = [...waiting.filter((order) => present.has(order)), ...fresh].slice(-NEWS_AT_ONCE);
      select();
      wake();
    },
    today: act(() => slideTo(now())),
    play: act(() => {
      dayGlide = null;
      isPlaying = !isPlaying;
      if (isPlaying && day > now() - 1) {
        day = Math.max(firstDay, (orders[0]?.day ?? firstDay) - 2);
        strikes.clear();
      }
      isLive = false;
    }),
    toggleAuto: act(() => {
      isAuto = !isAuto;
    }),
    setDetail: act((next: number) => {
      isAuto = false;
      detail = next;
    }),
    home: act(() => {
      altGoal = HOME.alt;
      isAuto = true;
      look(HOME);
    }),
    dispose: () => {
      stop.abort();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      stopResize();
      seen.disconnect();
      painter.dispose();
      canvas.remove();
    },
  };
}
