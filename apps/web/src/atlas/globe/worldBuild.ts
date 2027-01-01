// [Atlas] A36 : du fichier de contours aux tableaux de la carte graphique. Tourne hors de la fenêtre, dans
// `world.worker.ts` : un quart de seconde de calcul qui la figerait.
import earcut from "./earcut.js";
import {
  cross,
  dot,
  flatDistance,
  type Mesh,
  onSphere,
  type Patch,
  type Point,
  type Region,
  unit,
  type Vec,
  type World,
} from "./world";

type Ring = ReadonlyArray<Point>;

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
/**
 * L'outre-mer et les terres loin de leur pays (Louis, 2027-01-01) : la carte les y rattache, on les compte à part.
 * Un code à deux lettres quand Etsy en a un pour elles.
 */
const OVERSEAS: ReadonlyArray<
  readonly [
    country: string,
    land: readonly [code: string, name: string],
    regions: ReadonlyArray<string>,
  ]
> = [
  ["US", ["", "Alaska"], ["Alaska"]],
  ["US", ["", "Hawaii"], ["Hawaii"]],
  ["FR", ["GF", "French Guiana"], ["Guyane française"]],
  ["FR", ["GP", "Guadeloupe"], ["Guadeloupe"]],
  ["FR", ["MQ", "Martinique"], ["Martinique"]],
  ["FR", ["RE", "Réunion"], ["Réunion"]],
  ["FR", ["YT", "Mayotte"], ["Mayotte"]],
  ["NL", ["BQ", "Caribbean Netherlands"], ["Bonaire", "Saba", "Sint Eustatius"]],
  ["NO", ["SJ", "Svalbard"], ["Svalbard"]],
  ["NO", ["BV", "Bouvet Island"], ["Bouvet Island"]],
  ["ES", ["", "Canary Islands"], ["Canary Is."]],
  ["PT", ["", "Azores"], ["Azores"]],
  ["PT", ["", "Madeira"], ["Madeira"]],
  ["EC", ["", "Galápagos"], ["Galápagos"]],
];
/** Cases par axe du cube qui entoure la Terre : une centaine de morceaux touchent sa surface. */
const PATCHES = 6;
/** Range triangles (3 indices) ou segments (1) par morceaux de Terre voisins : on ne dessine que ceux qu'on voit. */
function gather(
  pieces: ReadonlyArray<number>,
  size: 1 | 3,
  at: (index: number) => Vec,
): { readonly indices: Uint32Array; readonly patches: ReadonlyArray<Patch> } {
  const step = (value: number) => Math.min(PATCHES - 1, Math.floor(((value + 1) / 2) * PATCHES));
  const found: number[][] = Array.from({ length: PATCHES ** 3 }, () => []);
  for (let index = 0; index < pieces.length; index += size) {
    const [x, y, z] = at(pieces[index]!);
    const patch = found[(step(x) * PATCHES + step(y)) * PATCHES + step(z)]!;
    for (let corner = 0; corner < size; corner += 1) patch.push(pieces[index + corner]!);
  }
  let from = 0;
  const patches = found.flatMap((patch): Patch[] => {
    if (patch.length === 0) return [];
    const spots = patch.flatMap((index) => (size === 1 ? [at(index), at(index + 1)] : [at(index)]));
    let [x, y, z] = [0, 0, 0];
    for (const spot of spots) [x, y, z] = [x + spot[0], y + spot[1], z + spot[2]];
    const center = unit([x, y, z]);
    let closest = 1;
    for (const spot of spots) closest = Math.min(closest, dot(center, unit(spot)));
    const made = { center, reach: Math.acos(closest), from, count: patch.length };
    from += patch.length;
    return [made];
  });
  return { indices: new Uint32Array(found.flat()), patches };
}

/** Un segment plus court qu'un pixel ne se voit pas mais se paie : de loin, on en saute. En degrés. */
const FAR_GAP = 0.3;
const thin = (arc: Ring, gap: number) => {
  if (gap === 0) return arc;
  let last = arc[0]!;
  return arc.filter((point, index) => {
    const isKept = index === 0 || index === arc.length - 1 || flatDistance(point, last) > gap;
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
  const ringOf = (ids: ReadonlyArray<number>, lines: ReadonlyArray<Ring> = arcs): Ring =>
    ids.flatMap((id, index) => {
      const arc = id < 0 ? lines[~id]!.toReversed() : lines[id]!;
      return index === 0 ? arc : arc.slice(1);
    });
  const outlines: number[] = [];
  const regions = file.regions.map(([polygons, country, name], index): Region => {
    for (const id of polygons.flat(2)) owners[id < 0 ? ~id : id]!.push(index);
    let [west, south, east, north] = [180, 90, -180, -90];
    const shapes = polygons.map((rings) =>
      rings.map((ids, hole) => {
        const from = outlines.length / 2;
        for (const [x, y] of ringOf(ids)) {
          outlines.push(x, y);
          if (hole > 0) continue;
          west = Math.min(west, x);
          south = Math.min(south, y);
          east = Math.max(east, x);
          north = Math.max(north, y);
        }
        return [from, outlines.length / 2] as const;
      }),
    );
    const overseas = OVERSEAS.findIndex(
      ([code, , names]) => code === file.countries[country]![0] && names.includes(name),
    );
    const land = overseas < 0 ? country : file.countries.length + overseas;
    return { country, land, name, polygons: shapes, box: [west, south, east, north] };
  });

  const points: number[] = [];
  const contoursOf = (gap: number) => {
    const segments: [number[], number[], number[]] = [[], [], []];
    arcs.forEach((full, index) => {
      const arc = thin(full, gap);
      const [a, b] = owners[index]!;
      // Un seul voisin : une côte. Deux pays : une frontière. Deux régions d'un pays : une limite de région.
      const kind = b === undefined ? 0 : regions[a!]!.country === regions[b]!.country ? 2 : 1;
      points.push(...onSphere(...arc[0]!));
      for (const [step, to] of arc.entries()) {
        const from = arc[step - 1];
        if (from === undefined) continue;
        const isDrawn = !isSeam(from, to);
        const cuts =
          Math.ceil(Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])) / 2) || 1;
        for (let cut = 1; cut <= cuts; cut += 1) {
          const part = cut / cuts;
          if (isDrawn) segments[kind].push(points.length / 3 - 1);
          points.push(
            ...onSphere(from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part),
          );
        }
      }
    });
    return segments.map((starts) =>
      gather(starts, 1, (index) => [
        points[index * 3]!,
        points[index * 3 + 1]!,
        points[index * 3 + 2]!,
      ]),
    );
  };
  const contours = [contoursOf(FAR_GAP), contoursOf(0)];

  const meshOf = (gap: number): Mesh => {
    const lines = arcs.map((arc) => thin(arc, gap));
    const corners: number[] = [];
    const triangles: number[] = [];
    let region = 0;
    let placed = new Map<Point, number>();
    const place = (point: Point) => {
      const known = placed.get(point);
      if (known !== undefined) return known;
      const index = corners.length / 4;
      placed.set(point, index);
      corners.push(...onSphere(...point).map((value) => Math.round(value * 32767)), region);
      return index;
    };
    const at = (index: number): Vec => [
      corners[index * 4]!,
      corners[index * 4 + 1]!,
      corners[index * 4 + 2]!,
    ];
    // Des triangles assez petits pour suivre la courbure de la Terre.
    const cover = (a: Point, b: Point, c: Point) => {
      const [ab, bc, ca] = [flatDistance(a, b), flatDistance(b, c), flatDistance(c, a)];
      const longest = Math.max(ab, bc, ca);
      if (longest < 3.5) {
        const [i, j, k] = [place(a), place(b), place(c)];
        const outward = dot(cross(at(i), at(j)), at(k));
        if (outward > 0) triangles.push(i, j, k);
        else if (outward < 0) triangles.push(i, k, j);
        return;
      }
      // Le plus grand côté d'abord.
      const [p, q, r] = longest === ab ? [a, b, c] : longest === bc ? [b, c, a] : [c, a, b];
      const half: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      cover(p, half, r);
      cover(half, q, r);
    };
    file.regions.forEach(([polygons], index) => {
      region = index;
      for (const rings of polygons) {
        placed = new Map();
        const open = rings.map((ids) => ringOf(ids, lines).slice(0, -1));
        const points = open.flat();
        const holes: number[] = [];
        let count = 0;
        for (const ring of open) {
          if (count > 0) holes.push(count);
          count += ring.length;
        }
        const ears = earcut(points.flat(), holes);
        for (let ear = 0; ear < ears.length; ear += 3)
          cover(points[ears[ear]!]!, points[ears[ear + 1]!]!, points[ears[ear + 2]!]!);
      }
    });
    const spots = new Int16Array(corners);
    return { corners: spots, ...gather(triangles, 3, (index) => unit(at(index))) };
  };
  return {
    regions,
    outlines: new Float32Array(outlines),
    countries: [...file.countries, ...OVERSEAS.map(([, land]) => land)],
    points: new Float32Array(points),
    contours,
    fill: [meshOf(FAR_GAP), meshOf(0)],
  };
}
