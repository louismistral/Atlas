// oxlint-disable effecttsgo/node-builtin-import -- fabrique une archive et lit les sources.
// [Atlas] A36 : protège le globe côté serveur (appels à Etsy, commandes gardées, placement, route).
import * as NodeFS from "node:fs";
import * as NodeZlib from "node:zlib";
import type { GlobeDay } from "@t3tools/contracts/atlas";
import { describe, expect, it } from "vite-plus/test";

import { AUTO_LIMIT, createGlobe, EMPTY_STATE, type GlobeState, isDue } from "./globe.ts";
import { createEar } from "./live.ts";
import { findPlace, postalKey, readPlaces, readZipEntry } from "./places.ts";

const MINUTE = 60_000;
const START = Date.parse("2026-12-26T00:00:00Z");
const raw = (id: string, at: number) => ({
  id,
  at,
  country: "FR",
  zip: "75011",
  city: "Paris",
  value: 12,
});

/** Un faux Tracklog : ses boutiques, leurs commandes, ce qu'on lui a demandé. */
function setup(ids: ReadonlyArray<string> = ["shop"]) {
  const world = {
    now: START,
    orders: [raw("a", START / 1000 - 9 * 86_400), raw("b", START / 1000 - 3600)],
    syncedAt: START - MINUTE,
    isDown: false,
    isSyncDown: false,
    asked: [] as Array<Readonly<Record<string, unknown>>>,
    located: 0,
    alertAt: null as number | null,
    announced: 0,
    saved: EMPTY_STATE as GlobeState,
  };
  const days: ReadonlyArray<GlobeDay> = [["shop", "2026-12-25", 1, 12, 5]];
  const globe = createGlobe(EMPTY_STATE, {
    now: () => world.now,
    onOrder: () => void (world.announced += 1),
    save: async (state) => void (world.saved = state),
    locate: async (addresses) => {
      world.located += addresses.length;
      return addresses.map(() => ({ lat: 48.86, lon: 2.38 }));
    },
    ask: async (body) => {
      world.asked.push(body);
      if (world.isDown) throw new Error("down");
      if (body.alerts === true) return { at: world.alertAt };
      if (body.sync === true) {
        if (world.isSyncDown) throw new Error("sync down");
        world.syncedAt = world.now;
        return { calls: 24 };
      }
      if (body.business === undefined)
        return { shops: ids.map((id) => ({ id, label: id, syncedAt: world.syncedAt })), days };
      return { calls: 1, orders: world.orders.filter(({ at }) => at >= Number(body.since)) };
    },
  });
  return { world, globe };
}

describe("lecture", () => {
  it("lit tout la première fois, puis seulement les derniers jours", async () => {
    const { world, globe } = setup();
    await globe.check(false);
    expect(globe.data().orders.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(globe.data().problem).toBeNull();
    // Rien d'une adresse n'est gardé.
    expect(JSON.stringify(world.saved)).not.toMatch(/75011|Paris/);

    world.now += 9 * MINUTE;
    expect(globe.check(false)).toBeNull();
    world.now += MINUTE;
    world.asked = [];
    await globe.check(false);
    expect(world.asked).toEqual([{}, { business: "shop", since: START / 1000 - 3600 - 172_800 }]);
    expect(globe.data().orders).toHaveLength(2);
    expect(world.located).toBe(2);
  });

  it("une nouvelle commande fait recalculer Tracklog une fois, une annulée disparaît", async () => {
    const { world, globe } = setup();
    await globe.check(false);
    world.now += 10 * MINUTE;
    world.orders = [world.orders[0]!, raw("c", world.now / 1000 - 5)];
    world.asked = [];
    await globe.check(false);
    expect(globe.data().orders.map(({ id }) => id)).toEqual(["a", "c"]);
    expect(world.asked.filter(({ sync }) => sync)).toHaveLength(1);
    world.now += 10 * MINUTE;
    world.asked = [];
    await globe.check(false);
    expect(world.asked.some(({ sync }) => sync)).toBe(false);
  });

  it("garde les données d'avant quand Tracklog ne répond pas", async () => {
    const { world, globe } = setup();
    await globe.check(false);
    const { checkedAt } = globe.data();
    world.isDown = true;
    world.now += 10 * MINUTE;
    await globe.check(false);
    expect(globe.data()).toMatchObject({ problem: "failed", checkedAt });
    expect(globe.data().orders).toHaveLength(2);
    world.isDown = false;
    await globe.check(true);
    expect(globe.data().problem).toBeNull();
  });
});

describe("alertes d'Etsy", () => {
  it("une alerte fait relire tout de suite, une seule fois, et rien d'autre n'appelle Etsy", async () => {
    const { world, globe } = setup();
    await globe.check(false);
    world.asked = [];
    world.now += MINUTE;
    await globe.listen();
    expect(world.asked).toEqual([{ alerts: true }]);
    world.orders = [...world.orders, raw("c", world.now / 1000)];
    world.alertAt = world.now;
    await globe.listen();
    await globe.check(false);
    expect(globe.data().orders.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(world.saved.alertAt).toBe(world.alertAt);
    world.asked = [];
    await globe.listen();
    // [Atlas] A42 : les tâches planifiées l'apprennent une fois.
    expect(world.announced).toBe(1);
    expect(globe.check(false)).toBeNull();
    expect(world.asked).toEqual([{ alerts: true }]);
  });
  it("arrivée pendant une lecture, elle en demande une autre", async () => {
    const { world, globe } = setup();
    const first = globe.check(false);
    world.alertAt = 1;
    await globe.listen();
    await first;
    await globe.check(false);
    expect(world.asked.filter(({ since }) => since !== undefined)).toHaveLength(2);
  });
  it("la ligne s'ouvre une fois, et chaque message fait aller voir", async () => {
    const sent: string[] = [];
    const line = Object.assign(new EventTarget(), {
      send: (text: string) => void sent.push(text),
      close: () => {},
    });
    const say = (event: string, topic = "realtime:t") =>
      line.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify({ topic, event, payload: {} }) }),
      );
    let heard = 0;
    let opened = 0;
    const ear = createEar(
      async () => ((heard += 1), { url: "wss://x", topic: "t" }),
      () => ((opened += 1), line as unknown as WebSocket),
    );
    await ear.keep();
    line.dispatchEvent(new Event("open"));
    expect(JSON.parse(sent[0]!)).toMatchObject({ topic: "realtime:t", event: "phx_join" });
    say("phx_reply");
    say("broadcast");
    say("broadcast", "realtime:autre");
    await ear.keep();
    expect([heard, opened]).toEqual([3, 1]);
    line.dispatchEvent(new Event("close"));
  });
});

describe("appels à Etsy", () => {
  /** Panneau ouvert un jour entier : le globe est demandé toutes les 30 s, avec une commande de temps en temps. */
  const runDay = async (shops: ReadonlyArray<string>, everyHours: number, isSyncDown = false) => {
    const { world, globe } = setup(shops);
    world.isSyncDown = isSyncDown;
    for (let step = 0; step < 24 * 120; step += 1) {
      if (step > 0 && step % (everyHours * 120) === 0) {
        world.orders = [...world.orders, raw(`n${step}`, world.now / 1000)];
        world.alertAt = world.now;
      }
      await globe.listen();
      await globe.check(false);
      world.now += MINUTE / 2;
    }
    return world.saved.calls.count;
  };

  it("une boutique : 144 lectures par jour, puis une lecture et une synchro par commande", async () => {
    const count = await runDay(["a"], 6);
    expect(count).toBeGreaterThanOrEqual(144 + 24 + 3 * 24);
    expect(count).toBeLessThanOrEqual(144 + 24 + 3 * (24 + 1));
  });
  it("deux boutiques : jamais plus de 500, même avec une commande par heure ou une synchro en panne", async () => {
    for (const isSyncDown of [false, true])
      expect(await runDay(["a", "b"], 1, isSyncDown)).toBeLessThanOrEqual(500);
  });
  it("ralentit au seuil, et ne compte pas ce que Louis demande", async () => {
    const calls = { day: "2026-12-26", count: AUTO_LIMIT };
    const state = { ...EMPTY_STATE, triedAt: START, calls };
    expect(isDue(state, START + 59 * MINUTE)).toBe(false);
    expect(isDue(state, START + 60 * MINUTE)).toBe(true);
    const { world, globe } = setup();
    await globe.check(true);
    expect(world.saved.calls.count).toBe(0);
    expect(globe.data().orders).toHaveLength(2);
  });
});

describe("placement", () => {
  const row = (code: string, name: string, lat: number, lon: number) =>
    ["XX", code, name, "", "", "", "", "", "", lat, lon, "4"].join("\t");

  it("lit la partie du code postal que la table connaît", () => {
    expect(postalKey("GB", "sw1a 1aa")).toBe("SW1A");
    expect(postalKey("GB", "N1")).toBe("N1");
    expect(postalKey("CA", "H2X 1Y4")).toBe("H2X");
    expect(postalKey("NL", "1012 AB")).toBe("1012");
    expect(postalKey("US", "10001-1234")).toBe("10001");
    expect(postalKey("SE", "113 27")).toBe("11327");
  });
  it("préfère la ville nommée, sinon le milieu", () => {
    const table = readPlaces(
      [row("01000", "Saint-Denis", 46, 5), row("01000", "Bourg", 48, 7)].join("\n"),
    );
    const at = (city: string) => findPlace(table, { country: "FR", zip: "01000", city });
    expect(at("SAINT DENIS")).toEqual({ lat: 46, lon: 5 });
    expect(at("Ailleurs")).toEqual({ lat: 47, lon: 6 });
    expect(findPlace(table, { country: "FR", zip: "99999", city: null })).toBeNull();
    expect(findPlace(table, { country: null, zip: null, city: null })).toBeNull();
  });
  it("lit un fichier d'une archive", async () => {
    const files = [
      ["readme.txt", "bonjour"],
      ["XX.txt", row("1", "Été", 1, 2)],
    ] as const;
    const parts: Buffer[] = [];
    const central: Buffer[] = [];
    let offset = 0;
    for (const [name, text] of files) {
      const data = NodeZlib.deflateRawSync(text);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(name.length, 26);
      const entry = Buffer.alloc(46);
      entry.writeUInt32LE(0x02014b50, 0);
      entry.writeUInt16LE(8, 10);
      entry.writeUInt32LE(data.length, 20);
      entry.writeUInt16LE(name.length, 28);
      entry.writeUInt32LE(offset, 42);
      parts.push(local, Buffer.from(name), data);
      central.push(entry, Buffer.from(name));
      offset += 30 + name.length + data.length;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(offset, 16);
    const zip = Buffer.concat([...parts, ...central, end]);
    expect(await readZipEntry(zip, "XX.txt")).toBe(files[1][1]);
    expect(await readZipEntry(zip, "YY.txt")).toBeNull();
    expect(await readZipEntry(Buffer.from("pas une archive"), "XX.txt")).toBeNull();
  });
});

it("raccordé au serveur, et rien de privé dans le dépôt", () => {
  const read = (path: string) => NodeFS.readFileSync(new URL(path, import.meta.url), "utf8");
  expect(read("../../server.ts")).toContain("AtlasGlobeRoute.layer");
  const sources = ["route.ts", "globe.ts", "places.ts", "live.ts"]
    .map((name) => read(`./${name}`))
    .join("\n");
  expect(sources).not.toMatch(/supabase|redline|file ?drawer/i);
});
