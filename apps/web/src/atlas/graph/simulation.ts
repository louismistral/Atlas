// [Atlas] A35 : place les points par des forces, comme Obsidian : les liens tirent, les points se repoussent, le
// centre rassemble. Un point est épinglé au centre. Logique pure, sans hasard : le même graphe donne le même dessin.
export interface GraphForces {
  /** De 0 à 1. */
  readonly center: number;
  /** De 0 à 20. */
  readonly repel: number;
  /** De 0 à 1. */
  readonly link: number;
  /** De 30 à 500. */
  readonly distance: number;
}
export interface GraphEdge {
  /** Numéros des points. */
  readonly from: number;
  readonly to: number;
  /** Les deux fichiers se citent. */
  readonly both: boolean;
}
interface Point {
  readonly x: number;
  readonly y: number;
}

// Réglées à l'œil sur les vrais dossiers de Louis, avec les forces qu'il a dans Obsidian.
const REPULSION = 10;
const LENGTH = 1.7;
const CENTER = 0.1;
const COOLING = 0.0228;
const COLD = 0.001;
const FRICTION = 0.6;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** `start` : les places déjà connues. `heat` : de 1, tout est à placer, à 0, plus rien ne bouge. */
export function createSimulation(options: {
  readonly edges: ReadonlyArray<GraphEdge>;
  readonly pinned: number;
  readonly forces: GraphForces;
  readonly start: ReadonlyArray<Point | undefined>;
  readonly heat: number;
}) {
  const { edges, pinned, forces, start } = options;
  const count = start.length;
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  const speedX = new Float64Array(count);
  const speedY = new Float64Array(count);
  const degree = new Float64Array(count);
  for (const { from, to } of edges) {
    degree[from]! += 1;
    degree[to]! += 1;
  }
  const place = (index: number, point: Point) => {
    x[index] = point.x;
    y[index] = point.y;
  };
  start.forEach((known, index) => {
    const radius = 12 * Math.sqrt(0.5 + index);
    const angle = index * GOLDEN_ANGLE;
    place(index, known ?? { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
  });
  // Un point ajouté apparaît à côté d'un fichier auquel il est lié.
  for (const { from, to } of edges) {
    if (start[to] && !start[from]) place(from, { x: x[to]! + 10, y: y[to]! + from * 0.01 });
    if (start[from] && !start[to]) place(to, { x: x[from]! + 10, y: y[from]! + to * 0.01 });
  }
  const pin = () => {
    if (pinned < 0) return;
    place(pinned, { x: 0, y: 0 });
    speedX[pinned] = 0;
    speedY[pinned] = 0;
  };
  pin();

  let heat = options.heat;
  const pull = () => {
    for (const { from, to } of edges) {
      const dx = x[to]! + speedX[to]! - x[from]! - speedX[from]! || 0.01;
      const dy = y[to]! + speedY[to]! - y[from]! - speedY[from]!;
      const length = Math.hypot(dx, dy);
      const strength =
        (((length - LENGTH * forces.distance) / length) * heat * forces.link) /
        Math.min(degree[from]!, degree[to]!);
      const share = degree[from]! / (degree[from]! + degree[to]!);
      speedX[to]! -= dx * strength * share;
      speedY[to]! -= dy * strength * share;
      speedX[from]! += dx * strength * (1 - share);
      speedY[from]! += dy * strength * (1 - share);
    }
  };

  // Les points proches se repoussent un par un ; une case lointaine repousse d'un bloc, par son milieu.
  const side = Math.max(1, Math.ceil(Math.sqrt(count) / 4));
  const column = new Int32Array(count);
  const row = new Int32Array(count);
  /** Par case : son premier point, puis `next` ; -1 : fini. */
  const first = new Int32Array(side * side);
  const next = new Int32Array(count);
  const size = new Float64Array(side * side);
  const sumX = new Float64Array(side * side);
  const sumY = new Float64Array(side * side);
  const push = () => {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let index = 0; index < count; index += 1) {
      left = Math.min(left, x[index]!);
      right = Math.max(right, x[index]!);
      top = Math.min(top, y[index]!);
      bottom = Math.max(bottom, y[index]!);
    }
    const width = Math.max(right - left, bottom - top, 1) / side;
    first.fill(-1);
    size.fill(0);
    sumX.fill(0);
    sumY.fill(0);
    for (let index = 0; index < count; index += 1) {
      column[index] = Math.min(side - 1, Math.floor((x[index]! - left) / width));
      row[index] = Math.min(side - 1, Math.floor((y[index]! - top) / width));
      const cell = row[index]! * side + column[index]!;
      next[index] = first[cell]!;
      first[cell] = index;
      size[cell]! += 1;
      sumX[cell]! += x[index]!;
      sumY[cell]! += y[index]!;
    }
    const strength = REPULSION * forces.repel * heat;
    for (let index = 0; index < count; index += 1) {
      const [myX, myY, myColumn, myRow] = [x[index]!, y[index]!, column[index]!, row[index]!];
      let moveX = 0;
      let moveY = 0;
      for (let cell = 0; cell < first.length; cell += 1) {
        let other = first[cell]!;
        if (other === -1) continue;
        const across = (cell % side) - myColumn;
        const down = Math.floor(cell / side) - myRow;
        if (across > 1 || across < -1 || down > 1 || down < -1) {
          const mass = size[cell]!;
          const dx = myX - sumX[cell]! / mass;
          const dy = myY - sumY[cell]! / mass;
          const force = mass / (dx * dx + dy * dy);
          moveX += dx * force;
          moveY += dy * force;
          continue;
        }
        for (; other !== -1; other = next[other]!) {
          if (other === index) continue;
          // Deux points au même endroit s'écartent quand même, chacun de son côté.
          const dx = myX - x[other]! || (index < other ? -0.01 : 0.01);
          const dy = myY - y[other]!;
          const force = 1 / Math.max(dx * dx + dy * dy, 25);
          moveX += dx * force;
          moveY += dy * force;
        }
      }
      speedX[index]! += moveX * strength;
      speedY[index]! += moveY * strength;
    }
  };

  return {
    x,
    y,
    isCold: () => heat < COLD,
    step: () => {
      heat -= heat * COOLING;
      pull();
      push();
      const gather = CENTER * forces.center * heat;
      for (let index = 0; index < count; index += 1) {
        speedX[index] = (speedX[index]! - x[index]! * gather) * FRICTION;
        speedY[index] = (speedY[index]! - y[index]! * gather) * FRICTION;
        x[index]! += speedX[index]!;
        y[index]! += speedY[index]!;
      }
      pin();
    },
  };
}
