// [Atlas] A36 : les cases du globe, des hexagones de même taille partout. Un icosaèdre (20 triangles) dont chaque
// face est découpée en n ; le même calcul est refait par la carte graphique dans `painter.ts`.
import { cross, dot, unit, type Vec } from "./world";

/** Place d'une face dans la texture des cases : le découpage le plus fin, plus un. */
export const GRID = 129;
/** Découpages possibles, du plus grossier au plus fin : 440 à 60 km. */
export const FINENESS = [16, 24, 32, 48, 64, 96, 128] as const;
/** Angle au centre d'une arête de l'icosaèdre, en radians. */
export const EDGE = 1.107;

interface Face {
  readonly corners: readonly [Vec, Vec, Vec];
  /** Le produit d'un point par ces trois lignes donne sa place dans la face. */
  readonly rows: readonly [Vec, Vec, Vec];
}
export const FACES: ReadonlyArray<Face> = (() => {
  const golden = (1 + Math.sqrt(5)) / 2;
  const corners: Vec[] = [-1, 1].flatMap((a) =>
    [-golden, golden].flatMap((b) => [unit([0, a, b]), unit([a, b, 0]), unit([b, 0, a])]),
  );
  const isNear = (a: Vec, b: Vec) => dot(a, b) > 0.4;
  return corners.flatMap((a, i) =>
    corners.flatMap((b, j) =>
      corners.flatMap((c, k): Face[] => {
        if (!(i < j && j < k) || !isNear(a, b) || !isNear(b, c) || !isNear(a, c)) return [];
        // Toutes les faces tournent dans le même sens.
        const [q, r] = dot(a, cross(b, c)) < 0 ? [c, b] : [b, c];
        return [{ corners: [a, q, r], rows: [cross(q, r), cross(r, a), cross(a, q)] }];
      }),
    ),
  );
})();

const onFace = (p: Vec, { rows }: Face): Vec => [dot(p, rows[0]), dot(p, rows[1]), dot(p, rows[2])];

export interface Cell {
  readonly id: string;
  /** Ses pixels dans la texture : au bord d'une face, une case en a un par face voisine. */
  readonly texels: ReadonlyArray<readonly [x: number, y: number]>;
}
/** La case qui contient un point. */
export function cellOf(p: Vec, n: number): Cell {
  const face = FACES.find((entry) => Math.min(...onFace(p, entry)) >= -1e-9)!;
  const place = onFace(p, face);
  const sum = place[0] + place[1] + place[2];
  const exact = place.map((value) => (value * n) / sum);
  const rounded = exact.map(Math.round);
  const gaps = exact.map((value, axis) => Math.abs(value - rounded[axis]!));
  const over = rounded[0]! + rounded[1]! + rounded[2]! - n;
  if (over !== 0) rounded[gaps.indexOf(Math.max(...gaps))]! -= over;
  const [a, b, c] = face.corners;
  const along = (axis: 0 | 1 | 2) =>
    rounded[0]! * a[axis] + rounded[1]! * b[axis] + rounded[2]! * c[axis];
  const center = unit([along(0), along(1), along(2)]);
  const texels = FACES.flatMap((entry, index) => {
    const [x, y, z] = onFace(center, entry);
    if (Math.min(x, y, z) < -1e-6) return [];
    const total = x + y + z;
    return [
      [
        (index % 5) * GRID + Math.round((x * n) / total),
        Math.floor(index / 5) * GRID + Math.round((y * n) / total),
      ] as const,
    ];
  });
  return { id: center.map((value) => value.toFixed(4)).join(), texels };
}
