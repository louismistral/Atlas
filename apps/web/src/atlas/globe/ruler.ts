// [Atlas] A36 : la règle du temps et le graphe dessous, sur les mêmes jours. La date choisie reste au milieu.
import { dayDate, formatDay, type Series } from "./orders";

export const DAY_PX = 9;
export const RULER_HEIGHT = 100;
const CHART_TOP = 32;
const CHART_BASE = 96;

export interface RulerPicture {
  readonly width: number;
  readonly day: number;
  readonly today: number;
  readonly hovered: number | null;
  readonly series: Series;
  readonly isTotal: boolean;
  readonly ink: string;
  readonly accent: string;
  readonly fontFamily: string;
}
export function drawRuler(canvas: HTMLCanvasElement, picture: RulerPicture) {
  const { width, day, today, hovered, series, isTotal, ink, accent } = picture;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const [pixels, lines] = [Math.round(width * ratio), Math.round(RULER_HEIGHT * ratio)];
  if (canvas.width !== pixels || canvas.height !== lines)
    Object.assign(canvas, { width: pixels, height: lines });
  const context = canvas.getContext("2d")!;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, RULER_HEIGHT);
  const xOf = (at: number) => width / 2 + (at - day) * DAY_PX;
  const first = Math.floor(day - width / 2 / DAY_PX) - 1;
  const last = Math.ceil(day + width / 2 / DAY_PX) + 1;

  context.fillStyle = ink;
  context.font = `500 11px ${picture.fontFamily}`;
  for (let at = first; at <= last; at += 1) {
    const date = dayDate(at);
    const isMonth = date.getUTCDate() === 1;
    const isWeek = date.getUTCDay() === 1;
    const left = Math.round(xOf(at));
    context.globalAlpha = (isMonth ? 0.9 : isWeek ? 0.5 : 0.24) * (at > today ? 0.45 : 1);
    const length = isMonth ? 14 : isWeek ? 7 : 4;
    context.fillRect(left, 22 - length, 1, length);
    if (!isMonth) continue;
    const isYear = date.getUTCMonth() === 0;
    const name = formatDay(at, { month: "long", ...(isYear && { year: "numeric" }) });
    context.fillText(name, left + 6, 15);
  }

  const { from, values, high, low } = series;
  const yOf = (value: number) =>
    CHART_BASE - ((value - low) / (high - low)) * (CHART_BASE - CHART_TOP);
  const zero = yOf(0);
  const picked = Math.floor(day);
  const start = Math.max(first, from);
  const end = Math.min(last, from + values.length - 1);
  if (isTotal && start <= end) {
    context.beginPath();
    for (let at = start; at <= end; at += 1) context.lineTo(xOf(at + 0.5), yOf(values[at - from]!));
    context.globalAlpha = 0.85;
    context.strokeStyle = ink;
    context.lineWidth = 1.75;
    context.lineJoin = "round";
    context.stroke();
    context.lineTo(xOf(end + 0.5), zero);
    context.lineTo(xOf(start + 0.5), zero);
    context.globalAlpha = 0.09;
    context.fill();
  }
  if (!isTotal)
    for (let at = start; at <= end; at += 1) {
      const value = values[at - from]!;
      if (value === 0) continue;
      const height = Math.max(1.5, Math.abs(yOf(value) - zero));
      context.globalAlpha = at === picked ? 1 : at === hovered ? 0.8 : value < 0 ? 0.3 : 0.5;
      context.beginPath();
      context.roundRect(
        xOf(at) + 1.5,
        value < 0 ? zero : zero - height,
        DAY_PX - 3,
        height,
        value < 0 ? [0, 0, 2, 2] : [2, 2, 0, 0],
      );
      context.fill();
    }
  context.globalAlpha = 0.16;
  context.fillRect(0, Math.round(zero), width, 1);
  context.globalAlpha = 1;
  context.fillStyle = accent;
  context.fillRect(Math.round(width / 2) - 0.75, 4, 1.5, RULER_HEIGHT - 4);
  const value = values[picked - from];
  if (!isTotal || value === undefined) return;
  context.beginPath();
  context.arc(width / 2, yOf(value), 3.5, 0, 7);
  context.fill();
}
