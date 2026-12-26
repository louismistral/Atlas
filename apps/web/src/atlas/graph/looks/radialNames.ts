// [Atlas] A35 : les noms écrits le long d'un rayon. En mouvement, ce sont des images : retracer un texte tourné à
// chaque taille coûte cent fois plus cher, et Link circle en a des centaines.
import { textWidth } from "../names";
import { at, type LookFrame, screenOf } from "./look";

export interface RadialName {
  readonly text: string;
  readonly font: string;
  readonly color: string;
  readonly alpha: number;
  readonly radius: number;
  readonly angle: number;
  /** Il commence au rayon et s'éloigne du centre ; sinon il y finit. */
  readonly outward?: boolean;
}
const LINE = 16;
/** De la place autour d'un nom : une lettre peut dépasser de sa largeur. */
const PAD = 2;
const SHEET = 2048;
/** Tous les noms d'un mouvement, à plat, `size` fois plus grands que dans le graphe. */
interface Sheet {
  readonly size: number;
  readonly context: OffscreenCanvasRenderingContext2D;
  readonly spots: Map<string, readonly [x: number, y: number, width: number]>;
  x: number;
  y: number;
}
let sheet: Sheet | null = null;
const keyOf = ({ text, font, color }: RadialName) => `${font}|${color}|${text}`;

/** Les noms d'une image. Tournés pour rester lisibles à l'endroit ; ceux hors de l'écran ne se dessinent pas. */
export function drawRadialNames(
  { context, isMoving }: Pick<LookFrame, "context" | "isMoving">,
  names: ReadonlyArray<RadialName>,
) {
  const isOnScreen = screenOf(context);
  const shown = names.flatMap((name) => {
    const { text, font, radius, angle, outward = true } = name;
    const width = textWidth(context, font, text);
    const [x, y] = at(radius, angle);
    const [endX, endY] = at(outward ? radius + width : radius - width, angle);
    const isSeen = isOnScreen(
      Math.min(x, endX) - LINE,
      Math.min(y, endY) - LINE,
      Math.max(x, endX) + LINE,
      Math.max(y, endY) + LINE,
    );
    const isFlipped = Math.cos(angle) < 0;
    const turn = isFlipped ? angle + Math.PI : angle;
    return isSeen ? [{ name, width, x, y, turn, isLeft: isFlipped !== outward }] : [];
  });
  const base = context.getTransform();
  if (isMoving) layFlat(shown, Math.min(8, 2 ** Math.ceil(Math.log2(base.a))));
  else sheet = null;
  context.textBaseline = "middle";
  for (const { name, width, x, y, turn, isLeft } of shown) {
    context.globalAlpha = name.alpha;
    context.translate(x, y);
    context.rotate(turn);
    const spot = sheet?.spots.get(keyOf(name));
    if (sheet && spot) {
      const [left, top, wide] = spot;
      const tall = LINE * sheet.size;
      context.drawImage(
        sheet.context.canvas,
        left,
        top,
        wide,
        tall,
        (isLeft ? 0 : -width) - PAD,
        -LINE / 2,
        wide / sheet.size,
        LINE,
      );
    } else {
      context.font = name.font;
      context.fillStyle = name.color;
      context.textAlign = isLeft ? "left" : "right";
      context.fillText(name.text, 0, 0);
    }
    context.setTransform(base);
  }
}

/** Écrit d'abord tous les noms qui manquent : copier l'image entre deux ajouts la dupliquerait à chaque fois. */
function layFlat(
  shown: ReadonlyArray<{ readonly name: RadialName; readonly width: number }>,
  size: number,
) {
  if (sheet?.size !== size) {
    const context = new OffscreenCanvas(SHEET, SHEET).getContext("2d")!;
    sheet = { size, context, spots: new Map(), x: 0, y: 0 };
  }
  const { context, spots } = sheet;
  const tall = LINE * size;
  for (const { name, width } of shown) {
    const key = keyOf(name);
    if (spots.has(key)) continue;
    const wide = Math.ceil((width + 2 * PAD) * size);
    if (sheet.x + wide > SHEET) [sheet.x, sheet.y] = [0, sheet.y + tall];
    // Plus de place : les suivants sont écrits normalement.
    if (sheet.y + tall > SHEET || wide > SHEET) return;
    context.setTransform(size, 0, 0, size, sheet.x + PAD * size, sheet.y + tall / 2);
    context.font = name.font;
    context.fillStyle = name.color;
    context.textBaseline = "middle";
    context.fillText(name.text, 0, 0);
    spots.set(key, [sheet.x, sheet.y, wide]);
    sheet.x += wide;
  }
}
