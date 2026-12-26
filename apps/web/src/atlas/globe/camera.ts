// [Atlas] A36 : d'où l'on regarde la Terre. Le Nord reste en haut. Logique pure.
import { dot, RAD, unit, type Vec } from "./world";

export interface Camera {
  readonly lon: number;
  readonly lat: number;
  /** Au-dessus du sol, en rayons de la Terre. */
  readonly alt: number;
}
export interface Lens {
  readonly width: number;
  readonly height: number;
  readonly focal: number;
  /** Décalage du centre vers le bas, en pixels. */
  readonly shift: number;
}
/** L'Atlantique, de face : l'Europe et l'Amérique du Nord d'un coup d'œil. */
export const HOME: Camera = { lon: -37, lat: 35, alt: 2 };
export const CLOSEST = 0.016;
export const FARTHEST = HOME.alt * 1.15;
/** 1 quand la Terre entière est à l'écran. */
export const zoomOf = ({ alt }: Camera) => HOME.alt / alt;
/** La distance qui donne à la Terre entière ce rayon à l'écran, en pixels. */
export const focalOf = (radius: number) => radius * Math.sqrt((HOME.alt + 1) ** 2 - 1);

/** Trois lignes : la droite, le haut et l'avant de l'écran. */
export function rowsOf({ lon, lat }: Camera): readonly [Vec, Vec, Vec] {
  const [cl, sl] = [Math.cos(lon * RAD), Math.sin(lon * RAD)];
  const [cf, sf] = [Math.cos(lat * RAD), Math.sin(lat * RAD)];
  return [
    [cl, 0, -sl],
    [-sf * sl, cf, -sf * cl],
    [cf * sl, sf, cf * cl],
  ];
}
export function toScreen(camera: Camera, lens: Lens, p: Vec) {
  const [x, y, z] = rowsOf(camera).map((row) => dot(row, p)) as [number, number, number];
  const size = lens.focal / (camera.alt + 1 - z);
  return {
    x: lens.width / 2 + x * size,
    y: lens.height / 2 + lens.shift - y * size,
    /** Devant l'horizon, ou assez haut pour dépasser derrière lui. */
    isFront: z > 1 / (camera.alt + 1) || Math.hypot(x, y) > 1,
  };
}
/** Le point de la Terre sous un pixel ; null à côté du globe. */
export function toGround(camera: Camera, lens: Lens, x: number, y: number): Vec | null {
  const distance = camera.alt + 1;
  const ray = unit([
    (x - lens.width / 2) / lens.focal,
    (lens.height / 2 + lens.shift - y) / lens.focal,
    -1,
  ]);
  const along = distance * ray[2];
  const inside = along * along - distance * distance + 1;
  if (inside < 0) return null;
  const reach = -along - Math.sqrt(inside);
  const hit: Vec = [ray[0] * reach, ray[1] * reach, distance + ray[2] * reach];
  const [right, up, front] = rowsOf(camera);
  const axis = (index: 0 | 1 | 2) =>
    right[index] * hit[0] + up[index] * hit[1] + front[index] * hit[2];
  return [axis(0), axis(1), axis(2)];
}
export const turnBy = (camera: Camera, lon: number, lat: number): Camera => ({
  ...camera,
  lon: ((((camera.lon + lon + 180) % 360) + 360) % 360) - 180,
  lat: Math.max(-85, Math.min(85, camera.lat + lat)),
});
/** Le chemin le plus court vers un autre point de vue, en degrés, et sa longueur en radians. */
export function wayTo({ lon, lat }: Camera, to: Pick<Camera, "lon" | "lat">) {
  const dlon = ((((to.lon - lon + 180) % 360) + 360) % 360) - 180;
  const dlat = to.lat - lat;
  return { dlon, dlat, angle: Math.hypot(dlon * Math.cos(to.lat * RAD), dlat) * RAD };
}
