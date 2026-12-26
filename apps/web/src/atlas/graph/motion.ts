// [Atlas] A35 : le mouvement de l'arbre, quand un réglage ou le dossier au centre change. Un nœud qui reste glisse, un
// nouveau sort de son dossier, un nœud en trop y rentre. Logique pure.
import { fullPath, type GraphNode } from "./graph";

/** Ce qui est à l'écran. `keyOf` : le même nœud garde sa clé quand le centre change. */
export interface GraphScene {
  readonly nodes: ReadonlyArray<GraphNode>;
  readonly keyOf: (node: GraphNode) => string;
}
type Copy = { -readonly [Key in keyof GraphNode]: GraphNode[Key] };
interface Place {
  readonly x: number;
  readonly y: number;
}
interface Move {
  readonly copy: Copy;
  readonly from: Place;
  readonly to: Place;
  readonly alphaFrom: number;
  readonly alphaTo: number;
}
const CENTER: Place = { x: 0, y: 0 };

export function sceneOf(nodes: ReadonlyArray<GraphNode>, folder: string): GraphScene {
  const base = fullPath(folder, "");
  return { nodes, keyOf: ({ kind, path }) => `${kind}:${fullPath(base, path)}` };
}

/**
 * De la scène d'avant à la suivante ; null : rien ne bouge. Les nœuds de `after` gardent leur numéro, ceux qui partent
 * viennent ensuite. `moveTo` : de 0, le départ, à 1, l'arrivée.
 */
export function moveScene(before: GraphScene, after: GraphScene) {
  // Un clic ou une relecture refait les nœuds sans les bouger : le cas de loin le plus fréquent.
  const isSame = (node: GraphNode, index: number) => {
    const old = before.nodes[index]!;
    return (
      old.x === node.x &&
      old.y === node.y &&
      (old.alpha ?? 1) === 1 &&
      before.keyOf(old) === after.keyOf(node)
    );
  };
  if (before.nodes.length === after.nodes.length && after.nodes.every(isSame)) return null;
  const known = new Map(before.nodes.map((node) => [before.keyOf(node), node]));
  const moves = new Map<string, Move>();
  const keys = new Map<GraphNode, string>();
  // Un parent vient toujours avant ses enfants.
  const add = (scene: GraphScene, node: GraphNode, key: string) => {
    const stays = scene === after;
    const old = known.get(key);
    const parent = node.parent && moves.get(scene.keyOf(node.parent));
    const copy: Copy = { ...node, parent: parent?.copy ?? null, leaving: !stays };
    keys.set(copy, key);
    moves.set(key, {
      copy,
      from: old ?? parent?.from ?? CENTER,
      to: stays ? node : (parent?.to ?? CENTER),
      alphaFrom: old ? (old.alpha ?? 1) : 0,
      alphaTo: stays ? 1 : 0,
    });
  };
  for (const node of after.nodes) add(after, node, after.keyOf(node));
  for (const [key, node] of known) if (!moves.has(key)) add(before, node, key);

  const all = [...moves.values()];
  const isStill = ({ from, to, alphaFrom, alphaTo }: Move) =>
    from.x === to.x && from.y === to.y && alphaFrom === alphaTo;
  if (all.every(isStill)) return null;
  const moveTo = (part: number) => {
    for (const { copy, from, to, alphaFrom, alphaTo } of all) {
      copy.x = from.x + (to.x - from.x) * part;
      copy.y = from.y + (to.y - from.y) * part;
      copy.angle = Math.atan2(copy.y, copy.x);
      copy.radius = Math.hypot(copy.x, copy.y);
      copy.alpha = alphaFrom + (alphaTo - alphaFrom) * part;
    }
  };
  const scene: GraphScene = {
    nodes: all.map(({ copy }) => copy),
    keyOf: (node) => keys.get(node)!,
  };
  return { scene, moveTo };
}
