// [Atlas] A35 : Tokens. Chaque markdown en anneau, comme Link circle, avec une barre d'autant plus longue qu'il coûte
// cher à lire pour un agent. Les dossiers du plus lourd au plus léger, et leurs fichiers aussi.
import { graphIsMarkdown } from "@t3tools/contracts/atlas";

import type { GraphNode } from "../graph";
import { linkGraph } from "../links";
import { formatTokens } from "../tokens";
import {
  at,
  folderLabel,
  inkOf,
  line,
  type LookFrame,
  type PlaceLook,
  screenOf,
  short,
  sum,
  TAU,
  withoutNumber,
} from "./look";
import { groupNotes } from "./linkCircle";
import { drawRadialNames, type RadialName } from "./radialNames";

const UNNAMED = 3.4;
const GAP = 14;
const BAR = 120;
/** Les plus lourds portent leur nom, écrit plus gros quand le cercle est grand ; les autres le montrent au survol. */
const FEW = { most: 90, letter: 10, longest: 27 };
const MANY = { most: 60, letter: 13.5, longest: 22 };
const LEAST_NAMED = 700;
/** Tous les fichiers légers ensemble ne prennent pas plus que ça : ils ne sont là que pour la forme. */
const LIGHT = 900;

export const placeTokenCircle: PlaceLook = (data, view) => {
  const loose = linkGraph(data, { ...view, notion: false }).nodes.filter(({ path }) =>
    graphIsMarkdown(path),
  );
  const tokensOf = ({ tokens = 0 }: GraphNode) => tokens;
  const { most: mostNamed, letter, longest } = loose.length > 250 ? MANY : FEW;
  const least = Math.max(
    LEAST_NAMED,
    loose.map(tokensOf).toSorted((a, b) => b - a)[mostNamed] ?? 0,
  );
  const isNamed = (node: GraphNode) => tokensOf(node) > least;
  const total = sum(loose.map(tokensOf));
  const groups = [...groupNotes(loose, data.tree[0])]
    .map(([name, nodes]) => ({
      name,
      nodes: nodes.toSorted((a, b) => tokensOf(b) - tokensOf(a)),
      tokens: sum(nodes.map(tokensOf)),
    }))
    .toSorted((a, b) => b.tokens - a.tokens);
  const light = Math.min(UNNAMED, LIGHT / loose.length);
  const widthOf = (node: GraphNode) => (isNamed(node) ? letter * 1.2 : light);
  const around = sum(loose.map(widthOf)) + groups.length * GAP;
  const ring = Math.max(200, around / TAU);
  const turn = TAU / Math.max(1, around);
  const most = Math.max(1, ...loose.map(tokensOf));
  const barOf = (node: GraphNode) => 2 + Math.sqrt(tokensOf(node) / most) * BAR;

  const nodes: GraphNode[] = [];
  const arcs: Array<{ name: string; tokens: number; from: number; to: number; first: number }> = [];
  let angle = -Math.PI / 2;
  for (const { name, nodes: own, tokens } of groups) {
    const from = angle;
    const first = nodes.length;
    for (const node of own) {
      const width = widthOf(node) * turn;
      const [x, y] = at(ring, angle + width / 2);
      nodes.push({ ...node, level: 1, x, y, angle: angle + width / 2, radius: ring });
      angle += width;
    }
    arcs.push({ name, tokens, from, to: angle, first });
    angle += GAP * turn;
  }

  const paintCenter = ({ context, colors, fontFamily, scale }: LookFrame, focus: number) => {
    const node = nodes[focus];
    const tokens = node ? tokensOf(node) : total;
    const by = Math.max(1, Math.min(2.2, 1 / scale)) * Math.min(1.6, ring / 200);
    const write = (text: string, top: number, font: string, color: string) => {
      context.font = `${font} ${fontFamily}`;
      context.fillStyle = color;
      context.fillText(text, 0, top * by);
    };
    context.globalAlpha = 1;
    context.textAlign = "center";
    context.textBaseline = "middle";
    write(formatTokens(tokens), -16, `300 ${30 * by}px`, colors.foreground);
    const share = Math.round((tokens / Math.max(1, total)) * 100);
    write(node ? `tokens · ${share}%` : "tokens", 9, `400 ${11 * by}px`, colors.muted);
    const name = node ? short(node.name, 30) : `${nodes.length.toLocaleString("en-US")} files`;
    write(name, 27, `600 ${12 * by}px`, colors.foreground);
  };
  return {
    nodes,
    edges: [],
    sizeOf: (node) => (isNamed(node) ? 5 : 2.5),
    reach: nodes.reduce(
      (far, node) =>
        isNamed(node)
          ? Math.max(
              far,
              ring + barOf(node) + 6 + (Math.min(longest, node.name.length) + 6) * letter * 0.54,
            )
          : far,
      ring + 40,
    ),
    paint: (frame) => {
      const { context, colors, fontFamily, scale, focus, part } = frame;
      const isOnScreen = screenOf(context);
      const thin = 1 / Math.min(1, scale);
      const names: RadialName[] = [];
      const isReadable = scale * letter > 4.5;
      frame.nodes.forEach((node, index) => {
        const end = node.radius + barOf(node) * (node.leaving ? 0 : part);
        const [startX, startY] = at(node.radius, node.angle);
        const [endX, endY] = at(end, node.angle);
        const isHot = index === focus;
        const isOff = focus !== -1 && !isHot;
        const alpha = (isOff ? 0.35 : 1) * (node.alpha ?? 1);
        const seen: Parameters<typeof isOnScreen> = [
          Math.min(startX, endX) - 200,
          Math.min(startY, endY) - 200,
          Math.max(startX, endX) + 200,
          Math.max(startY, endY) + 200,
        ];
        if (alpha === 0 || !isOnScreen(...seen)) return;
        const isLoud = isNamed(node);
        context.globalAlpha = alpha * (isLoud ? 0.95 : 0.6);
        context.strokeStyle = isHot ? colors.link : inkOf(frame, node);
        context.lineWidth = isLoud ? letter / 2 : light * 0.55;
        line(context, [startX, startY], [endX, endY]);
        if (node.leaving || !((isLoud && isReadable) || isHot)) return;
        names.push({
          text: `${short(node.name, longest)}  ${formatTokens(tokensOf(node))}`,
          font: `${isHot ? 600 : 400} ${isReadable ? letter : 10 * thin}px ${fontFamily}`,
          color: isHot ? colors.foreground : colors.muted,
          alpha: isOff ? 0.35 : 1,
          radius: end + 6,
          angle: node.angle,
          ...(isHot && { halo: colors.background }),
        });
      });
      for (const { name, tokens, from, to, first } of arcs) {
        const isOn = focus === -1 || (focus >= first && nodes[focus]!.angle <= to);
        context.globalAlpha = (isOn ? 0.8 : 0.3) * part;
        context.strokeStyle = colors.muted;
        context.lineWidth = 1.5 * thin;
        context.beginPath();
        context.arc(0, 0, ring - 5, from, to);
        context.stroke();
        // De loin, seulement les dossiers assez larges pour leur nom.
        if ((to - from) * ring * scale < 11) continue;
        names.push({
          text: `${folderLabel(withoutNumber(name), 17)}  ${formatTokens(tokens)}`,
          font: `600 ${11 * Math.min(1.6, thin)}px ${fontFamily}`,
          color: colors.foreground,
          alpha: (isOn ? 1 : 0.35) * part,
          radius: ring - 12,
          angle: (from + to) / 2,
          outward: false,
        });
      }
      drawRadialNames(frame, names);
      paintCenter(frame, focus);
    },
  };
};
