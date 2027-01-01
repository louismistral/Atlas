// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- le jour du compteur d'appels, à partir de l'heure donnée.
// [Atlas] A36 : ce que le globe sait des commandes, et quand il le relit. Tracklog a les accès aux boutiques et rend
// les commandes et les totaux ; ici on les garde, on les place, et on compte les appels faits à Etsy.
import type { GlobeData, GlobeDay, GlobeOrder, GlobeShop } from "@t3tools/contracts/atlas";

import type { Line } from "./live.ts";
import type { Address, Place } from "./places.ts";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/**
 * Louis : 500 appels à Etsy par jour au plus sans qu'il clique. Au-delà de ce seuil, une lecture par heure et plus de
 * synchro : ce qui reste suffit à finir la journée, même si une synchro a échoué en boucle.
 */
export const AUTO_LIMIT = 380;
/** Ce qu'une question ratée a pu coûter. Une synchro de la plus grosse boutique : 24 appels en décembre 2026. */
const WORST = { orders: 2, sync: 30 };
/** Une commande annulée ou payée en retard se corrige en relisant ses deux derniers jours, puis tout une fois par jour. */
const OVERLAP_S = 2 * 24 * 60 * 60;

export interface GlobeState {
  readonly shops: ReadonlyArray<GlobeShop>;
  readonly orders: ReadonlyArray<GlobeOrder>;
  readonly days: ReadonlyArray<GlobeDay>;
  readonly checkedAt: number | null;
  /** Dernière lecture de toutes les commandes. */
  readonly fullAt: number | null;
  readonly triedAt: number;
  readonly failed: boolean;
  /** La dernière alerte d'Etsy déjà lue : quand Tracklog l'a reçue. */
  readonly alertAt: number | null;
  /** Appels à Etsy faits sans que Louis clique, par jour. */
  readonly calls: { readonly day: string; readonly count: number };
}
export const EMPTY_STATE: GlobeState = {
  shops: [],
  orders: [],
  days: [],
  checkedAt: null,
  fullAt: null,
  triedAt: 0,
  failed: false,
  alertAt: null,
  calls: { day: "", count: 0 },
};

interface Totals {
  readonly shops: ReadonlyArray<GlobeShop & { readonly syncedAt: number | null }>;
  readonly days: ReadonlyArray<GlobeDay>;
}
type RawOrder = Omit<GlobeOrder, "shop" | "place"> & Address;
interface Orders {
  readonly orders: ReadonlyArray<RawOrder>;
  readonly calls: number;
}
interface Alerts {
  /** Quand la dernière alerte est arrivée. */
  readonly at?: number | null;
  readonly line?: Line;
}
export interface GlobeDeps {
  /** Une question à Tracklog. */
  readonly ask: (body: Readonly<Record<string, unknown>>) => Promise<unknown>;
  readonly locate: (addresses: ReadonlyArray<Address>) => Promise<ReadonlyArray<Place | null>>;
  readonly save: (state: GlobeState) => Promise<void>;
  readonly now: () => number;
  /** Une commande vient d'être payée (A42 : des tâches planifiées l'attendent). */
  readonly onOrder?: () => void;
}

const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);
const isOverLimit = (state: GlobeState, now: number) => countOn(state, now) >= AUTO_LIMIT;
const countOn = ({ calls }: GlobeState, now: number) =>
  calls.day === dayOf(now) ? calls.count : 0;

/** Faut-il relire maintenant, sans que Louis le demande ? */
export function isDue(state: GlobeState, now: number) {
  const wait = isOverLimit(state, now) ? 60 : state.failed ? 2 : 10;
  return now - state.triedAt >= wait * MINUTE_MS;
}

/** Les commandes d'une boutique depuis `since`, mises à la place de celles qu'on avait. */
export const replaceOrders = (
  known: ReadonlyArray<GlobeOrder>,
  shop: string,
  since: number,
  read: ReadonlyArray<GlobeOrder>,
) => [
  ...known.filter(
    (order) => order.shop !== shop || (order.at < since && !read.some(({ id }) => id === order.id)),
  ),
  ...read,
];

export function createGlobe(initial: GlobeState, deps: GlobeDeps) {
  let state = initial;
  let running: Promise<void> | null = null;

  type Spend = (calls: number) => void;
  const askEtsy = async (body: Parameters<GlobeDeps["ask"]>[0], worst: number, spend: Spend) => {
    const answer = await deps.ask(body).then(
      (value) => value as Orders,
      (error: unknown) => {
        spend(worst);
        throw error;
      },
    );
    spend(answer.calls);
    return answer;
  };

  const readShop = async (shop: Totals["shops"][number], isFull: boolean, spend: Spend) => {
    const known = state.orders.filter((order) => order.shop === shop.id);
    const newest = Math.max(0, ...known.map(({ at }) => at));
    const since = isFull || newest === 0 ? 0 : newest - OVERLAP_S;
    const { orders } = await askEtsy({ business: shop.id, since }, WORST.orders, spend);
    // Une commande déjà placée ne se replace pas.
    const places = new Map(known.map(({ id, place }) => [id, place]));
    const lost = orders.filter(({ id }) => !places.get(id));
    const found = await deps.locate(lost);
    lost.forEach(({ id }, index) => places.set(id, found[index] ?? null));
    const read = orders.map(({ id, at, country, value }): GlobeOrder => ({
      id,
      shop: shop.id,
      at,
      country,
      value,
      place: places.get(id) ?? null,
    }));
    state = { ...state, orders: replaceOrders(state.orders, shop.id, since, read) };
    const last = Math.max(0, ...read.map(({ at }) => at));
    return isFull || last * 1000 > (shop.syncedAt ?? 0);
  };

  const read = async (isAsked: boolean) => {
    const now = deps.now();
    const spend: Spend = (count) => {
      if (isAsked) return;
      const at = deps.now();
      state = { ...state, calls: { day: dayOf(at), count: countOn(state, at) + count } };
    };
    state = { ...state, triedAt: now };
    let failed = false;
    const attempt = async (work: () => Promise<void>) => {
      try {
        await work();
      } catch {
        failed = true;
      }
    };
    const readTotals = async () => {
      const { shops, days } = (await deps.ask({})) as Totals;
      state = { ...state, shops: shops.map(({ id, label }) => ({ id, label })), days };
      return shops;
    };
    await attempt(async () => {
      const shops = await readTotals();
      const isFull = now - (state.fullAt ?? 0) >= DAY_MS;
      // Une boutique qui rate n'empêche pas les autres.
      const late: string[] = [];
      await Promise.all(
        shops.map((shop) =>
          attempt(async () => {
            if (await readShop(shop, isFull, spend)) late.push(shop.id);
          }),
        ),
      );
      if (isFull && !failed) state = { ...state, fullAt: now };
      // Les commandes s'affichent tout de suite ; ventes, CA et bénéfice suivent quand Tracklog les a recalculés.
      if (late.length === 0 || (!isAsked && isOverLimit(state, now))) return;
      await deps.save(state);
      await Promise.all(
        late.map((business) =>
          attempt(async () => {
            await askEtsy({ business, sync: true }, WORST.sync, spend);
          }),
        ),
      );
      await readTotals();
    });
    state = { ...state, failed, checkedAt: failed ? state.checkedAt : deps.now() };
    await deps.save(state);
  };

  const watchers = new Set<() => void>();
  const start = (isAsked: boolean) => {
    running ??= read(isAsked)
      .catch(() => undefined)
      .finally(() => {
        running = null;
      });
    for (const tell of watchers) tell();
    return running;
  };
  const check = (isAsked: boolean) =>
    isAsked || isDue(state, deps.now()) ? start(isAsked) : running;
  /** Etsy prévient Tracklog de chaque commande payée : s'il y a du nouveau, relit sans attendre l'heure. */
  let heardAt = initial.alertAt;
  const listen = async () => {
    const answer = (await deps.ask({ alerts: true })) as Alerts;
    const { at } = answer;
    // Même quand le globe a épuisé ses appels du jour.
    if (typeof at === "number" && at !== heardAt) {
      heardAt = at;
      deps.onOrder?.();
    }
    if (typeof at === "number" && at !== state.alertAt && !isOverLimit(state, deps.now())) {
      state = { ...state, alertAt: at };
      // Une lecture déjà partie a pu passer avant la commande.
      if (running === null) void start(false);
      else void running.then(() => start(false));
    }
    return answer.line ?? null;
  };
  /** Attend qu'une lecture commence, `ms` au plus. */
  const change = (ms: number) =>
    new Promise<void>((resolve) => {
      const tell = () => {
        clearTimeout(timer);
        watchers.delete(tell);
        resolve();
      };
      const timer = setTimeout(tell, ms);
      watchers.add(tell);
    });
  return {
    /** Relit si c'est l'heure, ou tout de suite si Louis le demande. Une seule lecture à la fois. */
    check,
    listen,
    change,
    data: (): GlobeData => ({
      shops: state.shops,
      orders: state.orders,
      days: state.days,
      checkedAt: state.checkedAt,
      isChecking: running !== null,
      problem: state.failed ? "failed" : null,
    }),
  };
}
