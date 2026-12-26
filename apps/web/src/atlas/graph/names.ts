// [Atlas] A35 : ce que coûte la place des noms, gardé petit : un graphe entier en essaie des milliers à chaque image.
type Box = readonly [left: number, top: number, right: number, bottom: number];

/** Les noms déjà placés, rangés par lignes de cette hauteur : seuls ceux des mêmes lignes peuvent se toucher. */
export function createTaken(height: number) {
  const rows = new Map<number, Box[]>();
  const rowOf = (y: number) => Math.floor(y / height);
  return {
    /** Un nom couvre ce point. */
    covers: (x: number, y: number) =>
      rows.get(rowOf(y))?.some((box) => box[0] < x && box[2] > x && box[1] < y && box[3] > y) ===
      true,
    overlaps: (box: Box) => {
      const touches = (other: Box) =>
        box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1];
      for (let row = rowOf(box[1]); row <= rowOf(box[3]); row += 1)
        if (rows.get(row)?.some(touches)) return true;
      return false;
    },
    add: (box: Box) => {
      for (let row = rowOf(box[1]); row <= rowOf(box[3]); row += 1) {
        const same = rows.get(row);
        if (same) same.push(box);
        else rows.set(row, [box]);
      }
    },
  };
}

const FONTS_KEPT = 32;
const widths = new Map<string, Map<string, number>>();
// Une police qui finit de charger change tout.
if (typeof document !== "undefined")
  document.fonts.addEventListener("loadingdone", () => widths.clear());

/** La largeur d'un texte, mesurée une fois. Peut changer la police de `context`. */
export function textWidth(context: CanvasRenderingContext2D, font: string, text: string) {
  let known = widths.get(font);
  if (!known) {
    // La taille suit le zoom : chaque pas en fait une nouvelle.
    if (widths.size >= FONTS_KEPT) widths.clear();
    known = new Map();
    widths.set(font, known);
  }
  let width = known.get(text);
  if (width === undefined) {
    context.font = font;
    width = context.measureText(text).width;
    known.set(text, width);
  }
  return width;
}
