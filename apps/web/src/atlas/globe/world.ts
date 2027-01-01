// [Atlas] A36 : la carte du globe. Des contours en degrés, posés sur une sphère de rayon 1.
// Pays et régions : Natural Earth 10 m (domaine public), allégé et découpé en arcs partagés (TopoJSON).
import type { GlobeOrder } from "@t3tools/contracts/atlas";

export type Vec = readonly [number, number, number];
export type Point = readonly [lon: number, lat: number];

export const RAD = Math.PI / 180;
export const EARTH_KM = 6371;
export const onSphere = (lon: number, lat: number): Vec => {
  const flat = Math.cos(lat * RAD);
  return [flat * Math.sin(lon * RAD), Math.sin(lat * RAD), flat * Math.cos(lon * RAD)];
};
export const toDegrees = (p: Vec): Point => [
  Math.atan2(p[0], p[2]) / RAD,
  Math.asin(Math.max(-1, Math.min(1, p[1]))) / RAD,
];
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const scale = (a: Vec, by: number): Vec => [a[0] * by, a[1] * by, a[2] * by];
export const unit = (a: Vec) => scale(a, 1 / (Math.hypot(...a) || 1));
export const mix = (a: Vec, b: Vec, part: number): Vec => [
  a[0] + (b[0] - a[0]) * part,
  a[1] + (b[1] - a[1]) * part,
  a[2] + (b[2] - a[2]) * part,
];

export interface Region {
  readonly country: number;
  /** Ce qui se compte et se colorie ensemble : son pays, ou son territoire s'il est outre-mer. Dans `countries`. */
  readonly land: number;
  readonly name: string;
  /** Polygones, chacun fait d'un contour puis de ses trous : du premier point au dernier exclu, dans `outlines`. */
  readonly polygons: ReadonlyArray<ReadonlyArray<readonly [from: number, to: number]>>;
  readonly box: readonly [west: number, south: number, east: number, north: number];
}
/** Un morceau de Terre : son milieu, son rayon en radians, et ses indices. */
export interface Patch {
  readonly center: Vec;
  readonly reach: number;
  readonly from: number;
  readonly count: number;
}
export interface Mesh {
  /** Par coin : x, y, z (en 32 767es), numéro de région. */
  readonly corners: Int16Array;
  /** Trois coins par triangle, tournés vers l'extérieur de la Terre. */
  readonly indices: Uint32Array;
  readonly patches: ReadonlyArray<Patch>;
}
export interface World {
  readonly regions: ReadonlyArray<Region>;
  /** Longitude, latitude de chaque point des régions. */
  readonly outlines: Float32Array;
  readonly countries: ReadonlyArray<readonly [code: string, name: string]>;
  /** Les points des contours : x, y, z. */
  readonly points: Float32Array;
  /**
   * De loin puis de près ; chaque fois : côtes, frontières de pays, limites de régions. Un segment est le numéro de
   * son premier point, l'autre bout est le point suivant.
   */
  readonly contours: ReadonlyArray<
    ReadonlyArray<{ readonly indices: Uint32Array; readonly patches: ReadonlyArray<Patch> }>
  >;
  /** Les pays en triangles, de loin puis de près. */
  readonly fill: ReadonlyArray<Mesh>;
}

const contains = (
  outlines: Float32Array,
  [from, to]: readonly [from: number, to: number],
  [x, y]: Point,
) => {
  let inside = false;
  let [px, py] = [outlines[to * 2 - 2]!, outlines[to * 2 - 1]!];
  for (let index = from; index < to; index += 1) {
    const [qx, qy] = [outlines[index * 2]!, outlines[index * 2 + 1]!];
    if (qy > y !== py > y && x < ((px - qx) * (y - qy)) / (py - qy) + qx) inside = !inside;
    [px, py] = [qx, qy];
  }
  return inside;
};
const isInRegion = ({ outlines }: World, { box, polygons }: Region, at: Point) =>
  at[0] >= box[0] &&
  at[0] <= box[2] &&
  at[1] >= box[1] &&
  at[1] <= box[3] &&
  polygons.some(
    ([outline, ...holes]) =>
      contains(outlines, outline!, at) && !holes.some((hole) => contains(outlines, hole, at)),
  );

/** La région sous un point, -1 en mer. */
export const regionAt = (world: World, at: Point) =>
  world.regions.findIndex((region) => isInRegion(world, region, at));

export const flatDistance = (a: Point, b: Point) =>
  Math.hypot((a[0] - b[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD), a[1] - b[1]);

/** Où poser une commande. Un point tombé en mer va à la région la plus proche ; sans lieu connu, au milieu du pays. */
export function placeOrder(
  world: World,
  { place, country }: Pick<GlobeOrder, "place" | "country">,
) {
  const has = (index: number) => country !== "" && world.countries[index]![0] === country;
  const own = world.regions.flatMap((region, index) =>
    has(region.country) || has(region.land) ? [{ region, index }] : [],
  );
  if (place === null) {
    const size = ({ box }: Region) => (box[2] - box[0]) * (box[3] - box[1]);
    const largest = own
      .filter(({ region }) => has(region.land))
      .toSorted((a, b) => size(b.region) - size(a.region))[0];
    if (!largest) return null;
    const { box } = largest.region;
    return {
      region: largest.index,
      p: onSphere((box[0] + box[2]) / 2, (box[1] + box[3]) / 2),
    };
  }
  const at: Point = [place.lon, place.lat];
  const p = onSphere(...at);
  const inside =
    own.find(({ region }) => isInRegion(world, region, at))?.index ?? regionAt(world, at);
  if (inside >= 0) return { region: inside, p };
  let nearest = { region: -1, distance: Infinity };
  for (const { region, index } of own)
    for (const [outline] of region.polygons)
      for (let point = outline![0]; point < outline![1]; point += 1) {
        const spot = [world.outlines[point * 2]!, world.outlines[point * 2 + 1]!] as const;
        const distance = flatDistance(spot, at);
        if (distance < nearest.distance) nearest = { region: index, distance };
      }
  return nearest.region < 0 ? null : { region: nearest.region, p };
}
