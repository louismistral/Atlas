// [Atlas] A36 : ce que le globe compte. Tout se mesure en jours locaux, avec la fraction de la journée : 20812,5 est
// midi. Logique pure.
import type { GlobeData, GlobeOrder } from "@t3tools/contracts/atlas";

import { dot, EARTH_KM, placeOrder, type Vec, type World } from "./world";

const DAY_MS = 86_400_000;
export const localDay = (ms: number) => (ms - new Date(ms).getTimezoneOffset() * 60_000) / DAY_MS;
export const formatDay = (day: number, options: Intl.DateTimeFormatOptions) =>
  new Date(Math.floor(day) * DAY_MS).toLocaleDateString("en-US", { timeZone: "UTC", ...options });
export const dayDate = (day: number) => new Date(day * DAY_MS);

export const MEASURES = [
  { id: "sales", label: "Sales" },
  { id: "revenue", label: "Revenue" },
  { id: "profit", label: "Profit" },
] as const;
export type Measure = (typeof MEASURES)[number]["id"];
export type Sums = Readonly<Record<Measure, number>>;

export const formatMoney = (value: number) => {
  const cents = Math.abs(value) < 100 && !Number.isInteger(value) ? 2 : 0;
  const text = Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: cents,
    maximumFractionDigits: cents,
  });
  return `${value < 0 ? "−" : ""}€${text}`;
};
export const formatMeasure = (measure: Measure, value: number) =>
  measure === "sales" ? Math.round(value).toLocaleString("en-US") : formatMoney(value);

/** Une commande posée sur la carte. */
export interface Placed {
  /** Unique, toutes boutiques confondues. */
  readonly key: string;
  readonly shop: string;
  readonly day: number;
  readonly value: number;
  readonly region: number;
  readonly p: Vec;
  /** Sa page, dans le compte de la boutique ; null si elle n'est pas sur Etsy. */
  readonly url: string | null;
}
/** Un numéro de commande d'Etsy n'a que des chiffres. */
const pageOf = (id: string) =>
  /^\d+$/.test(id) ? `https://www.etsy.com/your/orders/sold?order_id=${id}` : null;
/** Les commandes posées, de la plus ancienne à la plus récente. `known` garde les places déjà cherchées. */
export const placeOrders = (
  world: World,
  orders: ReadonlyArray<GlobeOrder>,
  known: Map<string, Placed | null>,
) =>
  orders
    .flatMap((order) => {
      const id = JSON.stringify(order);
      if (!known.has(id)) {
        const { shop, value } = order;
        const found = placeOrder(world, order);
        const key = `${shop} ${order.id}`;
        const placed = { key, shop, value, day: localDay(order.at * 1000), url: pageOf(order.id) };
        known.set(id, found && { ...placed, ...found });
      }
      return known.get(id) ?? [];
    })
    .toSorted((a, b) => a.day - b.day);

export interface DayTotals {
  readonly shop: string;
  readonly day: number;
  readonly sums: Sums;
}
export const readDays = (days: GlobeData["days"]): ReadonlyArray<DayTotals> =>
  days.map(([shop, date, sales, revenue, profit]) => ({
    shop,
    day: Math.round(Date.parse(`${date}T00:00Z`) / DAY_MS),
    sums: { sales, revenue, profit },
  }));

/** Ventes, CA et bénéfice d'un jour, ou de tout ce qui le précède. */
export function sumsAt(days: ReadonlyArray<DayTotals>, day: number, isTotal: boolean): Sums {
  const date = Math.floor(day);
  const sums = { sales: 0, revenue: 0, profit: 0 };
  for (const entry of days)
    if (isTotal ? entry.day <= date : entry.day === date)
      for (const { id } of MEASURES) sums[id] += entry.sums[id];
  return sums;
}

export interface Series {
  readonly from: number;
  readonly values: ReadonlyArray<number>;
  readonly high: number;
  readonly low: number;
}
/** Une valeur par jour, de `from` à `to`. */
export function readSeries(
  days: ReadonlyArray<DayTotals>,
  measure: Measure,
  isTotal: boolean,
  from: number,
  to: number,
): Series {
  const values = Array.from({ length: to - from + 1 }, () => 0);
  for (const { day, sums } of days)
    if (day >= from && day <= to) values[day - from]! += sums[measure];
  if (isTotal) values.forEach((value, index) => (values[index] = value + (values[index - 1] ?? 0)));
  return { from, values, high: Math.max(1, ...values), low: Math.min(0, ...values) };
}

/** Durées proposées pour qu'une barre redescende, en jours. */
export const FADES = [1, 3, 7, 14, 30, 60, 90, 180, 365] as const;
/** Ce qu'il reste d'une commande dans la hauteur de sa barre : 1 à son arrivée, 0 après `life` jours. */
export const remaining = (age: number, life: number) =>
  age < 0 || age >= life ? 0 : (1 - age / life) ** 1.5;
/** 1 : rouge, le jour même ; 0 : rose. Une barre qui ne redescend pas rosit en un mois. */
export const freshness = (age: number, life: number) =>
  Math.max(0, Math.min(1, 1 - (age - 1) / ((life === Infinity ? 30 : life) * 0.55)));

/** Des commandes du même pays, assez proches pour partager un trait, à la place de la première. */
export interface Cluster {
  readonly p: Vec;
  readonly orders: ReadonlyArray<Placed>;
}
export function clusterOrders(world: World, orders: ReadonlyArray<Placed>, reachKm: number) {
  const near = Math.cos(reachKm / EARTH_KM);
  const clusters: Array<{ readonly p: Vec; readonly land: number; readonly orders: Placed[] }> = [];
  for (const order of orders) {
    const { land } = world.regions[order.region]!;
    const home = clusters.find((one) => one.land === land && dot(one.p, order.p) >= near);
    if (home) home.orders.push(order);
    else clusters.push({ p: order.p, land, orders: [order] });
  }
  return clusters satisfies ReadonlyArray<Cluster>;
}
/** Le plus haut qu'un trait ait jamais été : les hauteurs s'y comparent, donc ne bougent pas toutes seules. */
export function highest(clusters: ReadonlyArray<Cluster>, life: number) {
  let best = 3;
  for (const { orders } of clusters) {
    let first = 0;
    for (const [index, { day }] of orders.entries()) {
      while (day - orders[first]!.day >= life) first += 1;
      let sum = 0;
      for (let at = first; at <= index; at += 1) sum += remaining(day - orders[at]!.day, life);
      best = Math.max(best, sum);
    }
  }
  return best;
}

/** Part de couleur d'une zone. En racine carrée : sinon une seule zone très forte éteint toutes les autres. */
export const strength = (count: number, most: number) =>
  count === 0 ? 0 : 0.14 + 0.86 * Math.sqrt(count / most);

/** Un clic cache ou remontre une boutique ; seule à l'écran, il les remontre toutes. `alone` (Ctrl) : elle seule. */
export function toggleShop(
  shops: ReadonlyArray<string>,
  hidden: ReadonlyArray<string>,
  id: string,
  alone: boolean,
) {
  const others = shops.filter((shop) => shop !== id);
  if (!hidden.includes(id) && others.every((shop) => hidden.includes(shop))) return [];
  if (alone) return others;
  return hidden.includes(id) ? hidden.filter((shop) => shop !== id) : [...hidden, id];
}
