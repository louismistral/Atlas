// [Atlas] A35 : Constellation. Les dossiers en rouge, reliés ; leurs fichiers en poussière autour, les notes en clair.
import type { GraphNode } from "../graph";
import {
  type Branch,
  branchesOf,
  disc,
  drawNames,
  fileNode,
  folderLabel,
  folderNode,
  inkOf,
  line,
  type PlaceLook,
  screenOf,
  sum,
  TAU,
} from "./look";

const MOST_FOLDERS = 140;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const DIRECTIONS = 40;
const DOTS = [7, 4.6, 3, 2.2];

interface Disc {
  readonly folder: Branch;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}
const reach = (discs: ReadonlyArray<Disc>) =>
  Math.max(...discs.map(({ x, y, r }) => Math.hypot(x, y) + r));

/** Un dossier au point (0, 0), puis ses sous-dossiers collés autour, du plus gros au plus petit, au plus près. */
function pack(folder: Branch, sizeOf: (folder: Branch) => number): Disc[] {
  const r = sizeOf(folder);
  const discs: Disc[] = [{ folder, x: 0, y: 0, r }];
  const children = folder.folders
    .map((child) => pack(child, sizeOf))
    .toSorted((a, b) => reach(b) - reach(a));
  for (const child of children) {
    const mass = sum(child.map((one) => one.r ** 2));
    const heading = Math.atan2(
      sum(child.map((one) => one.y * one.r ** 2)) / mass,
      sum(child.map((one) => one.x * one.r ** 2)) / mass,
    );
    let best: { far: number; discs: Disc[] } | null = null;
    for (let step = 0; step < DIRECTIONS; step += 1) {
      const angle = (step / DIRECTIONS) * TAU + folder.level;
      const [cos, sin] = [Math.cos(angle - heading), Math.sin(angle - heading)];
      const turned = child.map((one) => ({
        ...one,
        x: one.x * cos - one.y * sin,
        y: one.x * sin + one.y * cos,
      }));
      for (let distance = r; ; distance += 5) {
        const [dx, dy] = [Math.cos(angle) * distance, Math.sin(angle) * distance];
        const isBlocked = turned.some((one) =>
          discs.some(
            (other) =>
              (one.x + dx - other.x) ** 2 + (one.y + dy - other.y) ** 2 <
              (one.r + other.r + 3) ** 2,
          ),
        );
        if (isBlocked) continue;
        const moved = turned.map((one) => ({ ...one, x: one.x + dx, y: one.y + dy }));
        const far = reach(moved) + distance * 0.25;
        if (best === null || far < best.far) best = { far, discs: moved };
        break;
      }
    }
    discs.push(...best!.discs);
  }
  return discs;
}

export const placeConstellation: PlaceLook = (data, view) => {
  const root = branchesOf(data.tree, view, 3, MOST_FOLDERS);
  // Moins de fichiers, de plus gros points.
  const grain = Math.min(3, Math.max(1, Math.sqrt(6000 / Math.max(1, root.count))));
  const spread = grain * 2.6;
  const least = [44, 24, 0, 0];
  const discs = pack(root, ({ files, level }) =>
    Math.max(least[level]!, spread * Math.sqrt(files.length + 1) + 5),
  );
  const middle = (axis: "x" | "y") =>
    (Math.min(...discs.map((one) => one[axis] - one.r)) +
      Math.max(...discs.map((one) => one[axis] + one.r))) /
    2;
  const [middleX, middleY] = [middle("x"), middle("y")];
  const nodes: GraphNode[] = [];
  const byPath = new Map<string, GraphNode>();
  for (const { folder, ...spot } of discs.toSorted((a, b) => a.folder.level - b.folder.level)) {
    const parentPath = folder.path.slice(0, Math.max(0, folder.path.lastIndexOf("/")));
    const parent = folder.level === 0 ? null : byPath.get(parentPath)!;
    const [x, y] = [spot.x - middleX, spot.y - middleY];
    const node = folderNode(folder, parent, [x, y]);
    byPath.set(folder.path, node);
    nodes.push(node);
    folder.files.forEach((file, index) => {
      const angle = index * GOLDEN_ANGLE;
      const away = 4 + spread * Math.sqrt(index + 0.8);
      nodes.push(fileNode(file, node, [x + Math.cos(angle) * away, y + Math.sin(angle) * away]));
    });
  }

  const dotOf = ({ level }: GraphNode) => DOTS[level] ?? 2.2;
  const grainOf = ({ family }: GraphNode) => (family === "notes" ? 0.85 : 0.5) * grain ** 0.5 + 0.4;
  const sizeOf = (node: GraphNode) => (node.kind === "file" ? grainOf(node) : dotOf(node));
  return {
    nodes,
    edges: [],
    sizeOf,
    reach: nodes.reduce((far, node) => Math.max(far, node.radius), 0) + 24,
    paint: (frame) => {
      const { context, colors, scale, focus, isOn, isTrail } = frame;
      const isLit = focus !== -1;
      const isOnScreen = screenOf(context);
      frame.nodes.forEach((node, index) => {
        const room = grainOf(node) + 3;
        if (
          node.kind !== "file" ||
          !isOnScreen(node.x - room, node.y - room, node.x + room, node.y + room)
        )
          return;
        context.globalAlpha =
          (node.family === "notes" ? 1 : 0.5) * (isOn(index) ? 1 : 0.16) * (node.alpha ?? 1);
        context.fillStyle = inkOf(frame, node);
        disc(context, [node.x, node.y], grainOf(node) + (index === focus ? 1.5 : 0));
        context.fill();
      });
      frame.nodes.forEach((node, index) => {
        if (node.kind !== "folder" || !node.parent) return;
        const on = isLit && isOn(index);
        context.strokeStyle = on ? colors.accent : colors.muted;
        context.lineWidth = (isLit && isTrail(index) ? 1.6 : 0.9) / Math.min(1, scale);
        context.globalAlpha = (isOn(index) ? 0.75 : 0.2) * (node.alpha ?? 1);
        line(context, [node.parent.x, node.parent.y], [node.x, node.y]);
      });
      context.fillStyle = colors.accent;
      frame.nodes.forEach((node, index) => {
        if (node.kind !== "folder") return;
        context.globalAlpha = (isOn(index) ? 1 : 0.3) * (node.alpha ?? 1);
        disc(context, [node.x, node.y], dotOf(node));
        context.fill();
      });
      const names = frame.nodes.flatMap((node, index) => {
        const isNamed =
          node.kind === "folder" &&
          !node.leaving &&
          (isLit ? isOn(index) && (node.level < 3 || scale > 1.2) : node.level < 2 || scale > 1.2);
        if (!isNamed && index !== focus) return [];
        return [
          {
            node,
            text: folderLabel(node.name, 26),
            size: sizeOf(node),
            side: "under" as const,
            bold: node.level < 2 || index === focus,
            alpha: node.alpha ?? 1,
            rank: index === focus ? -1 : node.level,
          },
        ];
      });
      drawNames(
        frame,
        names.toSorted((a, b) => a.rank - b.rank),
      );
    },
  };
};
