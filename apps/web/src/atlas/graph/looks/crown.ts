// [Atlas] A35 : Crown. Les dossiers au centre, et autour un carré par fichier : on voit où est la masse.
import type { GraphNode } from "../graph";
import {
  at,
  branch,
  type Branch,
  branchesOf,
  centerText,
  disc,
  fileNode,
  folderLabel,
  folderNode,
  line,
  type PlaceLook,
  sum,
  TAU,
} from "./look";
import { drawRadialNames } from "./radialNames";

const CELL = 3.6;
/** La place d'un nom le long d'un rayon. */
const NAME = 11.5;
const MOST_FOLDERS = 90;

export const placeCrown: PlaceLook = (data, view) => {
  const root = branchesOf(data.tree, view, 2, MOST_FOLDERS);
  const rows = Math.max(6, Math.ceil(Math.sqrt(root.count * 0.13)));
  const section = (folder: Branch, isTitle: boolean) => {
    const columns = Math.ceil(folder.files.length / rows);
    return { folder, isTitle, columns, width: Math.max(NAME, (columns + 2) * CELL) };
  };
  // Un dossier du premier niveau : ses propres fichiers sous son nom, puis ses sous-dossiers.
  const groups = [
    ...(root.files.length > 0 ? [{ folder: root, sections: [section(root, true)] }] : []),
    ...root.folders.map((folder) => ({
      folder,
      sections: [section(folder, true), ...folder.folders.map((child) => section(child, false))],
    })),
  ];
  const gap = 3 * CELL;
  const around = sum(groups.flatMap(({ sections }) => [gap, ...sections.map((s) => s.width)]));
  const inner = Math.max(150, around / TAU);
  const hub = inner * 0.4;
  const middle = inner * 0.62;
  const turn = TAU / Math.max(around, 1);

  const center = folderNode(root, null, [0, 0]);
  const nodes: GraphNode[] = [center];
  const titles: Array<{ index: number; angle: number; end: number; text: string; bold: boolean }> =
    [];
  let from = -Math.PI / 2;
  for (const { folder, sections } of groups) {
    const share = sum(sections.map(({ width }) => width)) * turn;
    const group =
      folder === root ? center : folderNode(folder, center, at(middle, from + share / 2));
    if (group !== center) nodes.push(group);
    const groupIndex = nodes.indexOf(group);
    for (const { folder: own, isTitle, columns, width } of sections) {
      const angle = from + (width * turn) / 2;
      const parent = isTitle ? group : folderNode(own, group, at(inner - 5, angle));
      if (!isTitle) nodes.push(parent);
      const height = columns === 0 ? 0 : Math.min(rows, Math.ceil(own.files.length / columns));
      titles.push({
        index: isTitle ? groupIndex : nodes.length - 1,
        angle,
        end: inner + 10 + height * CELL,
        text: folderLabel(own.name, 22),
        bold: isTitle,
      });
      own.files.forEach((file, index) => {
        const column = Math.floor(index / height);
        const radius = inner + 6 + (index % height) * CELL;
        const across = ((column - (columns - 1) / 2) * CELL) / inner;
        nodes.push(fileNode(file, parent, at(radius, angle + across)));
      });
      from += width * turn;
    }
    from += gap * turn;
  }

  const sizeOf = ({ kind, level, count }: GraphNode) =>
    kind === "file" ? CELL / 2 : level === 0 ? hub * 0.9 : level === 1 ? 2 + count ** 0.4 / 2 : 1.6;
  return {
    nodes,
    edges: [],
    sizeOf,
    reach: Math.max(inner, ...titles.map(({ end, text }) => end + text.length * 5.6)),
    paint: (frame) => {
      const { context, colors, fontFamily, scale, focus, part, isOn } = frame;
      const isLit = focus > 0;
      const stroke = (index: number, alpha = 1) => {
        const on = isLit && isOn(index);
        context.strokeStyle = on ? colors.foreground : colors.muted;
        context.lineWidth = (on ? 1.2 : 0.8) / Math.min(1, scale);
        context.globalAlpha = (on ? 0.9 : isLit ? 0.14 : 0.4) * alpha;
      };
      frame.nodes.forEach((node, index) => {
        if (node.kind !== "folder" || !node.parent) return;
        stroke(index, node.alpha);
        if (node.parent.level === 0) line(context, at(hub, node.angle), [node.x, node.y]);
        else branch(context, [node.parent.radius, node.parent.angle], [node.radius, node.angle]);
      });
      for (const { index, angle, bold } of titles) {
        const group = frame.nodes[index]!;
        if (!bold || index === 0 || group.kind !== "folder") continue;
        stroke(index, part);
        branch(context, [group.radius, group.angle], [inner - 5, angle]);
      }

      const base = context.getTransform();
      const { width, height } = context.canvas;
      const side = CELL * 0.82;
      frame.nodes.forEach((node, index) => {
        if (node.kind !== "file") return;
        const x = base.a * node.x + base.e;
        const y = base.d * node.y + base.f;
        if (x < -9 || y < -9 || x > width + 9 || y > height + 9) return;
        const [cos, sin] = at(base.a, node.angle);
        context.setTransform(cos, sin, -sin, cos, x, y);
        context.fillStyle = frame.fileColor(node);
        context.globalAlpha = (isOn(index) ? 1 : 0.16) * (node.alpha ?? 1);
        context.fillRect(-side / 2, -side / 2, side, side);
      });
      context.setTransform(base);

      frame.nodes.forEach((node, index) => {
        if (node.kind !== "folder" || node.level !== 1) return;
        disc(context, [node.x, node.y], sizeOf(node));
        context.globalAlpha = node.alpha ?? 1;
        context.fillStyle = colors.background;
        context.fill();
        context.strokeStyle = colors.foreground;
        context.lineWidth = 1.3;
        context.globalAlpha *= isOn(index) ? 1 : 0.3;
        context.stroke();
      });
      const names = titles.map(({ index, angle, end, text, bold }) => ({
        text,
        font: `${bold ? 600 : 400} 10px ${fontFamily}`,
        color: bold ? colors.foreground : colors.muted,
        alpha: (isOn(index) ? 1 : 0.25) * part * (frame.nodes[index]!.alpha ?? 1),
        radius: end,
        angle,
      }));
      drawRadialNames(frame, scale > 0.45 ? names : []);
      centerText(frame);
    },
  };
};
