// [Atlas] A35 : By folder V1, le tout premier dessin : un cercle par niveau, à écarts égaux, des branches qui partent
// des points, et les noms à côté. Les points et les noms sont ceux de By link (`GraphCanvas`).
import type { Colors } from "./colors";
import type { GraphNode } from "./graph";
import { type Highlight, type screenOf, type Size, TRAIL, WITHIN } from "./picture";

/** Au-delà, les fichiers sont reliés par des traits droits : une courbe coûte dix fois plus à dessiner. */
const DENSE = 1500;

/** Ses cercles, et ses branches. */
export function drawFirstTree(
  context: CanvasRenderingContext2D,
  colors: Colors,
  nodes: ReadonlyArray<GraphNode>,
  { focus, has, dim }: Highlight,
  { centerX, centerY, scale }: ReturnType<typeof screenOf>,
  { width, height }: Size,
) {
  // Un cercle par niveau ; pendant un mouvement, celui de son nœud le plus loin.
  const rings: number[] = [];
  for (const { level, radius, leaving } of nodes)
    if (!leaving) rings[level] = Math.max(rings[level] ?? 0, radius);
  context.strokeStyle = colors.border;
  context.lineWidth = 1;
  for (const radius of rings.slice(1)) {
    context.beginPath();
    context.arc(centerX, centerY, radius * scale, 0, 2 * Math.PI);
    context.stroke();
  }

  const isDense = nodes.length > DENSE;
  const at = (radius: number, angle: number): [number, number] => [
    centerX + Math.cos(angle) * radius,
    centerY + Math.sin(angle) * radius,
  ];
  const drawBranch = (node: GraphNode, parent: GraphNode) => {
    const [startX, startY] = [centerX + parent.x * scale, centerY + parent.y * scale];
    const [endX, endY] = [centerX + node.x * scale, centerY + node.y * scale];
    if (
      Math.max(startX, endX) < 0 ||
      Math.max(startY, endY) < 0 ||
      Math.min(startX, endX) > width ||
      Math.min(startY, endY) > height
    )
      return;
    const middle = ((parent.radius + node.radius) / 2) * scale;
    context.beginPath();
    context.moveTo(startX, startY);
    if (parent.level === 0 || (isDense && node.kind !== "folder")) context.lineTo(endX, endY);
    else context.bezierCurveTo(...at(middle, parent.angle), ...at(middle, node.angle), endX, endY);
    context.stroke();
  };
  context.strokeStyle = colors.muted;
  nodes.forEach((node, index) => {
    if (!node.parent || node.alpha === 0 || has(index, TRAIL)) return;
    const light = focus !== -1 && !has(index, WITHIN) ? dim.branch : 0.32;
    context.globalAlpha = light * (node.alpha ?? 1);
    drawBranch(node, node.parent);
  });
  context.strokeStyle = colors.foreground;
  context.lineWidth = 1.6;
  for (let node = nodes[focus] ?? null; node?.parent; node = node.parent) {
    context.globalAlpha = node.alpha ?? 1;
    drawBranch(node, node.parent);
  }
  context.globalAlpha = 1;
}
