// [Atlas] A35 : Orbits. Un anneau par niveau, un cercle plus gros quand il contient plus ; le rouge est réservé aux
// instructions, et un dossier qui a les siennes est plein.
import type { GraphNode } from "../graph";
import {
  at,
  branch,
  type Branch,
  branchesOf,
  centerText,
  disc,
  drawNames,
  fileNode,
  folderLabel,
  folderNode,
  line,
  type PlaceLook,
  screenOf,
  sum,
  TAU,
} from "./look";
import { drawRadialNames } from "./radialNames";

const MOST_FOLDERS = 160;
const CORE = 64;
const FIRST = 152;
/** D'un fichier au suivant. */
const STEP = 7.6;

export const placeOrbits: PlaceLook = (data, view) => {
  const root = branchesOf(data.tree, view, 4, MOST_FOLDERS);
  const mostRows = Math.max(5, Math.ceil(Math.sqrt(root.count * 0.1)));
  const gap = Math.max(50, mostRows * STEP + 14);
  const ringOf = (level: number) => (level === 0 ? 0 : FIRST + (level - 1) * gap);
  const rowsOf = ({ files, level }: Branch) =>
    level === 0 && files.length < 12
      ? 1
      : Math.min(mostRows, Math.max(1, Math.ceil(Math.sqrt(files.length * 1.1))));
  const columnsOf = (folder: Branch) => Math.ceil(folder.files.length / rowsOf(folder));
  const filesWidth = (folder: Branch) =>
    folder.files.length === 0
      ? 0
      : (columnsOf(folder) * STEP) / (ringOf(folder.level + 1) - 14) + 0.012;
  const widths = new Map<Branch, number>();
  const weigh = (folder: Branch): number => {
    const inside = filesWidth(folder) + sum(folder.folders.map(weigh));
    const width = Math.max(inside, folder.level === 1 ? 0.15 : folder.level === 2 ? 0.05 : 0.026);
    widths.set(folder, width);
    return width;
  };
  const total = weigh(root);
  // Trop de fichiers pour un tour : les anneaux s'écartent plutôt que les points se chevauchent.
  const wider = Math.max(1, total / TAU);
  const turn = TAU / total;

  const nodes: GraphNode[] = [];
  const instructions = new Set<string>();
  const put = (folder: Branch, parent: GraphNode | null, start: number) => {
    const width = widths.get(folder)!;
    const node = folderNode(
      folder,
      parent,
      at(ringOf(folder.level) * wider, start + (width * turn) / 2),
    );
    nodes.push(node);
    const own = filesWidth(folder);
    const used = own + sum(folder.folders.map((child) => widths.get(child)!));
    let from = start + ((width - used) / 2) * turn;
    const half = Math.floor(folder.folders.length / 2);
    const putAll = (folders: ReadonlyArray<Branch>) => {
      for (const child of folders) {
        put(child, node, from);
        from += widths.get(child)! * turn;
      }
    };
    putAll(folder.folders.slice(0, half));
    const [rows, columns] = [rowsOf(folder), columnsOf(folder)];
    folder.files.forEach((file, index) => {
      const row = index % rows;
      const column = Math.floor(index / rows) + 0.5 + (rows === 1 ? 0 : row % 2 ? 0.18 : -0.18);
      const radius =
        (ringOf(folder.level + 1) - (folder.level === 0 ? 0 : 14)) * wider + row * STEP;
      nodes.push(fileNode(file, node, at(radius, from + (own * turn * column) / columns)));
      if (file.file.division === "instructions") instructions.add(file.path).add(folder.path);
    });
    from += own * turn;
    putAll(folder.folders.slice(half));
  };
  put(root, null, -Math.PI / 2);

  const swell = 1.6 * Math.min(1, Math.sqrt(200 / Math.max(1, root.count)));
  const sizeOf = ({ kind, path, level, count }: GraphNode) =>
    kind === "file"
      ? instructions.has(path)
        ? 3.4
        : 2.5
      : level === 0
        ? CORE
        : 2.6 + Math.sqrt(count) * swell * (level > 2 ? 0.7 : 1);
  // Des milliers de courbes coûtent dix fois plus que des traits droits, et se couvrent en un aplat.
  const isDense = nodes.length > 1500;
  return {
    nodes,
    edges: [],
    sizeOf,
    reach: nodes.reduce((far, node) => Math.max(far, node.radius), 0) + 24,
    paint: (frame) => {
      const { context, colors, fontFamily, scale, focus, isOn, isTrail } = frame;
      const isLit = focus > 0;
      const thin = 1 / Math.min(1, scale);
      const isOnScreen = screenOf(context);
      const alphaOf = (index: number, dim: number) =>
        (!isLit || isOn(index) ? 1 : dim) * (frame.nodes[index]!.alpha ?? 1);
      const rings: number[] = [];
      for (const { kind, level, radius, leaving } of frame.nodes)
        if (kind === "folder" && !leaving) rings[level] = Math.max(rings[level] ?? 0, radius);
      context.strokeStyle = colors.border;
      context.lineWidth = thin;
      context.globalAlpha = 1;
      for (const radius of rings.slice(1)) {
        disc(context, [0, 0], radius);
        context.stroke();
      }

      frame.nodes.forEach((node, index) => {
        const { parent, kind } = node;
        if (!parent) return;
        const lit = isLit && isTrail(index);
        const isFile = kind === "file";
        if (
          isFile &&
          isDense &&
          parent.level > 0 &&
          !isOnScreen(
            Math.min(parent.x, node.x) - 2 * thin,
            Math.min(parent.y, node.y) - 2 * thin,
            Math.max(parent.x, node.x) + 2 * thin,
            Math.max(parent.y, node.y) + 2 * thin,
          )
        )
          return;
        const isRed = isFile && instructions.has(node.path);
        context.strokeStyle = isRed ? colors.accent : lit ? colors.foreground : colors.muted;
        context.lineWidth = (lit || isRed ? 1.4 : 0.8) * thin;
        context.globalAlpha =
          (lit ? 1 : isRed ? 0.9 : isFile ? (isDense ? 0.12 : 0.3) : 0.5) * alphaOf(index, 0.25);
        if (parent.level === 0) line(context, at(CORE + 3, node.angle), [node.x, node.y]);
        else if (isFile && isDense) line(context, [parent.x, parent.y], [node.x, node.y]);
        else branch(context, [parent.radius, parent.angle], [node.radius, node.angle]);
      });
      frame.nodes.forEach((node, index) => {
        const room = sizeOf(node) + 2;
        if (
          node.kind !== "file" ||
          !isOnScreen(node.x - room, node.y - room, node.x + room, node.y + room)
        )
          return;
        const isRed = instructions.has(node.path);
        const isHollow = !isRed && node.family === "notes" && index !== focus;
        disc(context, [node.x, node.y], sizeOf(node));
        context.fillStyle = isRed
          ? colors.accent
          : isHollow
            ? colors.background
            : node.family === "notes"
              ? colors.foreground
              : colors[node.family ?? "other"];
        context.globalAlpha = isHollow ? (node.alpha ?? 1) : alphaOf(index, 0.25);
        context.fill();
        if (!isHollow) return;
        context.strokeStyle = colors.foreground;
        context.lineWidth = 1;
        context.globalAlpha = 0.8 * alphaOf(index, 0.25);
        context.stroke();
      });
      frame.nodes.forEach((node, index) => {
        if (node.kind !== "folder" || node.level === 0) return;
        disc(context, [node.x, node.y], sizeOf(node));
        context.globalAlpha = node.alpha ?? 1;
        context.fillStyle = colors.background;
        context.fill();
        context.globalAlpha = alphaOf(index, 0.25);
        if (instructions.has(node.path)) {
          context.fillStyle = colors.foreground;
          context.fill();
        }
        context.strokeStyle = colors.foreground;
        context.lineWidth = 1.3;
        context.stroke();
      });

      const titles = frame.nodes.flatMap((node, index) => {
        if (node.kind !== "folder" || node.level !== 1 || node.leaving || scale < 0.5) return [];
        const longest = Math.floor((node.radius - sizeOf(node) - CORE - 16) / 5.6);
        return [
          {
            text: folderLabel(node.name, longest),
            font: `500 10.5px ${fontFamily}`,
            color: colors.foreground,
            alpha: alphaOf(index, 0.25),
            radius: node.radius - sizeOf(node) - 6,
            angle: node.angle,
            outward: false,
          },
        ];
      });
      drawRadialNames(frame, titles);
      const names = frame.nodes.flatMap((node, index) => {
        const isNamed =
          index === focus ||
          (node.kind === "folder"
            ? node.level > 1 && (node.level === 2 || scale > 1)
            : scale > 1.4);
        if (!isNamed || node.leaving || node.level === 0) return [];
        return [
          {
            node,
            text: folderLabel(node.name, node.kind === "folder" ? 20 : 26),
            size: sizeOf(node),
            side: "beside" as const,
            bold: index === focus,
            alpha: alphaOf(index, 0.25),
            rank: index === focus ? -1 : node.kind === "folder" ? node.level : 9,
          },
        ];
      });
      drawNames(
        frame,
        names.toSorted((a, b) => a.rank - b.rank || b.node.count - a.node.count),
      );
      disc(context, [0, 0], CORE);
      context.globalAlpha = 1;
      context.strokeStyle = colors.foreground;
      context.lineWidth = 2.5;
      context.stroke();
      centerText(frame);
    },
  };
};
