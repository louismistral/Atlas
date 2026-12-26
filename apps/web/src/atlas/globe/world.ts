// [Atlas] A36 : la carte du globe. Des contours en degrés, posés sur une sphère de rayon 1.
// Pays et régions : Natural Earth 10 m (domaine public), allégé et découpé en arcs partagés (TopoJSON).
import type { GlobeOrder } from "@t3tools/contracts";

import earcut from "./earcut.js";
import worldUrl from "./world.topojson?url";

export type Vec = readonly [number, number, number];
type Point = readonly [lon: number, lat: number];
type Ring = ReadonlyArray<Point>;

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

/** Le fichier `world.topojson` : un arc est une ligne entre deux carrefours, partagée par ses deux voisins. */
export interface WorldFile {
  readonly transform: {
    readonly scale: readonly [number, number];
    readonly translate: readonly [number, number];
  };
  readonly arcs: ReadonlyArray<ReadonlyArray<readonly [number, number]>>;
  /** Polygones, chacun fait d'un contour puis de ses trous ; un arc négatif se lit à l'envers. */
  readonly regions: ReadonlyArray<
    readonly [
      polygons: ReadonlyArray<ReadonlyArray<ReadonlyArray<number>>>,
      country: number,
      name: string,
    ]
  >;
  readonly countries: ReadonlyArray<readonly [code: string, name: string]>;
}
interface Region {
  readonly country: number;
  readonly name: string;
  readonly polygons: ReadonlyArray<ReadonlyArray<Ring>>;
  readonly box: readonly [west: number, south: number, east: number, north: number];
}
export interface World {
  readonly regions: ReadonlyArray<Region>;
  readonly countries: WorldFile["countries"];
  /** De loin puis de près ; chaque fois : côtes, frontières de pays, limites de régions. */
  readonly contours: ReadonlyArray<ReadonlyArray<Float32Array>>;
  /** Triangles : x, y, z, numéro de région. */
  readonly fill: Float32Array;
}

const contains = (ring: Ring, [x, y]: Point) => {
  let inside = false;
  let [px, py] = ring.at(-1)!;
  for (const [qx, qy] of ring) {
    if (qy > y !== py > y && x < ((px - qx) * (y - qy)) / (py - qy) + qx) inside = !inside;
    [px, py] = [qx, qy];
  }
  return inside;
};
const boxOf = (polygons: Region["polygons"]): Region["box"] => {
  let [west, south, east, north] = [180, 90, -180, -90];
  for (const [outline] of polygons)
    for (const [x, y] of outline!) {
      west = Math.min(west, x);
      south = Math.min(south, y);
      east = Math.max(east, x);
      north = Math.max(north, y);
    }
  return [west, south, east, north];
};
const isInRegion = ({ box, polygons }: Region, at: Point) =>
  at[0] >= box[0] &&
  at[0] <= box[2] &&
  at[1] >= box[1] &&
  at[1] <= box[3] &&
  polygons.some(
    ([outline, ...holes]) => contains(outline!, at) && !holes.some((hole) => contains(hole, at)),
  );

/** La région sous un point, -1 en mer. */
export const regionAt = ({ regions }: World, at: Point) =>
  regions.findIndex((region) => isInRegion(region, at));

const flatDistance = (a: Point, b: Point) =>
  Math.hypot((a[0] - b[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD), a[1] - b[1]);

/** Où poser une commande. Un point tombé en mer va à la région la plus proche ; sans lieu connu, au milieu du pays. */
export function placeOrder(
  world: World,
  { place, country }: Pick<GlobeOrder, "place" | "country">,
) {
  const code = world.countries.findIndex(([iso]) => iso !== "" && iso === country);
  const own = world.regions.flatMap((region, index) =>
    region.country === code ? [{ region, index }] : [],
  );
  if (place === null) {
    const size = ({ box }: Region) => (box[2] - box[0]) * (box[3] - box[1]);
    const largest = own.toSorted((a, b) => size(b.region) - size(a.region))[0];
    if (!largest) return null;
    const { box } = largest.region;
    return {
      region: largest.index,
      p: onSphere((box[0] + box[2]) / 2, (box[1] + box[3]) / 2),
    };
  }
  const at: Point = [place.lon, place.lat];
  const p = onSphere(...at);
  const inside = own.find(({ region }) => isInRegion(region, at))?.index ?? regionAt(world, at);
  if (inside >= 0) return { region: inside, p };
  let nearest = { region: -1, distance: Infinity };
  for (const { region, index } of own)
    for (const [outline] of region.polygons)
      for (const point of outline!) {
        const distance = flatDistance(point, at);
        if (distance < nearest.distance) nearest = { region: index, distance };
      }
  return nearest.region < 0 ? null : { region: nearest.region, p };
}

/** Un segment plus court qu'un pixel ne se voit pas mais se paie : de loin, on en saute. En degrés. */
const FAR_GAP = 0.3;
const thin = (arc: Ring, gap: number) => {
  let last = arc[0]!;
  return arc.filter((point, index) => {
    const isKept =
      index === 0 || index === arc.length - 1 || flatDistance(point, last) > gap || gap === 0;
    if (isKept) last = point;
    return isKept;
  });
};
/** Les bords de la carte à plat : le 180e méridien et le pôle Sud. */
const isSeam = (a: Point, b: Point) =>
  (Math.abs(a[0]) > 179.9 && Math.abs(b[0]) > 179.9) || (a[1] < -89 && b[1] < -89);

export function buildWorld(file: WorldFile): World {
  const [sx, sy] = file.transform.scale;
  const [tx, ty] = file.transform.translate;
  const arcs = file.arcs.map((arc): Ring => {
    let [x, y] = [0, 0];
    return arc.map(([dx, dy]) => {
      x += dx;
      y += dy;
      return [x * sx + tx, y * sy + ty];
    });
  });
  const owners = arcs.map((): number[] => []);
  const ringOf = (ids: ReadonlyArray<number>): Ring =>
    ids.flatMap((id, index) => {
      const arc = id < 0 ? arcs[~id]!.toReversed() : arcs[id]!;
      return index === 0 ? arc : arc.slice(1);
    });
  const regions = file.regions.map(([polygons, country, name], index): Region => {
    for (const id of polygons.flat(2)) owners[id < 0 ? ~id : id]!.push(index);
    const shapes = polygons.map((rings) => rings.map(ringOf));
    return { country, name, polygons: shapes, box: boxOf(shapes) };
  });

  const contoursOf = (gap: number) => {
    const lines: [number[], number[], number[]] = [[], [], []];
    arcs.forEach((full, index) => {
      const arc = thin(full, gap);
      const [a, b] = owners[index]!;
      // Un seul voisin : une côte. Deux pays : une frontière. Deux régions d'un pays : une limite de région.
      const kind = b === undefined ? 0 : regions[a!]!.country === regions[b]!.country ? 2 : 1;
      for (const [step, to] of arc.entries()) {
        const from = arc[step - 1];
        if (from === undefined || isSeam(from, to)) continue;
        const cuts =
          Math.ceil(Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])) / 2) || 1;
        let last = onSphere(...from);
        for (let cut = 1; cut <= cuts; cut += 1) {
          const part = cut / cuts;
          const next = onSphere(
            from[0] + (to[0] - from[0]) * part,
            from[1] + (to[1] - from[1]) * part,
          );
          lines[kind].push(...last, ...next);
          last = next;
        }
      }
    });
    return lines.map((line) => new Float32Array(line));
  };

  const fill: number[] = [];
  // Des triangles assez petits pour suivre la courbure de la Terre.
  const cover = (a: Point, b: Point, c: Point, region: number) => {
    const sides = [flatDistance(a, b), flatDistance(b, c), flatDistance(c, a)];
    const longest = Math.max(...sides);
    if (longest < 3.5) {
      for (const point of [a, b, c]) fill.push(...onSphere(...point), region);
      return;
    }
    // Le plus grand côté d'abord.
    const [p, q, r] =
      longest === sides[0] ? [a, b, c] : longest === sides[1] ? [b, c, a] : [c, a, b];
    const half: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    cover(p, half, r, region);
    cover(half, q, r, region);
  };
  regions.forEach(({ polygons }, region) => {
    for (const rings of polygons) {
      const open = rings.map((ring) => ring.slice(0, -1));
      const points = open.flat();
      const holes: number[] = [];
      let count = 0;
      for (const ring of open) {
        if (count > 0) holes.push(count);
        count += ring.length;
      }
      const corners = earcut(points.flat(), holes);
      for (let index = 0; index < corners.length; index += 3)
        cover(
          points[corners[index]!]!,
          points[corners[index + 1]!]!,
          points[corners[index + 2]!]!,
          region,
        );
    }
  });
  return {
    regions,
    countries: file.countries,
    contours: [contoursOf(FAR_GAP), contoursOf(0)],
    fill: new Float32Array(fill),
  };
}

let loaded: Promise<World | null> | null = null;
/** Une fois par fenêtre ; null si la carte n'a pas pu être lue, et la prochaine ouverture réessaie. */
export const loadWorld = () =>
  (loaded ??= fetch(worldUrl)
    .then(async (response) => buildWorld((await response.json()) as WorldFile))
    .catch(() => {
      loaded = null;
      return null;
    }));
