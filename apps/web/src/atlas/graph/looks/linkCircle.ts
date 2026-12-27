// [Atlas] A35 : Link circle. Les notes en anneau, rangées par dossier ; leurs liens au centre ; une barre d'autant
// plus longue que la note a de liens.
import { type GraphNode, isElsewhere } from "../graph";
import { linkGraph, linkSide } from "../links";
import { at, inkOf, line, type LookFrame, type PlaceLook, screenOf, short, sum, TAU } from "./look";
import { drawRadialNames, type RadialName } from "./radialNames";

const NAMED = 11.5;
const UNNAMED = 3.8;
const GAP = 9;
const BAR = 46;
/** En dessous, un groupe de notes sans lien se passe de légende. */
const LONE = 8;

/** Les notes par dossier du premier niveau ; `root` : le nom du dossier central, pour les siennes. */
export function groupNotes(nodes: ReadonlyArray<GraphNode>, root: string) {
  const groups = new Map<string, GraphNode[]>();
  for (const node of nodes) {
    const { kind, path } = node;
    const name =
      kind === "notion"
        ? "Notion"
        : isElsewhere(path)
          ? "Other folders"
          : path.includes("/")
            ? path.slice(0, path.indexOf("/"))
            : root;
    const known = groups.get(name);
    if (known) known.push(node);
    else groups.set(name, [node]);
  }
  return groups;
}

export const placeLinkCircle: PlaceLook = (data, view) => {
  const { nodes: loose, edges, main } = linkGraph(data, view);
  const numbers = new Map(loose.map((node, index) => [node, index]));
  const members = [...groupNotes(loose, data.tree[0])].map(
    ([name, nodes]) => [name, nodes.map((node) => numbers.get(node)!)] as const,
  );
  const degreeOf = (index: number) => loose[index]!.degree ?? 0;
  const widthOf = (index: number) => (degreeOf(index) > 0 ? NAMED : UNNAMED);
  const around = sum(loose.map((_, index) => widthOf(index))) + members.length * GAP;
  const ring = Math.max(190, around / TAU);
  const turn = TAU / Math.max(1, around);
  const angles: number[] = [];
  const groups: Array<{ name: string; from: number; to: number; lone: number; loneAt: number }> =
    [];
  let angle = -Math.PI / 2;
  for (const [name, indexes] of members.toSorted(([a], [b]) => a.localeCompare(b))) {
    const from = angle;
    const lone: number[] = [];
    for (const index of indexes.toSorted((a, b) => degreeOf(b) - degreeOf(a))) {
      const width = widthOf(index) * turn;
      angles[index] = angle + width / 2;
      if (degreeOf(index) === 0) lone.push(angles[index]);
      angle += width;
    }
    const loneAt = ((lone[0] ?? 0) + (lone.at(-1) ?? 0)) / 2;
    groups.push({ name, from, to: angle, lone: lone.length, loneAt });
    angle += GAP * turn;
  }
  const most = Math.max(1, ...loose.map((_, index) => degreeOf(index)));
  const barOf = (index: number) => 2 + Math.sqrt(degreeOf(index) / most) * BAR;
  const nodes = loose.map((node, index) => {
    const [x, y] = at(ring, angles[index]!);
    return { ...node, x, y, angle: angles[index]!, radius: ring };
  });

  const paintText = ({ context, colors, fontFamily }: LookFrame, focus: number) => {
    const node = nodes[focus];
    if (!node) return;
    const sides = edges.flatMap((edge) => linkSide(edge, focus) ?? []);
    const links = sides.filter(({ link }) => link).length;
    const backlinks = sides.filter(({ backlink }) => backlink).length;
    context.globalAlpha = 1;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.strokeStyle = colors.background;
    context.lineWidth = 6;
    const write = (text: string, top: number, font: string, color: string) => {
      context.font = `${font} ${fontFamily}`;
      context.strokeText(text, 0, top);
      context.fillStyle = color;
      context.fillText(text, 0, top);
    };
    write(short(node.name, 30), -8, "600 14px", colors.foreground);
    write(`${links} links · ${backlinks} backlinks`, 11, "400 11px", colors.muted);
  };
  return {
    nodes,
    edges,
    sizeOf: () => 3,
    reach: nodes.reduce(
      (far, { name }, index) =>
        degreeOf(index) > 0
          ? Math.max(far, ring + barOf(index) + 6 + Math.min(27, name.length) * 5.4)
          : far,
      ring,
    ),
    paint: (frame) => {
      const { context, colors, fontFamily, scale, part } = frame;
      // Rien n'est mis en avant : le fichier principal montre ses liens.
      const focus = frame.focus === -1 ? main : frame.focus;
      const thin = 1 / Math.min(1, scale);
      const near = new Set([focus]);
      const strong = edges.filter((edge) => {
        const side = linkSide(edge, focus);
        if (side) near.add(side.other);
        return side !== null;
      });
      const isOnScreen = screenOf(context);
      const curve = (from: number, to: number) => {
        const [a, b] = [frame.nodes[from]!, frame.nodes[to]!];
        if (a.alpha === 0 || b.alpha === 0) return;
        // Une courbe reste entre ses bouts et ses deux points de contrôle.
        const isSeen = isOnScreen(
          Math.min(a.x, b.x, a.x * 0.38, b.x * 0.38) - 2 * thin,
          Math.min(a.y, b.y, a.y * 0.38, b.y * 0.38) - 2 * thin,
          Math.max(a.x, b.x, a.x * 0.38, b.x * 0.38) + 2 * thin,
          Math.max(a.y, b.y, a.y * 0.38, b.y * 0.38) + 2 * thin,
        );
        if (!isSeen) return;
        const inside = (ring - 9) / ring;
        context.beginPath();
        context.moveTo(a.x * inside, a.y * inside);
        context.bezierCurveTo(
          a.x * 0.38,
          a.y * 0.38,
          b.x * 0.38,
          b.y * 0.38,
          b.x * inside,
          b.y * inside,
        );
        context.stroke();
      };
      context.strokeStyle = colors.muted;
      context.lineWidth = 0.8 * thin;
      context.globalAlpha = 0.3 * part;
      for (const { from, to } of edges) curve(from, to);
      context.strokeStyle = colors.link;
      context.lineWidth = 1.4 * thin;
      context.globalAlpha = 0.95 * part;
      for (const { from, to } of strong) curve(from, to);

      context.strokeStyle = colors.muted;
      context.lineWidth = 1.5;
      context.globalAlpha = 0.7 * part;
      for (const { from, to } of groups) {
        context.beginPath();
        context.arc(0, 0, ring - 4, from, to);
        context.stroke();
      }
      const isReadable = scale > 0.45;
      const names: RadialName[] = [];
      frame.nodes.forEach((node, index) => {
        const isNear = near.has(index) && !node.leaving;
        const isLinked = (node.degree ?? 0) > 0;
        const end = node.radius + (node.leaving ? 2 : barOf(index));
        const alpha = node.alpha ?? 1;
        context.globalAlpha = (isNear ? 1 : isLinked ? 0.75 : 0.4) * alpha;
        context.strokeStyle = index === focus ? colors.link : inkOf(frame, node);
        context.lineWidth = isLinked ? 3.2 : 1.8;
        line(context, at(node.radius, node.angle), at(end, node.angle));
        if (!isReadable || node.leaving || !(isLinked || index === focus)) return;
        names.push({
          text: short(node.name, 27),
          font: `${isNear ? 600 : 400} 10px ${fontFamily}`,
          color: isNear ? colors.foreground : colors.muted,
          alpha: context.globalAlpha,
          radius: end + 6,
          angle: node.angle,
        });
      });
      if (isReadable)
        for (const { name, lone, loneAt } of groups)
          if (lone >= LONE)
            names.push({
              text: `${name} · ${lone} not linked`,
              font: `400 10px ${fontFamily}`,
              color: colors.muted,
              alpha: 0.9 * part,
              radius: ring + 14,
              angle: loneAt,
            });
      drawRadialNames(frame, names);
      paintText(frame, focus);
    },
  };
};
