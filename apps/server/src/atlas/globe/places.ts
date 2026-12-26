// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- range les tables de codes postaux sur le PC.
// [Atlas] A36 : place une commande par son code postal, sur le PC. La table d'un pays est téléchargée une fois ; seul
// le code du pays sort d'ici, jamais une adresse. Codes postaux : GeoNames, CC BY 4.0.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

export interface Address {
  readonly country: string | null;
  readonly zip: string | null;
  readonly city: string | null;
}
export interface Place {
  readonly lat: number;
  readonly lon: number;
}

const inflate = NodeUtil.promisify(NodeZlib.inflateRaw);
const compact = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "");
const plain = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

/** La partie d'un code postal que GeoNames connaît. */
export function postalKey(country: string, zip: string) {
  const code = compact(zip);
  if (["GB", "JE", "IM", "GG"].includes(country)) return code.length > 4 ? code.slice(0, -3) : code;
  if (country === "CA") return code.slice(0, 3);
  if (country === "NL") return code.replace(/\D/g, "").slice(0, 4);
  if (country === "US") return code.replace(/\D/g, "").slice(0, 5);
  return code;
}

type Table = ReadonlyMap<string, ReadonlyArray<Place & { readonly name: string }>>;
/** Une table GeoNames, rangée par code postal. */
export function readPlaces(text: string): Table {
  const table = new Map<string, Array<Place & { readonly name: string }>>();
  for (const line of text.split("\n")) {
    const cells = line.split("\t");
    const [lat, lon] = [Number(cells[9]), Number(cells[10])];
    if (!cells[1] || !cells[10] || !Number.isFinite(lat + lon)) continue;
    const key = compact(cells[1]);
    const hits = table.get(key) ?? [];
    if (hits.length === 0) table.set(key, hits);
    hits.push({ name: plain(cells[2] ?? ""), lat, lon });
  }
  return table;
}

/** Plusieurs lieux ont le même code : ceux qui portent le nom de la ville, sinon tous ; leur milieu. */
export function findPlace(table: Table, address: Address): Place | null {
  const hits = table.get(postalKey(address.country ?? "", address.zip ?? "")) ?? [];
  const city = plain(address.city ?? "");
  const named = hits.filter(
    ({ name }) => name !== "" && city !== "" && (name.includes(city) || city.includes(name)),
  );
  const found = named.length > 0 ? named : hits;
  if (found.length === 0) return null;
  const middle = (of: "lat" | "lon") =>
    Math.round((found.reduce((sum, hit) => sum + hit[of], 0) / found.length) * 100) / 100;
  return { lat: middle("lat"), lon: middle("lon") };
}

/** Le fichier `name` d'une archive zip, lu par sa liste centrale. */
export async function readZipEntry(zip: Buffer, name: string): Promise<string | null> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) return null;
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    const nameLength = zip.readUInt16LE(at + 28);
    if (zip.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + zip.readUInt32LE(at + 20));
      return (zip.readUInt16LE(at + 10) === 0 ? data : await inflate(data)).toString("utf8");
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return null;
}

async function readTable(dir: string, country: string): Promise<string> {
  const file = NodePath.join(dir, `${country}.txt`);
  const kept = await NodeFSP.readFile(file, "utf8").catch(() => null);
  if (kept !== null) return kept;
  const response = await fetch(`https://download.geonames.org/export/zip/${country}.zip`, {
    signal: AbortSignal.timeout(30_000),
  });
  // Un pays sans code postal n'a pas de table : une table vide évite de la redemander.
  if (!response.ok && response.status !== 404) throw new Error(`geonames ${response.status}`);
  const table = response.ok
    ? ((await readZipEntry(Buffer.from(await response.arrayBuffer()), `${country}.txt`)) ?? "")
    : "";
  await NodeFSP.mkdir(dir, { recursive: true });
  await NodeFSP.writeFile(file, table);
  return table;
}

/** Place des adresses ; null pour une adresse inconnue, ou si sa table n'a pas pu être lue. */
export async function locate(
  dir: string,
  addresses: ReadonlyArray<Address>,
): Promise<ReadonlyArray<Place | null>> {
  const countries = new Set(addresses.map(({ country }) => country ?? ""));
  const tables = new Map(
    await Promise.all(
      [...countries]
        .filter((country) => /^[A-Z]{2}$/.test(country))
        .map(async (country) => {
          const text = await readTable(dir, country).catch(() => "");
          return [country, readPlaces(text)] as const;
        }),
    ),
  );
  return addresses.map((address) =>
    findPlace(tables.get(address.country ?? "") ?? new Map(), address),
  );
}
