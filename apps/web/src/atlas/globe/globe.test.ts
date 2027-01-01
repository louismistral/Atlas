// oxlint-disable effecttsgo/node-builtin-import -- lit la carte et les sources.
// [Atlas] A36 : la carte, les cases, la caméra et les comptes du globe.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { HOME, toGround, toScreen, turnBy, wayTo } from "./camera";
import { cellOf, FACES, FINENESS, putCell, SIDE } from "./cells";
import {
  clusterOrders,
  highest,
  placeOrders,
  readDays,
  readSeries,
  remaining,
  sumsAt,
  toggleShop,
} from "./orders";
import { redden } from "./motion";
import { onSphere } from "./world";
import { buildWorld, type WorldFile } from "./worldBuild";

const source = (path: string) => NodeFS.readFileSync(new URL(path, import.meta.url), "utf8");
const world = buildWorld(JSON.parse(source("./world.topojson")) as WorldFile);
const order = (id: string, day: number, lon: number, lat: number, country = "FR") => ({
  id,
  shop: "a",
  at: day * 86_400,
  country,
  place: { lat, lon },
  value: 10,
});
const placed = (...orders: ReadonlyArray<ReturnType<typeof order>>) =>
  placeOrders(world, orders, new Map());

describe("A36 : la carte", () => {
  const where = (lon: number, lat: number, country: string) => {
    const [found] = placed(order("1", 1, lon, lat, country));
    const region = world.regions[found!.region]!;
    return [world.countries[region.country]![1], region.name];
  };
  it("pose une commande dans sa région, même un peu en mer", () => {
    expect(where(-118.24, 34.05, "US")).toEqual(["United States of America", "California"]);
    expect(where(2.35, 48.86, "FR")[0]).toBe("France");
    // Au large de San Francisco.
    expect(where(-122.8, 37.7, "US")[1]).toBe("California");
  });
  it("sans code postal connu, va au milieu du pays ; sans pays, ne s'affiche pas", () => {
    const lost = { ...order("1", 1, 0, 0, "CA"), place: null };
    const [found] = placeOrders(world, [lost], new Map());
    expect(world.countries[world.regions[found!.region]!.country]![0]).toBe("CA");
    expect(placeOrders(world, [{ ...lost, country: null }], new Map())).toEqual([]);
  });
  it("compte l'outre-mer à part de son pays, sans jamais y poser une commande au lieu inconnu", () => {
    const landOf = (country: string, place: { lat: number; lon: number } | null) => {
      const [found] = placeOrders(world, [{ ...order("1", 1, 0, 0, country), place }], new Map());
      return world.countries[world.regions[found!.region]!.land]![1];
    };
    expect(landOf("FR", { lat: 4.92, lon: -52.31 })).toBe("French Guiana");
    expect(landOf("RE", { lat: -20.88, lon: 55.45 })).toBe("Réunion");
    expect(landOf("RE", null)).toBe("Réunion");
    expect(landOf("FR", { lat: 48.86, lon: 2.35 })).toBe("France");
    expect(landOf("FR", null)).toBe("France");
    expect(landOf("US", { lat: 21.31, lon: -157.86 })).toBe("Hawaii");
    // Au large d'Honolulu.
    expect(landOf("US", { lat: 21.1, lon: -157.9 })).toBe("Hawaii");
    expect(landOf("US", { lat: 61.22, lon: -149.9 })).toBe("Alaska");
    expect(landOf("US", null)).toBe("United States of America");
    // Chaque nom de la liste existe sur la carte.
    const used = new Set(world.regions.map(({ land }) => land));
    expect(world.countries.findLastIndex((_, index) => !used.has(index))).toBe(-1);
  });
  it("garde les commandes déjà posées telles quelles d'une lecture à l'autre", () => {
    const known = new Map();
    const [first] = placeOrders(world, [order("1", 1, 2, 48)], known);
    const again = placeOrders(world, [order("1", 1, 2, 48), order("2", 0, 2, 48)], known);
    expect(again[1]).toBe(first);
  });
});

describe("A36 : les hexagones", () => {
  it("couvrent la Terre, et une case au bord d'une face garde un seul nom", () => {
    expect(FACES).toHaveLength(20);
    for (const cells of FINENESS)
      for (let index = 0; index < 400; index += 1) {
        const p = onSphere(((index * 137.5) % 360) - 180, Math.asin(1 - (2 * index) / 400) * 57.3);
        const { id, keys } = cellOf(p, cells);
        const center = id.split(",").map(Number) as [number, number, number];
        // Son centre retombe dans la même case, à moins d'une case du point.
        expect(cellOf(center, cells).id).toBe(id);
        expect(Math.hypot(...p.map((at, axis) => at - center[axis]!)) * cells).toBeLessThan(1);
        expect(keys.length).toBeGreaterThan(0);
      }
  });
  it("rangent leur couleur dans la table sans en perdre ni en mélanger", () => {
    const table = new Uint32Array(SIDE * SIDE * 2);
    const made = new Map<number, number>();
    for (let index = 0; index < 1500; index += 1) {
      const p = onSphere(((index * 137.5) % 360) - 180, Math.asin(1 - (2 * index) / 1500) * 57.3);
      const cell = cellOf(p, FINENESS[2]);
      putCell(table, cell, index + 1);
      for (const key of cell.keys) made.set(key, index + 1);
    }
    const kept = new Map<number, number>();
    for (let slot = 0; slot < table.length; slot += 2)
      if (table[slot] !== 0) kept.set(table[slot]!, table[slot + 1]!);
    expect(kept).toEqual(made);
  });
});

describe("A36 : la caméra", () => {
  const lens = { width: 800, height: 700, focal: 900, shift: 60 };
  it("retrouve le point de la Terre sous un pixel", () => {
    const p = onSphere(-20, 45);
    const { x, y, isFront } = toScreen(HOME, lens, p);
    expect(isFront).toBe(true);
    toGround(HOME, lens, x, y)!.forEach((value, axis) => expect(value).toBeCloseTo(p[axis]!, 6));
    expect(toGround(HOME, lens, 5, 5)).toBeNull();
    expect(toScreen(HOME, lens, onSphere(143, -35)).isFront).toBe(false);
  });
  it("tourne par le plus court, à travers le 180e méridien", () => {
    const there = { ...HOME, lon: 170 };
    expect(wayTo(there, { lon: -170, lat: 35 })).toMatchObject({ dlon: 20, dlat: 0 });
    expect(turnBy(there, 20, 80)).toMatchObject({ lon: -170, lat: 85 });
  });
});

describe("A36 : les comptes", () => {
  const days = readDays([
    ["a", "2026-01-01", 2, 30, 12],
    ["a", "2026-01-03", 1, 10, -4],
    ["b", "2026-01-03", 1, 5, 2],
  ]);
  const first = days[0]!.day;
  it("additionne un jour, ou tout jusque-là", () => {
    expect(sumsAt(days, first + 2.4, false)).toEqual({ sales: 2, revenue: 15, profit: -2 });
    expect(sumsAt(days, first + 2.4, true)).toEqual({ sales: 4, revenue: 45, profit: 10 });
    expect(readSeries(days, "profit", false, first, first + 3)).toMatchObject({
      values: [12, 0, -2, 0],
      high: 12,
      low: -2,
    });
    expect(readSeries(days, "sales", true, first, first + 3).values).toEqual([2, 2, 4, 4]);
  });
  it("groupe ce qui est proche, et une barre disparaît dans la durée choisie ou reste", () => {
    const orders = placed(
      order("1", 100, 2.35, 48.86),
      order("2", 101, 2.1, 48.8),
      order("3", 102, 5.37, 43.3),
    );
    const sizes = (km: number) => clusterOrders(world, orders, km).map((one) => one.orders.length);
    expect(sizes(200)).toEqual([2, 1]);
    expect(sizes(5)).toEqual([1, 1, 1]);
    expect([-1, 0, 30].map((age) => remaining(age, 30))).toEqual([0, 1, 0]);
    expect([-1, 0, 900].map((age) => remaining(age, Infinity))).toEqual([0, 1, 1]);
    // Dix commandes le même jour, puis une bien plus tard : le plus haut reste dix.
    const many = Array.from({ length: 10 }, (_, index) => order(`${index}`, 100, 2.35, 48.86));
    const spikes = clusterOrders(world, placed(...many, order("z", 200, 2.35, 48.86)), 200);
    expect(highest(spikes, 30)).toBeCloseTo(10, 9);
    expect(highest(spikes, Infinity)).toBe(11);
  });
  it("ne groupe jamais deux pays, même voisins", () => {
    // Strasbourg et Kehl, à 5 km l'une de l'autre.
    const orders = placed(order("1", 100, 7.75, 48.58), order("2", 101, 7.82, 48.57, "DE"));
    expect(clusterOrders(world, orders, 200)).toHaveLength(2);
  });
  it("mène à la page d'une commande Etsy, pas d'une autre", () => {
    const [etsy, other] = placed(order("123", 1, 2.35, 48.86), order("site-1", 2, 2.35, 48.86));
    expect(etsy!.url).toContain("order_id=123");
    expect(other!.url).toBeNull();
  });
  it("cache, remontre ou isole une boutique, sans jamais toutes les cacher", () => {
    const all = ["a", "b", "c"];
    expect(toggleShop(all, [], "a", false)).toEqual(["a"]);
    expect(toggleShop(all, ["a"], "a", false)).toEqual([]);
    expect(toggleShop(all, [], "b", true)).toEqual(["a", "c"]);
    expect(toggleShop(all, ["a", "c"], "b", true)).toEqual([]);
    expect(toggleShop(all, ["a", "c"], "b", false)).toEqual([]);
  });
});

describe("A36 : une commande en direct", () => {
  it("garde le globe rouge 15 s, puis s'estompe en 10 s", () => {
    expect([1000, 15_000, 20_000].map((t) => redden(t)!.strength)).toEqual([1, 1, 0.5]);
    expect(redden(25_000)).toBeNull();
  });
});

describe("A36 : l'accès au globe", () => {
  it("la ligne, l'adresse et la zone existent, et le mode normal les cache", () => {
    expect(source("../../components/Sidebar.tsx")).toContain("<GlobeSidebarRow />");
    expect(source("../../routes/_chat.tsx")).toContain("useShownGlobe(modalOpen)");
    for (const file of ["./GlobeSidebarRow.tsx", "../panes/paneActions.tsx"])
      expect(source(file)).toContain("useAtlasNormalMode()");
    expect(source("../panes/AtlasPanes.tsx")).toContain("!useAtlasNormalMode() && leaf.globe");
    expect(source("../../components/sidebar/SidebarChrome.tsx")).toContain("<GlobeSquare />");
    expect(source("./GlobeSquare.tsx")).toContain("useAtlasNormalMode()");
  });
});
