// [Atlas] A36 : les cases du globe, des hexagones de même taille partout. Un icosaèdre (20 triangles) dont chaque
// face est découpée en n ; le même calcul est refait par la carte graphique dans `painter.ts`.
import { cross, dot, unit, type Vec } from "./world";

/** Découpages possibles : des cases de 100, 50 et 10 km. */
export const FINENESS = [70, 141, 705] as const;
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
  /** Ses numéros dans la table des couleurs : au bord d'une face, une case en a un par face voisine. */
  readonly keys: ReadonlyArray<number>;
}
/** Places dans la table, un carré de `SIDE` ; et combien la carte graphique en essaie avant d'abandonner. */
export const SIDE = 128;
export const TRIES = 8;
/** Le même calcul que dans `painter.ts`. */
const firstSlot = (key: number) => Math.imul(key, 0x9e3779b9) >>> 18;
/**
 * Range la couleur d'une case dans la table, deux nombres par place : son numéro, sa couleur. Une image de toute la
 * Terre ferait cinq millions de cases à 10 km ; seules celles qui ont une commande y sont.
 */
export function putCell(table: Uint32Array, { keys }: Cell, color: number) {
  for (const key of keys)
    // shortcut: une case de plus sans place libre ne se colore pas, agrandir SIDE au-delà de 5 000 cases remplies
    for (let step = 0; step < TRIES; step += 1) {
      const slot = ((firstSlot(key) + step) % (SIDE * SIDE)) * 2;
      if (table[slot] !== 0 && table[slot] !== key) continue;
      table.set([key, color], slot);
      break;
    }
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
  const keys = FACES.flatMap((entry, index) => {
    const [x, y, z] = onFace(center, entry);
    if (Math.min(x, y, z) < -1e-6) return [];
    const total = x + y + z;
    const [column, row] = [Math.round((x * n) / total), Math.round((y * n) / total)];
    return [(index * 1024 + column) * 1024 + row + 1];
  });
  return { id: center.map((value) => value.toFixed(4)).join(), keys };
}
